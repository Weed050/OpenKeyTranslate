
# backend/services/providers/gemini_provider.py

"""
Gemini client: ONE request with ONE key (rotation, retry and cool-down live in pool.py).

The library's exceptions are mapped to the shared classes of base.py:
- ClientError 429 / RESOURCE_EXHAUSTED          -> RateLimited
- ClientError 400 API_KEY_INVALID / 401 / 403   -> KeyRejected
- ClientError 404 (unknown model)               -> KeyRejected
- ClientError 402 (prepaid credits used up)     -> OutOfCredits (a KeyRejected)
- httpx.TimeoutException (no answer in time)    -> Transient(slow=True)
- httpx.TransportError / OSError (DNS, offline) -> Unreachable
- ServerError (5xx, overloaded)                 -> Transient
Any other client error propagates unchanged.

Timeout: the library waits for an answer without any limit by default. Gemini 3.8 Flash under "high demand"
(22.11.2026) answered 503 only after 1.5-4 minutes per request, so a page "hung" for many minutes. A request now gives
up after REQUEST_TIMEOUT_SECONDS (also sent to the server as X-Server-Timeout); a normal page takes 2-25 s.

Uses response_schema (a Pydantic model) instead of a hand-described JSON shape in the prompt. Unlike Groq's
"json_object" mode - which only guarantees *some* valid JSON comes back - response_schema constrains generation to
that exact structure, so response.parsed can be trusted directly.

Thinking: Gemini models "think" by default and those tokens count against max_output_tokens - a dense page could end
in a truncated, unparseable JSON (and every page waits longer). Two settings, because the two generations take
different fields (sending both in one request is a 400):
- Gemini 2.5: gemini_thinking_budget (tokens; 0 = off on Flash, Pro needs at least 128);
- Gemini 3 and later: gemini_thinking_level (minimal / low / medium / high, "" = model default). These have no "off";
  3.6 Flash thinks at MEDIUM unless told otherwise. Before 2026-11-21 only the budget existed, so 3.x ran on its default.
What a request set is logged per bubble (TranslationLog.injection_json "thinking_level" / "thinking_budget", see
thinking_for) through base.note_call_settings.

Temperature: Gemini 3.6 Flash, 3.5 Flash-Lite and every later release ignore temperature / top_p / top_k (Google:
"the API ignores these parameters and returns an error in future model generations"). For those ids it is not sent at
all, and the log says "temperature_ignored" - the "temperature" value of such a row had no effect on the output.
"""

import re

import httpx
from pydantic import BaseModel
from google import genai
from google.genai import types
from google.genai import errors as genai_errors

from core.config import get_setting
from .base import (RateLimited, KeyRejected, OutOfCredits, NO_CREDITS, Unreachable, Transient, note_served_model,
                   note_call_settings)

HOST = "generativelanguage.googleapis.com"
REQUEST_TIMEOUT_SECONDS = 120

THINKING_LEVELS = ("minimal", "low", "medium", "high")
"""Values of the gemini_thinking_level setting ("" = leave the model default)."""

_VERSION = re.compile(r"gemini-(\d+)(?:\.(\d+))?")


def model_version(model: str | None) -> tuple[int, int] | None:
    """(3, 6) for gemini-3.6-flash, (3, 0) for gemini-3-pro-preview; None = not a versioned Gemini id (aliases such as
    gemini-flash-latest, Gemma models) - those keep the model's own defaults."""
    m = _VERSION.search((model or "").lower())
    return (int(m.group(1)), int(m.group(2) or 0)) if m else None


def ignores_sampling(model: str | None) -> bool:
    """Gemini 3.6 Flash, 3.5 Flash-Lite and every later release: temperature / top_p / top_k are ignored (a later
    generation answers 400)."""
    v = model_version(model)
    return v is not None and (v >= (3, 6) or (v == (3, 5) and "lite" in model.lower()))


def thinking_for(model: str) -> dict:
    """
    What a request to this model sets for thinking: {"thinking_budget": n} (Gemini 2.5), {"thinking_level": "low"}
    (Gemini 3 and later), {} = nothing, the model's default. The same dict is logged.

    MINIMAL is not offered by the Pro models, Gemini 3.8 Flash and Gemini 4 - there it becomes LOW, the least they
    take (like the 128-token floor of 2.5 Pro), so the setting does not turn every request into a 400.
    """
    v = model_version(model)
    low = (model or "").lower()
    if "2.5" in low:
        budget = get_setting("gemini_thinking_budget", 0)
        if budget is None or budget < 0:
            return {}
        if "pro" in low and budget < 128:
            budget = 128                 # 2.5 Pro cannot switch thinking off
        return {"thinking_budget": int(budget)}
    if v is None or v < (3, 0):
        return {}
    level = str(get_setting("gemini_thinking_level", "minimal") or "").strip().lower()
    if level not in THINKING_LEVELS:
        return {}
    if level == "minimal" and ("pro" in low or v >= (4, 0) or (v >= (3, 8) and "lite" not in low)):
        level = "low"
    return {"thinking_level": level}


def _thinking_config(thinking: dict):
    """The library object for thinking_for's dict; None = leave the model default."""
    if "thinking_budget" in thinking:
        return types.ThinkingConfig(thinking_budget=thinking["thinking_budget"])
    if "thinking_level" in thinking:
        return types.ThinkingConfig(thinking_level=types.ThinkingLevel(thinking["thinking_level"].upper()))
    return None


_RETRY_DELAY = re.compile(r"retryDelay['\"]?\s*:\s*['\"](\d+(?:\.\d+)?)s|retry in (\d+(?:\.\d+)?)\s*s", re.I)
_QUOTA_METRIC = re.compile(r"Quota exceeded for metric:\s*([^,\\\n]+),\s*limit:\s*(\d+)")


def rate_limit_from(text: str) -> RateLimited:
    """
    A 429 body -> RateLimited with what the server says: the wait (RetryInfo retryDelay / "Please retry in 46.6s") and
    whether a PER-DAY quota is spent (quotaId ...PerDay...). Before, every 429 cooled the key 65 s - with a daily quota
    spent that meant a minute of waiting and a new 429, again and again (the replay script waited 6 x 65 s per request).
    The raw JSON (~400 characters per key) is no longer part of the message, only the metric and its limit.
    """
    daily = "PerDay" in text
    m = _RETRY_DELAY.search(text)
    retry = float(m.group(1) or m.group(2)) if m else None
    q = _QUOTA_METRIC.search(text)
    metric = f", {q.group(1).rsplit('/', 1)[-1]} limit {q.group(2)}" if q else ""
    kind = "daily quota used up" if daily else "per-minute limit" + (f", retry in {retry:.0f}s" if retry else "")
    return RateLimited(f"Rate limit or quota reached (429 RESOURCE_EXHAUSTED: {kind}{metric})", retry_after=retry, daily=daily,
                       limit=int(q.group(2)) if q else None, metric=q.group(1).rsplit("/", 1)[-1].strip() if q else None)


def _classify(e: genai_errors.ClientError, model: str) -> Exception:
    code = getattr(e, "code", None)
    text = str(e)
    if code == 429:
        return rate_limit_from(text)
    if code == 402:
        # Prepay billing: balance 0 (or negative after the ~10 min billing delay) -> 402 until credits are added
        return OutOfCredits(f"{NO_CREDITS} (402 Payment Required) - the prepaid Gemini credits of this key's billing "
                            f"account are used up; every key of that account stops at once. Add credits in AI Studio "
                            f"> Billing, or switch the key off.")
    if code in (401, 403) or "API_KEY_INVALID" in text or "API key not valid" in text:
        # no address here: the link sent people under an age limit to Google's age-requirement page (tester 04.12.2026)
        return KeyRejected("Key rejected - wrong or revoked key. Copy it again in Google AI Studio (Get API key).")
    if code == 404 and "no longer available" in f"{text} {getattr(e, 'message', '') or ''}":
        # Google keeps older models (2.5 since 2026) only for projects that used them before - a key made in a new
        # Google account / project gets 404 "...is no longer available to new users", while ListModels still lists it.
        return KeyRejected(f"Model '{model}' is not available to new Google projects (404) - only keys that used it "
                           f"before still can. Type a newer Gemini model for this key (Models may still list the old "
                           f"one; current ones: aistudio.google.com/docs/deprecations).")
    if code == 404:
        return KeyRejected(f"Model '{model}' not found (404) - pick one from Models.")
    if code == 400 and "thinking" in text.lower():
        # e.g. a level this model does not offer (gemini-3-pro-preview takes only low / high) - same for every request
        return KeyRejected(f"Model '{model}' does not accept the thinking setting (400) - change 'Gemini 3+ thinking "
                           f"level' in Settings > Translation & API keys. Server: {getattr(e, 'message', '') or text[:200]}")
    return e


def call(entry: dict, system_prompt: str, user_message: str, schema: type[BaseModel], temperature: float,
         max_tokens: int) -> BaseModel:
    """One request with entry["api_key"] / entry["model"]. Raises base.KeyCallError subclasses (see module doc)."""
    model = entry["model"]
    client = genai.Client(api_key=entry["api_key"],
                          http_options=types.HttpOptions(timeout=REQUEST_TIMEOUT_SECONDS * 1000))
    config = dict(
        system_instruction=system_prompt,
        response_mime_type="application/json",
        response_schema=schema,
        max_output_tokens=max_tokens,
    )
    if not ignores_sampling(model):
        config["temperature"] = temperature
    thinking = thinking_for(model)
    thinking_config = _thinking_config(thinking)
    if thinking_config is not None:
        config["thinking_config"] = thinking_config
    try:
        response = client.models.generate_content(
            model=model,
            contents=user_message,
            config=types.GenerateContentConfig(**config),
        )
    except genai_errors.ClientError as e:
        raise _classify(e, model) from e
    except genai_errors.ServerError as e:
        raise Transient(f"Gemini server error: {str(e)[:300]}") from e
    except httpx.TimeoutException as e:
        # connected (or connecting) but no answer within the limit: an overloaded model, not a missing internet
        raise Transient(f"Gemini did not answer within {REQUEST_TIMEOUT_SECONDS} s ({model} overloaded?)",
                        slow=True) from e
    except (httpx.TransportError, OSError) as e:
        # DNS failure ("[Errno 11001] getaddrinfo failed"), no internet, VPN/firewall
        raise Unreachable(f"Can't reach {HOST} ({type(e).__name__}: {e}) - internet / DNS / VPN / firewall?") from e
    # the model that really answered: after a shutdown Google routes the old id to a newer model without an error
    served = getattr(response, "model_version", None)
    note_served_model(served)
    # for the log: what thinking was asked for (thinking_level None = no level sent: a 2.5 budget or the model's
    # default), and whether the model that ANSWERED ignores temperature (a re-routed 2.5 id lands on a 3.5+ model)
    note_call_settings({"thinking_level": thinking.get("thinking_level"),
                        **({"thinking_budget": thinking["thinking_budget"]} if "thinking_budget" in thinking else {}),
                        **({"temperature_ignored": True} if ignores_sampling(served or model) else {})})
    parsed = response.parsed
    if parsed is None:
        finish = ""
        try:
            finish = f" finish_reason={response.candidates[0].finish_reason}"
        except (AttributeError, IndexError, TypeError):
            pass
        raise RuntimeError(f"Gemini returned no parseable structured output{finish}. Raw: {response.text!r}")
    return parsed


def list_models(entry: dict) -> list[str]:
    """Model ids this key can use for generateContent."""
    client = genai.Client(api_key=entry["api_key"])
    try:
        found = list(client.models.list())
    except genai_errors.ClientError as e:
        raise _classify(e, "") from e
    except (httpx.TransportError, OSError) as e:
        raise Unreachable(f"Can't reach {HOST} ({type(e).__name__}).") from e
    ids = []
    for m in found:
        actions = getattr(m, "supported_actions", None) or []
        if actions and "generateContent" not in actions:
            continue
        name = (getattr(m, "name", "") or "").removeprefix("models/")
        if name and not any(s in name for s in ("embedding", "imagen", "veo", "tts", "aqa")):
            ids.append(name)
    return sorted(ids)
