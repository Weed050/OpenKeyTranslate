# tests/test_backup_jobs.py

"""
Pausing and cancelling the export / import of all data (services/backup_service.py control_job, routers/system.py) -
stopped at EVERY place where a job can be stopped, not at one chosen moment:

  - a cancelled export leaves no zip and no unfinished ".part"; a backup of that name from before stays as it was;
  - a cancelled import leaves the database and the project folders as they were, and no staging folder behind;
  - a paused job does no work, goes on from where it was and gives the same result as one that was never paused;
  - once an import starts to put the data in place, a pause / cancel is refused - never half carried out;
  - while a job runs or waits paused: no second one, no deleting of the folder an import unpacks into;
  - pages that got busy, or projects that appeared, while an import was unpacking still stop it before it installs.

A job is stopped by a stand-in for backup_service._checkpoint that gives the order right before the real one looks at
it - so every run stops at the same place, whatever the speed of the disk. The content is synthetic.
"""

import contextlib
import os
import tempfile
import threading
import time
import unittest
import zipfile
from unittest import mock

import okt_test_env as env

from services import backup_service as bs

LOCAL = "http://127.0.0.1:8000"
PAGE = {"origin": LOCAL, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors"}
PROJECT = "Paused_backup_test"
FILES = {"raw/001.png": os.urandom(2 * bs._CHUNK + 17),          # bigger than a piece: stops inside a file too
         "raw/002.png": b"second page",
         "processed/ocr/001.json": b"[]"}

client = None


def setUpModule():
    global client
    from core import config
    from utils.paths import is_inside
    if not is_inside(config.APP_ROOT_DIR, env.TEST_ROOT):
        raise RuntimeError(f"the app's data folder is not the test folder: {config.APP_ROOT_DIR}")
    from fastapi.testclient import TestClient
    from core.database import init_db
    init_db()
    import main
    client = TestClient(main.app, base_url=LOCAL)
    for name, data in FILES.items():
        path = os.path.join(config.WORKSPACE_DIR, PROJECT, "chapter_1", *name.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)


def tearDownModule():
    import shutil
    from core import config
    shutil.rmtree(os.path.join(config.WORKSPACE_DIR, PROJECT), ignore_errors=True)


def data_here() -> dict:
    """The user's data: which database file it is, and every project file with its size."""
    from core.config import DATABASE_PATH, WORKSPACE_DIR
    st = os.stat(DATABASE_PATH)
    return {"database": (st.st_dev, st.st_ino),
            "files": {os.path.relpath(p, WORKSPACE_DIR): os.path.getsize(p) for p in bs._walk_files(WORKSPACE_DIR)}}


def leftovers() -> list[str]:
    from core.config import APP_ROOT_DIR
    return [n for n in os.listdir(APP_ROOT_DIR) if n.startswith("_import_staging_")]


def zip_content(path: str) -> dict:
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        return {i.filename: i.CRC for i in z.infolist() if i.filename.startswith(bs.P_WORKSPACE)}


@contextlib.contextmanager
def at_checkpoint(number: int, order):
    """order(job) is called in the job's own thread right before it looks at its `number`-th checkpoint (from 0).
    Yields a dict: "seen" = checkpoints so far, "last" = the step of the last one (after it nothing can be stopped)."""
    real, count = bs._checkpoint, {"seen": 0, "last": None}

    def checkpoint(job, last=False):
        if count["seen"] == number:
            order(job)
        count["seen"] += 1
        if last:
            count["last"] = job["step"]
        real(job, last)

    with mock.patch.object(bs, "_checkpoint", checkpoint):
        yield count


def new_path() -> str:
    return os.path.join(tempfile.mkdtemp(dir=env.TEST_ROOT), "backup.zip")


class Jobs(unittest.TestCase):

    def wait(self, job_id: str, until=lambda job: job["state"] != "running") -> dict:
        for _ in range(1200):
            job = bs.get_job(job_id)
            if until(job):
                return job
            time.sleep(0.02)
        self.fail(f"the job did not get there: {job}")

    def run_job(self, kind: str, *args, **kwargs) -> dict:
        return self.wait(bs.start_job(kind, {"export": bs.create_backup, "import": bs.restore_backup}[kind], *args, **kwargs))

    def exported(self) -> str:
        path = new_path()
        job = self.run_job("export", path)
        self.assertEqual(job["state"], "done", job["message"])
        return path

    def checkpoints(self, kind: str, *args, **kwargs) -> int:
        with at_checkpoint(-1, None) as count:
            job = self.run_job(kind, *args, **kwargs)
        self.assertEqual(job["state"], "done", job["message"])
        self.assertGreater(count["seen"], len(FILES), "the job can be stopped in too few places")
        return count["seen"]


class Cancel(Jobs):

    def test_a_cancelled_export_leaves_nothing_behind(self):
        for number in range(self.checkpoints("export", new_path())):
            for older in (None, b"a backup from last week"):
                with self.subTest(checkpoint=number, older=older is not None):
                    path = new_path()
                    if older:
                        with open(path, "wb") as f:
                            f.write(older)
                    with at_checkpoint(number, lambda job: bs.control_job(job["id"], "cancel")):
                        job = self.run_job("export", path)
                    self.assertEqual(job["state"], "cancelled", job["message"])
                    self.assertEqual(os.listdir(os.path.dirname(path)), ["backup.zip"] if older else [])
                    if older:
                        with open(path, "rb") as f:
                            self.assertEqual(f.read(), older)

    def test_a_cancelled_import_changes_nothing(self):
        path = self.exported()
        for number in range(self.checkpoints("import", path, "replace")):
            with self.subTest(checkpoint=number):
                before = data_here()
                with at_checkpoint(number, lambda job: bs.control_job(job["id"], "cancel")):
                    job = self.run_job("import", path, "replace")
                self.assertEqual(job["state"], "cancelled", job["message"])
                self.assertEqual(data_here(), before)
                self.assertEqual(leftovers(), [])

    def test_a_paused_job_can_be_cancelled(self):
        paused = lambda job: bs.control_job(job["id"], "pause")        # noqa: E731
        path = self.exported()
        for kind, args in (("export", (new_path(),)), ("import", (path, "replace"))):
            with self.subTest(kind=kind), at_checkpoint(3, paused):
                before = data_here()
                job_id = bs.start_job(kind, bs.create_backup if kind == "export" else bs.restore_backup, *args)
                self.wait(job_id, lambda job: job["paused"])
                bs.control_job(job_id, "cancel")
                self.assertEqual(self.wait(job_id)["state"], "cancelled")
                self.assertEqual(data_here(), before)
                self.assertEqual(leftovers(), [])


class Pause(Jobs):

    def pause_and_resume(self, kind: str, number: int, *args) -> dict:
        with at_checkpoint(number, lambda job: bs.control_job(job["id"], "pause")):
            job_id = bs.start_job(kind, bs.create_backup if kind == "export" else bs.restore_backup, *args)
            stopped = self.wait(job_id, lambda job: job["paused"])
            time.sleep(0.15)                                           # longer than the job's own look at the order
            now = bs.get_job(job_id)
            self.assertEqual((now["state"], now["done_bytes"], now["step"]),
                             ("running", stopped["done_bytes"], stopped["step"]), "it went on although it is paused")
            self.assertEqual(bs.latest_job()["id"], job_id)
            with self.assertRaises(bs.BackupError):
                bs.start_job("export", bs.create_backup, new_path())
            bs.control_job(job_id, "resume")
            return self.wait(job_id)

    def test_a_paused_export_gives_the_same_zip(self):
        want = zip_content(self.exported())
        self.assertEqual(len(want), len(FILES))
        for number in range(self.checkpoints("export", new_path())):
            with self.subTest(checkpoint=number):
                path = new_path()
                job = self.pause_and_resume("export", number, path)
                self.assertEqual(job["state"], "done", job["message"])
                self.assertEqual(zip_content(path), want)

    def test_a_paused_import_ends_like_any_other(self):
        path = self.exported()
        files = data_here()["files"]
        for number in range(self.checkpoints("import", path, "replace")):
            with self.subTest(checkpoint=number):
                job = self.pause_and_resume("import", number, path, "replace")
                self.assertEqual(job["state"], "done", job["message"])
                self.assertEqual(data_here()["files"], files)
                self.assertEqual(leftovers(), [])

    def test_the_unpacked_files_of_a_paused_import_are_not_deleted(self):
        from services import storage_service
        path = self.exported()
        with at_checkpoint(4, lambda job: bs.control_job(job["id"], "pause")):
            job_id = bs.start_job("import", bs.restore_backup, path, "replace")
            self.wait(job_id, lambda job: job["paused"])
            self.assertEqual(len(leftovers()), 1)
            with self.assertRaises(ValueError) as cm:
                storage_service.delete_item("import_leftovers")
            self.assertEqual(str(cm.exception), bs.JOB_RUNNING)
            self.assertEqual(len(leftovers()), 1)
            bs.control_job(job_id, "resume")
            self.assertEqual(self.wait(job_id)["state"], "done")


class TooLate(Jobs):

    def test_no_order_is_taken_after_the_last_checkpoint(self):
        """"installing" must be finished: an accepted cancel there would leave the user without the old data."""
        path, refused = self.exported(), []

        def look(*_args, **_kwargs):
            job = next(reversed(bs.JOBS.values()))
            for action in ("pause", "cancel"):
                try:
                    bs.control_job(job["id"], action)
                except bs.BackupError:
                    refused.append(action)
            return {}

        with mock.patch.object(bs, "_post_import_reconcile", look):
            job = self.run_job("import", path, "replace")
        self.assertEqual((job["state"], refused), ("done", ["pause", "cancel"]))
        with self.assertRaises(bs.BackupError):                        # an ended job
            bs.control_job(job["id"], "resume")

    def test_a_job_that_never_allowed_it_cannot_be_stopped(self):
        """start_job is also used by the page export (render_service), which has no checkpoints."""
        go = threading.Event()
        job_id = bs.start_job("render", lambda job: go.wait(20) and {"message": "ok"})
        try:
            self.assertFalse(bs.get_job(job_id)["can_stop"])
            with self.assertRaises(bs.BackupError):
                bs.control_job(job_id, "cancel")
        finally:
            go.set()
        self.assertEqual(self.wait(job_id)["state"], "done")

    def test_the_app_is_looked_at_again_before_installing(self):
        path = self.exported()
        for name, mode, change in (("busy pages", "replace", ("_busy_pages", 2)), ("new projects", "fresh", ("_current_has_data", True))):
            with self.subTest(name), contextlib.ExitStack() as stack:
                before = data_here()
                stack.enter_context(at_checkpoint(5, lambda job, c=change: stack.enter_context(
                    mock.patch.object(bs, c[0], lambda: c[1]))))
                stack.enter_context(mock.patch.object(bs, "_current_has_data", lambda: False))
                job = self.run_job("import", path, mode)
                self.assertEqual(job["state"], "error", job["message"])
                self.assertEqual(data_here(), before)
                self.assertEqual(leftovers(), [])


class Routes(Jobs):

    def post(self, job_id: str, action: str) -> int:
        return client.post(f"/system/jobs/{job_id}/{action}", headers=PAGE).status_code

    def test_the_buttons(self):
        path = new_path()
        with at_checkpoint(3, lambda job: bs.control_job(job["id"], "pause")):
            r = client.post("/system/export", json={"path": path}, headers=PAGE)
            self.assertEqual(r.status_code, 200, r.text)
            job_id = r.json()["job_id"]
            self.wait(job_id, lambda job: job["paused"])
            latest = client.get("/system/jobs/latest", headers=PAGE).json()["job"]
            self.assertEqual((latest["id"], latest["paused"], latest["can_stop"]), (job_id, True, True))
            second = client.post("/system/export", json={"path": new_path()}, headers=PAGE)
            self.assertEqual(second.status_code, 409)
            self.assertIn("text", second.json()["detail"])             # what the page translates
            self.assertEqual(self.post(job_id, "explode"), 404)
            self.assertEqual(self.post("no-such-job", "cancel"), 404)
            self.assertEqual(self.post(job_id, "resume"), 200)
            self.assertEqual(self.wait(job_id)["state"], "done")
        self.assertEqual(self.post(job_id, "cancel"), 409)
        self.assertTrue(os.path.isfile(path))


if __name__ == "__main__":
    unittest.main()
