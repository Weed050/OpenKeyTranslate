# tests/test_bubbles.py

"""
Bubbles of a page: what merging them must keep, and when a page waits for a translation (made-up pages, random cases
with a fixed seed).

  - merged pieces: every line of the page is in the result once - also a line two pieces have because one of them was
    read again over its neighbour; pieces that share no line are joined exactly as they are; the preview promises what
    the merge does;
  - a page waits for a translation only when it has something to translate: a page without text (or with everything
    skipped) must not ask for one and then report that as a failure.
"""

import copy
import json
import os
import random
import unittest

import okt_test_env as env

import cv2
import numpy as np

SEED = 23122027
LOCAL = "http://127.0.0.1:8000"
PAGE = {"origin": LOCAL, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors"}
WORDS = ["HARBOUR", "TONIGHT", "NOBODY", "SHIPS", "LANTERN", "UNDER", "WATER", "CAPTAIN", "SEVEN", "YEARS", "STORM",
         "ROPE", "COMING", "BEFORE", "MORNING", "SILENT"]


def _corners(x1, y1, x2, y2):
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def _bubble(bubble_id: str, lines: list[dict]) -> dict:
    xs = [p[0] for l in lines for p in l["box"]]
    ys = [p[1] for l in lines for p in l["box"]]
    for l in lines:
        l["bubble_id"] = bubble_id
    return {"bubble_id": bubble_id, "text": " ".join(l["text"] for l in lines), "translation": f"tekst {bubble_id}",
            "ai_translation": f"tekst {bubble_id}", "box": _corners(min(xs), min(ys), max(xs), max(ys)), "line_count": len(lines)}


class Merging(unittest.TestCase):

    def setUp(self):
        from services import bubble_edit
        self.be = bubble_edit

    def _page(self, rnd: random.Random, repeated: int):
        """One speech bubble of 4-7 lines cut in two; the second piece also has `repeated` lines of the first, read
        again: moved by a pixel or two, sometimes with another punctuation mark."""
        texts = [" ".join(rnd.sample(WORDS, 2)) for _ in range(rnd.randint(4, 7))]
        lines = [{"line_id": f"line_{i}", "text": t, "box": _corners(100, 50 + 26 * i, 100 + 11 * len(t), 72 + 26 * i)}
                 for i, t in enumerate(texts)]
        cut = rnd.randint(max(1, repeated), len(lines) - 1)
        again = []
        for l in lines[cut - repeated:cut]:
            d = rnd.choice((-2, -1, 1, 2))
            again.append({"line_id": f"line_{90 + len(again)}", "text": l["text"] + rnd.choice(("", ",", ".")),
                          "box": [[x + d, y - d] for x, y in l["box"]]})
        first, second = _bubble("bubble_0", lines[:cut]), _bubble("bubble_1", again + lines[cut:])
        return texts, {"bubbles": [first, second], "lines": lines[:cut] + again + lines[cut:], "bubble_order": "ttb"}

    def test_a_line_read_twice_is_there_once(self):
        rnd = random.Random(SEED)
        for case in range(300):
            texts, page = self._page(rnd, repeated=rnd.randint(1, 3))
            into, other = rnd.sample(["bubble_0", "bubble_1"], 2)
            promised = self.be.merge_preview(copy.deepcopy(page), into, [other])
            merged = self.be.merge_bubbles(page, into, [other])["bubble"]
            with self.subTest(case=case):
                words = "".join(c if c.isalnum() else " " for c in merged["text"]).split()
                self.assertEqual(sorted(words), sorted(" ".join(texts).split()))
                self.assertEqual(merged["text"], promised["text"])
                self.assertEqual(merged["line_count"], len(texts))
                self.assertEqual(len(page["lines"]), len(texts))
                self.assertEqual({l["bubble_id"] for l in page["lines"]}, {into})

    def test_a_piece_that_is_only_a_repeat_adds_nothing(self):
        """The reported page: one line on its own, and the whole bubble read again over it."""
        whole = [{"line_id": f"line_{i}", "text": t, "box": _corners(100, 50 + 20 * i, 210, 69 + 20 * i)}
                 for i, t in enumerate(('"BUT, OF', "SEVEN SHIPS,", "ONLY ONE", 'CAME BACK!"'))]
        alone = [{"line_id": "line_9", "text": "SEVEN SHIPS,", "box": _corners(98, 69, 211, 91)}]
        for into, other in (("bubble_0", "bubble_1"), ("bubble_1", "bubble_0")):
            page = copy.deepcopy({"bubbles": [_bubble("bubble_0", alone), _bubble("bubble_1", whole)], "lines": alone + whole})
            merged = self.be.merge_bubbles(page, into, [other])["bubble"]
            with self.subTest(into=into):
                self.assertEqual(merged["text"], '"BUT, OF SEVEN SHIPS, ONLY ONE CAME BACK!"')
                self.assertEqual(merged["translation"], "tekst bubble_1")
                self.assertEqual(merged["line_count"], 4)

    def test_different_lines_are_joined_as_they_are(self):
        rnd = random.Random(SEED + 1)
        for case in range(200):
            texts, page = self._page(rnd, repeated=0)
            page["bubbles"][0]["text"] = edited = "Ręcznie poprawiony tekst"          # an edited text is never rebuilt
            rest = page["bubbles"][1]["text"]
            merged = self.be.merge_bubbles(page, "bubble_0", ["bubble_1"])["bubble"]
            with self.subTest(case=case):
                self.assertEqual(merged["text"], f"{edited} {rest}")
                self.assertEqual(merged["translation"], "tekst bubble_0 tekst bubble_1")
                self.assertEqual(len(page["lines"]), len(texts))

    def test_the_same_words_elsewhere_stay(self):
        """NO! NO! one under the other are two lines, and other words close by are never a repeat."""
        for texts, step in ((("NO!", "NO!"), 24), (("RUN AWAY", "COME BACK"), 6)):
            lines = [{"line_id": f"line_{i}", "text": t, "box": _corners(100, 50 + step * i, 190, 72 + step * i)}
                     for i, t in enumerate(texts)]
            page = {"bubbles": [_bubble(f"bubble_{i}", [l]) for i, l in enumerate(lines)], "lines": lines}
            with self.subTest(texts=texts):
                self.assertEqual(self.be.merge_bubbles(page, "bubble_0", ["bubble_1"])["bubble"]["text"], " ".join(texts))

    def test_pages_without_line_data(self):
        page = {"bubbles": [_bubble("bubble_0", [{"text": "ROPE", "box": _corners(10, 10, 60, 30)}]),
                            _bubble("bubble_1", [{"text": "ROPE", "box": _corners(10, 12, 60, 32)}])]}
        self.assertEqual(self.be.merge_bubbles(page, "bubble_0", ["bubble_1"])["bubble"]["text"], "ROPE ROPE")


class WaitingPage(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from core.database import SessionLocal, init_db
        from models.models import Page
        from services.page_export import page_paths
        init_db()
        import main
        cls.client = TestClient(main.app, base_url=LOCAL)
        source = os.path.join(env.TEST_ROOT, "waiting_source", "Chapter_1")
        os.makedirs(source)
        cv2.imwrite(os.path.join(source, "001.png"), np.full((300, 200, 3), 255, np.uint8))
        r = cls.client.post("/projects/import", json={"path": os.path.dirname(source), "projectName": "Waiting"}, headers=PAGE)
        assert r.status_code == 200, r.text
        cls.project = r.json()["id"]
        cls.page = cls.client.get(f"/pages/by-project/{cls.project}", headers=PAGE).json()[0]["page_id"]
        db = SessionLocal()
        try:
            row = db.query(Page).filter(Page.id == cls.page).one()
            row.status = "processed"
            db.commit()
            cls.json_path = page_paths(row)["json"]
        finally:
            db.close()
        os.makedirs(os.path.dirname(cls.json_path), exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        cls.client.delete(f"/projects/{cls.project}", headers=PAGE)

    def write(self, bubbles, **more):
        with open(self.json_path, "w", encoding="utf-8") as f:
            json.dump({"bubbles": [{"bubble_id": f"bubble_{i}", "text": "SOME TEXT", "translation": "", "ai_translation": "",
                                    "box": _corners(20, 20, 120, 60), **b} for i, b in enumerate(bubbles)], **more}, f)

    def shown(self) -> dict:
        return self.client.get(f"/pages/{self.page}", headers=PAGE).json()

    def test_only_a_page_with_something_to_translate_waits(self):
        skipped = {"skip": True, "skip_reason": "number", "text": "12"}
        note = {"own_text": True, "text": "", "translation": "przypis"}
        typed = {"translation": "wpisane ręcznie"}
        failed = {"at": "2026-12-23T20:00:00", "kind": "server_busy"}
        for bubbles, mark, waits in (([], True, False), ([skipped, note], True, False), ([typed], True, False),
                                     ([{}], True, True), ([skipped, {}], True, True), ([{}], ["bubble_0"], True),
                                     ([{"translation": "a", "ai_translation": "a"}, skipped], ["bubble_1"], False),
                                     ([{}], None, False)):
            self.write(bubbles, **({"pending_translation": mark, "pending_failed": failed} if mark else {}))
            with self.subTest(bubbles=bubbles, mark=mark):
                page = self.shown()
                self.assertEqual(page["pending_translation"], waits)
                self.assertEqual(page["pending_failed"], failed if waits else None)

    def test_translating_a_waiting_page_without_text_is_no_failure(self):
        self.write([], pending_translation=True)
        r = self.client.post(f"/pages/{self.page}/retranslate?pending=true", headers=PAGE)
        self.assertEqual((r.status_code, r.json().get("bubble_count")), (200, 0), r.text)
        with open(self.json_path, encoding="utf-8") as f:
            self.assertNotIn("pending_translation", json.load(f), "the mark is gone, nothing asks again")


if __name__ == "__main__":
    unittest.main()
