
# backend/core/ocr_runtime.py

"""
OCR runtime selection (CPU / GPU) from settings.json instead of hand-editing services/ocr_pipeline.py.

Before: switching between the CPU and GPU build meant commenting/uncommenting environment variables and changing
device='gpu' in the source (and a machine without a GPU crashed on import). Now:

  ocr_device       "auto" (default) | "cpu" | "gpu"      auto = GPU when this Paddle build + machine have CUDA, else CPU.
                                                         "gpu" on a machine without CUDA falls back to CPU with a warning
                                                         (health banner) instead of crashing the backend.
  ocr_cpu_threads  0 = library default, N = OMP_NUM_THREADS / cpu_threads
  ocr_mkldnn       false (default). oneDNN acceleration; on some CPU/Paddle combinations it fails inside the executor
                   ("ConvertPirAttribute2RuntimeAttribute not support ..."), so it is OFF unless you switch it on.
  ocr_det_model    "auto" (default) | "server" | "mobile" - the text DETECTION network. auto = server on the GPU, mobile
                   on the CPU. Measured on CPU (i7-4790, a 1612 px page): server 93 s with Paddle 3.3 and an access
                   violation with Paddle 3.0 (no oneDNN, images taller than ~1300 px); mobile 33 s with both and no crash.
                   Recognition is the mobile English model either way (the same as before).
  ocr_env_flags    {} - extra environment variables applied BEFORE paddle is imported, e.g. {"FLAGS_enable_pir_api": "0"}.
                   An escape hatch for Paddle runtime problems that needs no code change.
  models_dir       "" = libraries' default caches (~/.cache/huggingface, ~/.paddlex). A folder = both caches live there
                   (portable, included by "Export all data").

apply_env() MUST run before `import paddle` / `import paddleocr`; services/ocr_pipeline.py calls it first.

backend/.env (python-dotenv, main.py) is no longer needed for the OCR: what it held (FLAGS_use_mkldnn / _onednn = 0,
PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK) is set here as a default. A variable that is already set - from .env or the
shell - still wins (setdefault); FLAGS_enable_pir_api stays a per-machine choice (ocr_env_flags or .env).
"""

import os
from importlib import metadata

from core.config import get_setting, APP_ROOT_DIR
from utils.ui_text import UiText

# Filled by resolve_runtime(); shown by GET /system/health and in the startup log.
RUNTIME: dict = {"requested": None, "device": None, "reason": "", "mkldnn": False, "threads": 0, "det_model": None}

DET_MODELS = {"server": "PP-OCRv5_server_det", "mobile": "PP-OCRv5_mobile_det"}


def installed_paddle() -> tuple[str | None, str | None]:
    """(distribution name, version) of the installed Paddle build - read WITHOUT importing paddle."""
    for name in ("paddlepaddle-gpu", "paddlepaddle"):
        try:
            return name, metadata.version(name)
        except metadata.PackageNotFoundError:
            continue
    return None, None


def _cpu_only() -> bool:
    """This run will use the CPU: forced in settings, a CPU-only Paddle build, or CUDA hidden from the process."""
    if (get_setting("ocr_device", "auto") or "auto") == "cpu":
        return True
    if installed_paddle()[0] == "paddlepaddle":
        return True
    return os.environ.get("CUDA_VISIBLE_DEVICES", None) == ""


def models_root() -> str | None:
    """Folder that holds the model caches, or None when the libraries' defaults are used."""
    configured = (get_setting("models_dir", "") or "").strip()
    if not configured:
        return None
    return configured if os.path.isabs(configured) else os.path.join(APP_ROOT_DIR, configured)


def cache_dirs() -> dict[str, str]:
    """{label: folder} of the model caches that are ACTIVE right now (used by export/import)."""
    root = models_root()
    if root:
        return {"huggingface": os.path.join(root, "huggingface"), "paddlex": os.path.join(root, "paddlex")}
    home = os.path.expanduser("~")
    return {
        "huggingface": os.environ.get("HF_HOME") or os.path.join(os.environ.get("XDG_CACHE_HOME", os.path.join(home, ".cache")), "huggingface"),
        "paddlex": os.environ.get("PADDLE_PDX_CACHE_HOME") or os.path.join(home, ".paddlex"),
    }


def apply_env() -> None:
    """Set environment variables from settings. Idempotent. Already-set variables of the user's shell win, except ocr_env_flags."""
    root = models_root()
    if root:
        os.makedirs(root, exist_ok=True)
        os.environ.setdefault("HF_HOME", os.path.join(root, "huggingface"))
        os.environ.setdefault("PADDLE_PDX_CACHE_HOME", os.path.join(root, "paddlex"))

    mkldnn = bool(get_setting("ocr_mkldnn", False))
    os.environ.setdefault("FLAGS_use_mkldnn", "1" if mkldnn else "0")
    os.environ.setdefault("FLAGS_use_onednn", "1" if mkldnn else "0")    # the same switch under its newer Paddle name

    # PaddleX pings every model hoster (Hugging Face, BOS, ...) when the OCR loads: seconds of waiting, longer offline.
    # The models are downloaded beforehand (services/model_setup.py) and read from the local cache, so the check only
    # costs time. These defaults used to live in the developer's backend/.env only (the exe never had them). The value
    # is "True" on purpose: PaddleX 3.0 reads this variable as a plain string, so even the .env's "False" switched the
    # check OFF (any non-empty text counts) - "True" means off both there and in versions that parse it properly.
    os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

    threads = int(get_setting("ocr_cpu_threads", 0) or 0)
    if threads > 0:
        os.environ.setdefault("OMP_NUM_THREADS", str(threads))

    if _cpu_only():
        # what the CPU build instructions asked to uncomment by hand (before: only with ocr_device="cpu" - a CPU-only
        # machine on the default "auto" ran without them)
        os.environ.setdefault("FLAGS_allocator_strategy", "naive_best_fit")
        os.environ.setdefault("FLAGS_fraction_of_gpu_memory_to_use", "0")
        os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

    for key, value in (get_setting("ocr_env_flags", {}) or {}).items():
        os.environ[str(key)] = str(value)       # explicit user flags always win


def _cuda_available() -> bool:
    try:
        import paddle
        return bool(paddle.device.is_compiled_with_cuda() and paddle.device.cuda.device_count() > 0)
    except Exception:
        return False


def resolve_runtime() -> dict:
    """Decide the device and the PaddleOCR keyword arguments for it."""
    requested = (get_setting("ocr_device", "auto") or "auto").lower()
    if requested not in ("auto", "cpu", "gpu"):
        requested = "auto"

    if requested == "cpu":
        device, reason = "cpu", UiText("CPU chosen in the settings")
    elif _cuda_available():
        device, reason = "gpu", UiText("CUDA available") if requested == "auto" else UiText("GPU chosen in the settings")
    elif requested == "gpu":
        device, reason = "cpu", UiText("GPU chosen in the settings, but this computer / Paddle build has no CUDA")
    else:
        device, reason = "cpu", UiText("no CUDA available")

    threads = int(get_setting("ocr_cpu_threads", 0) or 0)
    det = (get_setting("ocr_det_model", "auto") or "auto").lower()
    if det not in DET_MODELS:
        det = "server" if device == "gpu" else "mobile"
    RUNTIME.update(requested=requested, device=device, reason=reason,
                   mkldnn=bool(get_setting("ocr_mkldnn", False)) and device == "cpu", threads=threads, det_model=det,
                   paddle="%s %s" % installed_paddle())
    return RUNTIME


def paddle_kwargs() -> dict:
    """Keyword arguments for PaddleOCR(...) derived from the resolved runtime."""
    rt = resolve_runtime()
    kwargs = dict(
        lang="en",
        device=rt["device"],
        use_textline_orientation=True,
        enable_mkldnn=rt["mkldnn"],        # never on the GPU build
        use_doc_unwarping=False,           # flat digital scans: the unwarping network is not needed
        text_detection_model_name=DET_MODELS[rt["det_model"]],
        text_recognition_model_name="en_PP-OCRv5_mobile_rec",   # what lang="en" picked before - stated, not implied
    )
    if rt["device"] == "cpu" and rt["threads"] > 0:
        kwargs["cpu_threads"] = rt["threads"]
    print(f"[OCR] device={rt['device']} ({rt['reason']}), detection={rt['det_model']}, mkldnn={rt['mkldnn']}, "
          f"threads={rt['threads'] or 'default'}, {rt['paddle']}")
    return kwargs
