
# backend/core/startup_checks.py

"""
Startup + on-demand configuration checks.

Runs once in main.py's lifespan (results are printed to the app log) and again on demand via
GET /system/health, which the frontend uses to show a banner. Checks never crash the app - the
user must still be able to open Settings / Projects to fix things; they only report.

level: "error" = translation will not work, "warn" = works but suspicious, "info" = FYI.
The messages are English; the banner (frontend/js/nav.js healthText) says the common ones in the interface language
from their code and the extra fields (keys, hosts, reason, url) - a new field there = a new text in nav.js.
"""

import re
import socket
import threading
import time

from core.config import get_setting

_LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1", "0.0.0.0")


def _unresolved(hosts: list[str], timeout: float = 3.0) -> list[tuple[str, str]]:
    """
    [(host, why)] of the hosts that did not resolve within `timeout` seconds - looked up side by side, one limit for
    all of them.

    Before 15.12.2026 the check set socket.setdefaulttimeout(3) around getaddrinfo: that limit is PROCESS-wide (a model
    download or a translation opening a socket in another thread at that moment got it too), and getaddrinfo does not
    obey it at all - a computer with a network adapter but no answering DNS waited for the system's own timeout, and
    since GET /system/health was an async route, the whole server stood still meanwhile. Now each lookup runs in a
    daemon thread: one that hangs is left to finish on its own (and never holds up closing the app).
    """
    answers: dict[str, str] = {}

    def look_up(host: str) -> None:
        try:
            socket.getaddrinfo(host, 443)
            answers[host] = ""
        except OSError as e:
            answers[host] = str(e) or type(e).__name__

    threads = [threading.Thread(target=look_up, args=(h,), name="dns-check", daemon=True) for h in hosts]
    for th in threads:
        th.start()
    deadline = time.monotonic() + timeout
    for th in threads:
        th.join(max(0.0, deadline - time.monotonic()))
    return [(h, answers.get(h, f"no DNS answer in {timeout:g} s")) for h in hosts if answers.get(h) != ""]


def run_checks(check_network: bool = True) -> list[dict]:
    issues: list[dict] = []
    # LIVE values: /system/health is polled by the UI, so it must reflect the Settings page immediately.
    TRANSLATION_ON = get_setting("translation_on", True)
    MEMORY_SIMILARITY_THRESHOLD = get_setting("memory_similarity_threshold", 0.67)
    MEMORY_TOP_K = get_setting("memory_top_k", 3)
    OCR_IGNORE_PATTERNS = get_setting("ocr_ignore_patterns", []) or []

    def add(level: str, code: str, message: str, **fields):
        issues.append({"level": level, "code": code, "message": message, **fields})

    if not TRANSLATION_ON:
        add("info", "translation_off", "translation_on=false: pages are OCR'd but not translated.")
    else:
        # the key pool (services/providers): keys switched on, in order of use, possibly of several providers
        from services.providers import pool_entries, unusable_reason, host_of
        switched_on = pool_entries()
        usable = [e for e in switched_on if not unusable_reason(e)]
        if not usable:
            add("error", "no_api_key",
                "No usable translation key - translation will fail. Paste a key (or switch one on) in Settings > "
                "Translation & API keys (saved at once, no restart).")
        else:
            kinds = {}
            for e in usable:
                kinds[e["provider"]] = kinds.get(e["provider"], 0) + 1
            add("info", "keys_ok", f"{len(usable)} key(s) in the translation pool ("
                + ", ".join(f"{n} {p}" for p, n in kinds.items()) + ").")
        # saved, but encrypted for another Windows account / computer (core/secret_store.py): settings copied over,
        # Windows reinstalled, the password reset by an administrator - only pasting the key again helps
        unreadable = [e for e in switched_on if e.get("unreadable")]
        if unreadable:
            add("warn", "keys_unreadable", "Saved key(s) cannot be read on this Windows account (settings from another "
                "computer or user, or Windows reinstalled): " + ", ".join(f"{e['label']} ({e['provider']})" for e in unreadable)
                + " - paste them again in Settings > Translation & API keys.",
                keys=[f"{e['label']} ({e['provider']})" for e in unreadable])
        broken = [e for e in switched_on if unusable_reason(e) and not e.get("unreadable")]
        # a fresh install has one empty key row: with no usable key at all, "no_api_key" above says it already (the
        # tester's first start showed both, in a row) - a row with a key pasted is still reported
        if broken and (usable or any(e["api_key"] for e in broken)):
            add("warn", "empty_key_slot", "Switched on but not usable: "
                + ", ".join(f"{e['label']} ({e['provider']}: {unusable_reason(e)})" for e in broken)
                + " - fix, switch off or remove them in Settings > Translation & API keys.",
                keys=[f"{e['label']} ({e['provider']})" for e in broken])

        hosts = sorted({host_of(e) for e in usable} - {""} - set(_LOCAL_HOSTS))
        if check_network and hosts:
            failed = _unresolved(hosts)
            names = [h for h, _ in failed]
            if failed and len(failed) == len(hosts):
                add("error", "api_unreachable",
                    f"Can't resolve {', '.join(names)} ({failed[0][1]}). No internet / DNS / VPN? "
                    f"OCR still works; translation will fail until this is fixed.", hosts=names, all=True)
            elif failed:
                add("warn", "api_unreachable",
                    f"Can't resolve {', '.join(names)} - keys on that server are skipped, the others still work.",
                    hosts=names, all=False)

    from core.launch_info import window_problem, WEBVIEW2_URL
    if window_problem:
        # launcher.py fell back to the browser - say why here, the console that printed it is not read
        if window_problem["code"] == "webview2_missing":
            add("warn", "webview2_missing",
                "OpenKeyTranslate opened in the browser because the Microsoft Edge WebView2 Runtime is not installed "
                "(it gives the app its own window; Windows 11 has it, Windows 10 gets it with Edge). Everything works "
                f"in the browser too. To get the window: install the free runtime ({WEBVIEW2_URL}, \"Evergreen "
                "Bootstrapper\") and start the app again.", url=WEBVIEW2_URL)
        elif window_problem["code"] == "window_failed":
            add("warn", "webview2_failed",
                f"The app window did not start ({window_problem['reason']}), so the browser is used. Installing "
                f"the Microsoft Edge WebView2 Runtime again usually fixes it ({WEBVIEW2_URL}); start the app "
                "with --browser to skip the window.", url=WEBVIEW2_URL, reason=window_problem["reason"])
        else:
            add("info", "window_library", f"The app runs in the browser: {window_problem['reason']}.")

    from core.app_logging import LAST_CRASH
    if LAST_CRASH:
        add("warn", "native_crash",
            "The last run of the backend crashed inside a library (" + LAST_CRASH.splitlines()[0] + "). "
            "If it was the OCR: Settings > OCR engine (detection model, oneDNN) and backend/scripts/ocr_selftest.py. "
            "Details: logs/crash.log.")

    if not (0.0 <= MEMORY_SIMILARITY_THRESHOLD <= 1.0):
        add("warn", "bad_threshold", f"memory_similarity_threshold={MEMORY_SIMILARITY_THRESHOLD} is outside 0..1.")
    if MEMORY_TOP_K < 1:
        add("warn", "bad_top_k", "memory_top_k must be >= 1.")

    for pattern in OCR_IGNORE_PATTERNS:
        try:
            re.compile(pattern)
        except re.error as e:
            add("warn", "bad_ignore_pattern", f"ocr_ignore_patterns: invalid regex {pattern!r}: {e}")

    return issues


def log_startup_report() -> list[dict]:
    issues = run_checks()
    for i in issues:
        print(f"[STARTUP CHECK] {i['level'].upper():<5} {i['code']}: {i['message']}")
    if not any(i["level"] in ("error", "warn") for i in issues):
        print("[STARTUP CHECK] all good.")
    return issues