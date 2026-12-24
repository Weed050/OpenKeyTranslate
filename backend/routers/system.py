
# backend/routers/system.py

"""
Small utility endpoints for OS-level integration.

There is no path allowlist here - /open-path opens any folder of the machine, /export writes a zip wherever it is
told. That is acceptable only because nothing but this computer's own pages and programs reach these endpoints: the
server is bound to 127.0.0.1, CORS keeps other sites from reading answers and core/local_guard.py refuses requests
sent by other sites or under another host name (DNS rebinding). Do not expose this server beyond localhost.
"""

import os
import platform
import subprocess
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/system", tags=["System"])


class OpenPathRequest(BaseModel):
    path: str


class ExportRequest(BaseModel):
    path: str
    include_secrets: bool = False     # API keys + the .env file - opt-in: a zip gets copied around
    # ... and then sealed with this password (services/backup_service.py, core/secret_store.seal) - never in the job
    # dict or the result, never logged
    secrets_password: str | None = None
    include_models: bool = False      # HuggingFace / PaddleX caches (big, but the new PC then needs no download)
    include_logs: bool = False
    include_research: bool = False    # <app root>/research (thesis script outputs; the Settings checkbox is on by default)
    # the browser's own preferences (localStorage "okt-*": keyboard shortcuts, appearance, editor switches) - the
    # backend cannot read them, so the page sends them along; None = not wanted
    browser_prefs: dict[str, str] | None = None


class ImportRequest(BaseModel):
    path: str
    mode: str = "fresh"               # "fresh" (target must be empty) | "replace" (old data is moved aside, not deleted)
    restore_settings: bool = True
    restore_env: bool = True
    secrets_password: str | None = None   # opens the sealed API keys; empty = import without them (current keys stay)


class UnlockRequest(BaseModel):
    path: str
    password: str = ""


@router.post("/open-path")
async def open_path(payload: OpenPathRequest):
    """
    Open a file or folder in the OS's native file explorer.

    Directories are opened directly. Files are *revealed* (selected inside
    their containing folder) rather than opened with their default
    handler - e.g. for a translation JSON, seeing it highlighted in
    Explorer is generally more useful than it popping open in a text
    editor/browser.
    """
    target = payload.path
    if not os.path.exists(target):
        raise HTTPException(status_code=404, detail=f"Path not found: {target}")

    system = platform.system()
    try:
        if system == "Windows":
            if os.path.isdir(target):
                os.startfile(target)
            else:
                subprocess.Popen(f'explorer /select,"{target}"')
        elif system == "Darwin":
            subprocess.Popen(["open", "-R", target] if os.path.isfile(target) else ["open", target])
        else:
            folder = target if os.path.isdir(target) else os.path.dirname(target)
            subprocess.Popen(["xdg-open", folder])
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Couldn't open path: {e}")

    return {"message": "Opened"}


@router.get("/ocr-runtime")
async def ocr_runtime_info():
    """
    What the OCR of THIS run uses (device, detection model, oneDNN, threads, Paddle build) and the last report of
    scripts/ocr_selftest.py (logs/ocr_selftest.json) - Settings > OCR engine.
    """
    import json
    from core.config import APP_ROOT_DIR
    from core.ocr_runtime import RUNTIME, installed_paddle
    report = None
    path = os.path.join(APP_ROOT_DIR, "logs", "ocr_selftest.json")
    try:
        with open(path, encoding="utf-8") as f:
            report = json.load(f)
    except (OSError, ValueError):
        pass
    loaded = RUNTIME.get("device") is not None
    return {"loaded": loaded, "runtime": dict(RUNTIME) if loaded else None, "paddle": "%s %s" % installed_paddle(),
            "selftest": report}


@router.post("/desktop-shortcut")
def desktop_shortcut():
    """Settings > About > Create desktop shortcut: an OpenKeyTranslate shortcut on the Windows desktop pointing at the
    program as it runs now (services/shortcut_service.py)."""
    from services.shortcut_service import create_desktop_shortcut
    try:
        return {"path": create_desktop_shortcut()}
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=f"The shortcut could not be created: {e}")


@router.get("/ocr")
async def ocr_status():
    """The background load of the OCR model (services/ocr_pipeline.PageOCR): state idle / loading / ready / error,
    seconds so far, the usual load time, whether the model files are being downloaded (first start). The frontend
    shows it in a corner and locks the OCR buttons until "ready"."""
    from services.ocr_pipeline import ocr
    return ocr.status()


@router.post("/ocr/retry")
def ocr_retry():
    """Load the OCR model again after a failed load (a first start without internet, connected now)."""
    from services.ocr_pipeline import ocr
    ocr.start()
    return ocr.status()


def translation_keys() -> dict:
    """Translation switched on + how many keys of the pool can be used (the same rule as the health check)."""
    from core.config import get_setting
    from services.providers import pool_entries, unusable_reason
    usable = [e for e in pool_entries() if not unusable_reason(e)]
    return {"on": bool(get_setting("translation_on", True)), "usable_keys": len(usable),
            "local": sum(1 for e in usable if e.get("provider") == "openai_compat"
                         and any(h in (e.get("base_url") or "") for h in ("localhost", "127.0.0.1")))}


@router.get("/setup")
async def setup_status():
    """
    Everything the first start needs, in one answer (js/ocr-status.js = the download notice + locked buttons,
    js/getting-started.js = the "Getting started" steps): the OCR model (load + our download of its files: bytes,
    model i of n, speed, paused / error), the memory model (switched on?, load, download) and the translation keys.
    """
    from core.config import get_setting
    from services.ocr_pipeline import ocr
    from services.memory_service import embedder_status
    from services.model_setup import JOBS
    return {"ocr": ocr.status(),
            "memory": {**embedder_status(), "on": bool(get_setting("memory_on", True)), "files": JOBS["memory"].info()},
            "translation": translation_keys()}


@router.post("/models/{key}/pause")
def model_pause(key: str):
    """Pause the download of a model (what is on disk stays; Resume continues from there)."""
    from services import model_setup
    if key not in model_setup.KEYS:
        raise HTTPException(status_code=404, detail="Unknown model")
    return model_setup.pause(key)


@router.post("/models/{key}/resume")
def model_resume(key: str):
    """Resume (or retry) the download of a model - the owner loads it again, which continues the download."""
    from services import model_setup
    if key not in model_setup.KEYS:
        raise HTTPException(status_code=404, detail="Unknown model")
    model_setup.clear_pause(key)
    if key == "ocr":
        from services.ocr_pipeline import ocr
        ocr.start()
    else:
        from services.memory_service import warm_up_embedder_async
        warm_up_embedder_async()
    return model_setup.JOBS[key].info()


@router.get("/health")
def health():
    """
    Config/connectivity self-check (see core/startup_checks.py) - the frontend shows a banner for error/warn.
    Plain def (a worker thread): the DNS look-ups of the check take up to 3 s, and as an async route they used to
    stop every other request meanwhile.
    """
    from core.startup_checks import run_checks
    from services.reconcile import LAST_REPORT
    from utils.ui_text import details
    issues = run_checks(check_network=True)
    from core.ocr_runtime import RUNTIME
    if RUNTIME.get("requested") == "gpu" and RUNTIME.get("device") == "cpu":
        issues.append({"level": "warn", "code": "ocr_gpu_fallback", "reason": RUNTIME.get("reason"), "message": f"OCR runs on CPU: {RUNTIME.get('reason')}."})
    from services.memory_service import EMBEDDER_STATE
    if EMBEDDER_STATE["state"] == "error":
        # the state is live: a later successful load (next translation / correction save / Settings test) clears it
        issues.append({"level": "warn", "code": "embedder_failed", "reason": EMBEDDER_STATE["error"],
                       "message": f"Correction memory model failed to load ({EMBEDDER_STATE['error']}). Translation still works, "
                                  f"but without memory hints, and saving corrections fails until it loads - the app "
                                  f"tries again on the next translation (internet is needed only for the first download)."})
    # things the startup reconcile found but only wrote to the log (missing page files, chapters kept without raw/ ...)
    for i, line in enumerate(LAST_REPORT.get("warnings", [])[:5]):
        issues.append({"level": "warn", "code": f"reconcile_{i}", "line": details([line])[0],
                       "message": f"Disk vs DB: {line} (page list -> Rescan folders)"})
    return {"issues": issues}


@router.get("/embedder")
async def embedder():
    """State of the correction-memory model (idle / loading / ready / error, from disk or internet) - no loading."""
    from services.memory_service import embedder_status
    return embedder_status()


@router.post("/embedder/test")
def embedder_test():
    """
    Settings > Correction memory > Test (also linked from the health banner): loads the model if it is not loaded -
    i.e. retries a failed start-up load - and checks that a paraphrase pair scores above an unrelated pair.
    Plain def: the load blocks for seconds and must not stall the event loop.
    """
    from services.memory_service import embedder_self_test
    return embedder_self_test()


@router.get("/storage")
def storage():
    """Settings > Storage & uninstall: every place the app keeps data, with sizes (services/storage_service.py)."""
    from services.storage_service import storage_report
    return storage_report()


class StorageDeleteRequest(BaseModel):
    id: str


@router.post("/storage/delete")
def storage_delete(payload: StorageDeleteRequest):
    """Delete one item of /system/storage that comes back by itself (caches, logs, spare copies) - never the work."""
    from services.storage_service import delete_item
    try:
        return delete_item(payload.id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class UninstallStartRequest(BaseModel):
    lang: str | None = None          # the interface language: the console texts follow it (pl / en)


@router.post("/uninstall/start")
def uninstall_start(payload: UninstallStartRequest):
    """
    Settings > Storage & uninstall > "Start the uninstall": opens backend/uninstall.py in its OWN console window (the
    same as "Uninstall OpenKeyTranslate.bat"), told to wait until this process has ended (--wait-pid) - the app has to
    be closed before files move, and the user does that next. Nothing is moved here: the script shows its list and
    asks for a confirmation first, and closing its window cancels it.
    """
    import sys
    from core.config import FROZEN, ROOT_DIR
    if sys.platform != "win32":
        raise HTTPException(status_code=400, detail="The uninstall is made for Windows.")
    if FROZEN:                                    # OpenKeyTranslate.exe --uninstall
        cmd = [sys.executable, "--uninstall"]
    else:                                         # from the source: python launcher.py --uninstall
        cmd = [sys.executable, os.path.join(ROOT_DIR, "launcher.py"), "--uninstall"]
    cmd += ["--wait-pid", str(os.getpid())]
    if payload.lang in ("pl", "en"):
        cmd += ["--lang", payload.lang]
    new_console, breakaway = subprocess.CREATE_NEW_CONSOLE, 0x01000000      # CREATE_BREAKAWAY_FROM_JOB
    home = os.path.expanduser("~")               # not inside a folder the uninstall may move
    try:
        # out of the app's job (if it has one), so closing the app does not take the console with it
        subprocess.Popen(cmd, cwd=home, creationflags=new_console | breakaway, close_fds=True)
    except OSError:
        subprocess.Popen(cmd, cwd=home, creationflags=new_console, close_fds=True)
    return {"started": True, "pid": os.getpid()}


@router.get("/lama")
async def lama_status():
    """Optional AI redraw model (services/lama_service.py): installed / downloading (bytes done of total) / last error."""
    from services.lama_service import status
    return status()


@router.post("/lama/install")
def lama_install():
    """Settings > Add-ons > Install: starts the one-time 196 MB download in the background; poll GET /system/lama."""
    from services.lama_service import start_install
    return start_install()


@router.post("/lama/cancel")
def lama_cancel():
    """Settings > Add-ons > Cancel: stops a running download (the partial file is deleted)."""
    from services.lama_service import cancel_install
    return cancel_install()


@router.get("/about")
async def about():
    """Who answers on this port - launcher.py checks it before opening a second copy of the app."""
    from core.config import APP_VERSION, FROZEN
    return {"app": "OpenKeyTranslate", "version": APP_VERSION, "packaged": FROZEN}


@router.get("/changelog")
async def changelog():
    """CHANGELOG.md of the program folder (Settings > About > What's new). Public text - it is in the repository."""
    from core.config import APP_VERSION, PROGRAM_DIR
    path = os.path.join(PROGRAM_DIR, "CHANGELOG.md")
    try:
        with open(path, encoding="utf-8") as f:
            return {"version": APP_VERSION, "text": f.read()}
    except OSError:
        raise HTTPException(status_code=404, detail="CHANGELOG.md is not in the program folder.")


@router.get("/tail-log")
async def tail_log(lines: int = 200, errors_only: bool = False):
    """Last N lines of today's log file (errors.log when errors_only, else app.log) - for the in-app log viewer."""
    from datetime import datetime
    from core.config import APP_ROOT_DIR

    month_dir = os.path.join(APP_ROOT_DIR, "logs", datetime.now().strftime("%Y-%m"))
    filename = "errors.log" if errors_only else "app.log"
    log_path = os.path.join(month_dir, filename)
    if not os.path.exists(log_path):
        return {"lines": []}

    with open(log_path, "r", encoding="utf-8", errors="replace") as f:
        all_lines = f.readlines()

    return {"lines": [ln.rstrip("\n") for ln in all_lines[-lines:]]}


# ---------------------------------------------------------------- export / import (moving to another computer)

def _tk_dialog(kind: str, **options) -> str:
    import tkinter
    from tkinter import filedialog
    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        if kind == "save":
            return filedialog.asksaveasfilename(**options) or ""
        return filedialog.askopenfilename(**options) or ""
    finally:
        root.destroy()


# async on purpose (like /projects/select-folder): Tk wants every call from one thread - the event loop's thread (the
# main thread under `python main.py`, the backend thread under launcher.py, whose main thread runs the app window).
@router.get("/pick-save-file")
async def pick_save_file(default_name: str = "OpenKeyTranslate-backup.zip"):
    """Native 'Save as...' dialog for the export. Returns {"path": ""} when cancelled."""
    path = _tk_dialog("save", title="Save the backup as...", defaultextension=".zip", initialfile=default_name,
                      filetypes=[("OpenKeyTranslate backup", "*.zip")])
    return {"path": path}


@router.get("/pick-open-file")
async def pick_open_file():
    """Native 'Open' dialog for the import. Returns {"path": ""} when cancelled."""
    path = _tk_dialog("open", title="Choose a backup to import", filetypes=[("OpenKeyTranslate backup", "*.zip")])
    return {"path": path}


@router.post("/export")
def export_all(payload: ExportRequest):
    """
    Start exporting everything (DB, settings, projects, optionally the API keys + .env sealed with a password, model
    caches) into one zip. Poll /system/jobs/{id}; POST /system/jobs/{id}/pause | resume | cancel.
    """
    from services import backup_service as bs
    try:
        if payload.include_secrets:
            bs.check_password(payload.secrets_password)
    except bs.BackupError as e:
        raise HTTPException(status_code=400, detail=e.detail())
    try:
        job_id = bs.start_job("export", bs.create_backup, payload.path, payload.include_secrets,
                              payload.include_models, payload.include_logs, payload.browser_prefs,
                              include_research=payload.include_research,
                              secrets_password=payload.secrets_password if payload.include_secrets else None)
    except bs.BackupError as e:
        raise HTTPException(status_code=409, detail=e.detail())
    return {"job_id": job_id}


@router.get("/research")
def research_runs():
    """Study results page (research.html): the run folders of <app root>/research and their files (names, sizes)."""
    from services.research_service import list_runs
    return list_runs()


@router.get("/research/{folder}/{name}")
def research_file(folder: str, name: str):
    """One file of a run folder (replay bubbles.jsonl etc.) - full manga texts, served to local pages only (CORS)."""
    from fastapi.responses import FileResponse
    from services.research_service import file_path
    try:
        path = file_path(folder, name)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return FileResponse(path, media_type="text/plain; charset=utf-8", headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- interface languages (services/lang_service.py)

class LangCreateRequest(BaseModel):
    code: str
    language: str
    locale: str | None = None


@router.get("/lang")
def languages():
    """Settings > Appearance > Language: built-in and the user's language files, with how many texts each has."""
    from services.lang_service import list_languages
    return list_languages()


@router.post("/lang")
def language_create(payload: LangCreateRequest):
    """New <app root>/lang/<code>.json from the list of texts (empty values to translate). Never overwrites."""
    from services.lang_service import LangError, create
    try:
        return create(payload.code, payload.language, payload.locale)
    except LangError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/lang/open-folder")
async def language_folder():
    """Open <app root>/lang in the file explorer (created first when it is not there yet)."""
    from services.lang_service import open_folder_path
    return await open_path(OpenPathRequest(path=open_folder_path()))


@router.get("/lang/{code}")
def language(code: str):
    """One language for js/i18n.js: built-in strings with the user's file on top ({code, language, locale, strings})."""
    from services.lang_service import LangError, load
    try:
        return load(code)
    except LangError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/lang/{code}/fill")
def language_fill(code: str):
    """Add the texts the user's file does not have yet (empty values) - e.g. after an update translated more pages."""
    from services.lang_service import LangError, fill_missing
    try:
        return fill_missing(code)
    except LangError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/lang/{code}/delete")
def language_delete(code: str):
    """The user's own language file to the Recycle Bin (a built-in language stays, without the user's fixes)."""
    from services.lang_service import LangError, delete
    try:
        return delete(code)
    except LangError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/import/inspect")
def import_inspect(payload: OpenPathRequest):
    """Read a backup's manifest and say what importing it here would do (nothing is changed)."""
    from services import backup_service as bs
    try:
        return bs.inspect_backup(payload.path)
    except bs.BackupError as e:
        raise HTTPException(status_code=400, detail=e.detail())


@router.post("/import/unlock")
def import_unlock(payload: UnlockRequest):
    """
    Does this password open the API keys sealed in the backup? Asked by the import dialog before anything starts;
    nothing is changed. -> {"ok": true, "keys": n, "env": bool} | {"ok": false} (wrong password).
    """
    from services import backup_service as bs
    try:
        sealed = bs.open_sealed(payload.path, payload.password)
    except bs.BackupPasswordError:
        return {"ok": False}
    except bs.BackupError as e:
        raise HTTPException(status_code=400, detail=e.detail())
    return {"ok": True, "keys": sum(1 for k in sealed.get("keys", []) if isinstance(k, dict) and k.get("api_key")),
            "env": bool(sealed.get("env_b64"))}


@router.post("/import")
def import_all(payload: ImportRequest):
    """Start importing a backup (secrets_password: opens its sealed API keys). Poll /system/jobs/{id}, as for the export."""
    from services import backup_service as bs
    if payload.mode not in ("fresh", "replace"):
        raise HTTPException(status_code=400, detail="mode must be 'fresh' or 'replace'")
    try:
        info = bs.inspect_backup(payload.path)   # fail fast with a clear message before a thread is started
        if payload.secrets_password and info["manifest"].get("sealed_secrets"):
            bs.open_sealed(payload.path, payload.secrets_password)       # a wrong password stops here, not mid-import
        job_id = bs.start_job("import", bs.restore_backup, payload.path, payload.mode,
                              payload.restore_settings, payload.restore_env,
                              secrets_password=payload.secrets_password or None)
    except bs.BackupPasswordError as e:
        raise HTTPException(status_code=400, detail=e.detail())
    except bs.BackupError as e:
        raise HTTPException(status_code=409, detail=e.detail())
    return {"job_id": job_id}


@router.get("/jobs/latest")
def latest_backup_job():
    """
    {"job": the export / import of all data started last since the app runs | null} - Settings opened again (or
    reloaded) while one goes on shows it, and a result nobody has seen yet. Declared before /jobs/{job_id}.
    """
    from services import backup_service as bs
    return {"job": bs.latest_job()}


@router.post("/jobs/{job_id}/{action}")
def job_control(job_id: str, action: str):
    """action = pause | resume | cancel. -> the job; 409 when it can no longer be stopped (js: the buttons go away)."""
    from services import backup_service as bs
    if action not in ("pause", "resume", "cancel"):
        raise HTTPException(status_code=404, detail="action must be pause, resume or cancel")
    try:
        job = bs.control_job(job_id, action)
    except bs.BackupError as e:
        raise HTTPException(status_code=409, detail=e.detail())
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job")
    return job


@router.get("/jobs/{job_id}")
def job_status(job_id: str):
    from services import backup_service as bs
    job = bs.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job")
    return job
