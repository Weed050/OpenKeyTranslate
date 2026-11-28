# backend/services/model_setup.py

"""
First-start download of the models the app needs, with real progress, pause / resume and clear errors.

Why our own loop instead of letting the libraries download on first use:
  - PaddleOCR (PaddleX) downloads its models inside `PaddleOCR(...)`: from Hugging Face into a TEMPORARY folder that
    is moved into the cache only at the end - nothing to measure while it runs (the corner notice could only say
    "downloading, 1:20 so far"), an interrupted download starts again from zero, and it cannot be paused;
  - sentence-transformers downloads the memory model inside `SentenceTransformer(name)` - same story.
Here the same files are fetched from the same place (huggingface.co, repos PaddlePaddle/<model> and
sentence-transformers/<model>) with `huggingface_hub.hf_hub_download`, one file at a time, with a progress object
that counts the bytes and stops the download when the user presses Pause. hf_hub_download keeps the unfinished file
(*.incomplete) and continues it with an HTTP Range request next time - so Pause / Resume, a lost connection and even
closing the app keep what was downloaded. The libraries then find the files on disk and load them as before.

  - OCR models go to <paddlex cache>/official_models_partial/<model> and are moved to official_models/<model> only
    when complete: PaddleX treats an existing folder as a complete model.
  - The memory model goes to the normal Hugging Face cache (SentenceTransformer(..., local_files_only=True) reads it);
    only the files sentence-transformers needs (not the ONNX / OpenVINO / TensorFlow copies of the same weights).
  - If huggingface.co cannot be reached, services/ocr_pipeline.py still lets PaddleX try its other mirrors.

Xet (the newer Hugging Face transfer) is switched off for these downloads: its progress callbacks run inside a native
library, where stopping a file for Pause is not safe; the files are small enough (5-90 MB) for plain HTTP.
Owners: services/ocr_pipeline.PageOCR._load (key "ocr") and services/memory_service._load_model (key "memory");
GET /system/models shows both, POST /system/models/{key}/pause|resume (routers/system.py). Added 23.11.2026.
"""

from __future__ import annotations

import errno
import os
import shutil
import threading
import time
from collections import deque

# Imported HERE, by the main thread (main.py imports this module before it starts the load threads), and the lazy
# attributes resolved at once: huggingface_hub loads its submodules lazily, and the OCR thread and the memory thread
# importing it at the same moment broke each other ("cannot import name 'logging' from 'huggingface_hub'",
# "partially initialized module huggingface_hub.utils._xet") - both models failed on a first start.
from core.ocr_runtime import apply_env
apply_env()          # HF_HOME / PADDLE_PDX_CACHE_HOME from the "models_dir" setting: read by huggingface_hub at import
import huggingface_hub  # noqa: E402
from huggingface_hub import HfApi, constants as hf_constants, hf_hub_download, try_to_load_from_cache
import huggingface_hub.file_download  # noqa: F401  (the download code path, also imported up front)

KEYS = ("ocr", "memory")
PADDLE_ORG = "PaddlePaddle"
# memory model: files sentence-transformers does not need (other formats of the same weights, training script)
_SKIP_DIRS = ("onnx/", "openvino/")
_SKIP_SUFFIXES = (".bin", ".h5", ".ot", ".msgpack", ".onnx", ".py")


class Paused(Exception):
    """The user pressed Pause - what was downloaded stays on disk."""


class _Job:
    def __init__(self, key: str):
        self.key = key
        self.state = "unknown"        # unknown | ready | downloading | paused | error | off
        self.stage = None             # listing | downloading | finishing
        self.done = 0                 # bytes on disk of this download (finished files + the current one)
        self.total = 0                # bytes of every file still needed when the download started
        self.model = None             # model (repo) being downloaded now
        self.file = None
        self.step = 0                 # model i of n
        self.steps = 0
        self.error = None
        self.error_kind = None        # offline | server | disk | other
        self.started = None
        self.pause_requested = False
        self.samples: deque = deque(maxlen=40)   # (time, done) - speed over the last seconds
        self.lock = threading.Lock()  # one download of this component at a time

    def speed(self) -> float | None:
        if len(self.samples) < 2:
            return None
        (t0, d0), (t1, d1) = self.samples[0], self.samples[-1]
        return (d1 - d0) / (t1 - t0) if t1 - t0 >= 1 else None

    def info(self) -> dict:
        speed = self.speed() if self.state == "downloading" else None
        left = (self.total - self.done) / speed if speed and self.total else None
        return {"state": self.state, "stage": self.stage, "done": self.done, "total": self.total,
                "model": self.model, "file": self.file, "step": self.step, "steps": self.steps,
                "speed": round(speed) if speed else None, "seconds_left": round(left) if left is not None else None,
                "error": self.error, "error_kind": self.error_kind}


JOBS = {key: _Job(key) for key in KEYS}


def status() -> dict:
    return {key: job.info() for key, job in JOBS.items()}


def pause(key: str) -> dict:
    job = JOBS[key]
    if job.state in ("downloading", "unknown"):
        job.pause_requested = True
    return job.info()


def clear_pause(key: str) -> None:
    """Resume: the owner starts its load again (routers/system.py), which calls ensure_* again."""
    JOBS[key].pause_requested = False


# ----------------------------------------------------------------------------------------------- download loop
def _tracker(job: _Job, base: int):
    """A tqdm stand-in for hf_hub_download: counts the bytes of one file, raises Paused when asked to stop."""
    class Tracker:
        def __init__(self, *args, initial=0, **kwargs):
            job.done = base + (initial or 0)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def update(self, n=1):
            if job.pause_requested:
                raise Paused()
            job.done += n or 0
            job.samples.append((time.monotonic(), job.done))

        def close(self):
            pass

    return Tracker


def _classify(e: BaseException) -> str:
    if isinstance(e, OSError) and getattr(e, "errno", None) in (errno.ENOSPC, getattr(errno, "EDQUOT", -1)):
        return "disk"
    text = f"{type(e).__name__} {e}".lower()
    if any(s in text for s in ("connect", "getaddrinfo", "name resolution", "timed out", "timeout", "offline",
                               "network", "client has been closed", "proxy", "ssl")):
        return "offline"
    if any(s in text for s in (" 50", " 429", " 403", "http", "status")):
        return "server"
    return "other"


def _hf():
    hf_constants.HF_HUB_DISABLE_XET = True   # module docstring: plain HTTP, so Pause can stop a file safely
    # the progress object hears of each received chunk: 10 MB by default = the bar jumped in 10 MB steps and Pause
    # waited for the chunk to finish (20 s on a slow line). 256 KB: smooth bar, Pause within a moment.
    hf_constants.DOWNLOAD_CHUNK_SIZE = 256 * 1024
    return huggingface_hub


def _repo_files(repo: str, keep) -> list[tuple[str, int]]:
    _hf()
    files = []
    for item in HfApi().list_repo_tree(repo, recursive=True):
        size = getattr(item, "size", None)
        if size is None or not keep(item.path):            # folders have no size
            continue
        files.append((item.path, int(size)))
    return files


def _run(job: _Job, plan: list[tuple[str, list[tuple[str, int]], dict, callable]]) -> None:
    """plan = [(repo, files, hf_hub_download kwargs, finish())]: download every file, finish() each repo."""
    hf = _hf()
    job.state, job.stage, job.error, job.error_kind = "downloading", "downloading", None, None
    job.total = sum(size for _, files, _, _ in plan for _, size in files)
    job.done, job.steps = 0, len(plan)
    job.started = time.monotonic()
    job.samples.clear()
    base = 0
    for i, (repo, files, kwargs, finish) in enumerate(plan, 1):
        job.step, job.model = i, repo.split("/")[-1]
        for path, size in files:
            if job.pause_requested:
                raise Paused()
            job.file = path
            hf_hub_download(repo, path, tqdm_class=_tracker(job, base), **kwargs)
            base += size
            job.done = base
            job.samples.append((time.monotonic(), job.done))
        job.stage = "finishing"
        finish()
        job.stage = "downloading"
    job.file = None


def _ensure(key: str, needed, make_plan) -> bool:
    """True = the files are on disk (downloaded now or before); False = paused; raises when the download failed."""
    job = JOBS[key]
    with job.lock:
        if needed() is None:
            job.state, job.pause_requested = "ready", False
            return True
        if job.pause_requested:
            job.state = "paused"
            return False
        try:
            job.state, job.stage, job.error, job.error_kind = "downloading", "listing", None, None
            plan = make_plan()
            _run(job, plan)
        except Paused:
            job.state, job.stage = "paused", None
            print(f"[MODELS] {key}: download paused at {job.done / 1e6:.1f} of {job.total / 1e6:.1f} MB")
            return False
        except BaseException as e:                       # noqa: BLE001 - reported, the app keeps running
            job.state, job.stage = "error", None
            job.error, job.error_kind = f"{type(e).__name__}: {e}", _classify(e)
            print(f"[MODELS] {key}: download failed ({job.error_kind}): {job.error}")
            raise
        job.state, job.stage = "ready", None
        took = time.monotonic() - job.started
        print(f"[MODELS] {key}: {job.total / 1e6:.1f} MB downloaded in {took:.0f} s")
        return True


# ------------------------------------------------------------------------------------------------ OCR models
def ocr_model_names() -> list[str]:
    """The PaddleX models PaddleOCR(**paddle_kwargs()) will load (core/ocr_runtime.py) - decided WITHOUT importing
    paddle: importing it here, before the memory thread has imported torch, made torch fail to load its DLLs
    ("WinError 127 ... shm.dll") with the CUDA build. The detection model follows resolve_runtime(): the setting, else
    mobile on the CPU (CPU-only build / forced CPU) and server on an NVIDIA card. A GPU build on a PC without a usable
    card guesses wrong once at most: PaddleX then downloads the mobile model itself (without our progress)."""
    from core.ocr_runtime import DET_MODELS, _cpu_only
    from core.config import get_setting
    det = (get_setting("ocr_det_model", "auto") or "auto").lower()
    if det not in DET_MODELS:
        nvidia = os.path.exists(os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "nvcuda.dll"))
        det = "mobile" if _cpu_only() or not nvidia else "server"
    return [DET_MODELS[det], "en_PP-OCRv5_mobile_rec", "PP-LCNet_x1_0_textline_ori", "PP-LCNet_x1_0_doc_ori"]


def _paddle_dirs() -> tuple[str, str]:
    from core.ocr_runtime import cache_dirs
    root = cache_dirs()["paddlex"]
    return os.path.join(root, "official_models"), os.path.join(root, "official_models_partial")


def ocr_missing() -> list[str] | None:
    final, _ = _paddle_dirs()
    missing = [m for m in ocr_model_names() if not os.path.isdir(os.path.join(final, m))]
    return missing or None


def ensure_ocr() -> bool:
    def plan():
        final, partial = _paddle_dirs()
        steps = []
        for name in ocr_missing() or []:
            repo = f"{PADDLE_ORG}/{name}"
            part = os.path.join(partial, name)

            def finish(name=name, part=part):
                shutil.rmtree(os.path.join(part, ".cache"), ignore_errors=True)   # hf_hub_download's bookkeeping
                target = os.path.join(final, name)
                os.makedirs(final, exist_ok=True)
                if not os.path.isdir(target):          # PaddleX may have made it meanwhile (its own fallback)
                    os.replace(part, target)
            steps.append((repo, _repo_files(repo, lambda p: True), {"local_dir": part}, finish))
        return steps
    return _ensure("ocr", ocr_missing, plan)


# ------------------------------------------------------------------------------------------------ memory model
def memory_repo(name: str) -> str | None:
    """Hugging Face repo of the memory model setting, None for a local folder (nothing to download)."""
    if os.path.isdir(name):
        return None
    return name if "/" in name else f"sentence-transformers/{name}"


def memory_missing() -> str | None:
    from core.config import MEMORY_EMBEDDING_MODEL
    repo = memory_repo(MEMORY_EMBEDDING_MODEL)
    if repo is None:
        return None
    have = lambda f: isinstance(try_to_load_from_cache(repo, f), str)     # noqa: E731
    if have("modules.json") and (have("model.safetensors") or have("pytorch_model.bin")):
        return None
    return repo


def _memory_keep(path: str) -> bool:
    return not path.startswith(_SKIP_DIRS) and not path.endswith(_SKIP_SUFFIXES)


def ensure_memory() -> bool:
    def plan():
        repo = memory_missing()
        if not repo:
            return []
        files = _repo_files(repo, _memory_keep)
        if not any(p == "model.safetensors" for p, _ in files):     # an older model without safetensors
            files += [(p, s) for p, s in _repo_files(repo, lambda p: p == "pytorch_model.bin")]
        return [(repo, files, {}, lambda: None)]
    return _ensure("memory", memory_missing, plan)


def set_off(key: str, off: bool) -> None:
    """The memory switched off in Settings: nothing to download, shown as "off" (not "missing")."""
    job = JOBS[key]
    if off and job.state != "downloading":
        job.state = "off"
    elif not off and job.state == "off":
        job.state = "unknown"
