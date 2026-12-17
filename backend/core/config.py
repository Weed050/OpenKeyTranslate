
# backend/core/config.py

"""
Configuration module for OpenKeyTranslate.

Handles loading, migrating, and exposing application settings,
system paths, and pipeline constants.
"""

import os
import sys
import json
import copy
import glob
import shutil
import tempfile

from core import secret_store

# Define the project directory structure
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(BASE_DIR)

# The packaged Windows app (PyInstaller, packaging/okt.spec) keeps the code in <app folder>/_internal (sys._MEIPASS)
# with frontend/, CHANGELOG.md and LICENSE copied next to it; from the source they are in the repository root.
FROZEN = bool(getattr(sys, "frozen", False))
PROGRAM_DIR = getattr(sys, "_MEIPASS", ROOT_DIR) if FROZEN else os.path.dirname(ROOT_DIR)
"""@private Folder of the program files (repository root / the packaged app's _internal) - a path on this machine."""
FRONTEND_DIR = os.path.join(PROGRAM_DIR, "frontend")
"""@private The frontend pages, served by the backend at /app (main.py)."""

# Set by scripts/build_docs.py. pdoc prints the VALUE of every module-level variable into the HTML, and the docs are
# public (GitHub Pages) - a docs build once published a Groq key this way. In this mode settings.json is never read.
_DOCS_BUILD = bool(os.environ.get("OKT_DOCS_BUILD"))

# Bump manually on release. Stamped into every log file header (see
# core/app_logging.py) so a bug report's log always says which version produced it.
APP_VERSION = "0.8.0"


def get_default_app_root():
    """
    Get the platform-specific default application data directory.
    Calculates root directory path (%AppData%...)
    """
    app_name = "OpenKeyTranslate"
    if os.name == 'nt':
        return os.path.join(os.environ.get('APPDATA'), app_name)
    return os.path.join(os.path.expanduser('~'), f".{app_name.lower()}")


# settings.json (API keys! encrypted for the Windows account since 15.12.2026 - core/secret_store.py) lives in the
# per-user app data folder, NOT in the project folder: next to the code it was one `git add -f` or one generated file
# away from a public repository. OKT_SETTINGS_FILE overrides the location.
# Fixed location on purpose - it cannot follow app_root_dir, because that value is stored IN this file.
SETTINGS_FILE = os.environ.get("OKT_SETTINGS_FILE") or (
    # docs build / tests (OKT_DOCS_BUILD): a throwaway file next to the throwaway data folder. load_settings() returned
    # defaults in this mode, but save_settings() still wrote the REAL file - on 2026-11-08 a backup-import test
    # (restore_backup -> save_settings) replaced the user's settings.json (keys, workspace path, A/B switch) with the
    # test defaults, and the .bak went with the next two saves.
    os.path.join(tempfile.gettempdir(), "okt_docs_build", "settings.json") if _DOCS_BUILD
    else os.path.join(get_default_app_root(), "settings.json"))
"""@private Path of the user's settings file (contains the Windows user name)."""
_REAL_SETTINGS_FILE = os.path.join(get_default_app_root(), "settings.json")
"""@private The user's real settings file - never written in a docs build / test run (save_settings refuses)."""
# Before 2026-10-28 the file lived in the project folder; _move_legacy_settings() moves it once.
LEGACY_SETTINGS_FILE = os.path.join(os.path.dirname(ROOT_DIR), "settings.json")
"""@private Old location of settings.json (project folder)."""


# Default fallback settings and schema definition
DEFAULT_SETTINGS = {
    "app_root_dir": get_default_app_root(),
    "source_lang": "en",
    "target_lang": "pl",

    # OCR Pipeline Settings
    "ocr_white_space": True,
    "ocr_white_space_pad_width": 100,
    "ocr_text_threshold": 0.85,
    "ocr_soft_tolerance" : 0.15,
    "ocr_scale": 1.0,
    # Images up to this height (px, after ocr_scale) are OCR'd in ONE pass; taller ones (webtoons) are sliced, cut in blank
    # bands between panels (services/ocr_pipeline.get_overlap_size). PaddleOCR 3 shrinks only images over 4000 px.
    "ocr_slice_max_h": 2000,

    # Deduplication Settings
    "ocr_dedup_word_thresh": 0.1,
    "ocr_dedup_geo_thresh": 0.1,
    "ocr_dedup_min_overlap_px": 5,

    # Marker Settings (Thicker and larger so OCR doesn't lose it in empty spaces)
    "ocr_marker_font_scale": 0.9,
    "ocr_marker_thickness": 2,
    "ocr_marker_margin_x": 40,
    "ocr_marker_margin_y": 40,
    "ocr_marker_score_threshold": 0.4,

    # External APIs and Services (translation providers - see services/providers/__init__.py)
    # Every key lives under its provider (keys[] with label / api_key / optional model, base_url, enabled - see
    # _migrate_provider_keys below for the one-time upgrade from the old single-key shape). Translation uses ONE pool
    # of keys across providers, in the order of "key_order" (written by the Settings page, which also sets
    # active_provider = "pool"); the pool rotates on rate limits, so quota from several accounts / providers backs
    # each other up. An older active_provider value ("groq" / "gemini") still means "only that provider's keys".
    # Add a new provider: a client module in services/providers/ + an entry here and in PROVIDERS_INFO.
    "translation_on": True,
    "active_provider": "groq",
    "providers": {
        "groq": {
            "model": "openai/gpt-oss-120b",
            "keys": [{"label": "default", "api_key": ""}],
        },
        "gemini": {
            # new installs only (_deep_fill never overwrites a stored value): 2.5 models are closed to new Google
            # projects (404) and re-routed from 01.12.2026; the thesis keys keep their stored gemini-2.5-flash
            "model": "gemini-3.6-flash",
            "keys": [{"label": "default", "api_key": ""}],
        },
        # any OpenAI-compatible chat API (OpenRouter, Mistral, DeepSeek, Ollama, LM Studio); key may be empty locally.
        # The server address is stored PER KEY (keys[].base_url), never here - see routers/settings.py.
        "openai_compat": {
            "model": "",
            "keys": [],
        },
    },
    "translation_temperature": 0.4,
    "translation_max_tokens": 4096,

    # Correction Memory (thesis feature - see services/memory_service.py)
    # memory_similarity_threshold: minimum cosine similarity for a past
    #   correction to be injected as a hint. Treat as an open research
    #   parameter, not a fixed constant - similarity_score is logged for
    #   every match so this can be tuned after the fact against real data.
    #   0.67 together with the lexical gate below (memory_lexical_min) - 0.80 alone missed most real matches.
    "memory_similarity_threshold": 0.67,
    # The whole correction memory on / off (Settings > Correction memory, since 23.11.2026). Off: no hints from past
    # corrections, saved corrections are not added to memory, its model (~90 MB + torch in RAM) is not downloaded or
    # loaded - for weak computers. The glossary keeps working. Logged as memory_probe {"off": true}.
    "memory_on": True,
    # How many similar past corrections are sent to the LLM as style hints per bubble.
    "memory_top_k": 3,
    # Local sentence-transformers model used to embed English source text.
    "memory_embedding_model": "all-MiniLM-L6-v2",
    # Minimum word count in the final translation before it's persisted as a
    # Correction. Below this, short interjections ("Tak", "Nie", "Aaa!")
    # embed poorly and produce noisy, over-eager similarity matches.
    "memory_min_words": 3,
    # Sources with this many words or fewer (interjections, sound effects) are
    # matched by EXACT normalized text instead of embeddings - see
    # services/memory_service.is_short_phrase. 0 disables that lane.
    "memory_short_phrase_max_words": 2,
    # When True, matched bubbles are translated a second time without the
    # hint (hint-free "counterfactual"), purely for A/B logging. Turn off
    # once the experiment is done to save on API calls.
    # Default False since 0.4.1 (research feature, costs a 2nd request): only NEW settings files get it - load_settings
    # never changes a key that is already in the file, so an install that runs the experiment keeps it on.
    "memory_ab_test_logging": False,
    # Share of translation runs (pages) that get the hint-free counterfactual pass when A/B logging is on.
    # 1.0 = every run (doubles requests for pages with a memory match), 0.3 = ~every third page - saves free-tier quota.
    "memory_ab_sample_rate": 1.0,
    # Allow storing translations the user accepted unchanged as kind="approved" memory entries - only through the
    # explicit "Approve to memory" button in the editor, never by just moving on. Off: approved entries are the
    # model's own text fed back to it as examples (and the study measures the effect of the user's CORRECTIONS).
    "memory_store_approved": False,
    # Second, lexical gate for the embedding lane (content-word Jaccard overlap, 0-100): a candidate must clear BOTH
    # the cosine threshold and this - unless its cosine is >= memory_strong_similarity. Rejects "same topic,
    # different line" matches that MiniLM scores ~0.7 (measured: useful matches 30-75, noise 0-20). 0 = off.
    "memory_lexical_min": 25,
    "memory_strong_similarity": 0.90,

    # Terminology (glossary) - see services/terminology.py
    # After translation, check every glossary term was actually used (inflection-tolerant). Bubbles missing a term
    # get ONE extra post-editing call that inserts the term and changes nothing else (Moslem 2024: terminology-
    # constrained automatic post-editing nearly doubled term usage).
    "glossary_postedit": True,
    # Right after a correction is saved, look for recurring term-level fixes and offer them in the editor.
    "glossary_suggest_on_save": True,

    # Copy the source's casing: an ALL-CAPS source line gets an ALL-CAPS translation (deterministic, not left to the
    # model - ~30% of caps lines came back in mixed case).
    "translation_match_case": True,
    # Gemini 2.5 "thinking" tokens count against max_output_tokens and can truncate the JSON of a dense page.
    # 0 = thinking off (2.5 Flash), -1 = model default. Pro models cannot turn it off (minimum 128 is used).
    "gemini_thinking_budget": 0,
    # Gemini 3 and later take a LEVEL instead of a budget and cannot switch thinking off: minimal | low | medium |
    # high, "" = model default (3.6 Flash: medium). "minimal" is the closest to the 2.5 budget 0 every earlier
    # translation used; models without it (Pro, 3.8 Flash, Gemini 4) get "low". Logged per bubble since 2026-11-21.
    "gemini_thinking_level": "minimal",

    # OCR post-filter: bubbles whose text matches any of these regexes
    # (case-insensitive, re.search) are dropped before translation - scanlation
    # watermarks, site URLs, credits. Editable on the Settings page. See
    # utils/ignore_filter.py.
    "ocr_ignore_patterns": [
        r"\b[\w-]+\.(?:com|net|org|gg|io)\b",
    ],

    # OCR runtime (see core/ocr_runtime.py): replaces hand-editing services/ocr_pipeline.py to switch CPU <-> GPU.
    "ocr_device": "auto",          # auto | cpu | gpu
    "ocr_cpu_threads": 0,          # 0 = library default
    "ocr_det_model": "auto",       # auto | server | mobile - text detection network (auto: server on GPU, mobile on CPU)
    "ocr_mkldnn": False,           # oneDNN acceleration (CPU only); off by default - it crashes on some Paddle/CPU combos
    "ocr_env_flags": {},           # extra env vars applied before paddle is imported, e.g. {"FLAGS_enable_pir_api": "0"}
    "models_dir": "",              # "" = library default caches; a folder = HuggingFace + PaddleX caches live inside it
    # PaddleOCR's whole-image orientation classifier (0/90/180/270). OFF: on upright manga it turned 12 of 67 slices of
    # 26 test pages (garbage like "SIHI" for "THIS", lost lines). Sideways text INSIDE a page does not need it (tall lines
    # are turned and 0/180-checked per line). A single sideways page: editor Re-OCR -> "the whole page is rotated".
    "ocr_detect_page_rotation": False,

    # Bubble geometry (utils/bubble_interior.py - one flood-fill detector for inpainting, typesetting and refine)
    "inpaint_mode": "glyph",       # "glyph" = erase whole letters + flat-fill white bubbles; "box" = the old rectangle + TELEA
    "inpaint_use_interior": True,  # also erase dark pixels OCR boxes missed, but only inside a verified WHITE bubble
    "ocr_scan_missed_bubbles": False,  # EXPERIMENTAL: look for white bubbles with text the page pass did not find at all
    "bubble_order": "ttb",         # order of bubbles sent to the LLM / listed in the editor: ttb | rtl | ltr (see services/bubble_edit.py)
    "ocr_refine": True,            # merge bubbles OCR cut in pieces; re-read bubbles that are only half detected

    # Post-OCR bubble handling (see utils/ocr_textfix.py). Both are applied live (no restart).
    # ocr_textfix: join line-wrap hyphenation ("SQUAD- RON") and fix L/U confusions (LNIT); raw text is kept in text_raw.
    "ocr_textfix": True,
    # Bubbles with only digits ("11", "9:55") / only symbols ("?!", "...") are listed in the editor but NOT translated
    # and NOT inpainted (the original pixels stay on the page).
    "ocr_skip_numeric": True,
    "ocr_skip_symbols": True,

    # Debug Flags
    "ocr_debug": True,
    "ocr_marker_debug": True,

    # Typesetting
    "typesetting_padding_ratio": 0.08,
    "typesetting_font": "",          # path to a .ttf/.otf with Polish letters; "" = Arial / DejaVu / Liberation if found
    "typesetting_uppercase": True,
    "typesetting_shape_fit": True,     # oval bubbles: each line as wide as the bubble at its height (utils/typesetting.py)
}


def _migrate_provider_keys(settings_dict: dict) -> bool:
    """
    Upgrade providers.<name> from the old single-key shape
    ({"api_key": ..., "model": ...}) to the new key-pool shape
    ({"model": ..., "keys": [{"label": ..., "api_key": ...}]}).

    Runs on every load_settings() call; a no-op once a provider is already
    migrated. Lets an existing settings.json (with a single api_key from
    before the multi-key change) keep working without the user having to
    hand-edit the file.

    :return: True if any provider entry was modified (caller re-saves the file).
    """
    changed = False
    for provider_cfg in settings_dict.get("providers", {}).values():
        if "keys" not in provider_cfg and "api_key" in provider_cfg:
            provider_cfg["keys"] = [{"label": "default", "api_key": provider_cfg.pop("api_key")}]
            changed = True
    return changed


def _deep_fill(current: dict, defaults: dict) -> bool:
    """
    Add keys that exist in `defaults` but not in `current`, recursively through dicts.
    Never overwrites a value the user already has, never touches lists (e.g. provider key pools).
    :return: True if anything was added.
    """
    changed = False
    for key, value in defaults.items():
        if key not in current:
            current[key] = copy.deepcopy(value)
            changed = True
        elif isinstance(value, dict) and isinstance(current[key], dict):
            if _deep_fill(current[key], value):
                changed = True
    return changed


_LIVE = {"stamp": None, "data": None}


def _invalidate_live_cache() -> None:
    _LIVE["stamp"] = None


def get_setting(key: str, default=None):
    """
    LIVE read of one setting (re-reads settings.json when it changed on disk).

    The module-level constants below are frozen at import time, so every tuning option needed an app restart
    (and the UI said "restart the application" with no way to do it). Code that should react to the Settings
    page immediately (memory threshold, translation provider/keys, ignore patterns, post-OCR options) reads
    through this function instead.
    """
    if _DOCS_BUILD:
        return settings.get(key, default)
    try:
        st = os.stat(SETTINGS_FILE)
        stamp = (st.st_mtime_ns, st.st_size)
    except OSError:
        return settings.get(key, default)
    if _LIVE["stamp"] != stamp:
        try:
            _LIVE["data"] = _read_json(SETTINGS_FILE)
            _LIVE["stamp"] = stamp
        except (json.JSONDecodeError, OSError):
            return (_LIVE["data"] or settings).get(key, default)   # keep last good copy while the file is mid-write
    return _LIVE["data"].get(key, default)


def get_active_model_name() -> str:
    """Model of the first key of the translation pool (fallback name for logs; each call records its own model)."""
    from services.providers import pool_entries, unusable_reason     # lazy: providers import this module
    usable = [e for e in pool_entries() if not unusable_reason(e)]
    if usable:
        return usable[0]["model"]
    provider = get_setting("active_provider", "groq")
    return (get_setting("providers", {}) or {}).get(provider, {}).get("model", provider)


def save_settings(data: dict) -> None:
    """
    Atomic write: temp file -> fsync -> os.replace, after copying the previous file to settings.json.bak.
    A crash mid-write can no longer leave a half-written settings.json (= lost API keys).
    Every API key is encrypted first (core/secret_store.protect_keys, IN PLACE - the caller's dict then holds what the
    file holds), so no code path can write a plain key; the .bak copy gets the same (_keep_copy).
    In a docs build / test run (OKT_DOCS_BUILD) the user's real file is never written - see SETTINGS_FILE.
    """
    if _DOCS_BUILD and os.path.normcase(os.path.abspath(SETTINGS_FILE)) == os.path.normcase(os.path.abspath(_REAL_SETTINGS_FILE)):
        raise RuntimeError("OKT_DOCS_BUILD: refusing to write the user's real settings.json")
    secret_store.protect_keys(data)
    os.makedirs(os.path.dirname(SETTINGS_FILE), exist_ok=True)     # app data folder may not exist yet (fresh install)
    tmp_path = SETTINGS_FILE + ".tmp"
    _write_json(tmp_path, data)
    if os.path.exists(SETTINGS_FILE):
        _keep_copy(SETTINGS_FILE, SETTINGS_FILE + ".bak")
    os.replace(tmp_path, SETTINGS_FILE)
    _invalidate_live_cache()


def _write_json(path: str, data) -> None:
    with open(path, "w", encoding="utf-8") as file:
        json.dump(data, file, indent=4, ensure_ascii=False)
        file.flush()
        os.fsync(file.fileno())


def _keep_copy(src: str, dest: str) -> None:
    """dest = a copy of src (settings.json -> .bak), with any plain API key in it encrypted - a file written by a
    version before 15.12.2026 still had them. A file that is no readable JSON is copied as it is."""
    try:
        data = _read_json(src)
    except (ValueError, OSError):
        shutil.copy2(src, dest)
        return
    if not secret_store.protect_keys(data):
        shutil.copy2(src, dest)
        return
    _write_json(dest + ".tmp", data)
    os.replace(dest + ".tmp", dest)


_old_copies_checked = False


def _protect_old_copies() -> None:
    """
    Once per run: plain API keys in the copies next to settings.json - settings.json.bak and the legacy_settings.json*.bak
    of the move out of the project folder, written before 15.12.2026 - are encrypted in place (core/secret_store).
    Only the settings folder: the project folder is never written to from here. A copy that is no readable JSON stays
    as it is; when it mentions api_key the log says to delete it.
    """
    global _old_copies_checked
    if _old_copies_checked:
        return
    _old_copies_checked = True
    folder = os.path.dirname(SETTINGS_FILE)
    for path in [SETTINGS_FILE + ".bak"] + sorted(glob.glob(os.path.join(glob.escape(folder), "legacy_settings.json*.bak"))):
        if not os.path.isfile(path):
            continue
        try:
            data = _read_json(path)
        except (ValueError, OSError):
            try:
                with open(path, encoding="utf-8", errors="replace") as file:
                    mentions_keys = '"api_key"' in file.read()
            except OSError:
                mentions_keys = False
            if mentions_keys:
                print(f"[CONFIG] {os.path.basename(path)} is no readable JSON but may hold API keys as plain text - "
                      f"delete it if it is not needed ({folder})")
            continue
        if secret_store.protect_keys(data):
            _write_json(path + ".tmp", data)
            os.replace(path + ".tmp", path)
            print(f"[CONFIG] API keys in {os.path.basename(path)} are encrypted now")


def _read_json(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as file:
        return json.load(file)


def _move_legacy_settings() -> None:
    """
    One-time move of settings.json out of the project folder (LEGACY_SETTINGS_FILE) into SETTINGS_FILE. A NEW file
    is written: this version's defaults + every value of the old file (API keys included). The old file and its
    .bak / .tmp are then moved next to the new one as legacy_settings.json*.bak - no key stays inside the repository
    folder. Does nothing when the new file already exists or there is no old one.
    """
    if os.path.abspath(SETTINGS_FILE) == os.path.abspath(LEGACY_SETTINGS_FILE):
        return
    if os.path.exists(SETTINGS_FILE) or not os.path.exists(LEGACY_SETTINGS_FILE):
        return
    try:
        old = _read_json(LEGACY_SETTINGS_FILE)
    except (json.JSONDecodeError, OSError) as e:
        print(f"[CONFIG] settings.json in the project folder is unreadable ({e}) - not moved; fix or delete "
              f"{LEGACY_SETTINGS_FILE}")
        return
    new = copy.deepcopy(old)
    _migrate_provider_keys(new)        # BEFORE _deep_fill: it would add an empty default key pool and the old key is lost
    _deep_fill(new, DEFAULT_SETTINGS)
    target_dir = os.path.dirname(SETTINGS_FILE)
    os.makedirs(target_dir, exist_ok=True)
    save_settings(new)
    for suffix in ("", ".bak", ".tmp"):
        src = LEGACY_SETTINGS_FILE + suffix
        if os.path.exists(src):
            try:
                shutil.move(src, os.path.join(target_dir, f"legacy_settings.json{suffix}.bak"))
            except OSError as e:
                print(f"[CONFIG] WARNING could not move {src} out of the project folder ({e}) - delete it by hand")
    print(f"[CONFIG] settings.json moved out of the project folder to {SETTINGS_FILE} "
          f"(previous file kept there as legacy_settings.json.bak)")


def load_settings():
    """
    Load settings from the JSON file.

    - Missing file: created from DEFAULT_SETTINGS.
    - Existing file: NEVER overwritten with defaults. Keys added in newer app versions are filled in
      (recursively - new nested options too) and the old provider single-key shape is upgraded; the
      previous file is kept as settings.json.bak whenever that rewrites it.
    - Unreadable / corrupt file: falls back to settings.json.bak, otherwise stops with a clear error
      (it does NOT silently replace your keys with an empty template).
    - Docs build (OKT_DOCS_BUILD): defaults only, data folder in a throwaway temp directory, nothing read or written.
    - Old location (project folder): moved once to the user app data folder first (_move_legacy_settings).
    - API keys stored as plain text by an older version: encrypted and saved (core/secret_store), the copies next to
      the file too (_protect_old_copies, once per run). The returned dict holds them encrypted -
      services.providers.pool_entries decrypts a key where it is used.
    """
    if _DOCS_BUILD:
        docs_settings = copy.deepcopy(DEFAULT_SETTINGS)
        docs_settings["app_root_dir"] = os.path.join(tempfile.gettempdir(), "okt_docs_build")
        return docs_settings

    _move_legacy_settings()
    if not os.path.exists(SETTINGS_FILE):
        save_settings(copy.deepcopy(DEFAULT_SETTINGS))
        return copy.deepcopy(DEFAULT_SETTINGS)

    try:
        current_settings = _read_json(SETTINGS_FILE)
    except (json.JSONDecodeError, OSError) as e:
        backup = SETTINGS_FILE + ".bak"
        if not os.path.exists(backup):
            raise RuntimeError(f"settings.json is unreadable ({e}) and there is no settings.json.bak. "
                               f"Fix or delete {SETTINGS_FILE}.") from e
        print(f"[CONFIG] settings.json unreadable ({e}) - restoring settings.json.bak")
        current_settings = _read_json(backup)
        save_settings(current_settings)

    # key shape first: _deep_fill would otherwise add the default (empty) key pool next to an old single api_key,
    # and the migration then sees a pool and leaves the real key behind
    updated = _migrate_provider_keys(current_settings)
    if _deep_fill(current_settings, DEFAULT_SETTINGS):
        updated = True
    if secret_store.protect_keys(current_settings):         # plain keys of a version before 15.12.2026
        updated = True

    if updated:
        save_settings(current_settings)
    _protect_old_copies()

    return current_settings


# Initialize settings and ensure environment directories exist
settings = load_settings()
"""@private The whole settings.json incl. API keys - hidden from pdoc, which would print its value into docs/."""

# Main system variables
APP_ROOT_DIR = settings.get("app_root_dir")
WORKSPACE_DIR = os.path.join(APP_ROOT_DIR, 'projects_workspace')
DATABASE_PATH = os.path.join(APP_ROOT_DIR, 'openkey_translate.db')

os.makedirs(WORKSPACE_DIR, exist_ok=True)

# --- Configuration Constants for Application Import ---
# This allows other files to just use: `from config import WHITE_SPACE`

# Core OCR Pipeline
WHITE_SPACE = settings.get("ocr_white_space")
WHITE_SPACE_PAD_WIDTH = settings.get("ocr_white_space_pad_width")
TEXT_THRESHOLD = settings.get("ocr_text_threshold")
SOFT_TOLERANCE = settings.get("ocr_soft_tolerance")
SCALE = settings.get("ocr_scale")

# Deduplication
DEDUP_WORD_THRESH = settings.get("ocr_dedup_word_thresh")
DEDUP_GEO_THRESH = settings.get("ocr_dedup_geo_thresh")
DEDUP_MIN_OVERLAP_PX = settings.get("ocr_dedup_min_overlap_px")

# OCR ignore-list (see utils/ignore_filter.py)
OCR_IGNORE_PATTERNS = settings.get("ocr_ignore_patterns", [])

# OCR Markers
MARKER_FONT_SCALE = settings.get("ocr_marker_font_scale")
MARKER_THICKNESS = settings.get("ocr_marker_thickness")
MARKER_MARGIN_X = settings.get("ocr_marker_margin_x")
MARKER_MARGIN_Y = settings.get("ocr_marker_margin_y")
MARKER_SCORE_THRESHOLD = settings.get("ocr_marker_score_threshold")
MARKER_COLOR = (0, 0, 0)  # Black RGB

# Translation Service / Providers
TRANSLATION_ON = settings.get("translation_on")
ACTIVE_PROVIDER = settings.get("active_provider", "groq")
PROVIDERS = settings.get("providers", {})
"""@private Provider configs incl. API keys - hidden from pdoc (see `settings`)."""
ACTIVE_MODEL_NAME = PROVIDERS.get(ACTIVE_PROVIDER, {}).get("model", ACTIVE_PROVIDER)

# Correction Memory
MEMORY_SIMILARITY_THRESHOLD = settings.get("memory_similarity_threshold", 0.67)
MEMORY_TOP_K = settings.get("memory_top_k", 3)
MEMORY_EMBEDDING_MODEL = settings.get("memory_embedding_model", "all-MiniLM-L6-v2")
MEMORY_MIN_WORDS = settings.get("memory_min_words", 3)
MEMORY_SHORT_PHRASE_MAX_WORDS = settings.get("memory_short_phrase_max_words", 2)
MEMORY_AB_TEST_LOGGING = settings.get("memory_ab_test_logging", False)

# Environment Debugging
DEBUG = settings.get("ocr_debug")
MARKER_DEBUG = settings.get("ocr_marker_debug")

# Rendering / Typesetting
TYPESETTING_PADDING_RATIO = settings.get("typesetting_padding_ratio")
