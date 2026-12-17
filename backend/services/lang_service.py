
# backend/services/lang_service.py

"""
Language files of the interface (Settings > Appearance > Language; the pages use frontend/js/i18n.js).

The texts of the app are written in English in its code. A language file maps an English text to its translation:

    {"language": "Polski", "locale": "pl-PL",
     "strings": {"Study results": "Wyniki badania",
                 "{n} files": {"one": "{n} plik", "few": "{n} pliki", "many": "{n} plików", "other": "{n} pliku"}}}

Two places:
  - <program>/frontend/lang/<code>.json - built in. en.json is the REFERENCE: every text the translated pages use, in
    English (plural texts with their "one" / "other" forms), rebuilt from the pages by scripts/check_lang.py. It is the
    list a new language file is made from and the "of N texts" count; it is never loaded as a language.
  - <app root>/lang/<code>.json - the user's own files: a new language (made here from the reference with empty values,
    or copied by hand), or fixes on top of a built-in language - string by string, the user's text wins.

Why this shape: a new language must not need a programmer - a file, its values translated (e.g. by a chat), put into
the folder. English keys keep the code readable, and a missing or empty text stays English, so a language can cover
only some pages (the pages are translated one by one; messages made here in the backend stay English).

Only files named <code>.json in exactly these two folders are read or written (code = "pl", "pt-BR", "zh-Hant"...).
"""

import json
import os
import re

from core.config import APP_ROOT_DIR, FRONTEND_DIR

SOURCE_CODE = "en"
CODE_RE = re.compile(r"^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$")
PLURAL_FORMS = ("zero", "one", "two", "few", "many", "other")
MAX_BYTES = 4 * 1024 * 1024
NOTE = ("Translate the values (the right side), never the keys. An empty value stays English. Keep {placeholders} "
        "and the tags <0>...</0> / <0/> as they are (the words between <0> and </0> are translated). A text with a "
        "number has one value per plural form - one, few, many, other: add the forms your language uses. Then "
        "choose the language in Settings > Appearance > Language and reload the page.")


class LangError(Exception):
    """A user-facing problem with a language file (the message is shown as it is)."""


def builtin_dir() -> str:
    return os.path.join(FRONTEND_DIR, "lang")


def user_dir() -> str:
    return os.path.join(APP_ROOT_DIR, "lang")


def _check_code(code: str) -> str:
    if not isinstance(code, str) or not CODE_RE.match(code):
        raise LangError("A language code is 2-3 small letters, optionally with a region: pl, cs, pt-BR, zh-Hant.")
    return code


def _read(path: str) -> dict:
    if os.path.getsize(path) > MAX_BYTES:
        raise LangError(f"{os.path.basename(path)} is larger than {MAX_BYTES // (1024 * 1024)} MB.")
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
    except json.JSONDecodeError as e:
        raise LangError(f"{os.path.basename(path)} is not valid JSON: line {e.lineno}, column {e.colno} ({e.msg}).")
    except UnicodeDecodeError:
        raise LangError(f"{os.path.basename(path)} is not UTF-8 text.")
    if not isinstance(data, dict) or not isinstance(data.get("strings"), dict):
        raise LangError(f'{os.path.basename(path)} has no "strings" object.')
    return data


def _clean(raw: dict) -> dict:
    """Usable entries only: non-empty strings, or plural objects with at least one non-empty known form."""
    out = {}
    for key, value in raw.items():
        if not isinstance(key, str) or not key:
            continue
        if isinstance(value, str):
            if value.strip():
                out[key] = value
        elif isinstance(value, dict):
            forms = {f: s for f, s in value.items() if f in PLURAL_FORMS and isinstance(s, str) and s.strip()}
            if forms:
                out[key] = forms
    return out


def reference() -> dict:
    """frontend/lang/en.json: {"language", "locale", "strings": {English: English or {one, other}}}."""
    path = os.path.join(builtin_dir(), SOURCE_CODE + ".json")
    if not os.path.isfile(path):
        return {"language": "English", "locale": "en-GB", "strings": {}}
    return _read(path)


def _files(folder: str) -> dict[str, str]:
    """{code: path} of the <code>.json files of a folder (en.json is the reference, not a language)."""
    out = {}
    if os.path.isdir(folder):
        for entry in os.scandir(folder):
            name = entry.name
            if entry.is_file() and name.lower().endswith(".json"):
                code = name[:-5]
                if CODE_RE.match(code) and code != SOURCE_CODE:
                    out[code] = entry.path
    return out


def list_languages() -> dict:
    """
    Settings > Appearance > Language: {"folder", "total", "languages": [{code, language, locale, builtin, user_file,
    translated, user_translated, error}]} - translated = texts of the reference that have a translation (merged).
    """
    keys = set(reference()["strings"])
    found: dict[str, dict] = {}
    for code, path in _files(builtin_dir()).items():
        entry = found.setdefault(code, {"code": code, "language": code, "locale": code, "builtin": True,
                                        "user_file": None, "error": None, "_strings": {}})
        try:
            data = _read(path)
            entry.update(language=str(data.get("language") or code), locale=str(data.get("locale") or code))
            entry["_strings"].update(_clean(data["strings"]))
        except LangError as e:
            entry["error"] = str(e)
    for code, path in _files(user_dir()).items():
        entry = found.setdefault(code, {"code": code, "language": code, "locale": code, "builtin": False,
                                        "user_file": None, "error": None, "_strings": {}})
        entry["user_file"] = path
        try:
            data = _read(path)
            if data.get("language"):
                entry["language"] = str(data["language"])
            if data.get("locale"):
                entry["locale"] = str(data["locale"])
            own = _clean(data["strings"])
            entry["user_translated"] = len(keys & set(own))
            # texts of the app the file has no line for at all (fill_missing adds them) - NOT the empty values the
            # user has yet to translate: "Add missing texts" offered for those only answered "Nothing was missing"
            entry["user_missing"] = len(keys - set(data["strings"]))
            entry["_strings"].update(own)
        except LangError as e:
            entry["error"] = str(e)
    languages = []
    for entry in found.values():
        entry["translated"] = len(keys & set(entry.pop("_strings")))
        languages.append(entry)
    languages.sort(key=lambda e: e["language"].lower())
    return {"folder": user_dir(), "total": len(keys), "source": {"code": SOURCE_CODE, "language": "English"},
            "languages": languages}


def load(code: str) -> dict:
    """One language for the pages: built-in strings with the user's file on top. FileNotFoundError = no such language."""
    _check_code(code)
    if code == SOURCE_CODE:
        return {"code": code, "language": "English", "locale": "en-GB", "strings": {}, "warnings": []}
    builtin = _files(builtin_dir()).get(code)
    user = _files(user_dir()).get(code)
    if not builtin and not user:
        raise FileNotFoundError(f"No language file {code}.json (built in or in {user_dir()}).")
    out = {"code": code, "language": code, "locale": code, "strings": {}, "warnings": []}
    for path in (builtin, user):
        if not path:
            continue
        try:
            data = _read(path)
        except LangError as e:
            out["warnings"].append(str(e))
            continue
        if data.get("language"):
            out["language"] = str(data["language"])
        if data.get("locale"):
            out["locale"] = str(data["locale"])
        out["strings"].update(_clean(data["strings"]))
    return out


def _blank(value):
    """The empty value of a reference entry: "" for a text, {"one": "", "other": ""} for a text with a number."""
    return {form: "" for form in value} if isinstance(value, dict) else ""


def _write(path: str, data: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def create(code: str, language: str, locale: str | None = None) -> dict:
    """
    New file <app root>/lang/<code>.json made from the reference: empty values to translate - or, for a built-in
    language, its translations (so single texts can be fixed). An existing file is never overwritten.
    """
    _check_code(code)
    if code == SOURCE_CODE:
        raise LangError("English is the language of the app itself - pick another code.")
    language = (language or "").strip()
    if not language or len(language) > 60:
        raise LangError("Give the language's name, as its speakers write it (e.g. Čeština), up to 60 characters.")
    path = os.path.join(user_dir(), code + ".json")
    if os.path.exists(path):
        raise LangError(f"{code}.json already exists in {user_dir()} - edit that file.")
    base = {}
    builtin = _files(builtin_dir()).get(code)
    if builtin:
        try:
            base = _clean(_read(builtin)["strings"])
        except LangError:
            base = {}
    strings = {key: base.get(key, _blank(value)) for key, value in reference()["strings"].items()}
    _write(path, {"language": language, "locale": (locale or "").strip() or code, "note": NOTE, "strings": strings})
    return {"path": path, "texts": len(strings)}


def fill_missing(code: str) -> dict:
    """
    Add the texts of the reference that the user's file does not have yet (empty values), e.g. after an update that
    translates more pages. Nothing already in the file changes; entries the pages no longer use stay at the end.
    The previous file is kept as <code>.json.bak.
    """
    _check_code(code)
    path = _files(user_dir()).get(code)
    if not path:
        raise LangError(f"There is no file {code}.json of yours in {user_dir()}.")
    data = _read(path)
    own = data["strings"]
    ref = reference()["strings"]
    missing = [key for key in ref if key not in own]
    if not missing:
        return {"path": path, "added": 0}
    ordered = {key: own[key] if key in own else _blank(value) for key, value in ref.items()}
    ordered.update({key: value for key, value in own.items() if key not in ref})
    data["strings"] = ordered
    with open(path, "rb") as src, open(path + ".bak", "wb") as bak:
        bak.write(src.read())
    _write(path, data)
    return {"path": path, "added": len(missing)}


def delete(code: str) -> dict:
    """
    Settings > Language > Delete file: the user's <code>.json (and the <code>.json.bak of Add missing texts) go to the
    Windows Recycle Bin - a translation is hours of work, so never deleted for good. A built-in language stays (only
    the user's fixes on top of it go). Elsewhere than Windows the file is renamed to <code>.json.deleted.
    """
    _check_code(code)
    path = _files(user_dir()).get(code)
    if not path:
        raise LangError(f"There is no file {code}.json of yours in {user_dir()}.")
    paths = [p for p in (path, path + ".bak") if os.path.isfile(p)]
    if os.name == "nt":
        import ctypes
        from uninstall import recycle            # the uninstaller's Recycle Bin move (SHFileOperation, undo-able)
        ctypes.windll.ole32.CoInitialize(None)
        code_, aborted = recycle(paths)
        if code_ != 0 or aborted or os.path.exists(path):
            raise LangError(f"{code}.json could not be moved to the Recycle Bin (Windows code {code_:#x}) - "
                            f"close it in other programs and try again.")
    else:
        os.replace(path, path + ".deleted")
    return {"deleted": os.path.basename(path), "recycled": os.name == "nt"}


def open_folder_path() -> str:
    """<app root>/lang, created when it is not there yet (Settings > Language > Open folder)."""
    os.makedirs(user_dir(), exist_ok=True)
    return user_dir()
