
# backend/scripts/build_docs.py

"""
Build the pdoc HTML documentation into docs/ WITHOUT leaking secrets.

pdoc imports every module and prints the VALUE of every module-level variable. Run plainly it once put the whole
settings.json - Groq key included - into docs/core/config.html and docs/search.js, which are public (GitHub repo +
GitHub Pages). This script:
  1. sets OKT_DOCS_BUILD=1, so core/config.py uses DEFAULT_SETTINGS (empty keys, temp data folder) and never reads
     settings.json;
  2. builds into a temporary folder;
  3. scans every generated file for API-key patterns AND for the real key values from settings.json / .env (so a
     key of an unknown format is caught too; encrypted keys are decrypted for the search) and STOPS without touching
     docs/ if anything is found;
  4. replaces the Windows user name in the paths pdoc printed (the docs-mode temp folder, the database URL, the
     default data folder - all under the home folder of whoever builds the docs) with USER;
  5. only then copies the result into docs/ (hand-written files such as docs/ARCHITECTURE_API.md are kept).

Usage (from backend/):
    python scripts/build_docs.py                 # default module list (same as the published docs)
    python scripts/build_docs.py core models     # only these modules
Requires: pip install pdoc
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_DIR = os.path.dirname(BACKEND_DIR)
DOCS_DIR = os.path.join(PROJECT_DIR, "docs")
DEFAULT_MODULES = ["main", "launcher", "app_window", "uninstall", "core", "models", "routers", "services",
                   "utils"]

# Same patterns as .githooks/pre-commit
KEY_PATTERN = re.compile(
    r"gsk_[A-Za-z0-9]{20,}"                       # Groq
    r"|AIza[0-9A-Za-z_-]{30,}"                    # Google / Gemini
    r"|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}"      # OpenAI / Anthropic
    r"|hf_[A-Za-z0-9]{20,}"                       # Hugging Face
    r"|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
)


def _mask(value: str) -> str:
    return value[:6] + "..." + value[-3:] if len(value) > 12 else "***"


def _settings_candidates() -> list[str]:
    """Where settings.json can be (core/config.py SETTINGS_FILE; before 2026-10-28 it was in the project folder)."""
    app_root = (os.path.join(os.environ.get("APPDATA", ""), "OpenKeyTranslate") if os.name == "nt"
                else os.path.join(os.path.expanduser("~"), ".openkeytranslate"))
    paths = [os.environ.get("OKT_SETTINGS_FILE", ""), os.path.join(app_root, "settings.json"),
             os.path.join(app_root, "legacy_settings.json.bak"), os.path.join(PROJECT_DIR, "settings.json")]
    return [p for p in paths if p and os.path.exists(p)]


def _real_secret_values() -> list[str]:
    """
    API keys from settings.json and secret-looking entries of backend/.env - only to search for them, never printed.
    A key stored encrypted (core/secret_store.py, since 15.12.2026) is searched for both as stored and decrypted.
    """
    if BACKEND_DIR not in sys.path:
        sys.path.insert(0, BACKEND_DIR)
    from core.secret_store import reveal          # stdlib + ctypes only: does not load the app's settings
    values = []
    for settings_path in _settings_candidates():
        try:
            with open(settings_path, encoding="utf-8") as f:
                data = json.load(f)
            for provider in (data.get("providers") or {}).values():
                for stored in [k.get("api_key", "") for k in provider.get("keys", [])] + [provider.get("api_key", "")]:
                    values.append(stored)
                    plain = reveal(stored) if isinstance(stored, str) else None
                    if plain and plain != stored:
                        values.append(plain)
        except (OSError, json.JSONDecodeError, AttributeError):
            pass
    env_path = os.path.join(BACKEND_DIR, ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8", errors="replace") as f:
            for line in f:
                name, _, value = line.partition("=")
                if re.search(r"KEY|TOKEN|SECRET|PASSWORD", name, re.I):
                    values.append(value.strip().strip("\"'"))
    return [v for v in values if isinstance(v, str) and len(v) >= 8]


def scan(folder: str) -> list[str]:
    """Return 'file: masked match' for every secret found in the generated files."""
    secrets = _real_secret_values()
    hits = []
    for root, _, files in os.walk(folder):
        for name in files:
            path = os.path.join(root, name)
            with open(path, encoding="utf-8", errors="replace") as f:
                text = f.read()
            rel = os.path.relpath(path, folder)
            hits += [f"{rel}: {_mask(m.group(0))}" for m in KEY_PATTERN.finditer(text)]
            hits += [f"{rel}: value from settings.json/.env ({_mask(s)})" for s in secrets if s in text]
    return hits


# "<function RLock at 0x0000020295218B80>" (a return annotation) - a new address on every run, i.e. a changed page
# in every rebuild although its module did not change; the span markup is escaped once more inside search.js
ADDRESS_PATTERN = re.compile(r'(\bat(?:</span>)?\s+(?:<span class=\\?"mh\\?">)?)0x[0-9A-Fa-f]{8,16}\b')


def hide_home(folder: str) -> int:
    """
    Replace the builder's user name in home-folder paths of the generated files with USER; return how many.

    pdoc prints the value of module variables, and some are paths made at import time (core/config.py APP_ROOT_DIR
    and the docs-mode temp folder, core/database.py's database URL) - the published pages showed the user name of the
    computer that built them. The same path comes in several spellings: as typed (C:\\Users\\name), escaped once in a
    Python repr, escaped again inside the JSON of search.js, with forward slashes in a URL.
    Object addresses ("at 0x...") become "at 0x0" in the same pass, so an unchanged module gives an unchanged page.
    """
    home = os.path.expanduser("~").rstrip("\\/")
    user = os.path.basename(home)
    parts = [p for p in re.split(r"[\\/]+", os.path.dirname(home)) if p]   # ["C:", "Users"]
    pattern = None
    if user and user.upper() != "USER" and parts:
        sep = r"(?:\\{1,4}|/)"
        pattern = re.compile(sep.join(re.escape(p) for p in parts) + sep + re.escape(user) + r"(?![\w.-])", re.I)
    count = 0
    for root, _, files in os.walk(folder):
        for name in files:
            path = os.path.join(root, name)
            with open(path, encoding="utf-8", errors="surrogateescape", newline="") as f:   # line ends kept
                text = f.read()
            new, n = pattern.subn(lambda m: m.group(0)[:-len(user)] + "USER", text) if pattern else (text, 0)
            new = ADDRESS_PATTERN.sub(r"\g<1>0x0", new)
            if new != text:
                with open(path, "w", encoding="utf-8", errors="surrogateescape", newline="") as f:
                    f.write(new)
                count += n
    return count


def main() -> int:
    modules = sys.argv[1:] or DEFAULT_MODULES
    # PYTHONHASHSEED: sets of words (glossary_service PL_FUNCTION ...) are printed in hash order, which changed with
    # every run - a fixed seed keeps unchanged modules' pages unchanged
    env = dict(os.environ, OKT_DOCS_BUILD="1", PYTHONHASHSEED="0")
    with tempfile.TemporaryDirectory(prefix="okt_docs_") as out:
        print(f"[DOCS] pdoc {' '.join(modules)} -> temp folder (settings.json is NOT read)")
        subprocess.run([sys.executable, "-m", "pdoc", "-o", out, *modules], cwd=BACKEND_DIR, env=env, check=True)
        hits = scan(out)
        if hits:
            print("[DOCS] STOP - secrets found in the generated docs, docs/ was NOT changed:")
            for h in hits:
                print("   ", h)
            return 1
        hidden = hide_home(out)
        if hidden:
            print(f"[DOCS] user name in {hidden} home-folder paths replaced with USER")
        shutil.copytree(out, DOCS_DIR, dirs_exist_ok=True)
        if not sys.argv[1:]:
            # a full build: pages of modules that no longer exist (test_main.html after the move to scripts/) would
            # stay public and linked from nowhere - only .html, so ARCHITECTURE_API.md and other own files stay
            for root, _dirs, files in os.walk(DOCS_DIR):
                for name in files:
                    path = os.path.join(root, name)
                    if name.endswith(".html") and not os.path.exists(os.path.join(out, os.path.relpath(path, DOCS_DIR))):
                        os.remove(path)
                        print(f"[DOCS] removed stale page {os.path.relpath(path, DOCS_DIR)}")
    print(f"[DOCS] OK - no secrets found, written to {DOCS_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
