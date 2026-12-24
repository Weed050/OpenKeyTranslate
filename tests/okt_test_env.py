
# tests/okt_test_env.py

"""
Imported FIRST by every test module (before anything from backend/): the whole test run then works on throw-away
data, so no test can read or change the user's settings.json (API keys), database, projects or logs.

How:
  - one new temporary folder per run becomes APPDATA and LOCALAPPDATA, and OKT_SETTINGS_FILE points into it - the
    settings file is created there BEFORE core/config.py is imported, so config never looks at another one (and never
    moves an old settings.json out of the project folder: _move_legacy_settings() does nothing when the file exists);
  - OKT_DOCS_BUILD is switched OFF for the run: that mode (scripts/build_docs.py) freezes the settings at their
    defaults - a saved change is never read back - and shares one fixed folder (%TEMP%\\okt_docs_build) with every
    docs build, while the API tests need real settings behaviour on fresh, private data;
  - backend/.env is never loaded: python-dotenv's load_dotenv is replaced by a no-op before main.py is imported; and
    OKT_ENV_FILE points the backup (services/backup_service.py - it reads .env into a backup with the keys and writes
    it back on import) at a file in the temporary folder: on 15.12.2026 a backup test went to the real backend/.env;
  - the user's real files are fingerprinted (exists / size / modification time - never opened) when the run starts;
    test_zz_user_files_untouched.py, the last test module, compares them again - and so does the end of every run,
    also of a single test file, with a warning (the first .env write went unnoticed in such a run).

The folder is deleted when the run ends.
"""

import atexit
import glob
import os
import shutil
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(REPO, "backend")
FRONTEND = os.path.join(REPO, "frontend")


def _real_user_files() -> list[str]:
    """The files a test must never touch, from the environment as it was BEFORE this module changed it."""
    appdata = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Roaming")
    root = os.path.join(appdata, "OpenKeyTranslate")
    paths = [os.path.join(root, name) for name in ("settings.json", "settings.json.bak", "legacy_settings.json.bak")]
    # every copy core/config._protect_old_copies may rewrite (the names are listed, the files are not opened)
    paths += sorted(set(glob.glob(os.path.join(glob.escape(root), "legacy_settings.json*.bak"))) - set(paths))
    paths += [os.path.join(folder, name) for folder in (REPO, BACKEND) for name in (".env", ".env.bak")]
    paths.append(os.path.join(REPO, "settings.json"))
    if os.environ.get("OKT_SETTINGS_FILE"):
        paths.append(os.environ["OKT_SETTINGS_FILE"])
    return paths


def fingerprint(paths: list[str]) -> dict[str, tuple]:
    """path -> (exists, size, mtime_ns); the files themselves are never opened."""
    out = {}
    for p in paths:
        try:
            st = os.stat(p)
            out[p] = (True, st.st_size, st.st_mtime_ns)
        except OSError:
            out[p] = (False, 0, 0)
    return out


if "OKT_TEST_ROOT" not in os.environ or not os.path.isdir(os.environ["OKT_TEST_ROOT"]):
    USER_FILES = fingerprint(_real_user_files())
    TEST_ROOT = tempfile.mkdtemp(prefix="okt_tests_")
    roaming, local = os.path.join(TEST_ROOT, "Roaming"), os.path.join(TEST_ROOT, "Local")
    os.makedirs(os.path.join(roaming, "OpenKeyTranslate"))
    os.makedirs(local)
    settings_file = os.path.join(roaming, "OpenKeyTranslate", "settings.json")
    with open(settings_file, "w", encoding="utf-8") as f:
        f.write("{}")                        # load_settings() fills in every default and saves it
    env_file = os.path.join(TEST_ROOT, "backend", ".env")        # not created: a test that needs one writes it
    os.environ.update(APPDATA=roaming, LOCALAPPDATA=local, OKT_SETTINGS_FILE=settings_file, OKT_ENV_FILE=env_file,
                      OKT_TEST_ROOT=TEST_ROOT)
    os.environ.pop("OKT_DOCS_BUILD", None)
    _OWNER = True
else:                                        # a child process of the run (e.g. a script started by a test)
    USER_FILES, TEST_ROOT, _OWNER = {}, os.environ["OKT_TEST_ROOT"], False

SETTINGS_FILE = os.environ["OKT_SETTINGS_FILE"]
ENV_FILE = os.environ["OKT_ENV_FILE"]

# never the user's data: refuse to go on if anything above did not take
_temp = os.path.normcase(os.path.realpath(tempfile.gettempdir()))
for _var in ("APPDATA", "LOCALAPPDATA", "OKT_SETTINGS_FILE", "OKT_ENV_FILE"):
    if not os.path.normcase(os.path.realpath(os.environ[_var])).startswith(_temp + os.sep):
        raise SystemExit(f"tests/okt_test_env.py: {_var} is not a temporary folder - refusing to run the tests")

if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

try:                                         # main.py calls load_dotenv() at import: backend/.env holds secrets
    import dotenv
    dotenv.load_dotenv = lambda *args, **kwargs: False
except ImportError:
    pass


def backend_python() -> str:
    """The interpreter running the tests (the backend's venv when started the documented way)."""
    return sys.executable


def child_env(**extra) -> dict:
    """Environment for a subprocess of a test: the same throw-away folders (+ extra variables)."""
    return {**os.environ, **extra}


def changed_user_files() -> list[str]:
    """The user's files whose fingerprint differs from the start of the run (empty = untouched)."""
    now = fingerprint(list(USER_FILES))
    return [p for p in USER_FILES if now[p] != USER_FILES[p]]


def _cleanup() -> None:
    if not _OWNER:
        return
    changed = changed_user_files()
    if changed:                              # test_zz fails the full run; a single test file only gets this warning
        sys.stderr.write("\n!!! tests/okt_test_env.py: the test run CHANGED the user's own files:\n"
                         + "".join(f"!!!   {p}\n" for p in changed))
    import logging
    logging.shutdown()
    try:
        import faulthandler
        faulthandler.disable()
    except Exception:
        pass
    app_logging = sys.modules.get("core.app_logging")
    crash_file = getattr(app_logging, "_crash_file", None)        # logs/crash.log stays open for native crashes
    if crash_file is not None:
        try:
            crash_file.close()
        except Exception:
            pass
    db = sys.modules.get("core.database")
    if db is not None and hasattr(db, "engine"):
        try:
            db.engine.dispose()
        except Exception:
            pass
    shutil.rmtree(TEST_ROOT, ignore_errors=True)


atexit.register(_cleanup)
