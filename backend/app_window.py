
# backend/app_window.py

"""
The app's own window: the frontend in a desktop window (pywebview -> Microsoft Edge WebView2) instead of a browser tab.

Why WebView2 and not Electron: it is the Edge engine Windows already has (Windows 11; Windows 10 gets it with Edge
updates), so the package grows by a few MB instead of carrying its own ~150 MB Chromium. The pages stay the static
frontend served by the backend at /app/ - in this window, in a browser (launcher.py --browser) or from Live Server.

A window is not a browser tab; the differences are handled here, in one place, so the frontend does not need to know
where it runs:
  - links to other sites (Google Translate, key pages, fonts, GitHub) open in the system browser: inside the window
    they would replace the app, with no address bar and no back button. A target=_blank link / window.open is a
    new-window request, a plain link a navigation - both are caught (`_patch_edge`);
  - the app's own pages opened "in a new tab" (a Memory entry, Find & replace, View export) open in a second app window,
    which closes together with the main one;
  - downloads (the JSON exports of History, Memory, Glossary, shortcuts) ask where to save;
  - the browser keys and the right-click menu stay on (F5, Ctrl+F, Ctrl+wheel zoom, copy / paste, spell check of the
    translation fields) - pywebview turns them off outside its debug mode;
  - the window keeps its own browser profile (localStorage = shortcuts, appearance, editor preferences) in
    %LOCALAPPDATA%\\OpenKeyTranslate\\WebView2 - separate from every browser's, as a second browser would be (Settings >
    Backup carries the preferences over);
  - pywebview / pythonnet / the WebView2 runtime missing, or WebView2 not starting: launcher.py falls back to the
    browser and says why (`unavailable_reason`, run() -> "failed");
  - the title bar (drawn by Windows, not by the page) follows the app's light / dark theme, not only Windows' own
    setting: pywebview colours it by the Windows setting alone, so a dark app on a light Windows had a white bar over
    it. js/theme.js reports the scheme and the colours of the pages (window.pywebview.api.title_bar) on every change;
    the last report is kept in the window profile for the next start (no wrong-coloured bar before the page loads).
    Windows 10 can only switch the bar dark / light; Windows 11 also takes the exact colours (`_title_bar`).
Windows only: pywebview has other engines elsewhere, but the patches below are written for WebView2.
"""

import ctypes
import html
import json
import os
import re
import sys
import threading
import webbrowser

TITLE = "OpenKeyTranslate"
LOAD_TIMEOUT = 60               # seconds for WebView2 to show the start page before the browser is used instead
WEBVIEW2_URL = "https://developer.microsoft.com/microsoft-edge/webview2/"

_origin = ""                    # http://127.0.0.1:<port> of the backend the windows show (set by run())
_state = {"master": None}


def data_dir() -> str:
    """The window's browser profile (localStorage, cache). Same path as core.config.WEBVIEW_DATA_DIR - not imported
    from there: importing core.config loads the settings, and the window starts before the backend."""
    base = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
    return os.path.join(base, "OpenKeyTranslate", "WebView2")


def unavailable_reason() -> str | None:
    """None = the window can open here; else why not (shown before falling back to the browser)."""
    if sys.platform != "win32":
        return "the app window is made for Windows - use the browser"
    try:
        import webview  # noqa: F401
    except Exception as e:
        return f"pywebview is not installed ({type(e).__name__}: {e}) - pip install pywebview"
    try:
        from webview.platforms import winforms
    except Exception as e:
        return f"the window library could not start ({type(e).__name__}: {e})"
    if not getattr(winforms, "is_chromium", False):
        # pywebview would fall back to Internet Explorer, which cannot run the app's pages (ES modules)
        return f"the Microsoft Edge WebView2 Runtime is not installed - free download: {WEBVIEW2_URL}"
    return None


def _app_windows() -> list[int]:
    """Visible top-level app windows: the title AND a WinForms window class - an Explorer window showing a folder
    named OpenKeyTranslate has the same title."""
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _):
        title = ctypes.create_unicode_buffer(64)
        user32.GetWindowTextW(hwnd, title, 64)
        if title.value == TITLE and user32.IsWindowVisible(hwnd):
            cls = ctypes.create_unicode_buffer(128)
            user32.GetClassNameW(hwnd, cls, 128)
            if cls.value.startswith("WindowsForms10."):
                found.append(hwnd)
        return True
    user32.EnumWindows(visit, 0)
    return found


def focus_running() -> bool:
    """A second start: bring the open app window to the front. False = no app window is open (e.g. the backend runs
    from the source or in browser mode) - the caller opens a window of its own on that backend."""
    if sys.platform != "win32":
        return False
    windows = _app_windows()
    if not windows:
        return False
    user32 = ctypes.windll.user32
    if user32.IsIconic(windows[0]):
        user32.ShowWindow(windows[0], 9)        # SW_RESTORE
    user32.SetForegroundWindow(windows[0])
    return True


def _console_is_ours(pids: list[int]) -> bool:
    """Only this process on the console - or this process and the python.exe of a venv, which is a small launcher
    that starts the real interpreter as its child (`python launcher.py` double-clicked from the source)."""
    others = [p for p in pids if p != os.getpid()]
    if not others:
        return True
    if others != [os.getppid()]:
        return False
    try:
        import psutil
        return psutil.Process(others[0]).name().lower() in ("python.exe", "pythonw.exe", "py.exe")
    except Exception:
        return False


def hide_own_console() -> int:
    """
    Hide the black console window when it belongs to the app alone (the exe started with a double-click) - never a
    terminal someone typed the command in (the shell shares it). Hidden, not freed: the log still has a valid output
    and programs started by the app inherit the hidden console instead of flashing their own.
    -> the console's handle (show_console() puts it back if the window fails), 0 = left as it was.
    """
    if sys.platform != "win32":
        return 0
    kernel32 = ctypes.windll.kernel32
    hwnd = kernel32.GetConsoleWindow()
    if not hwnd:
        return 0
    buf = (ctypes.c_ulong * 8)()
    count = kernel32.GetConsoleProcessList(buf, 8)
    if not 0 < count <= 8 or not _console_is_ours(list(buf[:count])):
        return 0
    ctypes.windll.user32.ShowWindow(hwnd, 0)    # SW_HIDE
    return hwnd


def show_console(hwnd: int) -> None:
    if hwnd:
        ctypes.windll.user32.ShowWindow(hwnd, 5)    # SW_SHOW


def _route(uri: str) -> str:
    """"app" = one of the app's own pages / files, "external" = another site (system browser), "ignore" = the rest
    (about:blank, the start page)."""
    if _origin and (uri == _origin or uri.startswith((_origin + "/", "blob:" + _origin))):
        return "app"
    if uri.lower().startswith(("http://", "https://", "mailto:")):
        return "external"
    return "ignore"


def _open_app_window(url: str) -> None:
    """A second window for an app page opened "in a new tab" (from a worker thread: pywebview creates windows that
    way once the GUI runs)."""
    import webview

    def create():
        webview.create_window(TITLE, url, width=1280, height=860, min_size=(700, 500), text_select=True,
                              zoomable=True, background_color=_background(), js_api=_PAGE_API)
    threading.Thread(target=create, daemon=True).start()


# ------------------------------------------------------------------ title bar colours (module doc)

_TITLE_FILE = "okt_title_bar.json"      # in data_dir(): the last scheme the pages reported
_title = {"dark": None, "caption": None, "text": None}  # dark None = follow Windows; colours = COLORREF 0x00BBGGRR
_title_windows: set[int] = set()        # HWNDs of the app windows
_title_lock = threading.Lock()


def _colorref(css) -> int | None:
    """'rgb(r, g, b)' / 'rgba(...)' / '#rrggbb' (what getComputedStyle gives) -> COLORREF; anything else -> None."""
    s = str(css or "").strip().lower()
    m = re.fullmatch(r"rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*[\d.]+%?)?\s*\)", s)
    if m:
        r, g, b = (min(255, int(v)) for v in m.groups())
    elif re.fullmatch(r"#[0-9a-f]{6}", s):
        r, g, b = int(s[1:3], 16), int(s[3:5], 16), int(s[5:7], 16)
    else:
        return None
    return r | (g << 8) | (b << 16)


def _load_title() -> None:
    try:
        with open(os.path.join(data_dir(), _TITLE_FILE), encoding="utf-8") as f:
            saved = json.load(f)
        _title.update(dark=bool(saved["dark"]), caption=saved.get("caption"), text=saved.get("text"))
    except Exception:
        pass                            # first start / unreadable: Windows' setting until a page reports


def _save_title() -> None:
    try:
        os.makedirs(data_dir(), exist_ok=True)
        with open(os.path.join(data_dir(), _TITLE_FILE), "w", encoding="utf-8") as f:
            json.dump(_title, f)
    except OSError:
        pass


def _is_dark() -> bool:
    return _title["dark"] if _title["dark"] is not None else _dark_system()


def _title_bar(hwnd: int, repaint: bool) -> None:
    """Colour one window's title bar from _title. DWMWA_USE_IMMERSIVE_DARK_MODE = 20 (19 before Windows 10 20H1);
    DWMWA_CAPTION_COLOR / TEXT_COLOR = 35 / 36 exist from Windows 11 only - on 10 they fail without harm."""
    from ctypes import wintypes
    dwm = ctypes.windll.dwmapi.DwmSetWindowAttribute
    dwm.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
    dark = ctypes.c_int(int(_is_dark()))
    if dwm(hwnd, 20, ctypes.byref(dark), 4) != 0:
        dwm(hwnd, 19, ctypes.byref(dark), 4)
    for attr, colour in ((35, _title["caption"]), (36, _title["text"])):
        value = ctypes.c_uint(0xFFFFFFFF if colour is None else colour)      # DWMWA_COLOR_DEFAULT
        dwm(hwnd, attr, ctypes.byref(value), 4)
    if repaint:
        # Windows 10 repaints the bar only when the frame changes or the window is (de)activated: do both, ending in
        # the state the window really is in
        user32 = ctypes.windll.user32
        user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020)
        active = user32.GetForegroundWindow() == hwnd
        user32.PostMessageW(hwnd, 0x0086, int(not active), 0)            # WM_NCACTIVATE
        user32.PostMessageW(hwnd, 0x0086, int(active), 0)


def _patch_title_bar() -> None:
    """pywebview colours the bar of each new window (and again on every Windows preference change) by the Windows
    setting: its BrowserForm.update_title_bar_theme uses _title instead, so the app's theme wins."""
    from webview.platforms import winforms
    form = winforms.BrowserView.BrowserForm
    if getattr(form, "_okt_title_bar", False):
        return

    def update_title_bar_theme(self):
        hwnd = self.Handle.ToInt32()
        with _title_lock:
            _title_windows.add(hwnd)
        _title_bar(hwnd, repaint=False)
    form.update_title_bar_theme = update_title_bar_theme
    form._okt_title_bar = True


class _PageApi:
    """window.pywebview.api of the app windows - called by js/theme.js only."""

    def title_bar(self, dark, caption=None, text=None):
        """The pages' scheme ("dark": bool) and colours (CSS rgb()): every app window's bar follows; kept for the next
        start. -> True when something changed."""
        new = {"dark": bool(dark), "caption": _colorref(caption), "text": _colorref(text)}
        with _title_lock:
            if new == _title:
                return False
            _title.update(new)
            windows = [h for h in _title_windows if ctypes.windll.user32.IsWindow(h)]
            _title_windows.intersection_update(windows)
        _save_title()
        for hwnd in windows:
            _title_bar(hwnd, repaint=True)
        return True


_PAGE_API = _PageApi()


def _patch_edge() -> None:
    """Links, keys and the context menu (module doc). Patched on the class, before any window exists: pywebview binds
    these handlers when a window's WebView2 is ready."""
    from webview.platforms import edgechromium as edge
    if getattr(edge.EdgeChrome, "_okt_patched", False):
        return
    original_ready = edge.EdgeChrome.on_webview_ready

    def on_navigation_starting(sender, args):
        uri = str(args.Uri)
        if _route(uri) == "external":
            args.Cancel = True
            webbrowser.open(uri)

    def on_webview_ready(self, sender, args):
        original_ready(self, sender, args)
        if not args.IsSuccess:
            return
        settings = sender.CoreWebView2.Settings
        settings.AreBrowserAcceleratorKeysEnabled = True
        settings.AreDefaultContextMenusEnabled = True
        sender.CoreWebView2.NavigationStarting += on_navigation_starting

    def on_new_window_request(self, sender, args):
        args.set_Handled(True)
        uri = str(args.get_Uri())
        where = _route(uri)
        if where == "app":
            _open_app_window(uri)
        elif where == "external":
            webbrowser.open(uri)

    edge.EdgeChrome.on_webview_ready = on_webview_ready
    edge.EdgeChrome.on_new_window_request = on_new_window_request
    edge.EdgeChrome._okt_patched = True


def _dark_system() -> bool:
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as k:
            return winreg.QueryValueEx(k, "AppsUseLightTheme")[0] == 0
    except Exception:
        return False


def _background() -> str:
    """The colour shown before a page paints (no white flash in a dark app / on a dark system)."""
    return "#1d1f23" if _is_dark() else "#f6f6f4"


_LIGHT_VARS = "--bg: #f6f6f4; --fg: #22252a; --muted: #6b7078; --err: #b3261e;"
_DARK_VARS = "--bg: #1d1f23; --fg: #e6e6e3; --muted: #9da2aa; --err: #f2b8b5;"


def _scheme_css() -> str:
    """Start / error page colours: the app's last scheme when known, else the system's."""
    if _title["dark"] is None:
        return (f":root {{ color-scheme: light dark; {_LIGHT_VARS} }}\n"
                f"@media (prefers-color-scheme: dark) {{ :root {{ {_DARK_VARS} }} }}")
    dark = _title["dark"]
    return f":root {{ color-scheme: {'dark' if dark else 'light'}; {_DARK_VARS if dark else _LIGHT_VARS} }}"


_PAGE = """<!doctype html><html><head><meta charset="utf-8"><title>OpenKeyTranslate</title><style>
{scheme}
html, body {{ height: 100%; margin: 0; }}
body {{ background: var(--bg); color: var(--fg); font: 15px/1.5 "Segoe UI", system-ui, sans-serif; display: grid;
       place-items: center; cursor: default; }}
main {{ max-width: 560px; padding: 24px; text-align: center; }}
h1 {{ font-size: 22px; font-weight: 600; margin: 0 0 8px; }}
p {{ margin: 6px 0; color: var(--muted); }}
pre {{ text-align: left; white-space: pre-wrap; color: var(--err); font: 13px/1.4 Consolas, monospace; }}
.dots::after {{ content: ""; animation: d 1.5s steps(4) infinite; }}
@keyframes d {{ 0% {{ content: ""; }} 25% {{ content: "."; }} 50% {{ content: ".."; }} 75% {{ content: "..."; }} }}
</style></head><body><main>{body}</main></body></html>"""


# The app icon (frontend/img/okt-logo.svg, same geometry) drawn inline: the start page is shown before the server that
# serves frontend/ answers. The letters are traced one after another and the three dots of a speech bubble blink.
_LOGO = (
    '<svg class="logo" viewBox="0 0 64 64" aria-hidden="true">'
    '<rect width="64" height="64" rx="14" fill="#1b1f2a"/>'
    '<path class="bubble" d="M25 8h14c10.5 0 19 7.6 19 17.5S49.5 43 39 43H27l-11 10 2.5-11.2C11 39.6 6 33.2 6 25.5 '
    '6 15.6 14.5 8 25 8z" fill="#fff"/>'
    '<g fill="none" stroke="#1b1f2a" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">'
    '<ellipse class="l l1" cx="17.5" cy="25.5" rx="5" ry="7" pathLength="1"/>'
    '<path class="l l2" d="M28 18.5v14M36 18.5l-7.2 7 7.2 7" pathLength="1"/>'
    '<path class="l l3" d="M40 18.5h11M45.5 18.5v14" pathLength="1"/></g></svg>')

_START_STYLE = (
    "<style>.logo{width:96px;height:96px;margin:0 auto 18px;display:block;border-radius:22px;"
    "box-shadow:0 10px 30px rgba(0,0,0,.25);animation:pop .5s cubic-bezier(.2,.9,.3,1.3) both}"
    ".logo .bubble{transform-origin:32px 30px;animation:breathe 2.4s ease-in-out .6s infinite}"
    ".logo .l{stroke-dasharray:1;stroke-dashoffset:1;animation:draw .7s ease-out forwards}"
    ".logo .l1{animation-delay:.35s}.logo .l2{animation-delay:.75s}.logo .l3{animation-delay:1.15s}"
    ".typing{display:inline-flex;gap:6px;margin:14px 0 4px}.typing i{width:8px;height:8px;border-radius:50%;"
    "background:var(--muted);animation:blink 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}"
    ".typing i:nth-child(3){animation-delay:.4s}"
    "@keyframes pop{from{opacity:0;transform:scale(.7)}to{opacity:1;transform:none}}"
    "@keyframes draw{to{stroke-dashoffset:0}}"
    "@keyframes breathe{0%,100%{transform:none}50%{transform:scale(1.04)}}"
    "@keyframes blink{0%,80%,100%{opacity:.25;transform:none}40%{opacity:1;transform:translateY(-3px)}}"
    "@media (prefers-reduced-motion:reduce){.logo,.logo .bubble,.typing i{animation:none}"
    ".logo .l{animation:none;stroke-dashoffset:0}}</style>")


def _start_page() -> str:
    return _PAGE.format(scheme=_scheme_css(), body=(
        _START_STYLE + _LOGO +
        '<h1>OpenKeyTranslate</h1>'
        '<div class="typing" aria-label="Starting"><i></i><i></i><i></i></div>'
        '<p>Starting - usually a few seconds. The OCR model keeps loading in the background after the window opens; '
        'the first start downloads it (internet needed once).</p><p id="t"></p>'
        '<script>const s = Date.now(); setInterval(() => { const n = Math.round((Date.now() - s) / 1000); '
        'if (n >= 10) document.getElementById("t").textContent = n + " s"; }, 1000);</script>'))


def _error_page(error: str) -> str:
    return _PAGE.format(scheme=_scheme_css(), body=(
        "<h1>OpenKeyTranslate could not start</h1>"
        f"<pre>{html.escape(error or 'unknown error')}</pre>"
        "<p>Details: the newest app.log / errors.log in %APPDATA%\\OpenKeyTranslate\\logs (and crash.log there).</p>"
        "<p>Close this window to quit. Starting OpenKeyTranslate.exe from a terminal shows the whole log.</p>"))


def run(target, origin: str, *, devtools: bool = False, icon: str | None = None, check=None) -> str:
    """
    Show the app window; blocks (on the main thread) until every app window is closed.
      target - the app's URL, or a function that waits for the backend: -> (url, None) or (None, error message);
               meanwhile the window shows a start page;
      origin - http://127.0.0.1:<port>: pages there stay in the app, any other http(s) goes to the system browser;
      check  - smoke test: called with the window once the app page loaded (in a worker thread), then the window
               closes; the window starts minimised.
    -> "closed" (the user closed it) or "failed" (WebView2 showed nothing within LOAD_TIMEOUT: use the browser).
    """
    global _origin
    import webview

    _origin = origin.rstrip("/")
    _patch_edge()
    _load_title()
    try:
        _patch_title_bar()
    except Exception as e:          # a pywebview without that method: the bar simply follows Windows, as before
        print(f"[WINDOW] title bar colours not patched: {type(e).__name__}: {e}")
    webview.settings["ALLOW_DOWNLOADS"] = True
    url = target if isinstance(target, str) else None
    window = webview.create_window(
        TITLE, url=url, html=None if url else _start_page(), width=1366, height=860, min_size=(900, 600),
        maximized=check is None, minimized=check is not None, text_select=True, zoomable=True,
        background_color=_background(), js_api=_PAGE_API)
    _state["master"] = window
    outcome = {"failed": False}

    def close_the_rest():
        for w in list(webview.windows):
            if w is not window:
                try:
                    w.destroy()
                except Exception:
                    pass
    window.events.closed += close_the_rest

    def drive():
        if not window.events.loaded.wait(LOAD_TIMEOUT):
            outcome["failed"] = True
            window.destroy()
            return
        if url is None:
            found, error = target()
            if found:
                window.load_url(found)
            else:
                window.load_html(_error_page(error))
                return
        if check is not None:
            try:
                window.events.loaded.wait(LOAD_TIMEOUT)
                check(window)
            finally:
                window.destroy()

    if sys.platform == "win32":
        try:        # the taskbar groups the window under the app, not under python.exe (running from the source)
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("OpenKeyTranslate.App")
        except Exception:
            pass
    os.makedirs(data_dir(), exist_ok=True)
    webview.start(drive, private_mode=False, storage_path=data_dir(), debug=devtools,
                  icon=icon if icon and os.path.isfile(icon) else None)
    return "failed" if outcome["failed"] else "closed"
