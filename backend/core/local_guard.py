
# backend/core/local_guard.py

"""
Who may talk to this server: this computer's own pages and programs - not web pages the user happens to have open.

Why (security review of 15.12.2026). The backend listens on 127.0.0.1 only, but any web page open in the user's
ordinary browser can still SEND requests to http://127.0.0.1:8000. CORS (main.py) only stops such a page from READING
the answers. Two holes were left:

  - DNS rebinding: a site whose name is switched to 127.0.0.1 after its page has loaded talks to this server "as
    itself" - for the browser that is the site's own origin, CORS does not apply, and every answer can be read:
    projects, translations, logs, or a backup exported WITH the API keys into the font folder and fetched back through
    GET /fonts/user/<file>/data. Such requests carry the site's name in the Host header, so only 127.0.0.1 and
    localhost are answered.
  - blind cross-site requests: a POST without a JSON body (only path / query parameters) needs no CORS preflight, so
    any page could fire e.g. POST /settings/reset-to-default (moves a custom data folder back to AppData) or
    POST /pages/{id}/retranslate?overwrite_edited=true without ever seeing the answer, and a GET could pop up the
    folder dialog. Browsers label such requests (Sec-Fetch-Site: cross-site, Origin: https://other.site): they are
    refused unless they come from a local page (Live Server on 127.0.0.1 / localhost:<port> - the same rule as CORS).
    Opening the app's pages from a link elsewhere (a top-level navigation to / or /app/...) still works; a link
    straight to an API address does not (no page of the app needs one).

Requests without these browser headers - launcher.py, uninstall.py, packaging/guide scripts, tests (urllib / httpx) -
are not affected. Newer Chromium browsers also ask the user before a public site may reach 127.0.0.1 at all; this
check does not rely on that (other browsers, older versions, a user who clicks "Allow").
"""

import json
import re

LOCAL_HOSTS = ("127.0.0.1", "localhost", "[::1]")
# the same origins main.py's CORS middleware lets read the answers
LOCAL_ORIGIN = re.compile(r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$")
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
BAD_HOST = "Unknown host - this server answers only http://127.0.0.1 and http://localhost."
CROSS_SITE = "Cross-site request refused - only the app's own pages may call this server."


def host_name(host_header: str) -> str:
    """'127.0.0.1:8000' -> '127.0.0.1', 'LOCALHOST' -> 'localhost', '[::1]:8000' -> '[::1]'; anything odd (a port that
    is not a number, '127.0.0.1:80@other') comes back whole - and is then no local name."""
    host = (host_header or "").strip().lower()
    if host.startswith("[") and "]" in host:
        name, rest = host[:host.find("]") + 1], host[host.find("]") + 1:]
        return name if rest == "" or (rest[:1] == ":" and rest[1:].isdigit()) else host
    name, colon, port = host.rpartition(":")
    return name if colon and port.isdigit() else host


def refusal(method: str, path: str, headers: dict) -> tuple[int, str] | None:
    """(status, message) when the request must be refused, None when it may pass. `headers`: lower-case names."""
    if host_name(headers.get("host", "")) not in LOCAL_HOSTS:
        return 400, BAD_HOST
    method = (method or "GET").upper()
    origin = headers.get("origin")
    origin_ok = origin is not None and bool(LOCAL_ORIGIN.match(origin))
    site = (headers.get("sec-fetch-site") or "").lower()
    page = path == "/" or path == "/app" or (path or "").startswith("/app/")
    navigation = method in ("GET", "HEAD") and (headers.get("sec-fetch-mode") or "").lower() == "navigate" and page
    if site == "cross-site" and not origin_ok and not navigation:
        return 403, CROSS_SITE
    if method not in SAFE_METHODS and origin is not None and not origin_ok:
        return 403, CROSS_SITE          # browsers without Sec-Fetch-* still send Origin with a cross-site POST
    return None


class LocalOnly:
    """ASGI middleware applying refusal() to every HTTP request (main.py adds it outside CORS and the routes)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
            refused = refusal(scope.get("method", "GET"), scope.get("path", ""), headers)
            if refused:
                status, message = refused
                body = json.dumps({"detail": message}).encode("utf-8")
                await send({"type": "http.response.start", "status": status,
                            "headers": [(b"content-type", b"application/json"),
                                        (b"content-length", str(len(body)).encode("ascii"))]})
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
