# tests/test_backup_zip.py

"""
A backup zip the user unpacked, changed and zipped again (services/backup_service.py) - the import either reads it
right or says what is wrong, and a refused import leaves the data here exactly as it was:

  - the folder zipped instead of its contents ("backup_x/manifest.json"): a message that says how to zip it;
  - file names written in the console code page without the UTF-8 mark (Windows "Send to > Compressed folder",
    7-Zip): read with that code page, not as cp437;
  - manifest.json / settings.json saved by Notepad (with a BOM): read; broken JSON: a clear BackupError;
  - a broken settings.json or a database that is not one: refused BEFORE the live database and the project folders
    are moved aside (the settings file used to be read only after they had been replaced).

The zips are made here (synthetic content); the import runs against the throw-away app data of okt_test_env.
"""

import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
import zipfile

import okt_test_env as env  # noqa: F401  (must come first: throw-away data)

from services import backup_service as bs


def _db_bytes() -> bytes:
    """A tiny SQLite file with a 'projects' table - enough for the import's database checks."""
    path = os.path.join(tempfile.mkdtemp(dir=env.TEST_ROOT), "db.sqlite")
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT)")
    con.commit()
    con.close()
    with open(path, "rb") as f:
        return f.read()


def _manifest(**extra) -> bytes:
    return json.dumps({"format_version": bs.FORMAT_VERSION, "app_version": "test", "projects": [], **extra}).encode()


def _zip(entries: dict[str, bytes]) -> str:
    path = os.path.join(tempfile.mkdtemp(dir=env.TEST_ROOT), "backup.zip")
    with zipfile.ZipFile(path, "w") as z:
        for name, data in entries.items():
            z.writestr(name, data)
    return path


def _encodes(text: str, codec: str) -> bool:
    try:
        return len(text.encode(codec)) == len(text)
    except UnicodeEncodeError:
        return False


def _file_id(path: str):
    """Which file this is (st_dev, st_ino) - not its time: SQLite writes its journal back into the database when the
    import's read-only check closes its connection, so the mtime moves without anything being replaced."""
    try:
        st = os.stat(path)
        return st.st_dev, st.st_ino
    except OSError:
        return None


class ReadingTheZip(unittest.TestCase):
    def test_folder_zipped_instead_of_its_files(self):
        path = _zip({"backup_2026/manifest.json": _manifest(), "backup_2026/database/openkey_translate.db": b"x"})
        with self.assertRaises(bs.BackupError) as cm:
            bs.inspect_backup(path)
        self.assertIn("backup_2026", str(cm.exception))
        self.assertIn("select everything", str(cm.exception))

    def test_not_a_backup(self):
        with self.assertRaises(bs.BackupError) as cm:
            bs.inspect_backup(_zip({"notes.txt": b"hello"}))
        self.assertIn("manifest.json is missing", str(cm.exception))

    def test_manifest_with_bom_and_broken_manifest(self):
        self.assertEqual(bs.inspect_backup(_zip({"manifest.json": b"\xef\xbb\xbf" + _manifest()}))["manifest"]
                         ["format_version"], bs.FORMAT_VERSION)
        for broken in (b"{not json", b"[1, 2]", json.dumps({"format_version": "1"}).encode(), b"\xff\xfe\x00"):
            with self.subTest(broken=broken):
                with self.assertRaises(bs.BackupError) as cm:
                    bs.inspect_backup(_zip({"manifest.json": broken}))
                self.assertIn("damaged", str(cm.exception))

    @unittest.skipUnless(sys.platform == "win32", "the OEM code page is a Windows thing")
    def test_names_in_the_console_code_page(self):
        import ctypes
        oem = f"cp{ctypes.windll.kernel32.GetOEMCP()}"
        # a letter of this code page that cp437 (zipfile's default for unmarked names) reads as another one
        letter = next((c for c in "łśżąęćńźŁŚŻÄÖÜßñçé" if _encodes(c, oem) and c.encode(oem).decode("cp437") != c), None)
        if letter is None:
            self.skipTest(f"{oem} reads like cp437 - nothing to tell apart")
        real = f"workspace/Rozdzia{letter}_1/page.txt"
        encoded = real.encode(oem)
        placeholder = "workspace/RozdziaX_1/page.txt"
        self.assertEqual(len(encoded), len(placeholder))
        path = _zip({"manifest.json": _manifest(), placeholder: b"page"})
        with open(path, "rb") as f:                            # names without the UTF-8 mark, as 7-Zip writes them
            data = f.read().replace(placeholder.encode("ascii"), encoded)
        with open(path, "wb") as f:
            f.write(data)
        with bs._open_zip(path) as zf:
            self.assertIn(real, zf.namelist())
        # a zip of this app (UTF-8 marked names) is read as it always was
        path = _zip({"manifest.json": _manifest(), "workspace/Rozdział_1/page.txt": b"page"})
        with bs._open_zip(path) as zf:
            self.assertIn("workspace/Rozdział_1/page.txt", zf.namelist())


class RefusedBeforeAnythingMoves(unittest.TestCase):
    def restore(self, entries: dict[str, bytes]):
        from core.config import DATABASE_PATH, WORKSPACE_DIR
        os.makedirs(WORKSPACE_DIR, exist_ok=True)
        before = (_file_id(DATABASE_PATH), sorted(os.listdir(WORKSPACE_DIR)))
        job = {"step": "", "total_bytes": 0, "done_bytes": 0}
        with self.assertRaises(bs.BackupError) as cm:
            bs.restore_backup(job, _zip(entries), mode="replace")
        self.assertEqual((_file_id(DATABASE_PATH), sorted(os.listdir(WORKSPACE_DIR))), before,
                         "the live database / project folders changed although the import was refused")
        return str(cm.exception)

    def test_broken_settings_file(self):
        message = self.restore({"manifest.json": _manifest(), bs.M_DB: _db_bytes(),
                                bs.M_SETTINGS: b'{"ocr_scale": 1.0,,}'})
        self.assertIn("settings/settings.json", message)
        message = self.restore({"manifest.json": _manifest(), bs.M_DB: _db_bytes(), bs.M_SETTINGS: b'["a list"]'})
        self.assertIn("not a settings file", message)

    def test_database_that_is_not_one(self):
        message = self.restore({"manifest.json": _manifest(), bs.M_DB: b"this is a text file now"})
        self.assertIn("cannot be opened", message)

    def test_settings_saved_with_a_bom_is_read(self):
        path = os.path.join(tempfile.mkdtemp(dir=env.TEST_ROOT), "s.json")
        with open(path, "wb") as f:
            f.write(b"\xef\xbb\xbf" + json.dumps({"ocr_scale": 1.0}).encode())
        self.assertEqual(bs._read_json(path, "settings/settings.json"), {"ocr_scale": 1.0})


if __name__ == "__main__":
    unittest.main()
