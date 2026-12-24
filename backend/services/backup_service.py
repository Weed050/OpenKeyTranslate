
# backend/services/backup_service.py

"""
Export / import of ALL user data, for moving to another computer (or a clean reinstall).

BUNDLE (one .zip):
  manifest.json                  format version, app version, what is inside, project summary
  database/openkey_translate.db  consistent snapshot taken with SQLite's online backup API (safe while the app runs)
  settings/settings.json         every setting EXCEPT app_root_dir (a path of the old machine); API keys blank
  secrets/keys.sealed.json       only if include_secrets (since 15.12.2026): the API keys and the .env file, sealed
                                 with a password the user types at the export and again at the import
                                 (core/secret_store.seal: scrypt -> AES-256-GCM). In settings.json the keys are
                                 encrypted for the Windows account (DPAPI) - the other computer could not read them,
                                 and a zip gets copied around. manifest "sealed_secrets" = {"keys": n, "env": bool};
                                 "has_secrets" stays false, so an older app version importing such a zip keeps its
                                 own keys instead of taking the blank ones.
  settings with plain keys, env/.env   older bundles (include_secrets before 15.12.2026, "has_secrets": true) - still
                                 imported; the keys are encrypted on this computer when they are saved
  workspace/<project>/raw|processed/...   all page images, OCR json, cleaned images
  fonts/...                      the user's font files (<app root>/fonts) - Lettering styles name them (since 0.4.1;
                                 older bundles have none)
  lang/...                       the user's language files of the interface (<app root>/lang, after 0.6.1; older
                                 bundles have none) - imported like the fonts: a file of the same name stays
  models/<cache>/...             optional: HuggingFace + PaddleX caches (so the new PC needs no download) and the
                                 optional add-on models of <app root>/models (big-LaMa, label "app_models")
  logs/...                       optional
  research/<run>/...             optional (added after 0.6.1, ticked by default; older bundles have none): outputs of the thesis scripts
                                 (<app root>/research: replay_* with the full manga texts, work_*). Imported next to
                                 what is already there; a run folder of the same name is kept and the imported one
                                 lands beside it as <name>_imported_<time> - two runs are never mixed in one folder
                                 (the replay script appends to its files and resumes from them).
  browser/prefs.json            optional (since 0.4.1): the preferences the BROWSER keeps (localStorage "okt-*":
                                 keyboard shortcuts, appearance, editor switches, History columns). The backend cannot
                                 read them, so Settings sends them with the export request; on import they come back in
                                 the job result and the page writes them into the new browser.

IMPORT puts every part where THIS machine expects it (paths come from settings.json at runtime, the DB stores no
absolute paths), so nothing is hand-edited. Safety rules:
  - the bundle is validated first (zip-slip, manifest, DB integrity) in a staging folder; nothing live is touched
    until all of that passed
  - a target that already holds projects is only replaced with mode="replace", and then the OLD database + workspace
    are MOVED to <app root>/pre_import_backup_<timestamp>/ - never deleted
  - imports are refused while pages are being processed
  - a failure after the swap started puts the old data back
Long operations run as background jobs; the UI polls get_job().

PAUSE / CANCEL (since 23.12.2026, control_job): a copy of a few GB took minutes with nothing to press. The jobs of this
module stop between two files and every megabyte of a file (_checkpoint):
  - export: any time; cancelling deletes the unfinished <name>.zip.part, a backup of that name from before stays
  - import: while it unpacks and checks the zip - all of that happens in the staging folder. From "installing" on
    (the old data is moved aside, the new one put in its place - seconds, folders are moved and not copied) it can only
    be finished: `can_stop` turns false under the same lock that takes the cancel request, so a cancel is either
    carried out completely or refused.
A paused job is still "running" for everything else (one job at a time) and lives in this process only: closing the
app ends it, and the next export / import starts from the beginning. The user can go on working while it is paused,
so the import asks again right before it installs whether pages are being processed / projects appeared here.

TEXTS (since 23.12.2026): the pages show results in the interface language. A BackupError carries its English template
and the values apart (`detail()`; check_lang.py collects the templates, the page calls tr(text, args)), a result
carries numbers and codes (`note_details`, "projects", "files") that js/settings.js says in its own words. The English
`message` / `notes` stay for the log, the API and tests.
"""

import base64
import errno
import json
import os
import platform
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from datetime import datetime, timezone

from core import secret_store
from core.config import APP_ROOT_DIR, APP_VERSION, DATABASE_PATH, WORKSPACE_DIR, load_settings, save_settings
from core.ocr_runtime import cache_dirs
from utils.chapter_labels import IMG_EXTENSIONS
from utils.paths import is_inside
from utils.ui_text import UiText
from services.research_service import research_dir
from services.lang_service import user_dir as lang_dir

FORMAT_VERSION = 1
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

M_MANIFEST = "manifest.json"
M_DB = "database/openkey_translate.db"
M_SETTINGS = "settings/settings.json"
M_ENV = "env/.env"                     # older bundles only (plain); newer ones carry .env inside M_SEALED
M_SEALED = "secrets/keys.sealed.json"
SEALED_MAX_BYTES = 1024 * 1024         # a few keys + a .env - anything bigger is not ours
P_WORKSPACE = "workspace/"
P_MODELS = "models/"
P_LOGS = "logs/"
P_FONTS = "fonts/"
P_LANG = "lang/"
P_RESEARCH = "research/"
M_BROWSER = "browser/prefs.json"
BROWSER_PREFS_MAX_KEYS = 300           # sanity limits: these are small switches, not data
BROWSER_PREFS_MAX_CHARS = 200_000


def _clean_browser_prefs(prefs) -> dict[str, str]:
    """Only "okt-*" string entries of a sane size - what the page sends (export) or what a bundle holds (import)."""
    if not isinstance(prefs, dict):
        return {}
    out = {k: v for k, v in prefs.items()
           if isinstance(k, str) and k.startswith("okt-") and isinstance(v, str) and len(v) <= BROWSER_PREFS_MAX_CHARS}
    return dict(list(out.items())[:BROWSER_PREFS_MAX_KEYS])
APP_MODELS_LABEL = "app_models"     # <app root>/models (add-ons such as big-LaMa) inside models/ of the bundle


def _fonts_dir() -> str:
    return os.path.join(APP_ROOT_DIR, "fonts")


def _app_models_dir() -> str:
    return os.path.join(APP_ROOT_DIR, "models")

_STORE_EXT = IMG_EXTENSIONS + (".zip", ".gz", ".pdf")      # already compressed -> stored, deflating only burns CPU
_CHUNK = 1024 * 1024                                       # files are copied in pieces; a pause / cancel acts between two


class BackupError(Exception):
    """
    User-facing problem: BackupError("Unsafe path in archive: {name}", name=...). The text must be a plain string
    literal - the page shows it translated (utils/ui_text.py; module doc, TEXTS).
    """

    def __init__(self, text: str, **values):
        self.ui_text = UiText(text, **values)
        super().__init__(str(self.ui_text))

    def detail(self) -> dict:
        """For HTTPException(detail=...) and job["error"]: the English message + what the page translates it from."""
        return self.ui_text.detail()


class BackupPasswordError(BackupError):
    """The password does not open the API keys sealed in the backup."""


class JobCancelled(Exception):
    """The user cancelled the job (control_job) - raised by _checkpoint, so the job's own clean-up code runs."""


# ------------------------------------------------------------------ background jobs

JOBS: dict[str, dict] = {}
_jobs_lock = threading.Lock()
BACKUP_KINDS = ("export", "import")
"""Jobs of this module (Settings > Backup); render_service runs its page export through start_job too."""
JOB_RUNNING = "An export or import is running or paused - finish or cancel it first."
"""Refusal of what would pull the files from under a job: moving the data folder, deleting an import's leftovers."""


def get_job(job_id: str) -> dict | None:
    """A copy - the job's thread goes on changing the original while the answer is being written."""
    with _jobs_lock:
        job = JOBS.get(job_id)
        return dict(job) if job else None


def latest_job() -> dict | None:
    """The export / import of all data started last (running, or finished since the app started) - Settings opened or
    reloaded meanwhile goes on showing it."""
    with _jobs_lock:
        return next((dict(j) for j in reversed(JOBS.values()) if j["kind"] in BACKUP_KINDS), None)


def running_job() -> dict | None:
    """The job going on now (a paused one too)."""
    return next((j for j in list(JOBS.values()) if j["state"] == "running"), None)


def start_job(kind: str, fn, *args, **kwargs) -> str:
    """
    Run fn(job, *args) in a thread. Only one job at a time. job["can_stop"] stays false unless fn allows pausing and
    cancelling (_allow_stop). A finished job has state "done", "error" or "cancelled".
    """
    with _jobs_lock:
        if running_job():
            raise BackupError("Another export or import is still running or paused.")
        job_id = uuid.uuid4().hex[:10]
        job = {"id": job_id, "kind": kind, "state": "running", "done_bytes": 0, "total_bytes": 0,
               "step": "starting", "message": "", "result": None, "error": None, "started": time.time(),
               "finished": None, "can_stop": False, "paused": False, "cancelling": False}
        JOBS[job_id] = job

    def _run():
        try:
            result = fn(job, *args, **kwargs)
            end = {"state": "done", "message": result.get("message", "Done"), "result": result}
        except JobCancelled:
            end = {"state": "cancelled", "message": "Cancelled - nothing was changed."}
        except BackupError as e:
            end = {"state": "error", "message": str(e), "error": e.detail()}
        except Exception as e:                                   # never leave a job "running" forever
            end = {"state": "error", "message": f"{type(e).__name__}: {e}"}
            if isinstance(e, OSError) and e.errno == errno.ENOSPC:     # Windows "disk full" codes come as this one too
                full = BackupError("There is not enough free space on the disk.")
                end.update(message=str(full), error=full.detail())
            print(f"[BACKUP] job {kind} failed: {type(e).__name__}: {e}")
        with _jobs_lock:                                         # one step: the page never sees "done" without a result
            job.update(end, can_stop=False, paused=False, finished=time.time())

    threading.Thread(target=_run, name=f"backup-{kind}", daemon=True).start()
    return job_id


def _allow_stop(job: dict) -> None:
    """From here on the job can be paused and cancelled - it calls _checkpoint often enough."""
    with _jobs_lock:
        job["can_stop"] = True


def _checkpoint(job: dict, last: bool = False) -> None:
    """
    Called between two pieces of work: waits here while the job is paused, raises JobCancelled when it was cancelled.
    last=True: the last one of the job - no pause and no cancel is accepted after it.
    """
    while True:
        with _jobs_lock:
            if job.get("cancelling"):
                raise JobCancelled()
            if not job.get("paused"):
                if last:
                    job["can_stop"] = False
                return
        time.sleep(0.1)


def control_job(job_id: str, action: str) -> dict | None:
    """
    "pause" / "resume" / "cancel" of a running job (the Settings buttons). It takes effect at the job's next
    checkpoint. -> the job, None for an unknown one. BackupError when it cannot be stopped any more (finished, or the
    import is already putting the data in place).
    """
    with _jobs_lock:
        job = JOBS.get(job_id)
        if job is None:
            return None
        if job["state"] != "running" or not job["can_stop"]:
            raise BackupError("This can no longer be paused or cancelled - it is finishing or has already ended.")
        if action == "cancel":
            job["cancelling"] = True
        elif not job["cancelling"]:
            job["paused"] = action == "pause"
        return dict(job)


# ------------------------------------------------------------------ helpers

def _find_env_file() -> str | None:
    """
    The .env file that goes into a backup with the API keys: backend/.env (or the project folder's). OKT_ENV_FILE
    names another one - the tests point it into their own folder: on 15.12.2026 a backup test read the developer's
    real backend/.env into its zip and wrote it back (same bytes, but a .env.bak appeared and the date changed).
    """
    override = os.environ.get("OKT_ENV_FILE")
    if override:
        return override if os.path.isfile(override) else None
    for folder in (BACKEND_DIR, os.path.dirname(BACKEND_DIR)):
        candidate = os.path.join(folder, ".env")
        if os.path.isfile(candidate):
            return candidate
    return None


def _env_target() -> str:
    """Where an imported .env is written (the one already there gets a .env.bak first)."""
    return os.environ.get("OKT_ENV_FILE") or _find_env_file() or os.path.join(BACKEND_DIR, ".env")


def _walk_files(root: str):
    for dirpath, _dirs, files in os.walk(root):
        for name in files:
            if name.endswith((".tmp", ".part")) or ".__tmp_" in name:
                continue
            yield os.path.join(dirpath, name)


def _size(path: str) -> int:
    """File size, 0 for one that vanished meanwhile (a temp file of a page being processed)."""
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def _db_summary(db_path: str) -> list[dict]:
    con = sqlite3.connect(db_path)
    try:
        rows = con.execute("SELECT id, name FROM projects ORDER BY name").fetchall()
        out = []
        for pid, name in rows:
            ch = con.execute("SELECT COUNT(*) FROM chapters WHERE project_id = ?", (pid,)).fetchone()[0]
            pg = con.execute("SELECT COUNT(*) FROM pages p JOIN chapters c ON c.id = p.chapter_id WHERE c.project_id = ?", (pid,)).fetchone()[0]
            co = con.execute("SELECT COUNT(*) FROM corrections WHERE project_id = ?", (pid,)).fetchone()[0]
            gl = con.execute("SELECT COUNT(*) FROM glossary_terms WHERE project_id = ?", (pid,)).fetchone()[0]
            out.append({"name": name, "chapters": ch, "pages": pg, "corrections": co, "glossary_terms": gl})
        return out
    finally:
        con.close()


def _sanitized_settings() -> dict:
    """settings.json for the bundle: no path of this machine, no API key (those go sealed - _sealed_payload)."""
    data = json.loads(json.dumps(load_settings()))             # deep copy
    data.pop("app_root_dir", None)                              # a path of THIS machine - never exported
    models_dir = data.get("models_dir", "")
    if models_dir and os.path.isabs(models_dir):
        data["models_dir"] = ""                                 # absolute path of this machine
    for provider in (data.get("providers") or {}).values():
        for key in provider.get("keys", []):
            key["api_key"] = ""
    return data


def _sealed_payload() -> tuple[dict, list[str]]:
    """
    What goes sealed into the bundle: {"keys": [{"provider", "label", "api_key"}], "env_b64": the .env file} - the keys
    decrypted (core/secret_store.reveal). A key that cannot be decrypted on this account is listed with
    "unreadable": true and no secret, so the import can say which one to paste again. -> (payload, unreadable ids)
    """
    keys, unreadable = [], []
    for name, provider in (load_settings().get("providers") or {}).items():
        for k in (provider or {}).get("keys", []) or []:
            label = k.get("label") or "default"
            plain = secret_store.reveal(k.get("api_key") or "")
            if plain is None:
                keys.append({"provider": name, "label": label, "api_key": "", "unreadable": True})
                unreadable.append(f"{name}/{label}")
            elif plain:
                keys.append({"provider": name, "label": label, "api_key": plain})
    payload = {"keys": keys}
    env_file = _find_env_file()
    if env_file:
        with open(env_file, "rb") as f:
            payload["env_b64"] = base64.b64encode(f.read()).decode("ascii")
    return payload, unreadable


def open_sealed(path: str, password: str) -> dict:
    """
    The sealed API keys (+ .env) of a backup, opened with the password - nothing is changed. BackupPasswordError when
    the password is wrong, BackupError when the backup has no sealed keys or they are damaged.
    """
    inspect_backup(path)                                        # a zip with our manifest - or a clear error
    with _open_zip(path) as zf:
        try:
            info = zf.getinfo(M_SEALED)
        except KeyError:
            raise BackupError("This backup has no API keys protected with a password.") from None
        if info.file_size > SEALED_MAX_BYTES:
            raise BackupError("The file with the API keys in this backup is damaged (too large).")
        try:
            envelope = json.loads(zf.read(info))
        except ValueError:
            raise BackupError("The file with the API keys in this backup is damaged.") from None
    try:
        sealed = secret_store.unseal(envelope, password or "")
    except secret_store.WrongPassword:
        raise BackupPasswordError("Wrong password for the API keys in this backup.") from None
    except ValueError as e:
        raise BackupError("The API keys in this backup cannot be read ({error}).", error=e) from None
    if not isinstance(sealed, dict) or not isinstance(sealed.get("keys", []), list):
        raise BackupError("The API keys in this backup cannot be read (unexpected content).")
    if sealed.get("env_b64") is not None:
        try:
            base64.b64decode(sealed["env_b64"], validate=True)
        except (TypeError, ValueError):
            raise BackupError("The API keys in this backup cannot be read (damaged .env).") from None
    return sealed


def _apply_sealed_keys(imported: dict, sealed: dict) -> list[str]:
    """Put the sealed keys back into the bundle's settings (blank there) by provider + label. -> keys to paste again."""
    secrets = {(k.get("provider"), k.get("label")): k for k in sealed.get("keys", []) if isinstance(k, dict)}
    again = []
    for name, provider in (imported.get("providers") or {}).items():
        for k in (provider or {}).get("keys", []) or []:
            label = k.get("label") or "default"
            found = secrets.get((name, label)) or {}
            k["api_key"] = str(found.get("api_key") or "")
            if found.get("unreadable"):
                again.append(f"{label} ({name})")
    return again


def _drop_encrypted_keys(imported: dict) -> list[str]:
    """
    Blank every already-encrypted key value ("dpapi1:...") of an imported settings.json -> the keys to paste again.
    The app never puts one into a backup (older bundles: plain keys, newer: sealed), and the backend would decrypt it
    for whoever made the bundle: a copy of the user's settings.json + a "backup" with a server address of their choice
    (OpenAI-compatible) = the key sent there with the next translation. Only save_settings encrypts.
    """
    dropped = []
    for name, provider in (imported.get("providers") or {}).items():
        if not isinstance(provider, dict):
            continue
        for k in provider.get("keys", []) or []:
            if isinstance(k, dict) and secret_store.is_protected(str(k.get("api_key") or "").strip()):
                k["api_key"] = ""
                dropped.append(f"{k.get('label') or 'default'} ({name})")
        if secret_store.is_protected(str(provider.get("api_key") or "").strip()):     # the old one key per provider
            provider["api_key"] = ""
            dropped.append(name)
    return dropped


def _current_has_data() -> bool:
    if not os.path.exists(DATABASE_PATH):
        return False
    try:
        con = sqlite3.connect(DATABASE_PATH)
        try:
            return con.execute("SELECT COUNT(*) FROM projects").fetchone()[0] > 0
        finally:
            con.close()
    except sqlite3.Error:
        return False


def _busy_pages() -> int:
    """Pages being worked on: queued / processing in the database, or being translated right now (run_progress)."""
    from services import run_progress
    return max(_pages_in_process(), len(run_progress.active()))


def _pages_in_process() -> int:
    if not os.path.exists(DATABASE_PATH):
        return 0
    try:
        con = sqlite3.connect(DATABASE_PATH)
        try:
            return con.execute("SELECT COUNT(*) FROM pages WHERE status IN ('queued','processing')").fetchone()[0]
        finally:
            con.close()
    except sqlite3.Error:
        return 0


def check_password(password: str | None) -> None:
    """BackupError when the password for the API keys of a new backup is too short."""
    if len(password or "") < secret_store.MIN_PASSWORD:
        raise BackupError("Type a password of at least {n} characters to put the API keys into the backup.",
                          n=secret_store.MIN_PASSWORD)


def _refuse_import(busy_pages: int, target_has_data: bool, mode: str) -> None:
    """BackupError when importing now would hit pages being worked on, or projects nobody agreed to replace."""
    if busy_pages:
        raise BackupError("Pages are being processed or translated right now ({n}). Wait until they are finished, then "
                          "import - nothing was changed.", n=busy_pages)
    if target_has_data and mode != "replace":
        raise BackupError("This installation already contains projects. Choose 'replace' to import (the current data "
                          "is moved aside, not deleted).")


# ------------------------------------------------------------------ export

def _write_member(z: zipfile.ZipFile, source: str, arcname: str, job: dict) -> None:
    """ZipFile.write in pieces: progress inside a big file (a model of 200 MB), and a pause / cancel is noticed there."""
    info = zipfile.ZipInfo.from_file(source, arcname, strict_timestamps=False)
    info.compress_type = zipfile.ZIP_STORED if arcname.lower().endswith(_STORE_EXT) else zipfile.ZIP_DEFLATED
    with open(source, "rb") as src, z.open(info, "w") as out:
        while chunk := src.read(_CHUNK):
            _checkpoint(job)
            out.write(chunk)
            job["done_bytes"] += len(chunk)


def create_backup(job: dict, dest_path: str, include_secrets: bool = False, include_models: bool = False,
                  include_logs: bool = False, browser_prefs: dict | None = None,
                  include_research: bool = False, secrets_password: str | None = None) -> dict:
    """
    Write the bundle (module doc). include_secrets needs secrets_password: the API keys and .env are sealed with it
    (M_SEALED) - never written to the zip as plain text.
    """
    dest_path = os.path.abspath(dest_path)
    if not dest_path.lower().endswith(".zip"):
        dest_path += ".zip"
    folder = os.path.dirname(dest_path)
    if not os.path.isdir(folder):
        raise BackupError("Destination folder does not exist: {folder}", folder=folder)
    if is_inside(dest_path, WORKSPACE_DIR):                     # another drive = fine (commonpath used to raise)
        raise BackupError("Choose a destination OUTSIDE the workspace folder (the backup would contain itself).")
    if include_secrets:
        check_password(secrets_password)

    _allow_stop(job)
    tmpdir = tempfile.mkdtemp(prefix="okt_export_")
    part = dest_path + ".part"
    try:
        # 1. consistent DB snapshot (works while the app is running and the DB is in WAL mode)
        job["step"] = "database snapshot"
        snap = os.path.join(tmpdir, "db.sqlite")
        src = sqlite3.connect(DATABASE_PATH)
        dst = sqlite3.connect(snap)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
        projects = _db_summary(snap)
        _checkpoint(job)

        # 2. file plan
        job["step"] = "scanning files"
        plan: list[tuple[str, str]] = []                        # (source file, name inside zip)
        settings_path = os.path.join(tmpdir, "settings.json")
        with open(settings_path, "w", encoding="utf-8") as f:
            json.dump(_sanitized_settings(), f, indent=2, ensure_ascii=False)
        plan += [(snap, M_DB), (settings_path, M_SETTINGS)]
        sealed_info, unreadable = None, []
        if include_secrets:
            job["step"] = "encrypting the API keys"
            payload, unreadable = _sealed_payload()
            sealed_path = os.path.join(tmpdir, "keys.sealed.json")
            with open(sealed_path, "w", encoding="utf-8") as f:
                json.dump(secret_store.seal(payload, secrets_password), f, indent=2)
            plan.append((sealed_path, M_SEALED))
            sealed_info = {"keys": sum(1 for k in payload["keys"] if k.get("api_key")), "env": "env_b64" in payload}
            job["step"] = "scanning files"
        if os.path.isdir(WORKSPACE_DIR):
            plan += [(p, P_WORKSPACE + os.path.relpath(p, WORKSPACE_DIR).replace(os.sep, "/")) for p in _walk_files(WORKSPACE_DIR)]
        if os.path.isdir(_fonts_dir()):
            plan += [(p, P_FONTS + os.path.relpath(p, _fonts_dir()).replace(os.sep, "/")) for p in _walk_files(_fonts_dir())]
        if os.path.isdir(lang_dir()):
            plan += [(p, P_LANG + os.path.relpath(p, lang_dir()).replace(os.sep, "/")) for p in _walk_files(lang_dir())]
        if include_models:
            folders = dict(cache_dirs())
            own = os.path.normcase(os.path.abspath(_app_models_dir()))
            # a models_dir setting can point INTO <app root>/models - then those caches are already in the list
            if os.path.isdir(_app_models_dir()) and not any(
                    os.path.normcase(os.path.abspath(f)).startswith(own + os.sep) for f in folders.values()):
                folders[APP_MODELS_LABEL] = _app_models_dir()
            for label, folder_ in folders.items():
                if os.path.isdir(folder_):
                    plan += [(p, f"{P_MODELS}{label}/" + os.path.relpath(p, folder_).replace(os.sep, "/")) for p in _walk_files(folder_)]
        logs_dir = os.path.join(APP_ROOT_DIR, "logs")
        if include_logs and os.path.isdir(logs_dir):
            plan += [(p, P_LOGS + os.path.relpath(p, logs_dir).replace(os.sep, "/")) for p in _walk_files(logs_dir)]
        has_research = include_research and os.path.isdir(research_dir()) and any(_walk_files(research_dir()))
        if has_research:
            plan += [(p, P_RESEARCH + os.path.relpath(p, research_dir()).replace(os.sep, "/"))
                     for p in _walk_files(research_dir())]
        _checkpoint(job)
        prefs = _clean_browser_prefs(browser_prefs) if browser_prefs is not None else {}
        if prefs:
            prefs_path = os.path.join(tmpdir, "browser_prefs.json")
            with open(prefs_path, "w", encoding="utf-8") as f:
                json.dump(prefs, f, indent=2, ensure_ascii=False)
            plan.append((prefs_path, M_BROWSER))
        job["total_bytes"] = sum(_size(p) for p, _ in plan)

        manifest = {
            "format_version": FORMAT_VERSION, "app_version": APP_VERSION,
            "created_at": datetime.now(timezone.utc).isoformat(), "source_platform": platform.system(),
            # has_secrets / has_env = PLAIN keys / env/.env (older bundles); now always false - see sealed_secrets
            "has_secrets": False, "has_env": False, "sealed_secrets": sealed_info,
            "has_models": bool(include_models),
            "has_logs": bool(include_logs), "has_browser_prefs": bool(prefs), "has_research": bool(has_research),
            "file_count": len(plan), "total_bytes": job["total_bytes"],
            "projects": projects,
        }

        # 3. write
        job["step"] = "writing archive"
        written = 0
        with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as z:
            z.writestr(M_MANIFEST, json.dumps(manifest, indent=2, ensure_ascii=False))
            for source, arcname in plan:
                _checkpoint(job)
                try:
                    _write_member(z, source, arcname, job)
                except FileNotFoundError:                      # a temp file vanished mid-scan (OCR running): skip it
                    continue
                written += 1
        _checkpoint(job, last=True)
        os.replace(part, dest_path)
    except Exception:
        if os.path.exists(part):
            os.remove(part)
        raise
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    size = os.path.getsize(dest_path)
    message = f"Exported {len(projects)} project(s), {written} file(s), {size / (1024 * 1024):.1f} MB to {dest_path}"
    if sealed_info is not None:
        message += f". API keys: {sealed_info['keys']}, protected with the password"
    if unreadable:
        message += (f". Not in the backup (they cannot be read on this Windows account - paste them again there): "
                    f"{', '.join(unreadable)}")
    return {"message": message, "path": dest_path, "manifest": manifest, "projects": len(projects), "files": written,
            "size": size, "keys": sealed_info["keys"] if sealed_info is not None else None, "unreadable_keys": unreadable}


# ------------------------------------------------------------------ import

def _open_zip(path: str) -> zipfile.ZipFile:
    """
    The backup zip, with its file names read right. This app's export (Python's zipfile) marks non-ASCII names as
    UTF-8. A zip made AGAIN after the user unpacked it and changed something - Windows "Send to > Compressed folder",
    7-Zip - keeps Polish names in the console code page (cp852) without that mark, and zipfile reads unmarked names
    as cp437: "Rozdział_1" came out as "Rozdzia│_1" and the project folders no longer matched the database. Unmarked
    non-ASCII names are read with this computer's OEM code page instead (the one those tools wrote).
    """
    zf = zipfile.ZipFile(path)
    if sys.platform == "win32" and any(not (i.flag_bits & 0x800) and not i.filename.isascii() for i in zf.infolist()):
        import ctypes
        zf.close()
        zf = zipfile.ZipFile(path, metadata_encoding=f"cp{ctypes.windll.kernel32.GetOEMCP()}")
    return zf


def _read_json(path: str, what: str):
    """A JSON file of the unpacked backup. "utf-8-sig": Notepad saves with a BOM, which plain utf-8 json refuses."""
    try:
        with open(path, "r", encoding="utf-8-sig") as f:
            return json.load(f)
    except (OSError, UnicodeDecodeError, ValueError) as e:
        raise BackupError("{file} in this backup cannot be read ({error}) - was it changed by hand? "
                          "Nothing was imported.", file=what, error=f"{type(e).__name__}: {e}") from None


def _read_manifest(zf: zipfile.ZipFile) -> dict:
    try:
        raw = zf.read(M_MANIFEST)
    except KeyError:
        # unpacked, changed, and the FOLDER zipped again: everything is one level down ("backup_x/manifest.json")
        nested = [n for n in zf.namelist() if n.count("/") == 1 and n.endswith("/" + M_MANIFEST)]
        if nested:
            raise BackupError("The backup's files are inside the folder \"{folder}\" of this zip. "
                              "Zip the files themselves: open that folder, select everything in it, then Send to > "
                              "Compressed (zipped) folder.", folder=nested[0].split("/")[0]) from None
        raise BackupError("This is not an OpenKeyTranslate backup (manifest.json is missing).") from None
    try:
        manifest = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError):
        manifest = None
    if not isinstance(manifest, dict) or not isinstance(manifest.get("format_version", 0), int):
        raise BackupError("manifest.json in this backup is damaged (not the JSON the app wrote) - was it changed by hand?")
    if manifest.get("format_version", 0) > FORMAT_VERSION:
        raise BackupError("Backup format {found} is newer than this app understands ({known}). Update the app first.",
                          found=manifest["format_version"], known=FORMAT_VERSION)
    return manifest


def inspect_backup(path: str) -> dict:
    """What is inside, and what importing it here would do. Reads only the manifest."""
    if not os.path.isfile(path) or not zipfile.is_zipfile(path):
        raise BackupError("That file is not a zip archive.")
    with _open_zip(path) as zf:
        manifest = _read_manifest(zf)
    existing = _current_has_data()
    return {"manifest": manifest, "target_has_data": existing, "busy_pages": _busy_pages(),
            "needs_replace": existing, "workspace": WORKSPACE_DIR, "database": DATABASE_PATH}


def _safe_extract(zf: zipfile.ZipFile, staging: str, job: dict) -> None:
    root = os.path.realpath(staging)
    members = [m for m in zf.infolist() if not m.is_dir()]
    job["total_bytes"] = sum(m.file_size for m in members)
    for m in members:
        target = os.path.realpath(os.path.join(staging, m.filename))
        if not is_inside(target, root):                         # zip-slip: "../../x" or absolute names (any drive)
            raise BackupError("Unsafe path in archive: {name}", name=m.filename)
        _checkpoint(job)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with zf.open(m) as src, open(target, "wb") as out:
            while chunk := src.read(_CHUNK):
                _checkpoint(job)
                out.write(chunk)
                job["done_bytes"] += len(chunk)


def _free_stamp() -> str:
    """
    Time stamp of one import's folders (staging, pre_import_backup_<stamp>) that no earlier import used. With the
    plain second, two imports in the same second shared pre_import_backup_...: the second one's database copy
    replaced the first one's (shutil.move overwrites a file) - found 15.12.2026 by tests/test_api.py BackupKeys.
    """
    base = time.strftime("%Y%m%d-%H%M%S")
    stamp, n = base, 1
    while any(os.path.exists(os.path.join(APP_ROOT_DIR, f"{prefix}{stamp}"))
              for prefix in ("pre_import_backup_", "_import_staging_")):
        n += 1
        stamp = f"{base}-{n}"
    return stamp


def restore_backup(job: dict, path: str, mode: str = "fresh", restore_settings: bool = True,
                   restore_env: bool = True, secrets_password: str | None = None) -> dict:
    """
    Import the bundle (module doc). Sealed API keys are used only with secrets_password - checked before anything is
    touched; without it the current keys stay.
    """
    info = inspect_backup(path)
    manifest = info["manifest"]
    _refuse_import(info["busy_pages"], info["target_has_data"], mode)
    sealed = open_sealed(path, secrets_password) if manifest.get("sealed_secrets") and secrets_password else None

    stamp = _free_stamp()
    staging = os.path.join(APP_ROOT_DIR, f"_import_staging_{stamp}")
    aside = os.path.join(APP_ROOT_DIR, f"pre_import_backup_{stamp}")
    moved: list[tuple[str, str]] = []                            # (original, where it went) for rollback
    _allow_stop(job)
    try:
        job["step"] = "unpacking"
        os.makedirs(staging)
        with _open_zip(path) as zf:
            _safe_extract(zf, staging, job)

        job["step"] = "checking the database"
        staged_db = os.path.join(staging, *M_DB.split("/"))
        if not os.path.isfile(staged_db):
            raise BackupError("The backup has no database.")
        con = sqlite3.connect(staged_db)
        try:
            if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BackupError("The database inside the backup is damaged (integrity check failed).")
            if not con.execute("SELECT 1 FROM sqlite_master WHERE name = 'projects'").fetchone():
                raise BackupError("The database inside the backup has no 'projects' table.")
        except sqlite3.DatabaseError as e:                       # replaced by another file: "file is not a database"
            raise BackupError("The database inside the backup cannot be opened ({error}) - nothing was imported.",
                              error=e) from None
        finally:
            con.close()

        staged_settings = os.path.join(staging, *M_SETTINGS.split("/"))
        imported = None
        if restore_settings and os.path.isfile(staged_settings):
            imported = _read_json(staged_settings, "settings/settings.json")
            if not isinstance(imported, dict):
                raise BackupError("settings/settings.json in this backup is not a settings file - nothing was imported.")

        staged_ws = os.path.join(staging, "workspace")
        staged_names = os.listdir(staged_ws) if os.path.isdir(staged_ws) else []

        # nothing of the user's data was touched up to here; from here on the import can only be finished. The checks
        # are made again: unpacking takes minutes (paused: as long as the user likes) and the app works meanwhile
        _checkpoint(job, last=True)
        _refuse_import(_busy_pages(), _current_has_data(), mode)
        job["step"] = "installing"
        from core.database import engine
        engine.dispose()                                         # release the live DB file before replacing it
        os.makedirs(aside, exist_ok=True)

        def move_aside(p: str, label: str) -> None:
            if os.path.exists(p):
                dest = os.path.join(aside, label)
                shutil.move(p, dest)
                moved.append((p, dest))

        if mode == "replace":
            for suffix in ("", "-wal", "-shm"):
                move_aside(DATABASE_PATH + suffix, "db" + suffix + ".bak")
            move_aside(WORKSPACE_DIR, "projects_workspace")
        else:
            conflicts = [n for n in staged_names if os.path.exists(os.path.join(WORKSPACE_DIR, n))]
            if conflicts:
                raise BackupError("Folders already exist in the workspace: {names}", names=", ".join(conflicts[:5]))
            for suffix in ("-wal", "-shm"):
                if os.path.exists(DATABASE_PATH + suffix):
                    os.remove(DATABASE_PATH + suffix)
            if os.path.exists(DATABASE_PATH):
                move_aside(DATABASE_PATH, "db.bak")              # empty DB of a fresh install

        os.makedirs(WORKSPACE_DIR, exist_ok=True)
        shutil.copy2(staged_db, DATABASE_PATH)
        for name in staged_names:
            shutil.move(os.path.join(staged_ws, name), os.path.join(WORKSPACE_DIR, name))

        # models (merge, never overwrite what is already there)
        for label, target in {**cache_dirs(), APP_MODELS_LABEL: _app_models_dir()}.items():
            src = os.path.join(staging, "models", label)
            if os.path.isdir(src):
                shutil.copytree(src, target, dirs_exist_ok=True)

        notes: list[dict] = []                                   # {"code": a key of NOTES, "n"?, "names"?}
        # fonts and language files: added next to those already here; a file with the same name stays as it is
        for part, target in (("fonts", _fonts_dir()), ("lang", lang_dir())):
            staged_part = os.path.join(staging, part)
            if not os.path.isdir(staged_part):
                continue
            added = 0
            for src in _walk_files(staged_part):
                dest = os.path.join(target, os.path.relpath(src, staged_part))
                if not os.path.exists(dest):
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    shutil.copy2(src, dest)
                    added += 1
            if added:
                notes.append({"code": part, "n": added})

        notes += _restore_research(os.path.join(staging, "research"), stamp)

        # settings: imported values, but THIS machine's workspace root stays; keys only if the bundle carried them
        # (older bundles: plain in its settings.json; newer: sealed, opened with the password above)
        if imported is not None:                                 # read and checked above, before anything moved
            current = load_settings()
            if sealed is not None:
                again = _apply_sealed_keys(imported, sealed)
                if again:
                    notes.append({"code": "keys_unreadable", "names": again})
            keep_keys = not manifest.get("has_secrets") and sealed is None
            if not keep_keys:
                dropped = _drop_encrypted_keys(imported)
                if dropped:
                    notes.append({"code": "keys_dropped", "names": dropped})
            for key, value in imported.items():
                # without keys in the bundle the current key pool stays whole: its keys, order and pool switch
                if key in ("app_root_dir",) or (key in ("providers", "key_order", "active_provider") and keep_keys):
                    continue
                current[key] = value
            if keep_keys:
                notes.append({"code": "keys_locked" if manifest.get("sealed_secrets") else "keys_absent"})
            save_settings(current)                               # encrypts the imported keys for this Windows account
        staged_env = os.path.join(staging, *M_ENV.split("/"))
        sealed_env = (sealed or {}).get("env_b64")
        if restore_env and (os.path.isfile(staged_env) or sealed_env):
            env_target = _env_target()
            if os.path.exists(env_target):
                shutil.copy2(env_target, env_target + ".bak")
            if sealed_env:
                with open(env_target, "wb") as f:
                    f.write(base64.b64decode(sealed_env))
            else:
                shutil.copy2(staged_env, env_target)
            notes.append({"code": "env"})

        # browser preferences: handed back to the page (it writes them into this browser's localStorage)
        browser_prefs = {}
        staged_prefs = os.path.join(staging, *M_BROWSER.split("/"))
        if os.path.isfile(staged_prefs):
            try:
                with open(staged_prefs, "r", encoding="utf-8-sig") as f:
                    browser_prefs = _clean_browser_prefs(json.load(f))
            except (OSError, ValueError):
                notes.append({"code": "prefs_unreadable"})

        job["step"] = "reconciling"
        report = _post_import_reconcile()
    except Exception:
        # roll back whatever was moved aside so the old data is live again
        try:
            from core.database import engine
            engine.dispose()
            for suffix in ("", "-wal", "-shm"):
                if os.path.exists(DATABASE_PATH + suffix) and any(o == DATABASE_PATH + suffix for o, _ in moved):
                    os.remove(DATABASE_PATH + suffix)
            if any(o == WORKSPACE_DIR for o, _ in moved) and os.path.isdir(WORKSPACE_DIR):
                shutil.rmtree(WORKSPACE_DIR, ignore_errors=True)
            for original, dest in reversed(moved):
                if os.path.exists(dest):
                    shutil.move(dest, original)
        except Exception as rb:                                  # pragma: no cover - last resort
            print(f"[BACKUP] ROLLBACK FAILED: {rb}. Old data is in {aside}")
        raise
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        if os.path.isdir(aside) and not os.listdir(aside):
            os.rmdir(aside)

    projects = len(manifest.get("projects") or [])
    msg = f"Imported {projects} project(s)."
    if moved:
        msg += f" The previous data was moved to {aside}."
    return {"message": msg, "projects": projects, "notes": [_note_text(n) for n in notes], "note_details": notes,
            "reconcile": report, "aside": aside if moved else None, "browser_prefs": browser_prefs}


NOTES = {
    "fonts": "{n} font file(s) added to the app's font folder",
    "lang": "{n} language file(s) added to the app's lang folder",
    "research_added": "research results restored: {names}",
    "research_beside": "research results already here were kept; the imported copies are next to them: {names}",
    "keys_unreadable": "keys without their secret (the computer that made the backup could not read them) - paste them "
                       "again: {names}",
    "keys_dropped": "keys saved encrypted inside the backup were left out (a backup carries keys as typed or sealed "
                    "with its password) - paste them again: {names}",
    "keys_locked": "API keys of the backup were not imported (no password given) - your current keys were kept",
    "keys_absent": "API keys were not in the backup - your current keys were kept",
    "env": ".env restored (restart the backend for it to take effect)",
    "prefs_unreadable": "the browser preferences in the backup could not be read - skipped",
}
"""What an import did besides the projects (English). The page says each code in its own words: backupNote() of
js/settings.js - a new code needs its text there (tests/test_project_rules.py checks it)."""


def _note_text(note: dict) -> str:
    return NOTES[note["code"]].format(n=note.get("n"), names=", ".join(note.get("names") or []))


def _restore_research(staged: str, stamp: str) -> list[dict]:
    """
    Research run folders of the bundle -> <app root>/research. A folder that is not here yet is moved in; one that is
    (the same run, maybe further along on this computer) stays untouched and the imported copy goes next to it as
    <name>_imported_<stamp> - the replay script resumes from its files, so two runs must never be mixed.
    Loose files at the top of research/ follow the same rule.
    """
    if not os.path.isdir(staged):
        return []
    target_root = research_dir()
    os.makedirs(target_root, exist_ok=True)
    added, beside = [], []
    for name in sorted(os.listdir(staged)):
        src, dest = os.path.join(staged, name), os.path.join(target_root, name)
        if os.path.exists(dest):
            stem, ext = os.path.splitext(name) if os.path.isfile(src) else (name, "")
            dest = os.path.join(target_root, f"{stem}_imported_{stamp}{ext}")
            beside.append(os.path.basename(dest))
        else:
            added.append(name)
        shutil.move(src, dest)
    notes = []
    if added:
        notes.append({"code": "research_added", "names": added})
    if beside:
        notes.append({"code": "research_beside", "names": beside})
    return notes


def _post_import_reconcile() -> dict:
    """Bring the imported DB up to this version's schema and make the DB agree with the files on disk."""
    from core.database import SessionLocal, init_db
    from models.models import Page
    from services.reconcile import reconcile_chapters, reconcile_projects
    init_db()                                                    # create missing tables, add missing columns
    db = SessionLocal()
    try:
        projects = reconcile_projects(db)
        chapters = reconcile_chapters(db)
        stale = db.query(Page).filter(Page.status.in_(("queued", "processing"))).update(
            {Page.status: "pending"}, synchronize_session=False)
        db.commit()
        return {"projects": projects, "chapters": chapters, "stale_reset": stale}
    finally:
        db.close()
