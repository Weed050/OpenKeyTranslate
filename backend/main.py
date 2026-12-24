
# backend/main.py

"""
Main application entry point for the FastAPI backend.

This module initializes the core web framework, sets up asynchronous lifecycle hooks
(such as database initialization), configures Cross-Origin Resource Sharing (CORS)
and the local-only guard (core/local_guard.py: Host header + cross-site requests),
and mounts application routers (the PaddleOCR model loads in the background - see
the NOTE near the bottom of this file).
"""

import os

from dotenv import load_dotenv

# Optional backend/.env: per-machine environment overrides (e.g. FLAGS_enable_pir_api=0), loaded before the config.
# Nothing in it is required any more - the OCR defaults it used to hold are set by core/ocr_runtime.apply_env().
load_dotenv()

from core.app_logging import setup_logging
setup_logging()  # capture stdout/stderr to a rotating log file before anything else prints

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from core.local_guard import LocalOnly
from routers import projects, corrections, pages, logs, settings, system, glossary, chapters, fonts
from services.reconcile import reconcile_projects, reconcile_chapters
import uvicorn
from core.database import init_db, SessionLocal
from services.memory_service import warm_up_embedder_async
from core.startup_checks import log_startup_report


def _quiet_connection_resets() -> None:
    """
    Windows only noise: when the browser drops a connection (tab closed, an image request cancelled by the next page
    load, "View export" tab closed), asyncio's Proactor loop logs
        Exception in callback _ProactorBasePipeTransport._call_connection_lost ... ConnectionResetError [WinError 10054]
    as an ERROR with a traceback, although nothing failed (CPython issue 83413). Only that exact case is dropped;
    every other loop exception goes to the default handler as before.
    """
    import asyncio
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()

    def handler(loop_, context):
        exc = context.get("exception")
        if isinstance(exc, ConnectionResetError) and "_call_connection_lost" in repr(context.get("handle") or context.get("message", "")):
            return
        if previous is not None:
            previous(loop_, context)
        else:
            loop_.default_exception_handler(context)

    loop.set_exception_handler(handler)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Asynchronous context manager governing the application lifecycle.

    Handles pre-startup procedures (e.g., establishing database schemas)
    and post-shutdown cleanup operations cleanly.
    """
    print("[LIFECYCLE] Initializing database...")
    init_db()
    print("[LIFECYCLE] Database is ready and operational.")

    log_startup_report()  # missing API key / unreachable API / bad settings -> visible in app.log + /system/health

    db = SessionLocal()
    try:
        project_report = reconcile_projects(db)
        reconcile_chapters(db)  # chapter folders added/removed on disk by hand -> DB follows (see services/reconcile.py)
        from services.reconcile import LAST_REPORT
        LAST_REPORT["warnings"] = project_report["warnings"] + LAST_REPORT.get("warnings", [])   # shown by /system/health
        pages.reset_stale_statuses(db)  # queued/processing left over from a crash -> pending (else the UI is stuck)
    finally:
        db.close()

    from core.config import get_setting
    from services import model_setup
    if get_setting("memory_on", True):
        warm_up_embedder_async()   # background thread: correction memory is not needed until the first translation / save
    else:
        model_setup.set_off("memory", True)     # switched off in Settings: nothing to download or load
    from services.ocr_pipeline import ocr
    ocr.start()                # background thread too: the app answers at once, OCR calls wait for it (PageOCR)
    print("[LIFECYCLE] OCR and embedding models loading in the background; the app is ready.")
    _quiet_connection_resets()

    yield

    print("[LIFECYCLE] Closing active application sessions and cleaning up...")

app = FastAPI(lifespan=lifespan)

# CORS: only pages served from this machine (the app's own /app/ pages, Live Server :5500 ...) may READ the answers.
# The wildcard "*" used before let ANY website the user opens read them (API keys - masked since - projects, logs)
# and call DELETE /projects/{id}, POST /settings/ (migrate = rmtree) ... A local server is NOT safe by default.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_methods=["*"],
    allow_headers=["*"],
)
# What CORS cannot stop - a request SENT by another site without reading the answer, and DNS rebinding (another site
# reaching this server under its own name): core/local_guard.py. Added after CORS = runs before it, for every request.
app.add_middleware(LocalOnly)

# API Routes Mount Points
app.include_router(projects.router)
app.include_router(chapters.router)
app.include_router(corrections.router)
app.include_router(pages.router)
app.include_router(logs.router)
app.include_router(settings.router)
app.include_router(system.router)
app.include_router(glossary.router)
app.include_router(fonts.router)

# The frontend from this server at /app (http://127.0.0.1:8000/app/): the packaged app needs no second web server, and
# from the source it replaces VS Code Live Server. Pages served from here call the API on their own origin
# (frontend/js/api.js), so launcher.py may pick another port when 8000 is taken. Static files only - path traversal
# outside frontend/ is refused by StaticFiles. Live Server (:5500) keeps working as before.
from core.config import FRONTEND_DIR
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

if os.path.isdir(FRONTEND_DIR):
    app.mount("/app", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")

    @app.middleware("http")
    async def revalidate_frontend(request, call_next):
        """
        Pages, scripts and styles under /app/ carry `Cache-Control: no-cache`: the browser (and the app window's
        WebView2) asks every time and gets a 304 from the ETag when nothing changed. Without it Chromium guessed how
        long a file stays fresh from its Last-Modified - days for a file untouched for weeks - and after an update kept
        an OLD stylesheet next to the new scripts (seen 22.11.2026: the new back-to-top button had no style).
        """
        response = await call_next(request)
        if request.url.path.startswith("/app/") or request.url.path == "/app":
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    @app.get("/", include_in_schema=False)
    async def home():
        return RedirectResponse("/app/")

# NOTE: the PaddleOCR model is loaded by services/ocr_pipeline.py's `ocr` (PageOCR) in a background thread started in
# lifespan() above - until 2026-11-22 it was built while routers.pages was imported, so the server answered only after
# the model had loaded (and not at all when a first start could not download it).

if __name__ == '__main__':
    # Local development server entry point (launcher.py = the same plus the browser, port choice and the exe's extras)
    print("[LIFECYCLE] Pages: http://127.0.0.1:8000/app/")
    uvicorn.run(app, host="127.0.0.1", port=8000)