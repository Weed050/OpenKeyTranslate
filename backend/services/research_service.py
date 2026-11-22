
# backend/services/research_service.py

"""
The research folder (<app root>/research): outputs of the thesis scripts - replay_<project>/ (scripts/replay_examples.py:
bubbles.jsonl, requests.jsonl, run_info.json, summary.json/.csv), work_<project>/ (scripts/work_metrics.py),
hints_<project>/ (scripts/hint_methods.py) and pairwise_<name>/ (scripts/pairwise_eval.py: key.json, the raters'
results_*.json, summary.json; the rater's rate_<name>.html is not served - only .json/.jsonl/.csv are).

Why one module: three places need the same folder and the same rules - the Backup (the folder was not in the zip,
so moving to another computer lost a replay that had cost weeks of free-tier requests), Settings > Storage (it was not
listed at all) and the "Study results" page (research.html), which reads the files through the API instead of a
drag & drop of the folder.

Reading is limited to files DIRECTLY inside one sub-folder, with plain names and the extensions the scripts write -
replay files hold the full texts of the manga, so nothing else of the disk is served. The API is local only (main.py
CORS: 127.0.0.1 / localhost pages), the same as every other endpoint that returns page texts.
"""

import os
import re

from core.config import APP_ROOT_DIR
from utils.paths import is_inside

_NAME = re.compile(r"^[\w][\w .\-]{0,120}$")          # one folder / file name, no separators, no ".." on its own
READABLE_EXT = (".json", ".jsonl", ".csv")
MAX_FILE_BYTES = 64 * 1024 * 1024                       # bubbles.jsonl of a whole volume is ~1-2 MB


def research_dir() -> str:
    return os.path.join(APP_ROOT_DIR, "research")


def list_runs() -> dict:
    """Every sub-folder with its readable files: {"folder", "runs": [{"name", "kind", "files": [{name, size, mtime}]}]}."""
    root = research_dir()
    runs = []
    if os.path.isdir(root):
        for entry in sorted(os.scandir(root), key=lambda e: e.name.lower()):
            if not entry.is_dir() or not _NAME.match(entry.name):
                continue
            files = []
            for f in sorted(os.scandir(entry.path), key=lambda e: e.name.lower()):
                if f.is_file() and _NAME.match(f.name) and f.name.lower().endswith(READABLE_EXT):
                    st = f.stat()
                    files.append({"name": f.name, "size": st.st_size, "mtime": st.st_mtime})
            kind = next((k for k in ("replay", "work", "hints", "pairwise") if entry.name.startswith(k + "_")), "other")
            runs.append({"name": entry.name, "kind": kind, "files": files})
    return {"folder": root, "runs": runs}


def file_path(folder: str, name: str) -> str:
    """Absolute path of research/<folder>/<name>; ValueError for anything else (other folders, nesting, other types)."""
    if not (_NAME.match(folder or "") and _NAME.match(name or "")) or not name.lower().endswith(READABLE_EXT):
        raise ValueError("Not a research file name.")
    root = research_dir()
    path = os.path.join(root, folder, name)
    if not is_inside(path, os.path.join(root, folder), real=True) or not os.path.isfile(path):
        raise FileNotFoundError(f"No such research file: {folder}/{name}")
    if os.path.getsize(path) > MAX_FILE_BYTES:
        raise ValueError(f"{folder}/{name} is larger than {MAX_FILE_BYTES // (1024 * 1024)} MB.")
    return path
