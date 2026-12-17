
# tests/test_security.py

"""
Security rules as tests - each one is something that must hold whatever else changes:

  - only this computer's own pages and programs are answered (core/local_guard.py: Host header, cross-site requests);
  - a path or a name that comes from a request never leads outside its folder (research files, language files, user
    fonts, backup archives - "zip slip");
  - an API key never appears in a message (provider errors are scrubbed) or in what the Settings page gets;
  - a stored API key is encrypted for this Windows account (core/secret_store.py, DPAPI) and comes back only through
    reveal(); what cannot be decrypted is "paste it again", never an error;
  - the API keys of a backup are sealed with the user's password (scrypt + AES-256-GCM): a wrong password, a changed
    envelope or impossible parameters are refused.

The API-level checks (the guard really installed in main.py, GET /settings/ masking, keys encrypted on disk, the
backup zip) are in test_api.py.
"""

import base64
import io
import json
import os
import random
import string
import tempfile
import unicodedata
import unittest
import zipfile

import okt_test_env as env  # noqa: F401  (must come first: throw-away data)

from core import local_guard, secret_store
from utils.paths import is_inside, same_path

DPAPI = secret_store.available()          # Windows: keys are encrypted at rest; elsewhere they stay plain (by design)


def headers(host="127.0.0.1:8000", **extra) -> dict:
    out = {"host": host}
    out.update({k.replace("_", "-"): v for k, v in extra.items()})
    return out


class LocalGuard(unittest.TestCase):
    """core/local_guard.refusal(): who may call the backend."""

    def test_local_host_names_pass(self):
        for host in ("127.0.0.1:8000", "127.0.0.1", "localhost:8765", "LOCALHOST:1", "[::1]:8000"):
            with self.subTest(host=host):
                self.assertIsNone(local_guard.refusal("GET", "/system/about", headers(host)))

    def test_other_host_names_are_refused(self):
        """DNS rebinding: the browser sends the attacker's host name, which never resolves to these."""
        for host in ("evil.example:8000", "evil.example", "127.0.0.1.evil.example", "localhost.evil.example:8000",
                     "", "127.0.0.1:8000@evil.example", "0.0.0.0:8000", "192.168.1.10:8000"):
            with self.subTest(host=host):
                refused = local_guard.refusal("GET", "/settings/", headers(host))
                self.assertIsNotNone(refused)
                self.assertEqual(refused[0], 400)

    def test_scripts_and_the_apps_own_pages_pass(self):
        cases = [
            ("GET", "/projects/", {}),                                                   # urllib / httpx: no browser headers
            ("POST", "/settings/reset-to-default", {}),
            ("POST", "/pages/1/process", {"sec_fetch_site": "same-origin", "origin": "http://127.0.0.1:8000"}),
            ("GET", "/pages/1/image", {"sec_fetch_site": "same-origin", "sec_fetch_mode": "no-cors"}),
            ("POST", "/settings/translation", {"sec_fetch_site": "same-site", "origin": "http://127.0.0.1:5500"}),
            ("POST", "/settings/translation", {"sec_fetch_site": "cross-site", "origin": "http://localhost:5500"}),
            ("GET", "/app/index.html", {"sec_fetch_site": "none", "sec_fetch_mode": "navigate"}),  # typed address
            ("GET", "/app/editor.html", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "navigate"}),  # a link
            ("GET", "/", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "navigate"}),
        ]
        for method, path, extra in cases:
            with self.subTest(method=method, path=path, headers=extra):
                self.assertIsNone(local_guard.refusal(method, path, headers(**extra)))

    def test_requests_sent_by_other_sites_are_refused(self):
        cases = [
            # a page elsewhere fires a POST without a body - no CORS preflight, the side effect would happen
            ("POST", "/settings/reset-to-default", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "no-cors",
                                                    "origin": "https://evil.example"}),
            # the same from a browser without Sec-Fetch-* headers: Origin is still there
            ("POST", "/pages/3/retranslate", {"origin": "https://evil.example"}),
            ("DELETE", "/projects/1", {"origin": "null"}),                               # sandboxed / file:// page
            # <img src="http://127.0.0.1:8000/projects/select-folder"> = a folder dialog on the user's screen
            ("GET", "/projects/select-folder", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "no-cors"}),
            # a link straight to an API address (no page of the app needs one)
            ("GET", "/system/pick-open-file", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "navigate"}),
            # an HTML form posted from another site is a navigation too - but not a GET
            ("POST", "/app/index.html", {"sec_fetch_site": "cross-site", "sec_fetch_mode": "navigate"}),
        ]
        for method, path, extra in cases:
            with self.subTest(method=method, path=path, headers=extra):
                refused = local_guard.refusal(method, path, headers(**extra))
                self.assertIsNotNone(refused)
                self.assertEqual(refused[0], 403)

    def test_refusal_texts_are_english(self):
        for text in (local_guard.BAD_HOST, local_guard.CROSS_SITE):
            self.assertTrue(text.isascii())


class PathsStayInTheirFolder(unittest.TestCase):

    def test_is_inside(self):
        root = os.path.join(tempfile.gettempdir(), "okt_root")
        self.assertTrue(is_inside(os.path.join(root, "a", "b.json"), root))
        self.assertTrue(is_inside(root, root))
        self.assertTrue(is_inside(root.upper() + os.sep + "X", root) if os.name == "nt" else True)
        for outside in (root + "2", root + "_old" + os.sep + "x", os.path.join(root, "..", "x"),
                        os.path.dirname(root), os.path.join(root, "a", "..", "..", "x")):
            with self.subTest(path=outside):
                self.assertFalse(is_inside(outside, root))
        if os.name == "nt":
            self.assertFalse(is_inside(r"Q:\other\drive", root))
            self.assertTrue(same_path(root + "\\", root.replace("\\", "/")))

    def test_research_files_only_inside_research(self):
        from services import research_service
        root = research_service.research_dir()
        os.makedirs(os.path.join(root, "replay_test"), exist_ok=True)
        good = os.path.join(root, "replay_test", "bubbles.jsonl")
        with open(good, "w", encoding="utf-8") as f:
            f.write("{}\n")
        self.assertEqual(os.path.normcase(research_service.file_path("replay_test", "bubbles.jsonl")),
                         os.path.normcase(good))
        for folder, name in (("..", "settings.json"), ("replay_test", "..\\..\\settings.json"),
                             ("replay_test", "../x.json"), ("replay_test/..", "x.json"), ("replay_test", "x.exe"),
                             ("replay_test", ""), ("", "bubbles.jsonl"), ("C:", "x.json"), ("replay_test", "nope.json")):
            with self.subTest(folder=folder, name=name):
                with self.assertRaises((ValueError, FileNotFoundError)):
                    research_service.file_path(folder, name)

    def test_language_codes_cannot_name_a_path(self):
        from services import lang_service
        for good in ("pl", "cs", "pt-BR", "zh-Hant"):
            self.assertEqual(lang_service._check_code(good), good)
        for bad in ("..", "../pl", "pl/../x", "pl\\..\\x", "PL", "p", "pl.json", "", "pl ", "c:x", None):
            with self.subTest(code=bad):
                with self.assertRaises(lang_service.LangError):
                    lang_service._check_code(bad)

    def _system_font(self) -> str:
        from services import font_service
        for folder in font_service.system_font_dirs():
            for name in ("arial.ttf", "DejaVuSans.ttf", "segoeui.ttf"):
                if os.path.isfile(os.path.join(folder, name)):
                    return os.path.join(folder, name)
        self.skipTest("no system font to upload")

    def test_uploaded_fonts_land_in_the_font_folder_only(self):
        from services import font_service
        with open(self._system_font(), "rb") as f:
            data = f.read()
        saved = font_service.save_user_font("..\\..\\..\\evil.ttf", data)
        self.assertEqual(saved["file"], "evil.ttf")
        self.assertTrue(os.path.isfile(os.path.join(font_service.FONTS_DIR, "evil.ttf")))
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(os.path.dirname(font_service.FONTS_DIR)), "evil.ttf")))
        with self.assertRaises(ValueError):
            font_service.save_user_font("evil.exe", data)                 # fonts only
        with self.assertRaises(ValueError):
            font_service.save_user_font("not-a-font.ttf", b"MZ" + b"\0" * 100)

    def test_font_delete_cannot_leave_the_font_folder(self):
        from services import font_service
        os.makedirs(font_service.FONTS_DIR, exist_ok=True)
        victim = os.path.join(os.path.dirname(font_service.FONTS_DIR), "victim.ttf")
        with open(victim, "wb") as f:
            f.write(b"x")
        for name in ("..\\victim.ttf", "../victim.ttf", victim, "..", ""):
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    font_service.delete_user_font(name)
        self.assertTrue(os.path.isfile(victim))

    def test_backup_archives_cannot_write_outside_their_folder(self):
        """A backup zip with ../ or absolute names is refused before anything is written (zip slip)."""
        from services import backup_service
        base = tempfile.mkdtemp(dir=env.TEST_ROOT)
        staging = os.path.join(base, "staging")
        os.makedirs(staging)
        for evil in ("../evil.txt", "..\\evil.txt", "a/../../evil.txt", os.path.join(base, "evil.txt"), "C:/evil.txt"):
            with self.subTest(name=evil):
                buf = io.BytesIO()
                with zipfile.ZipFile(buf, "w") as z:
                    z.writestr("db/openkey_translate.db", b"x")
                    z.writestr(evil, b"owned")
                with zipfile.ZipFile(buf) as z:
                    with self.assertRaises(backup_service.BackupError):
                        backup_service._safe_extract(z, staging, {"done_bytes": 0})
                self.assertFalse(os.path.exists(os.path.join(base, "evil.txt")))
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("workspace/Series/raw/001.png", b"png")
        with zipfile.ZipFile(buf) as z:
            backup_service._safe_extract(z, staging, {"done_bytes": 0})
        self.assertTrue(os.path.isfile(os.path.join(staging, "workspace", "Series", "raw", "001.png")))


class KeysNeverShown(unittest.TestCase):

    def test_provider_errors_never_carry_the_key(self):
        """services/providers/pool.scrub: whatever the server echoes, the key does not reach a log or a message."""
        from services.providers.pool import scrub
        rnd = random.Random(15122026)
        for _ in range(200):
            key = rnd.choice(("gsk_", "AIza", "sk-", "")) + "".join(rnd.choices(string.ascii_letters + string.digits,
                                                                              k=rnd.randint(8, 60)))
            message = f"401 Unauthorized: invalid api key '{key}' (key={key}) {rnd.random()}"
            self.assertNotIn(key, scrub(message, {"api_key": key}))
            self.assertNotIn(key, scrub(message, {"api_key": f"  {key}  "}))

    def test_settings_page_masking(self):
        from routers.settings import _mask
        for key in ("gsk_" + "A" * 40, "x" * 9, "abcd1234efgh"):
            masked = _mask(key)
            self.assertNotIn(key, masked)
            self.assertTrue(masked.endswith(key[-4:]))
            self.assertLessEqual(sum(c.isalnum() for c in masked), 4)
        self.assertEqual(_mask(""), "")


def random_keys(n: int, seed: int = 15122026) -> list[str]:
    rnd = random.Random(seed)
    alphabet = string.ascii_letters + string.digits + "_-"
    return [rnd.choice(("gsk_", "AIza", "sk-or-v1-", "")) + "".join(rnd.choices(alphabet, k=rnd.randint(8, 90)))
            for _ in range(n)]


class KeysAtRest(unittest.TestCase):
    """core/secret_store.py: what settings.json holds instead of the key."""

    @unittest.skipUnless(DPAPI, "Windows DPAPI only - elsewhere keys stay plain text")
    def test_a_key_comes_back_only_through_reveal(self):
        for key in random_keys(150):
            with self.subTest(key=key[:6]):
                stored = secret_store.protect(key)
                self.assertTrue(secret_store.is_protected(stored))
                for i in range(len(key) - 7):                       # not even 8 characters of the key are readable
                    self.assertNotIn(key[i:i + 8], stored)
                self.assertEqual(secret_store.reveal(stored), key)
                self.assertEqual(secret_store.protect(stored), stored)          # encrypted once, not twice
        # salted by Windows: two equal keys do not look equal in the file
        self.assertNotEqual(secret_store.protect("gsk_same_key_1"), secret_store.protect("gsk_same_key_1"))

    def test_what_cannot_be_decrypted_is_none_never_an_error(self):
        """Settings from another computer / account, or a damaged value: None = "paste it again" (never sent)."""
        cases = [secret_store.PREFIX, secret_store.PREFIX + "not base64!", secret_store.PREFIX + "AAAA",
                 secret_store.PREFIX + base64.b64encode(os.urandom(230)).decode()]
        good = secret_store.protect("gsk_" + "k" * 40)
        if secret_store.is_protected(good):
            blob = bytearray(base64.b64decode(good[len(secret_store.PREFIX):]))
            blob[-8] ^= 0x01                                         # one bit changed
            cases.append(secret_store.PREFIX + base64.b64encode(bytes(blob)).decode())
        for value in cases:
            with self.subTest(value=value[:24]):
                self.assertIsNone(secret_store.reveal(value))
        self.assertEqual(secret_store.reveal(""), "")
        self.assertEqual(secret_store.reveal(None), "")
        self.assertEqual(secret_store.reveal("gsk_plain_from_an_older_version"), "gsk_plain_from_an_older_version")
        self.assertEqual(secret_store.protect(""), "")

    @unittest.skipUnless(DPAPI, "Windows DPAPI only")
    def test_every_key_of_a_settings_file_is_encrypted(self):
        """protect_keys: the key pool and the single key of settings from before the pool; nothing else is touched."""
        keys = random_keys(5, seed=7)
        settings = {
            "providers": {
                "groq": {"model": "m", "keys": [{"label": "a", "api_key": keys[0]},
                                                {"label": "b", "api_key": f"  {keys[1]} "},
                                                {"label": "empty", "api_key": ""}]},
                "gemini": {"model": "m", "api_key": keys[2]},                  # the shape before the key pool
                "openai_compat": {"model": "", "keys": [{"label": "c", "api_key": keys[3], "base_url": "http://x/v1"}]},
                "broken": None, "odd": {"keys": "not a list"},
            },
            "notes": {"api_key": keys[4]},                                     # not a provider: left alone
        }
        self.assertTrue(secret_store.protect_keys(settings))
        p = settings["providers"]
        stored = [p["groq"]["keys"][0]["api_key"], p["groq"]["keys"][1]["api_key"], p["gemini"]["api_key"],
                  p["openai_compat"]["keys"][0]["api_key"]]
        self.assertEqual([secret_store.reveal(s) for s in stored], keys[:4])
        text = json.dumps(settings)
        for key in keys[:4]:
            self.assertNotIn(key, text)
        self.assertEqual(p["groq"]["keys"][2]["api_key"], "")
        self.assertEqual(settings["notes"]["api_key"], keys[4])
        self.assertFalse(secret_store.protect_keys(settings), "nothing left to encrypt")
        self.assertFalse(secret_store.protect_keys({"providers": []}))
        self.assertFalse(secret_store.protect_keys([]))


class SealedBackupKeys(unittest.TestCase):
    """core/secret_store.seal / unseal: the API keys of a backup zip, encrypted with the password the user types."""

    FAST = 2 ** 12               # scrypt cost for these tests (the envelope records it); the real one is tested once

    def test_round_trip_and_wrong_passwords(self):
        rnd = random.Random(15122026)
        for _ in range(8):
            data = {"keys": [{"provider": "groq", "label": "k", "api_key": key} for key in random_keys(2, rnd.random())],
                    "env_b64": base64.b64encode(os.urandom(rnd.randint(0, 300))).decode()}
            password = "".join(rnd.choices(string.ascii_letters + "ąćęłńóśźż !#", k=rnd.randint(8, 30)))
            envelope = json.loads(json.dumps(secret_store.seal(data, password, n=self.FAST)))   # as stored in the zip
            text = json.dumps(envelope, ensure_ascii=False)
            for k in data["keys"]:
                self.assertNotIn(k["api_key"], text)
            self.assertNotIn(password, text)
            self.assertEqual(secret_store.unseal(envelope, password), data)
            reversed_password = password[::-1] if password[::-1] != password else password + "y"
            for wrong in (password + "x", password[:-1], "", " " + password, reversed_password):
                with self.subTest(wrong=wrong):
                    with self.assertRaises(secret_store.WrongPassword):
                        secret_store.unseal(envelope, wrong)

    def test_the_same_data_never_seals_the_same_way(self):
        a = secret_store.seal({"k": 1}, "password1", n=self.FAST)
        b = secret_store.seal({"k": 1}, "password1", n=self.FAST)
        for part in ("salt", "nonce", "data"):
            self.assertNotEqual(a[part], b[part], part)

    def test_a_changed_envelope_is_refused(self):
        envelope = secret_store.seal({"keys": []}, "password1", n=self.FAST)
        body = base64.b64decode(envelope["data"])
        for change in ({"data": base64.b64encode(bytes([body[0] ^ 1]) + body[1:]).decode()},
                       {"nonce": base64.b64encode(os.urandom(12)).decode()},
                       {"salt": base64.b64encode(os.urandom(16)).decode()},
                       {"n": self.FAST * 2}, {"p": 2}):
            with self.subTest(change=sorted(change)):
                with self.assertRaises(secret_store.WrongPassword):
                    secret_store.unseal({**envelope, **change}, "password1")
        # refused before any key is derived: not ours, or asking for an unreasonable amount of work / memory
        for broken in ({}, [], "text", {"format": "x"}, {**envelope, "version": 2}, {**envelope, "cipher": "none"},
                       {**envelope, "n": 2 ** 30}, {**envelope, "n": 3000}, {**envelope, "r": 0}, {**envelope, "n": True},
                       {**envelope, "salt": "!!"}, {**envelope, "nonce": base64.b64encode(b"short").decode()}):
            with self.subTest(broken=str(broken)[:50]):
                with self.assertRaises(ValueError) as caught:
                    secret_store.unseal(broken, "password1")
                self.assertNotIsInstance(caught.exception, secret_store.WrongPassword)

    def test_the_real_cost_and_short_passwords(self):
        envelope = secret_store.seal({"x": "y"}, "12345678")          # the default cost works within its memory limit
        self.assertGreaterEqual(envelope["n"], 2 ** 17)
        self.assertEqual(secret_store.unseal(envelope, "12345678"), {"x": "y"})
        for short in ("", "1234567", None):
            with self.subTest(password=short):
                with self.assertRaises(ValueError):
                    secret_store.seal({"x": "y"}, short, n=self.FAST)

    def test_a_password_matches_however_its_letters_were_typed(self):
        """'ż' as one character or as 'z' + a combining dot (another keyboard / system): the same password."""
        composed = "zażółć gęślą jaźń"
        decomposed = unicodedata.normalize("NFD", composed)
        self.assertNotEqual(composed, decomposed)
        envelope = secret_store.seal({"x": 1}, composed, n=self.FAST)
        self.assertEqual(secret_store.unseal(envelope, decomposed), {"x": 1})


if __name__ == "__main__":
    unittest.main()
