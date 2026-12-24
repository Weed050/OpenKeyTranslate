
# tests/test_api.py

"""
The backend's HTTP API on throw-away data - FastAPI's TestClient calls the app in-process (no server, no browser):

  - the local-only guard and CORS are really installed in main.py (test_security.py tests the guard's rules);
  - an API key never comes back from the API or lands in a log, and a stored key never follows a change of provider
    or server address;
  - on disk a key is encrypted for this Windows account (settings.json, .bak, the copies of older versions, which are
    encrypted on the next start); a key that cannot be decrypted here asks to be pasted again;
  - a backup with API keys has them sealed with the password - never plain in the zip; the import opens them only
    with that password, keeps the current keys without it, and still takes an older zip with plain keys;
  - an unknown id is answered with a 4xx, never a 500 - and never acted on; no GET answers 500 for a project that
    exists either (pages not processed yet included);
  - import -> list -> image -> delete works on a made-up two-page chapter and never changes the source folder;
    importing under a name already taken never deletes that project's files (an old bug, see import_folder);
  - names and paths taken from the URL never reach outside their folder.

Not started on purpose: the app's lifespan (it loads the OCR and memory models in the background, downloading them on
a first start) - init_db() is called directly. Never called: the routes that open a window on the user's screen (folder
/ file pickers, Explorer), go to the internet (health check, model downloads, translation) or create things outside
the throw-away folder (desktop shortcut).
"""

import contextlib
import hashlib
import io
import json
import os
import re
import tempfile
import time
import unittest
import zipfile

import okt_test_env as env

from core import secret_store

LOCAL = "http://127.0.0.1:8000"
PAGE = {"origin": LOCAL, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors"}   # what the app's own pages send
FAKE_KEY = "gsk_" + "T3st" * 11 + "Q9sz"                                             # not a real key
OTHER_KEY = "AIza" + "0ther" * 7 + "Zk2"                                             # not a real key either
DPAPI = secret_store.available()                     # Windows: keys encrypted at rest (core/secret_store.py)
SKIP_GET = {"/projects/select-folder", "/system/pick-save-file", "/system/pick-open-file",   # a window on screen
            "/system/health"}                                                              # DNS + the translation API

app = client = None


def setUpModule():
    global app, client
    from core import config
    from utils.paths import is_inside
    if not is_inside(config.APP_ROOT_DIR, env.TEST_ROOT):
        raise RuntimeError(f"the app's data folder is not the test folder: {config.APP_ROOT_DIR}")
    from fastapi.testclient import TestClient
    from core.database import init_db
    init_db()
    import main
    app = main.app
    client = TestClient(main.app, base_url=LOCAL)


def get_paths() -> list[str]:
    from fastapi.routing import APIRoute
    return sorted({r.path for r in app.routes if isinstance(r, APIRoute) and "GET" in r.methods} - SKIP_GET)


def fill(path: str, values: dict) -> str:
    """'/pages/{page_id}/bubbles/{bubble_id}/lines' -> the same with the values (unknown names: 999999)."""
    return re.sub(r"\{(\w+)(?::\w+)?\}", lambda m: str(values.get(m.group(1), 999999)), path)


class GuardAndCors(unittest.TestCase):

    def test_other_host_names_are_refused(self):
        from fastapi.testclient import TestClient
        self.assertEqual(TestClient(app).get("/system/about").status_code, 400)          # Host: testserver
        self.assertEqual(client.get("/system/about", headers={"host": "evil.example:8000"}).status_code, 400)
        self.assertEqual(client.get("/system/about").status_code, 200)

    def test_a_blind_post_from_another_site_does_nothing(self):
        before = os.stat(env.SETTINGS_FILE).st_mtime_ns
        r = client.post("/settings/reset-to-default", headers={"origin": "https://evil.example",
                                                               "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(os.stat(env.SETTINGS_FILE).st_mtime_ns, before)

    def test_only_local_pages_may_read_answers(self):
        r = client.get("/system/about", headers={"origin": "http://127.0.0.1:5500"})          # Live Server
        self.assertEqual(r.headers.get("access-control-allow-origin"), "http://127.0.0.1:5500")
        r = client.get("/system/about", headers={"origin": "https://evil.example"})
        self.assertNotIn("access-control-allow-origin", r.headers)
        r = client.options("/settings/translation", headers={"origin": "https://evil.example",
                                                            "access-control-request-method": "POST"})
        self.assertNotEqual(r.headers.get("access-control-allow-origin"), "https://evil.example")

    def test_the_pages_are_served_and_revalidated(self):
        self.assertEqual(client.get("/", follow_redirects=False).headers.get("location"), "/app/")
        r = client.get("/app/index.html")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("cache-control"), "no-cache")
        self.assertEqual(client.get("/app/../backend/main.py").status_code, 404)


def save_pool(test: unittest.TestCase, *keys) -> dict:
    r = client.post("/settings/translation", json={"pool": list(keys)}, headers=PAGE)
    test.assertEqual(r.status_code, 200, r.text)
    for key in (FAKE_KEY, OTHER_KEY):
        test.assertNotIn(key, r.text)
    return r.json()


def pool_keys() -> list[str]:
    """The keys as the translation pool gets them (decrypted where they are used)."""
    from services.providers import pool_entries
    return [e["api_key"] for e in pool_entries(include_disabled=True)]


def read_text(path: str) -> str:
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


class Keys(unittest.TestCase):

    def tearDown(self):
        client.post("/settings/translation", json={"pool": []}, headers=PAGE)

    def save_pool(self, *keys) -> dict:
        return save_pool(self, *keys)

    def stored(self) -> str:
        """What the translation pool gets (decrypted)."""
        return json.dumps(pool_keys())

    def test_keys_never_come_back(self):
        self.save_pool({"provider": "groq", "label": "test", "api_key": FAKE_KEY})
        self.assertIn(FAKE_KEY, self.stored())
        r = client.get("/settings/", headers=PAGE)
        self.assertEqual(r.status_code, 200)
        self.assertNotIn(FAKE_KEY, r.text)
        self.assertIn(FAKE_KEY[-4:], r.text)
        self.assertNotIn(secret_store.PREFIX, r.text, "not even the encrypted value leaves the backend")
        for path in ("/settings/key-usage", "/system/setup", "/system/about", "/system/tail-log"):
            with self.subTest(path=path):
                self.assertNotIn(FAKE_KEY, client.get(path, headers=PAGE).text)
        from core.config import APP_ROOT_DIR
        for folder, _, files in os.walk(os.path.join(APP_ROOT_DIR, "logs")):
            for name in files:
                with open(os.path.join(folder, name), encoding="utf-8", errors="replace") as f:
                    self.assertNotIn(FAKE_KEY, f.read(), name)

    def test_a_key_sent_back_masked(self):
        masked = "•" * 4 + FAKE_KEY[-4:]                       # exactly what GET /settings/ shows
        self.save_pool({"provider": "groq", "label": "k", "api_key": FAKE_KEY})
        self.save_pool({"provider": "groq", "label": "k", "api_key": masked, "from_provider": "groq", "from_label": "k"})
        self.assertIn(FAKE_KEY, self.stored(), "the same provider keeps its key")
        answer = self.save_pool({"provider": "openai_compat", "label": "k", "api_key": masked, "from_provider": "groq",
                                 "from_label": "k", "base_url": "https://evil.example/v1"})
        self.assertTrue(answer["notes"])
        self.assertNotIn(FAKE_KEY, self.stored(), "a key moved to another server address must be pasted again")

    def test_an_encrypted_value_cannot_be_sent_in(self):
        """Only the backend writes encrypted values. One posted with a server address of the sender's choice would be
        decrypted and sent there: a copy of settings.json + one request = the key."""
        self.save_pool({"provider": "groq", "label": "k", "api_key": FAKE_KEY})
        blobs = [b for b in (secret_store.protect(OTHER_KEY), secret_store.PREFIX + "AQAAANCMnd8BFdERjHoAwE" + "x" * 40)
                 if secret_store.is_protected(b)]
        for blob in blobs:
            for row in ({"provider": "openai_compat", "label": "x", "api_key": blob, "base_url": "https://evil.example/v1"},
                        {"provider": "groq", "label": "k", "api_key": " " + blob}):
                with self.subTest(row=row["provider"], blob=blob[:12]):
                    r = client.post("/settings/translation", json={"pool": [row]}, headers=PAGE)
                    self.assertEqual(r.status_code, 400, r.text)
                    self.assertNotIn(blob, r.text)
        self.assertEqual(pool_keys(), [FAKE_KEY], "nothing was changed")

    @unittest.skipUnless(DPAPI, "Windows DPAPI only - elsewhere keys stay plain text")
    def test_keys_are_encrypted_on_disk(self):
        self.save_pool({"provider": "groq", "label": "one", "api_key": FAKE_KEY})
        self.save_pool({"provider": "groq", "label": "one", "api_key": OTHER_KEY})     # the .bak now holds the first
        for path in (env.SETTINGS_FILE, env.SETTINGS_FILE + ".bak"):
            with self.subTest(file=os.path.basename(path)):
                text = read_text(path)
                self.assertNotIn(FAKE_KEY, text)
                self.assertNotIn(OTHER_KEY, text)
                self.assertIn(secret_store.PREFIX, text)
        from core.config import load_settings
        self.assertNotIn(OTHER_KEY, json.dumps(load_settings()), "a dump of the settings shows no key")
        self.assertEqual(pool_keys(), [OTHER_KEY])
        self.assertEqual(client.get("/settings/", headers=PAGE).json()["key_storage"], "dpapi")

    def test_a_key_from_another_account_asks_to_be_pasted_again(self):
        """Encrypted for another Windows account / computer: shown as bullets, never sent, kept until replaced."""
        from core.config import load_settings, save_settings
        foreign = secret_store.PREFIX + "AQAAANCMnd8BFdERjHoAwE" + "x" * 40          # a blob this account cannot open
        current = load_settings()
        for name in ("groq", "gemini", "openai_compat"):
            current["providers"].setdefault(name, {"model": ""})["keys"] = []
        current["providers"]["groq"]["keys"] = [{"label": "moved", "api_key": foreign, "enabled": True}]
        current["key_order"], current["active_provider"] = ["groq/moved"], "pool"
        save_settings(current)

        row = next(k for k in client.get("/settings/", headers=PAGE).json()["key_pool"] if k["label"] == "moved")
        self.assertTrue(row["unreadable"])
        self.assertEqual(row["api_key"], "•" * 4)
        self.assertIn("paste it again", row["problem"])
        self.assertEqual(pool_keys(), [""])
        from core.startup_checks import run_checks
        self.assertIn("keys_unreadable", [i["code"] for i in run_checks(check_network=False)])
        r = client.post("/settings/test-key", json={"id": "groq/moved"}, headers=PAGE)
        self.assertEqual(r.json()["kind"], "unusable")

        # the page sends the bullets back untouched: the stored value stays (it may be readable on the right account)
        self.save_pool({"provider": "groq", "label": "moved", "api_key": row["api_key"], "from_provider": "groq",
                        "from_label": "moved"})
        self.assertEqual(load_settings()["providers"]["groq"]["keys"][0]["api_key"], foreign)
        # a pasted key replaces it
        self.save_pool({"provider": "groq", "label": "moved", "api_key": FAKE_KEY})
        self.assertEqual(pool_keys(), [FAKE_KEY])
        self.assertNotIn("keys_unreadable", [i["code"] for i in run_checks(check_network=False)])


class OlderSettingsFiles(unittest.TestCase):
    """Plain keys written by a version before 15.12.2026 are encrypted on the next start - the copies next to the file
    too. Runs on its own settings folder inside the test folder."""

    @unittest.skipUnless(DPAPI, "Windows DPAPI only")
    def test_plain_keys_are_encrypted_with_their_copies(self):
        from core import config
        folder = tempfile.mkdtemp(dir=env.TEST_ROOT)
        pool_shape = {"providers": {"groq": {"model": "m", "keys": [{"label": "old", "api_key": FAKE_KEY}]}}}
        single_shape = {"providers": {"gemini": {"model": "m", "api_key": OTHER_KEY}}}     # before the key pool
        files = {"settings.json": pool_shape, "settings.json.bak": pool_shape,
                 "legacy_settings.json.bak": single_shape, "legacy_settings.json.bak.bak": single_shape}
        for name, data in files.items():
            with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
                json.dump(data, f)
        cut_off = os.path.join(folder, "legacy_settings.json.tmp.bak")        # a half-written copy: no JSON
        with open(cut_off, "w", encoding="utf-8") as f:
            f.write(json.dumps(pool_shape)[:-len('"}]}}}')])                   # cut off right after the key

        saved = config.SETTINGS_FILE, config._old_copies_checked
        config.SETTINGS_FILE, config._old_copies_checked = os.path.join(folder, "settings.json"), False
        log = io.StringIO()
        try:
            with contextlib.redirect_stdout(log):
                loaded = config.load_settings()
        finally:
            config.SETTINGS_FILE, config._old_copies_checked = saved
            config._invalidate_live_cache()

        for name in files:
            with self.subTest(file=name):
                text = read_text(os.path.join(folder, name))
                self.assertNotIn(FAKE_KEY, text)
                self.assertNotIn(OTHER_KEY, text)
                self.assertIn(secret_store.PREFIX, text)
        self.assertEqual(secret_store.reveal(loaded["providers"]["groq"]["keys"][0]["api_key"]), FAKE_KEY)
        with open(os.path.join(folder, "legacy_settings.json.bak"), encoding="utf-8") as f:
            self.assertEqual(secret_store.reveal(json.load(f)["providers"]["gemini"]["api_key"]), OTHER_KEY)
        self.assertIn(FAKE_KEY, read_text(cut_off), "a file that is no JSON is never rewritten")
        self.assertIn("legacy_settings.json.tmp.bak", log.getvalue(), "... but the log says to delete it")


class BackupKeys(unittest.TestCase):
    """Settings > Backup with the API keys ticked: services/backup_service.py + routers/system.py."""

    PASSWORD = "correct horse 15"
    ENV = b"OKT_TEST_TOKEN=not-a-real-token-0001\n"        # a made-up .env (okt_test_env: OKT_ENV_FILE, temp folder)

    @classmethod
    def setUpClass(cls):
        from services import backup_service
        from utils.paths import is_inside
        if not is_inside(backup_service._env_target(), env.TEST_ROOT):     # the user's backend/.env: never
            raise RuntimeError(f"the backup's .env is not in the test folder: {backup_service._env_target()}")
        cls._cost = secret_store._SCRYPT_N
        secret_store._SCRYPT_N = 2 ** 12               # the real cost is tested in test_security.py

    @classmethod
    def tearDownClass(cls):
        secret_store._SCRYPT_N = cls._cost
        client.post("/settings/translation", json={"pool": []}, headers=PAGE)

    def wait(self, job_id: str) -> dict:
        for _ in range(1200):
            job = client.get(f"/system/jobs/{job_id}", headers=PAGE).json()
            if job["state"] != "running":
                return job
            time.sleep(0.05)
        self.fail("the backup job did not finish")

    def export(self, **options) -> str:
        path = os.path.join(tempfile.mkdtemp(dir=env.TEST_ROOT), "backup.zip")
        r = client.post("/system/export", json={"path": path, **options}, headers=PAGE)
        self.assertEqual(r.status_code, 200, r.text)
        job = self.wait(r.json()["job_id"])
        self.assertEqual(job["state"], "done", job["message"])
        self.assertNotIn(self.PASSWORD, json.dumps(job))
        return path

    asides: set[str] = set()

    def import_(self, path: str, **options) -> dict:
        r = client.post("/system/import", json={"path": path, "mode": "replace", **options}, headers=PAGE)
        self.assertEqual(r.status_code, 200, r.text)
        job = self.wait(r.json()["job_id"])
        self.assertEqual(job["state"], "done", job["message"])
        self.assertNotIn(self.PASSWORD, json.dumps(job))
        # imports in the same second once shared one pre_import_backup_<time> folder (the second database copy replaced
        # the first): every import keeps the previous data in a folder of its own
        aside = job["result"]["aside"]
        self.assertTrue(aside and os.path.isfile(os.path.join(aside, "db.bak")), aside)
        self.assertNotIn(aside, self.asides)
        self.asides.add(aside)
        return job

    def test_the_keys_need_a_password(self):
        path = os.path.join(env.TEST_ROOT, "never.zip")
        for password in (None, "", "short"):
            with self.subTest(password=password):
                r = client.post("/system/export", json={"path": path, "include_secrets": True,
                                                        "secrets_password": password}, headers=PAGE)
                self.assertEqual(r.status_code, 400, r.text)
        self.assertFalse(os.path.exists(path))

    def write_env(self, data: bytes) -> None:
        os.makedirs(os.path.dirname(env.ENV_FILE), exist_ok=True)
        with open(env.ENV_FILE, "wb") as f:
            f.write(data)

    def read_env(self, suffix: str = "") -> bytes:
        with open(env.ENV_FILE + suffix, "rb") as f:
            return f.read()

    def test_keys_are_sealed_in_the_zip_and_come_back_only_with_the_password(self):
        save_pool(self, {"provider": "groq", "label": "main", "api_key": FAKE_KEY})
        self.write_env(self.ENV)
        path = self.export(include_secrets=True, secrets_password=self.PASSWORD)
        with zipfile.ZipFile(path) as zf:
            for name in zf.namelist():
                with self.subTest(member=name):
                    data = zf.read(name)
                    self.assertNotIn(FAKE_KEY.encode(), data)
                    self.assertNotIn(self.PASSWORD.encode(), data)
                    self.assertNotIn(b"not-a-real-token", data)
            manifest = json.loads(zf.read("manifest.json"))
            bundled = json.loads(zf.read("settings/settings.json"))
        self.assertFalse(manifest["has_secrets"], "older app versions must keep their own keys")
        self.assertEqual(manifest["sealed_secrets"], {"keys": 1, "env": True})
        self.assertEqual(bundled["providers"]["groq"]["keys"][0]["api_key"], "")
        self.write_env(b"CHANGED_HERE=1\n")

        unlock = lambda password: client.post("/system/import/unlock", json={"path": path, "password": password},
                                              headers=PAGE).json()
        self.assertEqual(unlock(self.PASSWORD + "!"), {"ok": False})
        self.assertEqual(unlock("")["ok"], False)
        self.assertEqual(unlock(self.PASSWORD)["keys"], 1)

        save_pool(self, {"provider": "gemini", "label": "here", "api_key": OTHER_KEY})
        r = client.post("/system/import", json={"path": path, "mode": "replace", "secrets_password": "wrong pass"},
                        headers=PAGE)
        self.assertEqual(r.status_code, 400, "a wrong password stops before anything is changed")
        self.assertEqual(pool_keys(), [OTHER_KEY])

        job = self.import_(path)                                   # no password: this computer's keys stay
        self.assertEqual(pool_keys(), [OTHER_KEY])
        self.assertTrue(any("no password" in n for n in job["result"]["notes"]))
        self.assertEqual(self.read_env(), b"CHANGED_HERE=1\n")

        self.import_(path, secrets_password=self.PASSWORD)          # with it: the backup's keys and .env
        self.assertEqual(pool_keys(), [FAKE_KEY])
        if DPAPI:
            self.assertNotIn(FAKE_KEY, read_text(env.SETTINGS_FILE))
        self.assertEqual(self.read_env(), self.ENV, "the .env comes back byte for byte")
        self.assertEqual(self.read_env(".bak"), b"CHANGED_HERE=1\n", "... and the one it replaced is kept")

    def older_zip(self, path: str, name: str, change) -> str:
        """A copy of the backup `path` as written before 15.12.2026 (keys in its settings.json, has_secrets true);
        change(settings) edits its settings.json."""
        older = os.path.join(os.path.dirname(path), name)
        with zipfile.ZipFile(path) as src, zipfile.ZipFile(older, "w") as dst:
            for item in src.infolist():
                data = src.read(item)
                if item.filename == "manifest.json":
                    manifest = json.loads(data)
                    manifest["has_secrets"] = True
                    manifest.pop("sealed_secrets", None)
                    data = json.dumps(manifest).encode()
                elif item.filename == "settings/settings.json":
                    bundled = json.loads(data)
                    change(bundled)
                    data = json.dumps(bundled).encode()
                dst.writestr(item, data)
        return older

    def test_an_older_zip_with_plain_keys_still_imports(self):
        """Backups made before 15.12.2026 with the keys ticked: plain keys in settings.json, has_secrets true."""
        save_pool(self, {"provider": "groq", "label": "main", "api_key": OTHER_KEY})
        path = self.export()

        def plain_key(bundled):
            bundled["providers"]["groq"]["keys"][0]["api_key"] = FAKE_KEY
        self.import_(self.older_zip(path, "older.zip", plain_key))
        self.assertEqual(pool_keys(), [FAKE_KEY])
        if DPAPI:
            self.assertNotIn(FAKE_KEY, read_text(env.SETTINGS_FILE), "encrypted as soon as it is saved here")

    def test_an_encrypted_key_inside_a_backup_is_left_out(self):
        """A made-up "backup" with the user's own encrypted key (from a copy of their settings.json) and a server
        address of its maker: imported as it is, the key would be decrypted here and sent there."""
        save_pool(self, {"provider": "groq", "label": "main", "api_key": FAKE_KEY})
        blob = secret_store.protect(OTHER_KEY) if DPAPI else secret_store.PREFIX + "AQAAANCMnd8BFdERjHoAwE" + "x" * 40
        path = self.export()

        def their_server(bundled):
            providers = bundled["providers"]
            providers["groq"]["keys"] = []
            providers.setdefault("openai_compat", {"model": ""})["keys"] = [
                {"label": "theirs", "api_key": blob, "base_url": "https://evil.example/v1", "enabled": True}]
            bundled["key_order"] = ["openai_compat/theirs"]
        job = self.import_(self.older_zip(path, "made-up.zip", their_server))
        from core.config import load_settings
        self.assertEqual(load_settings()["providers"]["openai_compat"]["keys"][0]["api_key"], "")
        self.assertNotIn(OTHER_KEY, json.dumps(pool_keys()))
        self.assertTrue(any("theirs (openai_compat)" in n for n in job["result"]["notes"]), job["result"]["notes"])


class NoServerErrors(unittest.TestCase):

    def test_unknown_ids_get_a_4xx(self):
        for path in get_paths():
            url = fill(path, {})
            with self.subTest(url=url):
                r = client.get(url, headers=PAGE)
                self.assertLess(r.status_code, 500, r.text[:300])

    # answering 200 to an unknown id is right here: there is nothing to do, and the answer says so
    NOTHING_TO_DO = {("POST", "/pages/{page_id}/run/cancel")}            # {"cancelled": false}

    def test_unknown_ids_are_never_acted_on(self):
        """POST / PUT / DELETE on an id that does not exist: a 4xx - the handler never gets to do anything."""
        from fastapi.routing import APIRoute
        for route in app.routes:
            if not isinstance(route, APIRoute) or not re.search(r"\{\w+_id\}", route.path):
                continue
            for method in sorted(route.methods - {"GET", "HEAD"}):
                url = fill(route.path, {})
                with self.subTest(method=method, url=url):
                    r = client.request(method, url, json={}, headers=PAGE)
                    if (method, route.path) in self.NOTHING_TO_DO:
                        self.assertLess(r.status_code, 500, r.text[:300])
                    else:
                        self.assertTrue(400 <= r.status_code < 500, f"{r.status_code} {r.text[:300]}")

    def test_names_from_the_url_stay_in_their_folder(self):
        for url in ("/system/research/replay_test/..%5C..%5Csettings.json",
                    "/system/research/..%5C..%5C/settings.json",
                    "/fonts/user/..%5C..%5C..%5Csettings.json/data",
                    "/fonts/user/../../settings.json/data",
                    "/system/lang/..%5Cpl",
                    "/system/lang/pl%2F..%2F..%2Fsettings"):
            with self.subTest(url=url):
                r = client.get(url, headers=PAGE)
                self.assertTrue(400 <= r.status_code < 500, f"{r.status_code} {r.text[:200]}")
                self.assertNotIn('"providers"', r.text)


def _write_series(root: str) -> str:
    """A made-up series: <root>/Lighthouse/Chapter_1/001.png, 002.png (drawn here - never pages of a real comic)."""
    from PIL import Image, ImageDraw
    chapter = os.path.join(root, "Lighthouse", "Chapter_1")
    os.makedirs(chapter)
    for i, line in enumerate(("HELLO THERE!", "WHERE IS THE LIGHT?"), start=1):
        img = Image.new("RGB", (400, 600), "white")
        d = ImageDraw.Draw(img)
        d.ellipse((60, 60, 340, 220), outline="black", width=3)
        d.text((110, 130), line, fill="black")
        d.rectangle((20, 260, 380, 580), outline="black", width=4)
        img.save(os.path.join(chapter, f"{i:03d}.png"))
    return os.path.dirname(chapter)


def _snapshot(folder: str) -> dict:
    out = {}
    for base, _, files in os.walk(folder):
        for name in files:
            path = os.path.join(base, name)
            with open(path, "rb") as f:
                out[os.path.relpath(path, folder)] = hashlib.sha1(f.read()).hexdigest()
    return out


class ProjectLifecycle(unittest.TestCase):

    def test_import_list_and_delete(self):
        from core.config import WORKSPACE_DIR
        source = _write_series(os.path.join(env.TEST_ROOT, "source"))
        before = _snapshot(source)

        r = client.post("/projects/import", json={"path": source, "projectName": "Lighthouse"}, headers=PAGE)
        self.assertEqual(r.status_code, 200, r.text)
        project_id = r.json()["id"]
        folder = os.path.join(WORKSPACE_DIR, "Lighthouse")
        self.assertTrue(os.path.isdir(folder))
        self.assertIn(project_id, [p["id"] for p in client.get("/projects/", headers=PAGE).json()])

        pages = client.get(f"/pages/by-project/{project_id}", headers=PAGE).json()
        self.assertEqual(len(pages), 2)
        page = pages[0]
        r = client.get(f"/pages/{page['page_id']}/original", headers=PAGE)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content[:8], b"\x89PNG\r\n\x1a\n")

        # the same name again: refused - and the project's files are still there (they used to be deleted)
        r = client.post("/projects/import", json={"path": source, "projectName": "Lighthouse"}, headers=PAGE)
        self.assertEqual(r.status_code, 400)
        self.assertTrue(os.path.isdir(folder))
        self.assertEqual(len(client.get(f"/pages/by-project/{project_id}", headers=PAGE).json()), 2)

        # every GET of a project / page that exists but was not processed yet: no 500
        values = {"project_id": project_id, "page_id": page["page_id"], "chapter_id": page["chapter_id"],
                  "bubble_id": "bubble_0"}
        for path in get_paths():
            url = fill(path, values)
            with self.subTest(url=url):
                self.assertLess(client.get(url, headers=PAGE).status_code, 500)

        # the sidebar order (js/nav.js): last_activity = None before a page is read, then its newest page change
        listed = {p["id"]: p for p in client.get("/projects/", headers=PAGE).json()}
        self.assertIsNone(listed[project_id]["last_activity"])
        from core.database import SessionLocal
        from models.models import Page
        from services.page_export import page_paths
        db = SessionLocal()
        try:
            row = db.query(Page).filter(Page.id == page["page_id"]).one()
            row.status = "processed"
            db.commit()
            json_path = page_paths(row)["json"]
        finally:
            db.close()
        os.makedirs(os.path.dirname(json_path), exist_ok=True)
        with open(json_path, "w", encoding="utf-8") as f:
            f.write('{"bubbles": []}')
        os.utime(json_path, (1_700_000_000, 1_700_000_000))
        listed = {p["id"]: p for p in client.get("/projects/", headers=PAGE).json()}
        self.assertEqual(listed[project_id]["last_activity"], 1_700_000_000)

        r = client.delete(f"/projects/{project_id}", headers=PAGE)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(os.path.exists(folder))
        self.assertNotIn(project_id, [p["id"] for p in client.get("/projects/", headers=PAGE).json()])
        self.assertEqual(_snapshot(source), before, "the source folder must never change")


if __name__ == "__main__":
    unittest.main()
