
# backend/uninstall.py

"""
Uninstall: every place OpenKeyTranslate keeps files on this computer, listed with its path and size, and the ones the
user leaves checked moved to the Windows RECYCLE BIN - not deleted. "Uninstall OpenKeyTranslate.bat" in the folder of
the packaged app (= OpenKeyTranslate.exe --uninstall); from the source: python launcher.py --uninstall.

Why the Recycle Bin and not a delete: an uninstall run by mistake, or one that took the projects with it, can be
undone (Recycle Bin > select > Restore). Windows itself asks before anything is deleted for good - an item too big for
the Bin, or on a drive without one (SHFileOperation with FOF_WANTNUKEWARNING); saying No keeps it.

Why a console script with a list, and careful about it:
  - the app spreads over several folders (app data with the database and projects, the settings file with the API
    keys, the window's profile in LOCALAPPDATA, model caches in the home folder, a desktop shortcut) - the same list as
    Settings > Storage & uninstall (services/storage_service._items, one source of truth), so nobody has to know them;
  - the user's work (projects, database, own fonts / language files, study results, data set aside by an import) is
    listed but NOT checked; the rest (settings + keys, logs, models, window data, shortcut) is - nothing moves before
    the user confirms the list once more;
  - the app must be closed (open files would stop the move half-way) - checked first;
  - model caches shared with other programs: only the model folders this app uses, never the whole cache;
  - the app data folder (it may be a folder the user chose, with other files in it) is never moved as a whole: its
    parts are, and the folder itself is removed only when it is left empty (os.rmdir - no walk through what stays);
  - the program folder of the packaged app goes last, after this process has ended (a running program cannot move
    itself): a hidden PowerShell waits for it, then asks Windows to move the folder (Windows' own confirmation). It
    is offered only when no data that stays is inside it. From the source the code folder is never touched.
--dry-run = only the list. --lang pl|en = the language of the texts (default: Polish on a Polish Windows).
--wait-pid N = Settings > Storage & uninstall > "Start the uninstall": the app starts this script in a new console
and passes its own process id; the script waits until that process has ended (the user closes the app), then goes on
as usual - including the "still running" check, in case another copy of the app is open.
"""

import ctypes
import os
import subprocess
import sys
import time
from ctypes import wintypes

APP = "OpenKeyTranslate"

TEXTS = {
    "en": {
        "title": "OpenKeyTranslate - uninstall",
        "intro": "This is everything OpenKeyTranslate keeps on this computer. The items marked [x] are moved to the "
                 "Recycle Bin - you can get them back from there (Recycle Bin > select > Restore). Nothing is moved "
                 "before you confirm.",
        "running": "OpenKeyTranslate is still running ({where}). Close its window (and its console), then start the "
                   "uninstall again.",
        "group_work": "Your work - not marked, it stays unless you mark it:",
        "group_app": "Settings, downloads and the program:",
        "total": "Marked: {n} item(s), {size}.",
        "prompt": "A number marks / unmarks an item (also several: 1 2 5), A = mark all, N = none, "
                  "Enter = continue, Q = quit (nothing moved)",
        "nothing": "Nothing is marked - nothing to do.",
        "confirm": "Move the marked items to the Recycle Bin ({n}, {size} in all)? Y = yes, anything else = back to the list",
        "yes": "y",
        "moving": "Moving to the Recycle Bin: {title}",
        "moved": "  moved",
        "kept_user": "  kept - not moved (cancelled in the Windows window)",
        "failed": "  NOT moved (Windows error {code}) - the files may be in use; close the app and try again",
        "missing": "  already gone",
        "summary_ok": "Done. What was moved is in the Recycle Bin - Restore puts it back where it was.",
        "summary_some": "Finished with items NOT moved - they are listed above.",
        "program_later": "The program folder is moved to the Recycle Bin when this window closes (Windows asks once "
                         "more): {path}",
        "program_source": "The program's own folder (the source code) is not touched: {path}",
        "program_has_data": "The program folder holds data that stays ({what}) - it is not offered: {path}",
        "left": "Left as it was:",
        "dry": "--dry-run: only the list, nothing was moved.",
        "enter": "Press Enter to close this window.",
        "waiting": "Close OpenKeyTranslate now (its window). The list appears here as soon as the app is closed. "
                   "Closing this window instead cancels the uninstall - nothing is moved.",
        "not_windows": "The uninstall script is made for Windows.",
        "size_unknown": "?",
        "approx": "at least ",
        "absent": "not there",
    },
    "pl": {
        "title": "OpenKeyTranslate - odinstalowanie",
        "intro": "To wszystko, co OpenKeyTranslate trzyma na tym komputerze. Pozycje oznaczone [x] zostaną "
                 "przeniesione do Kosza - można je stamtąd odzyskać (Kosz > zaznacz > Przywróć). Nic nie zostanie "
                 "przeniesione przed potwierdzeniem.",
        "running": "OpenKeyTranslate nadal działa ({where}). Zamknij jego okno (i konsolę), potem uruchom "
                   "odinstalowanie jeszcze raz.",
        "group_work": "Twoja praca - nieoznaczona, zostaje, chyba że ją oznaczysz:",
        "group_app": "Ustawienia, pobrane pliki i program:",
        "total": "Oznaczone: {n} poz., {size}.",
        "prompt": "Numer oznacza / odznacza pozycję (też kilka: 1 2 5), W = oznacz wszystko, N = nic, "
                  "Enter = dalej, Q = wyjdź (nic nie zostanie przeniesione)",
        "nothing": "Nic nie jest oznaczone - nie ma nic do zrobienia.",
        "confirm": "Przenieść oznaczone pozycje do Kosza ({n}, razem {size})? T = tak, cokolwiek innego = powrót do listy",
        "yes": "t",
        "moving": "Przenoszenie do Kosza: {title}",
        "moved": "  przeniesione",
        "kept_user": "  zostaje - nieprzeniesione (anulowane w oknie Windows)",
        "failed": "  NIEPRZENIESIONE (błąd Windows {code}) - pliki mogą być w użyciu; zamknij program i spróbuj ponownie",
        "missing": "  już nie istnieje",
        "summary_ok": "Gotowe. To, co przeniesiono, jest w Koszu - Przywróć odkłada to na dawne miejsce.",
        "summary_some": "Koniec, ale nie wszystko przeniesiono - patrz wyżej.",
        "program_later": "Folder programu trafi do Kosza po zamknięciu tego okna (Windows zapyta jeszcze raz): {path}",
        "program_source": "Folder samego programu (kod źródłowy) zostaje nietknięty: {path}",
        "program_has_data": "W folderze programu są dane, które zostają ({what}) - nie jest proponowany: {path}",
        "left": "Zostaje bez zmian:",
        "dry": "--dry-run: tylko lista, nic nie przeniesiono.",
        "enter": "Naciśnij Enter, żeby zamknąć to okno.",
        "waiting": "Teraz zamknij OpenKeyTranslate (jego okno). Lista pojawi się tutaj, gdy tylko aplikacja się "
                   "zamknie. Zamknięcie tego okna przerywa odinstalowanie - nic nie zostanie przeniesione.",
        "not_windows": "Skrypt odinstalowania jest dla Windows.",
        "size_unknown": "?",
        "approx": "co najmniej ",
        "absent": "nie ma",
    },
}

# id -> (checked by default, title en, title pl, what en, what pl)
ITEMS = {
    "projects": (False, "Projects", "Projekty",
                 "pages, OCR results, cleaned pages and exports of every project",
                 "strony, odczyty OCR, oczyszczone strony i eksporty wszystkich projektów"),
    "database": (False, "Database", "Baza danych",
                 "correction memory, glossary, translation history (with its older copies)",
                 "pamięć poprawek, glosariusz, historia tłumaczeń (z dawnymi kopiami)"),
    "research": (False, "Study results (research)", "Wyniki badania (research)",
                 "outputs of the thesis scripts", "wyniki skryptów do pracy"),
    "fonts": (False, "Your fonts", "Twoje czcionki", "font files added in the app", "pliki czcionek dodane w programie"),
    "lang": (False, "Your language files", "Twoje pliki języka", "interface translations you added",
             "dodane tłumaczenia interfejsu"),
    "import_leftovers": (False, "Data set aside by an import", "Dane odłożone przez import",
                         "your previous data, moved aside by a \"Replace\" import",
                         "poprzednie dane, odłożone przez import „Zastąp”"),
    "settings": (True, "Settings and API keys", "Ustawienia i klucze API",
                 "settings.json with your keys, its spare copies, the key usage counts",
                 "settings.json z kluczami, jego zapasowe kopie, liczniki użycia kluczy"),
    "logs": (True, "Logs and caches", "Logi i pamięć podręczna",
             "the program's logs, crash traces, the font list cache",
             "logi programu, ślady awarii, zapamiętana lista czcionek"),
    "app_window": (True, "App window data (WebView2)", "Dane okna programu (WebView2)",
                   "the window's preferences (shortcuts, appearance, editor choices) and its cache",
                   "preferencje okna (skróty, wygląd, wybory w edytorze) i jego pamięć podręczna"),
    "models_paddle": (True, "OCR models", "Modele OCR",
                      "downloaded on the first start (only the ones this app uses)",
                      "pobrane przy pierwszym starcie (tylko te, których używa ten program)"),
    "models_hf": (True, "Correction memory model", "Model pamięci poprawek",
                  "downloaded on the first start", "pobrany przy pierwszym starcie"),
    "models_lama": (True, "AI redraw model (big-LaMa add-on)", "Model przerysowania AI (dodatek big-LaMa)",
                    "installed in Settings > Add-ons", "zainstalowany w Ustawienia > Dodatki"),
    "shortcut": (True, "Desktop shortcut", "Skrót na pulpicie", "OpenKeyTranslate.lnk", "OpenKeyTranslate.lnk"),
    "program": (True, "The program", "Program", "the folder of OpenKeyTranslate.exe (last, after this window closes)",
                "folder z OpenKeyTranslate.exe (na końcu, po zamknięciu tego okna)"),
}
WORK = ("projects", "database", "research", "fonts", "lang", "import_leftovers")


def _lang(argv: list[str]) -> str:
    if "--lang" in argv:
        i = argv.index("--lang")
        if i + 1 < len(argv) and argv[i + 1] in TEXTS:
            return argv[i + 1]
    try:
        return "pl" if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x15 else "en"   # LANG_POLISH
    except Exception:
        return "en"


def _size_text(n: int, approx: bool, lang: str) -> str:
    """Binary units, like Settings > Storage and Windows Explorer."""
    for unit, div in (("GB", 1024 ** 3), ("MB", 1024 ** 2), ("KB", 1024)):
        if n >= div:
            text = f"{n / div:.1f} {unit}"
            break
    else:
        text = f"{n} B"
    if lang == "pl":
        text = text.replace(".", ",")
    return (TEXTS[lang]["approx"] if approx else "") + text


def _desktop() -> str:
    buf = ctypes.create_unicode_buffer(260)
    if ctypes.windll.shell32.SHGetFolderPathW(None, 0x10, None, 0, buf) == 0:     # CSIDL_DESKTOPDIRECTORY
        return buf.value
    return os.path.join(os.path.expanduser("~"), "Desktop")


def _wait_for_exit(pid: int) -> None:
    """Block until process `pid` has ended (or does not exist). Waits in 1 s steps, so Ctrl+C still works."""
    SYNCHRONIZE, WAIT_TIMEOUT = 0x00100000, 0x102
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    handle = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
    if not handle:                           # already gone (or never there): nothing to wait for
        return
    try:
        while kernel32.WaitForSingleObject(handle, 1000) == WAIT_TIMEOUT:
            pass
    finally:
        kernel32.CloseHandle(handle)


def _running() -> str | None:
    """Where the app still runs (window / port), None = closed."""
    import app_window
    from launcher import DEFAULT_PORT, _okt_on, _port_free
    if app_window._app_windows():
        return "window"
    for port in range(DEFAULT_PORT, DEFAULT_PORT + 50):
        if not _port_free(port) and _okt_on(port):
            return f"http://127.0.0.1:{port}"
    return None


def collect() -> tuple[list[dict], dict]:
    """The uninstall list (paths per item) + facts for the summary. Paths come from storage_service, the Settings list."""
    import glob
    from core.config import APP_ROOT_DIR, DATABASE_PATH, FROZEN, ROOT_DIR, SETTINGS_FILE
    from core.ocr_runtime import DET_MODELS, cache_dirs, models_root
    from services import storage_service
    from utils.paths import is_inside, same_path

    base = {i["id"]: i for i in storage_service._items()}
    paths = {k: list(v["paths"]) for k, v in base.items()}
    settings_dir = os.path.dirname(SETTINGS_FILE)
    paths["settings"] = (paths["settings"] + paths.pop("settings_backups", [])
                         + [os.path.join(APP_ROOT_DIR, "key_usage.json")])
    paths["logs"] = paths["logs"] + [os.path.join(APP_ROOT_DIR, "fonts_index.json")]
    paths["database"] = sorted(set(paths["database"] + glob.glob(DATABASE_PATH + ".*.bak")
                                   + glob.glob(DATABASE_PATH + "*.bak")))
    # the window's whole folder (the profile + okt_title_bar.json), not only WebView2
    window_root = os.path.dirname(paths["app_window"][0])
    if os.path.basename(window_root) == APP:
        paths["app_window"] = [window_root]
    if not models_root():           # the libraries' shared caches: only this app's models
        paddle = cache_dirs()["paddlex"]
        names = sorted(set(DET_MODELS.values()) | {"en_PP-OCRv5_mobile_rec", "PP-LCNet_x1_0_textline_ori",
                                                    "PP-LCNet_x1_0_doc_ori"})
        paths["models_paddle"] = [os.path.join(paddle, sub, n) for sub in ("official_models", "official_models_partial")
                                  for n in names]
    paths["shortcut"] = [os.path.join(_desktop(), f"{APP}.lnk")]
    paths.pop("program", None)
    facts = {"program_note": None, "empty_folders": [os.path.join(APP_ROOT_DIR, "models"), APP_ROOT_DIR, settings_dir]}
    if FROZEN:
        paths["program"] = [os.path.dirname(sys.executable)]
    else:
        facts["program_note"] = ("source", os.path.dirname(ROOT_DIR))

    items = []
    for item_id, (checked, t_en, t_pl, w_en, w_pl) in ITEMS.items():
        found = [os.path.abspath(p) for p in paths.get(item_id, []) if p and os.path.exists(p)]
        unique = []
        for p in found:             # a path inside another listed path of the same item is moved with it
            if not any(q != p and is_inside(p, q) for q in found) and not any(same_path(p, u) for u in unique):
                unique.append(p)
        if not unique:
            continue
        size = storage_service._size(unique, budget=10.0)
        items.append({"id": item_id, "checked": checked, "title": {"en": t_en, "pl": t_pl},
                      "what": {"en": w_en, "pl": w_pl}, "paths": unique, "bytes": size["bytes"],
                      "approx": size["approx"], "work": item_id in WORK})
    # the program folder only when nothing that stays is inside it (a data folder chosen inside the program folder)
    prog = next((i for i in items if i["id"] == "program"), None)
    if prog:
        inside = [i for i in items if i is not prog and any(is_inside(p, prog["paths"][0]) for p in i["paths"])]
        if inside:
            items.remove(prog)
            facts["program_note"] = ("has_data", prog["paths"][0], inside)
    return items, facts


# ------------------------------------------------------------------ Recycle Bin

class _SHFILEOPSTRUCTW(ctypes.Structure):
    _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", ctypes.c_void_p),
                ("pTo", ctypes.c_void_p), ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL),
                ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", ctypes.c_wchar_p)]


FO_DELETE = 3
FOF_NOCONFIRMATION = 0x0010        # no "move to the Recycle Bin?" per item - the list was confirmed here
FOF_ALLOWUNDO = 0x0040             # = to the Recycle Bin
FOF_WANTNUKEWARNING = 0x4000       # ...but ask before anything would be deleted for good (too big / no Bin there)


def recycle(paths: list[str]) -> tuple[int, bool]:
    """Move files / folders to the Recycle Bin in one Windows operation (its own progress window).
    -> (Windows result code, 0 = fine; True when the user cancelled something in a Windows dialog)."""
    buf = ctypes.create_unicode_buffer("\0".join(os.path.abspath(p) for p in paths) + "\0\0")
    op = _SHFILEOPSTRUCTW(hwnd=ctypes.windll.kernel32.GetConsoleWindow() or None, wFunc=FO_DELETE,
                          pFrom=ctypes.cast(buf, ctypes.c_void_p), pTo=None,
                          fFlags=FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING)
    code = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    return code, bool(op.fAnyOperationsAborted)


def _program_later(folder: str) -> None:
    """After this process ends: Windows moves the program folder to the Recycle Bin (its own confirmation dialog)."""
    quoted = folder.replace("'", "''")
    script = (f"$p = Get-Process -Id {os.getpid()} -ErrorAction SilentlyContinue; if ($p) {{ $p.WaitForExit() }}; "
              "Start-Sleep -Milliseconds 800; Add-Type -AssemblyName Microsoft.VisualBasic; "
              f"try {{ [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('{quoted}', 'AllDialogs', "
              "'SendToRecycleBin') } catch {}")
    subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                      "-Command", script], cwd=os.path.dirname(folder) or None,
                     creationflags=0x00000008 | 0x00000200 | 0x08000000)    # DETACHED, NEW_PROCESS_GROUP, NO_WINDOW


# ------------------------------------------------------------------ console

def _print_list(items: list[dict], lang: str) -> None:
    t = TEXTS[lang]
    for group, label in ((True, t["group_work"]), (False, t["group_app"])):
        rows = [(n, i) for n, i in enumerate(items, 1) if i["work"] == group]
        if not rows:
            continue
        print(f"\n {label}")
        for n, item in rows:
            mark = "[x]" if item["checked"] else "[ ]"
            size = _size_text(item["bytes"], item["approx"], lang)
            # title + size on one line, what it is below: a size column at the end ran out of line on long texts
            print(f"  {mark} {n:>2}. {item['title'][lang]}  -  {size}")
            print(f"          {item['what'][lang]}")
            for p in item["paths"][:4]:
                print(f"          {p}")
            if len(item["paths"]) > 4:
                print(f"          (+{len(item['paths']) - 4})")
    marked = [i for i in items if i["checked"]]
    total = sum(i["bytes"] for i in marked)
    print("\n " + t["total"].format(n=len(marked), size=_size_text(total, any(i["approx"] for i in marked), lang)))


def _ask(prompt: str) -> str:
    try:
        return input(prompt).strip()
    except EOFError:
        return "q"


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    lang = _lang(argv)
    t = TEXTS[lang]
    if sys.platform != "win32":
        print(t["not_windows"])
        return 1
    dry = "--dry-run" in argv
    try:
        os.chdir(os.path.expanduser("~"))       # not inside a folder that may be moved
    except OSError:
        pass
    print(f"\n {t['title']}\n {'=' * len(t['title'])}\n")
    print(" " + t["intro"])

    if "--wait-pid" in argv and not dry:
        try:
            pid = int(argv[argv.index("--wait-pid") + 1])
        except (IndexError, ValueError):
            pid = 0
        if pid > 0:
            print("\n " + t["waiting"])
            try:
                _wait_for_exit(pid)
            except KeyboardInterrupt:
                return 1
            time.sleep(1.5)                  # the window and the server port are let go a moment after the exit

    where = None if dry else _running()
    if where:
        print("\n " + t["running"].format(where=where))
        _ask("\n " + t["enter"])
        return 1

    items, facts = collect()
    note = facts.get("program_note")
    while True:
        _print_list(items, lang)
        if note:
            key = "program_source" if note[0] == "source" else "program_has_data"
            what = ", ".join(i["title"][lang] for i in note[2]) if len(note) > 2 else ""
            print("\n " + t[key].format(path=note[1], what=what))
        if dry:
            print("\n " + t["dry"])
            return 0
        answer = _ask(f"\n {t['prompt']}\n > ").lower()
        if answer == "q":
            return 0
        if answer in ("a", "w"):
            for i in items:
                i["checked"] = True
            continue
        if answer == "n":
            for i in items:
                i["checked"] = False
            continue
        if answer:
            for word in answer.replace(",", " ").split():
                if word.isdigit() and 1 <= int(word) <= len(items):
                    items[int(word) - 1]["checked"] = not items[int(word) - 1]["checked"]
            continue
        marked = [i for i in items if i["checked"]]
        if not marked:
            print("\n " + t["nothing"])
            continue
        size = _size_text(sum(i["bytes"] for i in marked), any(i["approx"] for i in marked), lang)
        if _ask("\n " + t["confirm"].format(n=len(marked), size=size) + "\n > ").lower() != t["yes"]:
            continue
        break

    ctypes.windll.ole32.CoInitialize(None)
    all_ok = True
    program = None
    for item in marked:
        if item["id"] == "program":
            program = item["paths"][0]
            continue
        print("\n " + t["moving"].format(title=item["title"][lang]))
        present = [p for p in item["paths"] if os.path.exists(p)]
        if not present:
            print(t["missing"])
            continue
        code, aborted = recycle(present)
        if code == 0 and not aborted and not any(os.path.exists(p) for p in present):
            print(t["moved"])
        elif aborted or code in (0x4C7, 1223):            # ERROR_CANCELLED
            all_ok = False
            print(t["kept_user"])
        else:
            all_ok = False
            print(t["failed"].format(code=f"{code:#x}"))

    for folder in facts["empty_folders"]:       # left empty by the moves: removed only when really empty
        try:
            os.rmdir(folder)
        except OSError:
            pass

    left = [i for i in items if not i["checked"]]
    if left:
        print("\n " + t["left"])
        for i in left:
            print(f"   - {i['title'][lang]}: {i['paths'][0]}")
    print("\n " + (t["summary_ok"] if all_ok else t["summary_some"]))
    if program:
        print(" " + t["program_later"].format(path=program))
        _program_later(program)
    _ask("\n " + t["enter"])
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
