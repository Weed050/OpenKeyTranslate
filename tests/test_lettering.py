# tests/test_lettering.py

"""
Lettering in the editor: the texts are small transparent pictures laid over the clean page, so they can be dragged
without drawing the page again. That only works while these promises hold (made-up pages, random layouts with a fixed
seed):

  - the pictures laid over the clean page look like the page the export writes;
  - a text moved with its lines and size keeps its picture exactly - nothing jumps when the mouse button is released;
  - remembering results (utils/small_cache.py) never shows an old one: another page image, text or look = a new answer,
    the same as an answer made from nothing;
  - several texts changed in one request: all of them or none, one manual operation in the page's log;
  - a preview writes nothing;
  - angle / colour null = automatic again, as if they had never been set.
"""

import base64
import copy
import json
import os
import random
import tempfile
import time
import unittest

import okt_test_env as env

import cv2
import numpy as np

SEED = 23122026
LOCAL = "http://127.0.0.1:8000"
PAGE = {"origin": LOCAL, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors"}
TEXTS = ["Hej! Zaczekaj na mnie!", "Gdzie my teraz idziemy?", "Nie sądziłem, że jeszcze wrócisz", "MAPY", "Źdźbło",
         "Do starej latarni. Chodź!", "ŁUP", "Tej nocy...",
         "Mówiłem przecież, że tej nocy nikt nie dopłynie do latarni, a już na pewno nie w taki sztorm!",
         "Zanim odpowiesz, zastanów się dobrze, bo drugi raz nikt cię o to nie zapyta."]

client = None


def setUpModule():
    global client
    from fastapi.testclient import TestClient
    from core.database import init_db
    init_db()
    import main
    client = TestClient(main.app, base_url=LOCAL)


# --------------------------------------------------------------------------------------------------- made-up pages
def _corners(x1, y1, x2, y2):
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def _page_image() -> np.ndarray:
    """A grey drawing with four white oval bubbles, a caption on black and an empty spot (900 x 1200)."""
    img = np.full((1200, 900, 3), 170, np.uint8)
    for (cx, cy, rx, ry) in ((230, 180, 170, 110), (660, 200, 180, 90), (240, 520, 150, 130), (650, 560, 190, 120)):
        cv2.ellipse(img, (cx, cy), (rx, ry), 0, 0, 360, (255, 255, 255), -1)
        cv2.ellipse(img, (cx, cy), (rx, ry), 0, 0, 360, (20, 20, 20), 4)
    cv2.rectangle(img, (80, 800), (520, 900), (15, 15, 15), -1)
    return img


BOXES = [(150, 150, 310, 210), (570, 170, 750, 230), (170, 480, 310, 560), (560, 520, 740, 600), (110, 820, 490, 880),
         (600, 950, 840, 1010)]


def _page_json(rnd: random.Random) -> dict:
    return {"bubbles": [{"bubble_id": f"bubble_{i}", "text": "SOME TEXT", "translation": rnd.choice(TEXTS),
                         "box": _corners(*box), "line_count": 2} for i, box in enumerate(BOXES)]}


def _paths(folder: str, image: np.ndarray, data: dict) -> dict:
    paths = {"image": os.path.join(folder, "clean.png"), "raw": os.path.join(folder, "raw.png"),
             "json": os.path.join(folder, "page.json"), "project_dir": folder}
    for key in ("image", "raw"):
        cv2.imwrite(paths[key], image)
    with open(paths["json"], "w", encoding="utf-8") as f:
        json.dump(data, f)
    return paths


def _random_layout(rnd: random.Random) -> dict:
    """What a user may set in the panel - the text may also stick out of its box or hang over the page's edge."""
    layout = {}
    if rnd.random() < 0.6:
        x, y = rnd.randint(-40, 780), rnd.randint(-40, 1100)
        layout["box"] = [x, y, x + rnd.randint(30, 400), y + rnd.randint(20, 300)]
    if rnd.random() < 0.4:
        layout["font_size"] = rnd.randint(10, 70)
    if rnd.random() < 0.4:
        layout["angle"] = rnd.choice([-90, -37, -5, 5, 14, 90, 171])
    if rnd.random() < 0.3:
        layout["opacity"] = rnd.randint(10, 90)
    for key, values in (("align", ("left", "right")), ("valign", ("top", "bottom")), ("stroke", ("thin", "thick")),
                        ("color", ("white",)), ("bold", (True,)), ("italic", (True,))):
        if rnd.random() < 0.35:
            layout[key] = rnd.choice(values)
    return layout


def _lay_over(clean: np.ndarray, placed: list[dict]) -> np.ndarray:
    """What the browser shows: every text picture over the clean page, in the order of the bubbles."""
    page = clean.astype(np.float32).copy()
    h, w = page.shape[:2]
    for p in placed:
        png = base64.b64decode(p["text_image"].split(",", 1)[1])
        pic = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED).astype(np.float32)
        x, y, pw, ph = p["text_at"]
        x1, y1, x2, y2 = max(0, x), max(0, y), min(w, x + pw), min(h, y + ph)
        if x1 >= x2 or y1 >= y2:
            continue
        part = pic[y1 - y:y2 - y, x1 - x:x2 - x]
        alpha = part[:, :, 3:4] / 255
        page[y1:y2, x1:x2] = page[y1:y2, x1:x2] * (1 - alpha) + part[:, :, :3] * alpha
    return page


class TextPictures(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        from services import render_service
        cls.rs = render_service
        cls.image = _page_image()

    def test_the_pictures_over_the_clean_page_look_like_the_export(self):
        rnd = random.Random(SEED)
        for case in range(8):
            data = _page_json(rnd)
            for b in data["bubbles"]:
                b["layout"] = _random_layout(rnd)
            with self.subTest(case=case, layouts=[b["layout"] for b in data["bubbles"]]), tempfile.TemporaryDirectory() as d:
                paths = _paths(d, self.image, data)
                shown = _lay_over(self.image, self.rs.page_layout(paths))
                exported = self.rs.render_page(paths).astype(np.float32)
                # an edge pixel may be rounded differently; a letter elsewhere or in another colour differs by ~100-255
                self.assertLess(float(np.abs(shown - exported).max()), 12)

    def test_a_moved_text_keeps_its_picture(self):
        """What js/editor-lettering-stage.js saves after a drag: the box moved, for a text in an oval also its lines + size."""
        rnd = random.Random(SEED + 1)
        ovals = 0
        for case in range(8):
            data = _page_json(rnd)
            with tempfile.TemporaryDirectory() as d:
                paths = _paths(d, self.image, data)
                before = {p["bubble_id"]: p for p in self.rs.page_layout(paths)}
                for b in data["bubbles"]:
                    p = before[b["bubble_id"]]
                    x1, y1, x2, y2 = p["box"]
                    dx, dy = rnd.randint(-x1, 900 - x2), rnd.randint(-y1, 1200 - y2)       # stays on the page
                    b["layout"] = {"color": p["color"]}                                    # the ground may be dark there
                    if p["shaped"]:
                        ovals += 1
                        off = (p["text_block"][0] + p["text_block"][2]) / 2 - (x1 + x2) / 2
                        x1, x2 = x1 + off, x2 + off
                        b["layout"].update(font_size=p["font_size"], lines=p["line_texts"])
                    if round(x1 + dx) < 0 or round(x2 + dx) > 900:
                        dx = 0
                    b["layout"]["box"] = [round(x1 + dx), round(y1 + dy), round(x2 + dx), round(y2 + dy)]
                    b["moved"] = (dx, dy)
                after = {p["bubble_id"]: p for p in self.rs.page_layout(paths, data)}
                for b in data["bubbles"]:
                    p, q, (dx, dy) = before[b["bubble_id"]], after[b["bubble_id"]], b["moved"]
                    with self.subTest(case=case, text=b["translation"], shaped=p["shaped"]):
                        self.assertEqual((q["line_texts"], q["font_size"]), (p["line_texts"], p["font_size"]))
                        self.assertEqual(q["text_at"][2:], p["text_at"][2:], "the picture has another size")
                        for axis, d_ in ((0, dx), (1, dy)):
                            self.assertLessEqual(abs(q["text_at"][axis] - p["text_at"][axis] - d_), 1, "the text jumped")
        self.assertGreater(ovals, 5, "the made-up page has no text in the shape of an oval any more")

    def test_what_is_remembered_is_never_old(self):
        """The same page asked again and again with changes in between = the answers made with an empty memory."""
        rs, rnd = self.rs, random.Random(SEED + 2)
        with tempfile.TemporaryDirectory() as d:
            data = _page_json(rnd)
            image = self.image
            paths = _paths(d, image, data)
            for step, kind in enumerate(["layout", "image", "text", "place", "layout", "image"]):
                b = rnd.choice(data["bubbles"])
                if kind == "layout":
                    b["layout"] = _random_layout(rnd)
                elif kind == "text":
                    b["translation"] = rnd.choice(TEXTS)
                elif kind == "place":
                    b["box"] = _corners(*rnd.choice(BOXES))
                else:                                          # cleaned again: the caption's black box is white now and back
                    image = image.copy()
                    cv2.rectangle(image, (80, 800), (520, 900), (255,) * 3 if step == 1 else (15,) * 3, -1)
                    for key in ("image", "raw"):
                        cv2.imwrite(paths[key], image)
                        os.utime(paths[key], (1_700_000_000 + step, 1_700_000_000 + step))
                remembered = rs.page_layout(paths, copy.deepcopy(data))
                for cache in (rs._GREY_PAGES, rs._SHAPES, rs._TEXTS):
                    cache.clear()
                with self.subTest(step=step, kind=kind):
                    self.assertEqual(remembered, rs.page_layout(paths, copy.deepcopy(data)))

    def test_one_change_is_quick(self):
        """Moving a text asks for the layout of the page: with the rest remembered it must not take the time of the first."""
        with tempfile.TemporaryDirectory() as d:
            data = _page_json(random.Random(SEED))
            paths = _paths(d, self.image, data)
            self.rs.page_layout(paths, data)
            times = []
            for i in range(5):
                data["bubbles"][0]["layout"] = {"box": [100 + i, 100, 400 + i, 300]}
                t = time.perf_counter()
                self.rs.page_layout(paths, data)
                times.append(time.perf_counter() - t)
        self.assertLess(min(times), 0.25)                       # about 0.01 s; the page made anew takes much longer

    def test_a_tall_turned_text_is_quick(self):
        """The empty room around the letters must not be turned along with them (it took 3 s, 140 MB of pixels)."""
        letters = list("ZACZEKAJNAMNIE") * 2
        with tempfile.TemporaryDirectory() as d:
            data = _page_json(random.Random(SEED))
            paths = _paths(d, self.image, data)
            self.rs.page_layout(paths, data)
            times = []
            for angle in (5, 40, 90):
                data["bubbles"][0]["layout"] = {"box": [100, 100, 340, 170], "font_size": 120, "angle": angle, "lines": letters}
                t = time.perf_counter()
                self.rs.page_layout(paths, data)
                times.append(time.perf_counter() - t)
        self.assertLess(min(times), 1.0)                        # about 0.1 s


class SmallCacheRules(unittest.TestCase):

    def test_remembers_drops_the_oldest_and_never_an_error(self):
        from utils.small_cache import SmallCache
        cache, made = SmallCache(3), []

        def make(key):
            return cache.get_or_make(key, lambda: made.append(key) or key * 2)

        self.assertEqual([make(k) for k in (1, 2, 3, 1)], [2, 4, 6, 2])
        self.assertEqual(made, [1, 2, 3])                       # the second 1 was remembered
        make(4)                                                 # 2 is the one not used for the longest time
        self.assertEqual(len(cache), 3)
        make(1), make(3), make(4)
        self.assertEqual(made, [1, 2, 3, 4])
        make(2)
        self.assertEqual(made, [1, 2, 3, 4, 2])

        with self.assertRaises(ValueError):
            cache.get_or_make("bad", lambda: int("x"))
        self.assertEqual(cache.get_or_make("bad", lambda: 7), 7)
        nothing = []
        for _ in range(2):
            self.assertIsNone(cache.get_or_make("none", lambda: nothing.append(1)))
        self.assertEqual(len(nothing), 1, "None is a result too")


class LetteringApi(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        from core.database import SessionLocal
        from models.models import Page
        from services.page_export import page_paths
        source = os.path.join(env.TEST_ROOT, "lettering_source", "Chapter_1")
        os.makedirs(source)
        cv2.imwrite(os.path.join(source, "001.png"), _page_image())
        r = client.post("/projects/import", json={"path": os.path.dirname(source), "projectName": "Lettering"}, headers=PAGE)
        assert r.status_code == 200, r.text
        cls.project = r.json()["id"]
        cls.page = client.get(f"/pages/by-project/{cls.project}", headers=PAGE).json()[0]["page_id"]
        db = SessionLocal()
        try:
            row = db.query(Page).filter(Page.id == cls.page).one()
            row.status = "processed"
            db.commit()
            cls.paths = page_paths(row)
        finally:
            db.close()
        os.makedirs(cls.paths["out_dir"], exist_ok=True)
        cv2.imwrite(cls.paths["image"], _page_image())

    @classmethod
    def tearDownClass(cls):
        client.delete(f"/projects/{cls.project}", headers=PAGE)

    def setUp(self):
        with open(self.paths["json"], "w", encoding="utf-8") as f:
            json.dump(_page_json(random.Random(SEED)), f)

    def stored(self) -> dict:
        with open(self.paths["json"], encoding="utf-8") as f:
            return json.load(f)

    def layouts(self) -> dict:
        return {b["bubble_id"]: b.get("layout") for b in self.stored()["bubbles"]}

    def patch(self, items, how=None):
        return client.patch(f"/pages/{self.page}/layout", json={"items": items, **({"how": how} if how else {})}, headers=PAGE)

    def test_several_texts_in_one_step(self):
        r = self.patch([{"bubble_id": f"bubble_{i}", "font_size": 24, "align": "left"} for i in (0, 2, 4)], how="font_size")
        self.assertEqual(r.status_code, 200, r.text)
        want = {"font_size": 24, "align": "left"}
        self.assertEqual(self.layouts(), {f"bubble_{i}": (want if i in (0, 2, 4) else None) for i in range(6)})
        self.assertEqual(r.json()["layouts"], {f"bubble_{i}": want for i in (0, 2, 4)})
        shown = client.get(f"/pages/{self.page}/layout", headers=PAGE).json()["bubbles"]
        self.assertEqual(r.json()["bubbles"], shown)               # the answer is what the page would load
        ops = [o for o in self.stored().get("manual_ops", []) if str(o.get("op", o.get("type"))).startswith("layout")]
        self.assertEqual(len(ops), 1, "one click of the user = one manual operation")
        self.assertEqual(ops[0].get("how"), "font_size")

    def test_all_or_nothing(self):
        before = self.stored()
        good = {"bubble_id": "bubble_0", "font_size": 30}
        for bad, status in (({"bubble_id": "bubble_1", "align": "diagonal"}, 400), ({"bubble_id": "bubble_99", "bold": True}, 404),
                            ({"bubble_id": "bubble_1", "box": [0, 0, 3, 3]}, 400), ({"bubble_id": "bubble_1", "lines": ["INNE", "SŁOWA"]}, 400)):
            with self.subTest(bad=bad):
                self.assertEqual(self.patch([good, bad]).status_code, status)
                self.assertEqual(self.stored(), before)
        for items in (None, [], "bubble_0", [{"font_size": 3}], [["bubble_0"]]):
            with self.subTest(items=items):
                self.assertEqual(self.patch(items).status_code, 400)

    def test_a_preview_writes_nothing(self):
        with open(self.paths["json"], "rb") as f:
            before = f.read()
        r = client.post(f"/pages/{self.page}/layout/preview", headers=PAGE,
                        json={"items": [{"bubble_id": "bubble_1", "box": [500, 100, 800, 300], "font_size": 40, "opacity": 50}]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([p["bubble_id"] for p in r.json()["bubbles"]], ["bubble_1"])
        with open(self.paths["json"], "rb") as f:
            self.assertEqual(f.read(), before)
        # ... and it is what saving the same change gives
        saved = self.patch([{"bubble_id": "bubble_1", "box": [500, 100, 800, 300], "font_size": 40, "opacity": 50}]).json()["bubbles"]
        self.assertEqual(r.json()["bubbles"][0], next(p for p in saved if p["bubble_id"] == "bubble_1"))

    def test_automatic_again(self):
        untouched = client.get(f"/pages/{self.page}/layout", headers=PAGE).json()["bubbles"]
        self.assertTrue(any(p["auto_color"] for p in untouched), "the caption on black gets white letters by itself")
        ids = [f"bubble_{i}" for i in range(6)]
        self.patch([{"bubble_id": i, "angle": 20, "color": "black", "color_explicit": True, "font_size": 20, "box": [50, 50, 300, 200]}
                    for i in ids])
        self.assertTrue(all(v.get("color") == "black" and v.get("angle") == 20 for v in self.layouts().values()))
        r = self.patch([{"bubble_id": i, "angle": None, "color": None, "font_size": None, "box": None} for i in ids])
        self.assertEqual(r.json()["bubbles"], untouched)
        self.assertEqual(set(map(str, self.layouts().values())), {"None"}, "nothing left behind in the page's file")

    def test_undo_brings_the_earlier_look_back(self):
        """js/editor-lettering.js undoes with {"reset": true, ...the stored layout before the change}."""
        self.patch([{"bubble_id": "bubble_0", "font_size": 33, "bold": True}, {"bubble_id": "bubble_3", "angle": 15}])
        earlier = self.layouts()
        self.patch([{"bubble_id": f"bubble_{i}", "stroke": "thick", "color": "white", "box": [10, 10, 200, 100], "bold": False}
                    for i in range(6)])
        self.patch([{"bubble_id": i, "reset": True, **(layout or {})} for i, layout in earlier.items()], how="undo")
        self.assertEqual(self.layouts(), earlier)


if __name__ == "__main__":
    unittest.main()
