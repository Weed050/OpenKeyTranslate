# backend/core/launch_info.py

"""
How the app was started - written by launcher.py, read by the backend running in the same process.

Why: when the app window cannot open (no Microsoft Edge WebView2 Runtime, pywebview missing, or WebView2 showing
nothing within 60 s) launcher.py opens the browser instead and printed the reason only to the console - which the
user of the exe never reads (the app is now in a browser tab and looks fine). GET /system/health turns this into a
notice with a link to the free runtime (core/startup_checks.py), so the user learns why it is a browser tab and how
to get the window. Empty when the backend was started without the launcher (python main.py) or the window opened.
"""

WEBVIEW2_URL = "https://developer.microsoft.com/microsoft-edge/webview2/"

window_problem: dict | None = None
"""None, or {"code": "webview2_missing" | "window_library" | "window_failed", "reason": str} - set by launcher.py
right before it falls back to the browser."""


def note_window_problem(code: str, reason: str) -> None:
    global window_problem
    window_problem = {"code": code, "reason": reason}
