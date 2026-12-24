
# packaging/guide/shots_backend.py

"""
The backend the pictures of the start guide are taken from (make_screens.py starts it): the real app (backend/main.py)
on throw-away data, with three things replaced so a walk-through can be photographed without the user's data, keys or
internet:
  - Gemini: a pretend client that answers from a small EN -> PL list (comic_pages.py texts; one answer a little
    clumsy, so the guide can show a correction) - the key in the pictures is a made-up one;
  - "Select folder..." returns the made-up comic instead of opening a folder dialog;
  - Settings > Add-ons > Install (the big-LaMa model): a short pretend download that copies an EXISTING model file
    (--lama, read only) into the throw-away data folder - nothing is downloaded.
make_screens.py sets APPDATA / LOCALAPPDATA to a temporary folder BEFORE this starts, so settings.json, the database,
the projects, the logs and the model copy land there (core/config.py: the settings file and the app data folder
default to %APPDATA%\\OpenKeyTranslate); the .env a backup with the API keys reads and an import writes back is put
there too (OKT_ENV_FILE). The OCR and memory models are read from the usual caches.

Usage: python shots_backend.py --port 8790 --comic <series folder> [--lama <big-lama.pt>]
"""

import argparse
import difflib
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import types

BACKEND = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "backend")

# what the pretend service answers (upper-cased, spaces collapsed); "GDZIE MY TERAZ IDZIEMY?" = the clumsy one the
# guide fixes (to "DOKĄD TERAZ IDZIEMY?" - 3 words, so the correction memory keeps it: memory_min_words)
TRANSLATIONS = {
    "HEY! WAIT FOR ME!": "HEJ! ZACZEKAJ NA MNIE!",
    "WHERE ARE WE GOING NOW?": "GDZIE MY TERAZ IDZIEMY?",
    "TO THE OLD LIGHTHOUSE. COME ON!": "DO STAREJ LATARNI. CHODŹ!",
    "THAT NIGHT. . .": "TEJ NOCY...",
    "IT'S SO DARK HERE...": "ALE TU CIEMNO...",
    "DON'T WORRY. I HAVE A LAMP.": "SPOKOJNIE. MAM LATARKĘ.",
    "THANKS!": "DZIĘKI!",
    "MAPS": "MAPY",
    "WHOOSH": "SZUU",
    "HELLO! WHERE ARE YOU GOING?": "Cześć! Dokąd idziesz?",
}
MODELS = ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
DELAY = 1.5                             # seconds per pretend request (--delay)


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip().upper()


def _translate(text: str) -> str:
    key = _norm(text)
    if key in TRANSLATIONS:
        return TRANSLATIONS[key]
    near = difflib.get_close_matches(key, TRANSLATIONS, n=1, cutoff=0.6)     # an OCR reading one letter off
    return TRANSLATIONS[near[0]] if near else key


def _bubbles(node, out: list) -> list:
    """Every {"id", "text"} the request asks for (context-only bubbles are not translated)."""
    if isinstance(node, dict):
        if "id" in node and "text" in node and not node.get("context_only"):
            out.append(node)
        for value in node.values():
            _bubbles(value, out)
    elif isinstance(node, list):
        for value in node:
            _bubbles(value, out)
    return out


def fake_call(entry, system_prompt, user_message, schema, temperature, max_tokens):
    time.sleep(DELAY)                   # a real request takes a moment - the run bar shows it meanwhile
    items = _bubbles(json.loads(user_message), [])
    return schema(translations=[{"id": str(b["id"]), "translation": _translate(b["text"])} for b in items])


def install(args) -> None:
    sys.path.insert(0, BACKEND)
    os.chdir(BACKEND)
    from services.providers import gemini_provider
    gemini_provider.call = fake_call
    gemini_provider.list_models = lambda entry: list(MODELS)

    from routers import projects

    class _NoTk:
        def withdraw(self): pass
        def attributes(self, *a): pass
        def destroy(self): pass
    projects.tkinter = types.SimpleNamespace(Tk=_NoTk)
    projects.filedialog = types.SimpleNamespace(askdirectory=lambda **k: args.comic.replace("\\", "/"))

    from services import lama_service

    def fake_download():
        total = lama_service.MODEL_BYTES
        try:
            for step in range(1, 41):           # ~8 s of "download"
                time.sleep(0.2)
                with lama_service._LOCK:
                    if lama_service._STATE["cancel"]:
                        return
                    lama_service._STATE["done"] = total * step // 40
            if args.lama and os.path.isfile(args.lama):
                os.makedirs(lama_service.model_dir(), exist_ok=True)
                shutil.copyfile(args.lama, lama_service.model_path() + ".part")
                os.replace(lama_service.model_path() + ".part", lama_service.model_path())
            else:
                with lama_service._LOCK:
                    lama_service._STATE["error"] = "no model file given to the picture backend (--lama)"
        finally:
            with lama_service._LOCK:
                lama_service._STATE["downloading"] = False
                lama_service._STATE["cancel"] = False
    lama_service._download = fake_download


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--comic", required=True)
    parser.add_argument("--lama", default="")
    parser.add_argument("--delay", type=float, default=DELAY)
    args = parser.parse_args()
    globals()["DELAY"] = args.delay
    temp = os.path.normcase(os.path.abspath(tempfile.gettempdir()))
    for var in ("APPDATA", "LOCALAPPDATA"):         # never the user's settings / data / window profile
        if not os.path.normcase(os.path.abspath(os.environ.get(var) or "")).startswith(temp + os.sep):
            sys.exit(f"shots_backend.py runs only from make_screens.py ({var} must be a temporary folder)")
    # Settings > Backup with the API keys ticked reads .env into the zip and an import writes it back: the throw-away
    # folder's, never backend/.env (services/backup_service.py looks there unless OKT_ENV_FILE says otherwise)
    os.environ["OKT_ENV_FILE"] = os.path.join(os.environ["APPDATA"], "OpenKeyTranslate", ".env")
    install(args)
    import uvicorn
    from main import app
    threading.current_thread().name = "shots-backend"
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
