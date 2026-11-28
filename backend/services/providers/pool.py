
# backend/services/providers/pool.py

"""
The key pool: ONE ordered list of API keys that may mix providers, used as the translation backend.

Why: before 2026-11-04 only the keys of one "active provider" were used, so a free Groq key and a free Gemini key
could not back each other up, and every provider class carried its own copy of the rotation logic. Now the user
orders the keys in Settings and switches each one on or off; a request goes to the first usable key and moves on
along the list when a key is rate-limited, rejected or its server is unreachable:

- RateLimited  -> the key cools down for the wait the server asked (Gemini: retryDelay), else 65 s; a spent DAILY
                  quota (Gemini quotaId ...PerDay...) 1 hour - next key.
- KeyRejected  -> the key is parked 10 min (wrong key / unknown model does not heal by retrying), next key.
                  OutOfCredits (402, prepaid balance spent) is a KeyRejected - the same, with its own message.
- Transient    -> the same key is retried twice with a short backoff, then the next key. A SLOW failure (no answer
                  within the client's timeout, or a 503 that took longer than SLOW_FAIL_SECONDS) is not retried on the
                  same key: Gemini 3.8 Flash answered 503 "high demand" only after 1.5-4 minutes per try (22.11.2026),
                  three tries kept a page waiting for ~10 minutes. Since 2026-11-28 a slow failure also skips the
                  OTHER keys with the same provider + model in this request (they are listed as `skipped`): the
                  server is slow for the model, not for one key - on 28.11.2026 five Gemini keys with 3.8 Flash each
                  waited 2 minutes for "504 DEADLINE_EXCEEDED" (Google: "This model is currently experiencing high
                  demand"), ten minutes for one page. Keys with another model are still tried.
- Unreachable  -> retried twice; then keys on the SAME host are skipped (no internet = every Groq key fails),
                  keys on other hosts (a local Ollama, another service) are still tried.
- ModelLooped  -> (since 2026-11-28) the model repeated itself until its server cut it off (a small local model):
                  not retried - the same request loops again -, the key does not rest (another page may work), next key.
- anything else (bad request, unparseable reply) propagates at once - rotating would only hide the real cause.

When no key could do it, base.NoKeyCouldTranslate carries summarize()'s line plus a `kind` the editor words in the
user's language (server_busy: "the provider's server for <model> is overloaded - not your key, try later").
Inside a tracked page run (services/run_progress) the call runs in a helper thread so the user can stop waiting
(run_progress.cancel -> base.TranslationCancelled); the abandoned request finishes on its own, its answer is dropped.

Saving the Settings page rebuilds the pool (services/providers/__init__.get_provider compares a signature), which also
clears every cool-down - a key fixed by the user is used again at once.

pin = "provider/label": only that key is used (the A/B counterfactual of translation_service must go through the
SAME key and model as the shown translation). A pinned key that is cooling down is not even called - the experiment
call is skipped (logged as failed) instead of waiting a minute.
"""

import json
import threading
import time

from pydantic import BaseModel

from services import run_progress
from . import key_usage
from .base import (TranslationProvider, RateLimited, KeyRejected, OutOfCredits, NO_CREDITS, Unreachable, Transient,
                   ModelLooped, NoKeyCouldTranslate, TranslationCancelled, take_served_model, take_call_settings, note_served_model,
                   note_call_settings, same_model)

RETRIES = 2
BACKOFF_SECONDS = 3
SLOW_FAIL_SECONDS = 30.0         # a Transient that took longer than this is not retried on the same key
CANCEL_POLL_SECONDS = 0.25
CANCELLED_MESSAGE = "Translation stopped by the user."
RATE_LIMIT_COOLDOWN = 65.0
REJECTED_COOLDOWN = 600.0
DAILY_COOLDOWN = 3600.0          # a spent DAILY quota: try the key again in an hour, not every minute


def _model_key(entry: dict) -> tuple[str, str]:
    """(provider, model) of a key - keys sharing it share a server that is slow for that model."""
    return (entry.get("provider") or "", (entry.get("model") or "").strip().lower())


def scrub(message: str, entry: dict) -> str:
    """Never let a key reach a message (some servers echo request details)."""
    key = (entry.get("api_key") or "").strip()
    return message.replace(key, key[:4] + "..." + key[-3:]) if len(key) >= 8 else message


def _scrubbed(e: Exception, entry: dict) -> Exception:
    """The same error with the key scrubbed from its text - and its fields kept (RateLimited.retry_after / daily)."""
    copy = type(e)(scrub(str(e), entry))
    copy.__dict__.update(e.__dict__)
    return copy


def rate_limit_cooldown(e: RateLimited) -> float:
    """How long a rate-limited key rests: a day's quota an hour, else what the server asked (+1 s), else 65 s."""
    if getattr(e, "daily", False):
        return DAILY_COOLDOWN
    retry = getattr(e, "retry_after", None)
    return min(max(retry + 1.0, 5.0), 120.0) if retry else RATE_LIMIT_COOLDOWN


_KIND = {RateLimited: "limit / quota reached", KeyRejected: "rejected", OutOfCredits: NO_CREDITS.lower() + " (402)",
         Unreachable: "server unreachable", Transient: "server error", ModelLooped: "the model got stuck repeating itself"}


def busy_reason(e: Exception) -> str:
    """What a Transient said, in a few words for the message: "503 high demand" / "no answer in time" / "server error"."""
    text = str(e).lower()
    if "high demand" in text or "overloaded" in text or "503" in text or "unavailable" in text:
        return "503 overloaded / high demand"
    if getattr(e, "slow", False):
        return "no answer in time"
    return "server error"


def failure_kind(failures: list[tuple[str, Exception]]) -> str:
    """One word for NoKeyCouldTranslate.kind (the editor's own message) - same cases as summarize()."""
    kinds = {type(e) for _, e in failures}
    if not failures:
        return "mixed"
    if kinds == {RateLimited}:
        return "daily_quota" if all(getattr(e, "daily", False) for _, e in failures) else "rate_limited"
    for cls, word in ((Unreachable, "unreachable"), (OutOfCredits, "no_credits"), (Transient, "server_busy"),
                      (KeyRejected, "rejected"), (ModelLooped, "model_loop")):
        if kinds == {cls}:
            return word
    return "mixed"


def summarize(failures: list[tuple[str, Exception]]) -> str:
    """
    One readable line for the user when no key could translate. The raw provider replies (Gemini's 429 is a JSON blob
    of ~400 characters per key, repeated for every key) went straight into the editor / Memory page; they now go to the
    backend log only, the message says what happened per key and what to do.
    """
    if not failures:
        return "No key could translate."
    kinds = {type(e) for _, e in failures}
    labels = ", ".join(label for label, _ in failures)
    if kinds == {Transient}:
        # the provider's servers, not the user's keys (Gemini 3.8 Flash, 22.11.2026: 503 "high demand" for hours)
        tried = ", ".join(f"{label} ({getattr(e, 'model', '') or '?'}: {busy_reason(e)})" for label, e in failures)
        return (f"The translation server is overloaded or failing right now - {tried}. This is the provider's problem, "
                f"not your key: try again in a few minutes, or switch on a key with another model in "
                f"Settings > Translation & API keys.")
    if kinds == {RateLimited} and all(getattr(e, "daily", False) for _, e in failures):
        return (f"The daily quota of every translation key is used up ({labels}). Free Gemini quotas come back at "
                f"midnight Pacific time (09:00 in Poland in winter, 10:00 in summer) - or add / switch on another key "
                f"in Settings > Translation & API keys.")
    if kinds == {RateLimited}:
        return (f"Every translation key is at its rate limit or quota ({labels}). A per-minute limit clears in about a "
                f"minute; a daily quota (free Gemini keys) only tomorrow - or add / switch on another key in "
                f"Settings > Translation & API keys.")
    if kinds == {Unreachable}:
        return f"No translation server could be reached ({labels}) - check the internet connection (or the local server)."
    if kinds == {OutOfCredits}:
        return (f"{NO_CREDITS} on any translation key ({labels}): 402 Payment Required - the prepaid balance is used up. "
                f"Add credits on the provider's billing page, or switch on another key in Settings > Translation & API keys.")
    if kinds == {ModelLooped}:
        models = ", ".join(dict.fromkeys(getattr(e, "model", "") or "?" for _, e in failures))
        return (f"The model ({models}) got stuck repeating itself on this page and its server cut the answer off "
                f"({labels}). Trying again usually ends the same way - a bigger model or a cloud key helps (a key "
                f"switched on below this one in Settings > Translation & API keys takes over by itself).")
    parts = []
    for label, e in failures:
        kind = _KIND.get(type(e), "failed")
        detail = str(e).split("{", 1)[0].strip().rstrip(".:")     # no raw JSON body
        parts.append(f"{label}: {kind}" + (f" ({detail[:120]})" if kind in ("rejected", "failed") and detail else ""))
    return "No key could translate - " + "; ".join(parts) + "."


class KeyPool(TranslationProvider):
    def __init__(self, entries: list[dict], clients: dict, host_of, temperature: float, max_tokens: int):
        """
        :param entries: usable keys in order of use - {"id", "provider", "label", "api_key", "model", "base_url"}.
        :param clients: provider name -> module with call(entry, system_prompt, user_message, schema, temp, max_tokens).
        :param host_of: entry -> host name (keys sharing a host share a network failure).
        """
        super().__init__()
        if not entries:
            # kind "no_keys" (since 23.11.2026, before a plain ValueError = HTTP 500): the editor says where to add one
            raise NoKeyCouldTranslate("No translation key is switched on - add or switch one on in Settings > "
                                      "Translation & API keys.", kind="no_keys", keys=[], models=[])
        self._entries = entries
        self._clients = clients
        self._host_of = host_of
        self._temperature = temperature
        self._max_tokens = max_tokens

    @property
    def temperature(self) -> float:
        """Sampling temperature of every call of this pool - logged per bubble (TranslationLog.injection_json)."""
        return self._temperature

    def request_json(self, system_prompt: str, payload, schema: type[BaseModel], pin: str | None = None) -> BaseModel:
        user_message = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)

        if pin is not None:
            candidates = [e for e in self._entries if e["id"] == pin]
            if not candidates:
                raise RuntimeError(f"Key '{pin}' is no longer in the pool.")
            if self._is_cooling(pin):
                raise RuntimeError(f"Key '{pin}' is cooling down after a rate limit - pinned call skipped.")
        else:
            candidates = [e for e in self._entries if not self._is_cooling(e["id"])]
            if not candidates:
                wait = self._seconds_until_any_key()
                raise NoKeyCouldTranslate(f"No translation key available - every key is rate-limited or was rejected "
                                          f"(retry in ~{wait}s), or none is set.", kind="resting",
                                          keys=[e["label"] for e in self._entries],
                                          models=sorted({e.get("model") or "" for e in self._entries} - {""}),
                                          retry_in=wait)

        errors: list[tuple[str, Exception]] = []
        dead_hosts: set[str] = set()
        slow_models: set[tuple[str, str]] = set()      # (provider, model) a key just waited for in vain (module docstring)
        skipped: list[str] = []
        for entry in candidates:
            host = self._host_of(entry)
            if host and host in dead_hosts:
                continue
            if _model_key(entry) in slow_models:
                skipped.append(entry["label"])
                print(f"[KEYS] '{entry['id']}' not tried: another key with {entry.get('model')} just waited for a slow "
                      f"server error")
                continue
            client = self._clients[entry["provider"]]
            name = entry.get("label") or entry["provider"]
            model = entry.get("model") or entry["provider"]
            for attempt in range(RETRIES + 1):
                if run_progress.cancelled():
                    raise TranslationCancelled(CANCELLED_MESSAGE)
                take_served_model()                    # clear what an earlier call in this thread left
                take_call_settings()
                # the editor's progress panel while a page runs (services/run_progress.py; no-op otherwise)
                after = ", ".join(label for label, _ in errors)
                # limit = the most this client waits for one answer (Gemini: 120 s) - the editor shows "0:43 of 2:00"
                run_progress.note(f"waiting for the answer - key \"{name}\", {model}"
                                  + (f" (after {after} could not)" if errors else ""),
                                  code="key_wait_after" if errors else "key_wait", key=name, model=model, after=after,
                                  limit=getattr(client, "REQUEST_TIMEOUT_SECONDS", None))
                started = time.monotonic()
                try:
                    result = self._call(client, entry, system_prompt, user_message, schema)
                except RateLimited as e:
                    key_usage.record_limit(entry, e.daily, getattr(e, "limit", None), getattr(e, "metric", None))
                    rest = rate_limit_cooldown(e)
                    print(f"[KEYS] '{entry['id']}' rate-limited, rests {rest:.0f}s - next key ({scrub(str(e), entry)[:300]})")
                    self._cool_down(entry["id"], rest)
                    errors.append((entry["label"], _scrubbed(e, entry)))
                    break
                except KeyRejected as e:
                    print(f"[KEYS] '{entry['id']}' rejected: {scrub(str(e), entry)} - next key")
                    self._cool_down(entry["id"], REJECTED_COOLDOWN)
                    errors.append((entry["label"], _scrubbed(e, entry)))
                    break
                except ModelLooped as e:
                    # the same request loops again - no retry, no rest (another page may work); next key
                    took = time.monotonic() - started
                    print(f"[KEYS] '{entry['id']}' model looped after {took:.0f}s (not retried): {scrub(str(e), entry)[:300]}")
                    looped = _scrubbed(e, entry)
                    looped.model = entry.get("model") or ""
                    errors.append((entry["label"], looped))
                    break
                except (Unreachable, Transient) as e:
                    took = time.monotonic() - started
                    slow = isinstance(e, Transient) and (getattr(e, "slow", False) or took >= SLOW_FAIL_SECONDS)
                    busy = isinstance(e, Transient) and busy_reason(e).startswith("503")
                    if attempt < RETRIES and not slow:
                        wait = BACKOFF_SECONDS * (attempt + 1)
                        print(f"[KEYS] '{entry['id']}' {type(e).__name__} after {took:.0f}s - retry {attempt + 1}/{RETRIES} in {wait}s")
                        run_progress.note(f"key \"{name}\" ({model}): " + ("server overloaded (503)" if busy else "no answer")
                                          + f" - trying again in {wait} s",
                                          code="key_busy_retry" if busy else "key_retry", key=name, model=model, s=wait)
                        self._sleep(wait)
                        continue
                    if isinstance(e, Unreachable) and host:
                        dead_hosts.add(host)
                    if slow and _model_key(entry)[1]:
                        slow_models.add(_model_key(entry))
                    print(f"[KEYS] '{entry['id']}' {type(e).__name__} after {took:.0f}s"
                          + (" (slow - not retried)" if slow and attempt < RETRIES else "")
                          + f": {scrub(str(e), entry)[:300]}")
                    failed = _scrubbed(e, entry)
                    failed.model = entry.get("model") or ""
                    errors.append((entry["label"], failed))
                    break
                key_usage.record_success(entry)        # Settings: requests today / what is left (estimate)
                self.current_key_label = entry["label"]
                self.current_model = entry["model"]
                self.current_key_id = entry["id"]
                self.current_served_model = take_served_model()
                self.current_call_settings = take_call_settings()   # Gemini thinking / ignored temperature
                if not same_model(entry["model"], self.current_served_model):
                    from utils.log_once import print_once
                    print_once(f"[KEYS] '{entry['id']}' asked for {entry['model']} but {self.current_served_model} "
                               f"answered (the provider routes this id to another model)")
                return result

        model_of = {e["label"]: e.get("model") or "" for e in candidates}
        models = [m for m in dict.fromkeys(model_of.get(label, "") for label, _ in errors) if m]
        message = summarize(errors)
        if skipped:
            message += (f" Not tried: {', '.join(skipped)} - the same model, and its server was just too slow for "
                        f"another key.")
        raise NoKeyCouldTranslate(message, kind=failure_kind(errors), keys=[label for label, _ in errors],
                                  models=models, skipped=skipped)

    def _sleep(self, seconds: float) -> None:
        """time.sleep that ends early (TranslationCancelled) when the user stops the run."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if run_progress.cancelled():
                raise TranslationCancelled(CANCELLED_MESSAGE)
            time.sleep(min(CANCEL_POLL_SECONDS, max(0.0, end - time.monotonic())))

    def _call(self, client, entry: dict, system_prompt: str, user_message: str, schema: type[BaseModel]):
        """
        client.call - inside a tracked page run in a helper thread, so "Skip translation" does not wait for a server
        that answers only after minutes. The served model / call settings the client notes in ITS thread are carried
        over to this one (the pool reads them right after). Outside a run (A/B pin, replay script, tests): directly.
        """
        if not run_progress.tracked():
            return client.call(entry, system_prompt, user_message, schema, self._temperature, self._max_tokens)
        box: dict = {}

        def work():
            try:
                box["result"] = client.call(entry, system_prompt, user_message, schema, self._temperature, self._max_tokens)
                box["served"], box["settings"] = take_served_model(), take_call_settings()
            except BaseException as e:                  # noqa: BLE001 - handed to the waiting thread as it is
                box["error"] = e

        worker = threading.Thread(target=work, name="okt-key-call", daemon=True)
        worker.start()
        while worker.is_alive():
            worker.join(CANCEL_POLL_SECONDS)
            if worker.is_alive() and run_progress.cancelled():
                print(f"[KEYS] '{entry['id']}' - the user stopped waiting; the request's answer will be dropped")
                raise TranslationCancelled(CANCELLED_MESSAGE)
        if "error" in box:
            raise box["error"]
        note_served_model(box.get("served"))
        note_call_settings(box.get("settings") or {})
        return box["result"]
