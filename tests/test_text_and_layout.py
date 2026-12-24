
# tests/test_text_and_layout.py

"""
The text and layout helpers, tested as PROMISES rather than as fixed outputs: each test says what must stay true for
any input of a kind (hundreds of random cases with a fixed seed, so a failure repeats) plus the examples the code's
own docstrings give. A rewrite that keeps the promise keeps the test green; one that breaks it is named by the test.

  utils/ocr_textfix.py     real words are never altered; the documented repairs happen; stutters and names stay
  utils/ignore_filter.py   set aside + put back = the same bubbles in page order, ids unique
  utils/chapter_labels.py  chapter labels from folder names, safe folder names, 13 < 13.5 < 14, page order
  services/terminology.py  a glossary term counts in any Polish ending, the untranslated English does not
  services/page_trim.py    a cut never leaves an empty page, skipping follows the cut and only the cut, snapping
                           stays near the click
  utils/typesetting.py     text said to fit really fits, and no letter is lost or reordered
  utils/merge_boxes.py     every OCR word in exactly one line, every line in exactly one bubble, far texts apart
"""

import contextlib
import copy
import io
import os
import random
import re
import tempfile
import time
import unittest

import okt_test_env as env  # noqa: F401  (must come first: throw-away data)

SEED = 15122026


# ------------------------------------------------------------------------------------------------ utils/ocr_textfix
class OcrTextFix(unittest.TestCase):
    # real words with the letters the fixer looks at (L, I, i) - none of them may ever change
    WORDS = ["WILL", "LITTLE", "HELLO", "KILL", "ALL", "I", "IT", "IS", "STILL", "BLUE", "LOOK", "UNTIL", "WAIT",
             "WHAT", "THE", "WE", "CAN", "NOT", "LET", "HIM", "LIVE", "FULL", "HILL", "PULL", "LOUD", "BUILDING",
             "Should", "Make", "You", "a", "really", "well", "Is", "it", "DON'T", "CALL", "LEVEL", "LIGHT", "BLOOD"]
    ENDS = ["", "", "!", "?", "...", ",", "?!", "!!"]

    def setUp(self):
        from utils import ocr_textfix
        self.fx = ocr_textfix

    def test_real_words_are_never_changed(self):
        rnd = random.Random(SEED)
        for _ in range(300):
            text = " ".join(rnd.choice(self.WORDS) + rnd.choice(self.ENDS) for _ in range(rnd.randint(1, 9)))
            with self.subTest(text=text):
                self.assertEqual(self.fx.fix_ocr_text(text), text)

    def test_documented_repairs(self):
        fx = self.fx
        self.assertEqual(fx.dehyphenate("SQUAD- RON"), "SQUADRON")             # line wrap inside one word
        self.assertEqual(fx.dehyphenate("CUR- RENT- LY"), "CURRENTLY")          # two wraps
        self.assertEqual(fx.fix_ocr_text("LNKNOWN"), "UNKNOWN")                 # U read as L
        self.assertEqual(fx.fix_ocr_text("LRGENT"), "URGENT")
        self.assertEqual(fx.fix_ocr_text("Shoot ii"), "Shoot !!")               # !! read as ii
        self.assertEqual(fx.fix_ocr_text("THE SQUAD- RON IS LNKNOWN"), "THE SQUADRON IS UNKNOWN")

    def test_stutters_names_and_numerals_stay(self):
        fx = self.fx
        for text in ("TH- THEN", "TH-THEN", "W-WHAT", "I-I", "S-SORRY", "WORLD WAR II", "i", "i!", "I"):
            with self.subTest(text=text):
                self.assertEqual(fx.fix_ocr_text(text), text)
        self.assertEqual(fx.fix_ocr_text("QUA- TOYNE", protected=["QUA-TOYNE"]), "QUA-TOYNE")
        self.assertEqual(fx.fix_ocr_text("LNKNOWN", protected=["lnknown"]), "LNKNOWN")   # a protected name, any case

    def test_cleaning_twice_changes_nothing_more(self):
        corpus = ["SQUAD- RON", "CUR- RENT- LY", "LNKNOWN LRGENT ABOLT", "Shoot ii", "WHAT?! i|", "TH- THEN W-WHAT",
                  "PO- SITION OF THE PRINCI- PALTY", "GUEST- HOUSE", "!i ?i ii iii", ""]
        for text in corpus:
            once = self.fx.fix_ocr_text(text)
            with self.subTest(text=text):
                self.assertEqual(self.fx.fix_ocr_text(once), once)

    def test_skip_reason(self):
        fx = self.fx
        rnd = random.Random(SEED)
        letters = "abcXYZąęłŻŹのア"
        noise = "0123456789 .,!?:/-…"
        for _ in range(300):
            text = "".join(rnd.choice(noise) for _ in range(rnd.randint(0, 8)))
            with_letter = text + rnd.choice(letters) + text
            self.assertIsNone(fx.skip_reason(with_letter), with_letter)          # any letter = translate it
            expected = ("empty" if not text.strip() else "number" if re.search(r"\d", text) else "symbols")
            self.assertEqual(fx.skip_reason(text), expected, repr(text))
        self.assertIsNone(fx.skip_reason("?!", skip_symbols=False))
        self.assertEqual(fx.skip_reason("9:55"), "number")


# ---------------------------------------------------------------------------------------------- utils/ignore_filter
def _bubble(i: int, y: float, text: str) -> dict:
    return {"bubble_id": f"bubble_{i}", "text": text, "box_coords": [[0, y], [100, y], [100, y + 40], [0, y + 40]]}


class IgnoreList(unittest.TestCase):
    TEXTS = ["HELLO", "READ AT XSCANS.COM FIRST", "WHAT?!", "discord.gg/abc", "RUN!", "JOIN US ON DISCORD.GG/X"]

    def setUp(self):
        from utils import ignore_filter
        self.ig = ignore_filter
        self.patterns = ignore_filter.compile_patterns([r"scans\.com", r"discord\.gg"])

    def test_a_bad_pattern_is_skipped_not_fatal(self):
        with contextlib.redirect_stdout(io.StringIO()):
            compiled = self.ig.compile_patterns(["(", r"SCANS\.COM", "[a-"])
        self.assertEqual(len(compiled), 1)
        self.assertTrue(self.ig.is_ignored_text("read at someScans.com", compiled))      # case-insensitive "contains"

    def _page(self, rnd):
        ys = sorted(rnd.sample(range(0, 6000, 10), rnd.randint(0, 12)))
        return [_bubble(i, y, rnd.choice(self.TEXTS)) for i, y in enumerate(ys)]

    def test_set_aside_and_put_back_keeps_page_order(self):
        rnd = random.Random(SEED)
        for _ in range(300):
            bubbles = self._page(rnd)
            order = [b["bubble_id"] for b in bubbles]
            with contextlib.redirect_stdout(io.StringIO()):
                kept, ignored = self.ig.split_ignored_bubbles(bubbles, self.patterns)
            self.assertEqual(sorted(b["bubble_id"] for b in kept + ignored), sorted(order))
            for b in ignored:
                self.assertTrue(b["skip"])
                self.assertEqual(b["skip_reason"], "ignored")
            for b in kept:
                self.assertNotIn("skip", b)
            back = self.ig.put_back_ignored(kept, ignored)
            self.assertEqual([b["bubble_id"] for b in back], order)

    def test_ids_stay_unique_after_renumbering(self):
        """The bubble fixes renumber the kept bubbles by position - an id they reuse goes to the ignored one's place."""
        rnd = random.Random(SEED + 1)
        for _ in range(300):
            bubbles = self._page(rnd)
            with contextlib.redirect_stdout(io.StringIO()):
                kept, ignored = self.ig.split_ignored_bubbles(bubbles, self.patterns)
            for i, b in enumerate(kept):
                b["bubble_id"] = f"bubble_{i}"
            back = self.ig.put_back_ignored(kept, ignored)
            ids = [b["bubble_id"] for b in back]
            self.assertEqual(len(back), len(bubbles))
            self.assertEqual(len(ids), len(set(ids)), ids)


# --------------------------------------------------------------------------------------------- utils/chapter_labels
class ChapterLabels(unittest.TestCase):

    def setUp(self):
        from utils import chapter_labels
        self.cl = chapter_labels

    def test_documented_examples(self):
        cases = {"chapter_13_5": "Chapter_13.5", "Eternally_Regressing_Knight_Chapter_10": "Chapter_10",
                 "013": "Chapter_13", "Epilog": "Epilog", "Extra 2": "Extra 2", "ch 12.5": "Chapter_12.5",
                 "Rozdział 7": "Chapter_7", "March 3": "March 3", "#5": "Chapter_5", "Episode-004": "Chapter_4"}
        for folder, label in cases.items():
            with self.subTest(folder=folder):
                self.assertEqual(self.cl.derive_chapter_label(folder), label)

    def test_labels_are_safe_folder_names(self):
        rnd = random.Random(SEED)
        alphabet = "abcXYZ 0123456789._-<>:\"/\\|?*\t\x01ąęŻ"
        for _ in range(2000):
            name = "".join(rnd.choice(alphabet) for _ in range(rnd.randint(0, 120)))
            for label in (self.cl.sanitize_label(name), self.cl.derive_chapter_label(name)):
                with self.subTest(name=name, label=label):
                    self.assertTrue(1 <= len(label) <= 80)
                    self.assertIsNone(re.search(r'[<>:"/\\|?*\x00-\x1f]', label))
                    self.assertFalse(label.endswith((".", " ")), "Windows drops a trailing dot / space")
                    self.assertEqual(label, label.strip())

    def test_unique_label_is_unique(self):
        rnd = random.Random(SEED)
        for _ in range(300):
            label = rnd.choice(["Chapter_1", "Epilog", "Extra"])
            taken = {rnd.choice([label, label.upper(), f"{label} (2)", f"{label} (3)", "Other"])
                     for _ in range(rnd.randint(0, 6))}
            new = self.cl.unique_label(label, taken)
            self.assertNotIn(new.lower(), {t.lower() for t in taken})
            self.assertTrue(new.startswith(label))

    def test_chapter_order(self):
        labels = ["Extra", "Chapter_14", "Epilog", "Chapter_13.5", "Chapter_2", "Chapter_13", "Chapter_100"]
        self.assertEqual(sorted(labels, key=self.cl.chapter_sort_key),
                         ["Chapter_2", "Chapter_13", "Chapter_13.5", "Chapter_14", "Chapter_100", "Epilog", "Extra"])
        rnd = random.Random(SEED)
        for _ in range(300):
            a, b = sorted(rnd.sample(range(0, 5000), 2))
            self.assertLess(self.cl.natural_sort_key(f"page_{a}.png"), self.cl.natural_sort_key(f"page_{b}.png"))

    def test_page_order_by_name_when_names_are_a_sequence(self):
        """Clean names (page_1 .. page_12) win over download times; hash-like names fall back to the times."""
        folder = tempfile.mkdtemp(dir=env.TEST_ROOT)
        clean = [f"page_{i}.png" for i in range(1, 13)]
        messy = ["cover.jpg", "a3f9.jpg", "zz.jpg", "IMG_1 (2).jpg"]
        now = time.time()
        for i, name in enumerate(clean + messy):
            path = os.path.join(folder, name)
            with open(path, "wb") as f:
                f.write(b"x")
            os.utime(path, (now - i, now - i))          # written in reverse: the newest file is the first page
        result = self.cl.order_names(folder, list(reversed(clean)), "auto")
        self.assertEqual(result["method"], "name")
        self.assertEqual(result["names"], clean)
        self.assertGreater(result["disagree"], 0)
        result = self.cl.order_names(folder, messy, "auto")
        self.assertEqual(result["method"], "mtime")
        self.assertEqual(result["names"], list(reversed(messy)))


# ------------------------------------------------------------------------------------------- services/terminology
class GlossaryTerms(unittest.TestCase):

    def setUp(self):
        from services import terminology
        self.term_present = terminology.term_present
        self.missing_terms = terminology.missing_terms

    def test_documented_examples(self):
        tp = self.term_present
        for text in ("Atak WYWERNY!", "Z wywernami nie wygrasz.", "O tej WYWERNIE", "WYWERNA."):
            with self.subTest(text=text):
                self.assertTrue(tp("WYWERNA", text))
        self.assertFalse(tp("WYWERNA", "Atak smoka!"))
        self.assertFalse(tp("QUA-TOYN", "Witaj w QUA-TOYNE", source_term="QUA-TOYNE"))   # left in English
        self.assertTrue(tp("QUA-TOYN", "Witaj w QUA-TOYN", source_term="QUA-TOYNE"))

    def test_a_term_written_out_is_always_found(self):
        rnd = random.Random(SEED)
        letters = "abcdefghijklmnoprstuwyząćęłńóśźż"
        for _ in range(500):
            term = " ".join("".join(rnd.choice(letters) for _ in range(rnd.randint(3, 11)))
                            for _ in range(rnd.randint(1, 3)))
            term = term.upper() if rnd.random() < 0.5 else term
            filler = " ".join(rnd.choice(["xq", "ab", "o", "i", "w"]) for _ in range(rnd.randint(0, 6)))
            with self.subTest(term=term):
                self.assertTrue(self.term_present(term, f"{filler} {term}! {filler}", source_term=term))
                self.assertFalse(self.term_present(term, filler))       # two-letter words never count as the term

    def test_nothing_to_check(self):
        self.assertEqual(self.missing_terms([{"source_term": "X", "target_term": "IKS"}], ""), [])
        self.assertEqual(self.missing_terms([], "cokolwiek"), [])
        self.assertTrue(self.term_present("", "cokolwiek"))


# --------------------------------------------------------------------------------------------- services/page_trim
class CropPage(unittest.TestCase):

    def setUp(self):
        from services import page_trim
        self.pt = page_trim

    def test_kept_rows_never_empty(self):
        rnd = random.Random(SEED)
        for _ in range(2000):
            h = rnd.randint(1, 5000)
            trim = {}
            for key in ("top", "bottom"):
                if rnd.random() < 0.7:
                    trim[key] = rnd.choice([rnd.randint(-100, h + 100), rnd.uniform(-5, h + 5), 0, h])
            top, bottom = self.pt.kept_rows(trim or None, h)
            self.assertTrue(0 <= top < bottom <= h, (trim, h, top, bottom))

    def test_cut_and_take_back(self):
        pt = self.pt
        rnd = random.Random(SEED)
        for _ in range(1000):
            h = rnd.randint(100, 5000)
            data = {}
            for _ in range(rnd.randint(1, 6)):
                side = rnd.choice(["above", "below"])
                y = rnd.choice([None, rnd.uniform(-50, h + 50), 0, h, rnd.randint(0, h)])
                before = copy.deepcopy(data)
                try:
                    trim = pt.set_cut(data, side, y, h)
                except ValueError:
                    self.assertEqual(data, before, "a refused cut must not change the page")
                    continue
                self.assertEqual(trim, pt.trim_of(data))
                top, bottom = pt.kept_rows(pt.trim_of(data), h)
                self.assertGreaterEqual(bottom - top, pt.MIN_KEPT_PX)
                key = "top" if side == "above" else "bottom"
                if y is None:
                    self.assertNotIn(key, trim or {})
                else:
                    row = int(round(max(0.0, min(float(y), float(h)))))
                    edge = 0 if key == "top" else h
                    if row == edge:
                        self.assertNotIn(key, trim or {})        # a cut at the very edge cuts nothing
                    else:
                        self.assertEqual(trim[key], row)
            for side in ("above", "below"):
                pt.set_cut(data, side, None, h)
            self.assertNotIn("trim", data)

    def test_bubbles_follow_the_cut_and_only_the_cut(self):
        pt = self.pt
        rnd = random.Random(SEED)
        for _ in range(500):
            h = rnd.randint(200, 5000)
            bubbles = []
            for i in range(rnd.randint(0, 10)):
                y = rnd.uniform(0, h - 20)
                b = {"bubble_id": f"bubble_{i}", "box": [[0, y], [50, y], [50, y + 20], [0, y + 20]]}
                reason = rnd.choice([None, None, None, "manual", "number", "ignored"])
                if reason:
                    b["skip"], b["skip_reason"] = True, reason
                bubbles.append(b)
            before = copy.deepcopy(bubbles)
            top, bottom = sorted(rnd.sample(range(0, h), 2))
            trim = {k: v for k, v in (("top", top), ("bottom", bottom)) if rnd.random() < 0.7} or None
            pt.apply_trim(bubbles, trim)
            for b, old in zip(bubbles, before):
                if old.get("skip"):
                    self.assertEqual(b, old, "a bubble skipped for another reason is left alone")
                elif pt.is_cut_off(b["box"], trim):
                    self.assertEqual((b.get("skip"), b.get("skip_reason")), (True, "trimmed"))
                else:
                    self.assertEqual(b, old)
            pt.apply_trim(bubbles, None)
            self.assertEqual(bubbles, before, "taking the cut back restores every bubble")

    @staticmethod
    def _page(rng, w: int = 120):
        """A strip of plain bands (gutters: black, white, any grey) and busy bands (art: noise), 5-80 rows each."""
        import numpy as np
        bands, h = [], 0
        while h < 600:
            n = int(rng.integers(5, 81))
            if rng.random() < 0.5:
                bands.append(np.full((n, w), rng.choice([0, 255, int(rng.integers(0, 256))]), dtype=np.uint8))
            else:
                bands.append(rng.integers(0, 256, (n, w), dtype=np.uint8))
            h += n
        return np.vstack(bands)

    def test_snapping_stays_near_the_click(self):
        """The cut moves at most `radius` rows, and only onto a plain row (one colour across the page)."""
        import numpy as np
        pt = self.pt
        rnd, rng = random.Random(SEED), np.random.default_rng(SEED)
        for _ in range(300):
            gray = self._page(rng)
            y = rnd.randint(0, gray.shape[0] - 1)
            radius = rnd.randint(1, 200)
            row = pt.snap_cut(gray, y, radius)
            self.assertLessEqual(abs(row - y), max(1, min(pt.MAX_SNAP_REACH, radius)))
            self.assertTrue(row == y or float(gray[row].astype("float32").std()) <= pt.SNAP_FLAT_STD)

    def test_snapping_keeps_black_and_white_gutters_apart(self):
        """28.11.2026: a black gutter followed by a white one is two bands - a click next to the white one stays in it."""
        import numpy as np
        rnd = np.random.default_rng(SEED)
        gray = np.vstack([rnd.integers(0, 256, (100, 200)), np.zeros((30, 200)), np.full((30, 200), 255),
                          rnd.integers(0, 256, (140, 200))]).astype(np.uint8)
        for radius in (16, 40):
            row = self.pt.snap_cut(gray, 165, radius)
            self.assertTrue(130 <= row <= 159, (radius, row))
        self.assertEqual(self.pt.snap_cut(gray, 140, 16), 140)                 # a click on a plain row stays
        self.assertEqual(self.pt.snap_cut(gray, 50, 16), 50)                   # nothing plain near: as clicked


# ---------------------------------------------------------------------------------------------- utils/typesetting
class Lettering(unittest.TestCase):
    WORDS = ["Dlaczego", "nie", "uciekłeś", "wcześniej?", "Żółw", "zjadł", "WYWERNA", "i", "to", "już", "koniec!",
             "konstantynopolitańczykowianeczka", "biało-czerwony", "Hej", "co", "się", "stało?", "ŹDŹBŁO", "OK"]

    @classmethod
    def setUpClass(cls):
        from PIL import ImageFont
        from utils import typesetting
        cls.ts = typesetting
        cls.font_path = typesetting.resolve_font_path()
        try:
            ImageFont.truetype(cls.font_path, 12)
        except OSError:
            raise unittest.SkipTest("no TrueType font on this machine")

    @staticmethod
    def letters(text: str) -> str:
        return re.sub(r"[\s\-]", "", text)       # syllable splitting adds "-" at line ends; spaces become breaks

    @staticmethod
    def width(font, line: str) -> int:
        box = font.getbbox(line)
        return box[2] - box[0]

    def _text(self, rnd) -> str:
        lines = [" ".join(rnd.choice(self.WORDS) for _ in range(rnd.randint(1, 8))) for _ in range(rnd.randint(1, 3))]
        return "\n".join(lines) if rnd.random() < 0.3 else " ".join(lines)

    def test_text_said_to_fit_really_fits(self):
        rnd = random.Random(SEED)
        for _ in range(60):
            text, w, h = self._text(rnd), rnd.randint(40, 420), rnd.randint(30, 420)
            r = self.ts.fit_text(text, self.font_path, w, h)
            with self.subTest(text=text, w=w, h=h):
                self.assertIsNotNone(r)
                self.assertEqual(self.letters("".join(r["lines"])), self.letters(text), "a letter lost or moved")
                if not r["overflow"]:
                    self.assertLessEqual(r["total_h"], h)
                    for line in r["lines"]:
                        self.assertLessEqual(self.width(r["font"], line), w, line)

    def test_a_size_set_by_hand_is_kept(self):
        rnd = random.Random(SEED + 1)
        for _ in range(60):
            text, w, h, size = self._text(rnd), rnd.randint(40, 420), rnd.randint(30, 420), rnd.randint(8, 60)
            r = self.ts.fit_text(text, self.font_path, w, h, font_size=size)
            with self.subTest(text=text, w=w, h=h, size=size):
                self.assertEqual(r["size"], size)
                self.assertEqual(r["overflow"], r["total_h"] > h)
                self.assertEqual(self.letters("".join(r["lines"])), self.letters(text))

    def test_nothing_to_place(self):
        for text, w, h in (("", 100, 100), ("   \n ", 100, 100), ("Hej", 10, 100), ("Hej", 100, 5)):
            self.assertIsNone(self.ts.fit_text(text, self.font_path, w, h))


# ---------------------------------------------------------------------------------------------- utils/merge_boxes
def _word_box(x: float, y: float, w: float, h: float) -> list:
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]


def _block(x_mid: float, y0: float, lines: list[list[str]], char_w: int = 12, h: int = 26, gap: int = 12,
           lead: int = 34) -> list[dict]:
    """OCR words of one speech bubble: centred lines (like comic lettering), `lead` px from line to line."""
    items = []
    for li, words in enumerate(lines):
        widths = [len(w) * char_w for w in words]
        x = x_mid - (sum(widths) + gap * (len(words) - 1)) / 2
        for word, ww in zip(words, widths):
            items.append({"box": _word_box(x, y0 + li * lead, ww, h), "text": word, "score": 0.95})
            x += ww + gap
    return items


class Grouping(unittest.TestCase):
    VOCAB = ["WHY", "DIDN'T", "YOU", "RUN", "AWAY", "EARLIER?", "THIS", "IS", "NOT", "OVER!", "WAIT", "HERE",
             "SQUADRON", "LEADER", "WE", "MUST", "GO", "NOW!"]

    def setUp(self):
        from utils import merge_boxes
        self.mb = merge_boxes

    def _layout(self, rnd):
        """2-6 bubbles on a 1000 px wide page, in two columns, far enough apart that no reader would join them."""
        blocks, slots = [], [(x, y) for y in range(80, 2400, 420) for x in (200, 760)]
        for x_mid, y0 in rnd.sample(slots, rnd.randint(2, 6)):
            lines = [[rnd.choice(self.VOCAB) for _ in range(rnd.randint(1, 3))] for _ in range(rnd.randint(1, 4))]
            blocks.append(_block(x_mid, y0, lines))
        return blocks

    def test_every_word_in_one_line_and_every_line_in_one_bubble(self):
        rnd = random.Random(SEED)
        for _ in range(200):
            items = [it for block in self._layout(rnd) for it in block]
            lines = self.mb.build_text_lines(items, image_width=1000)
            words = [wid for line in lines for wid in line["word_ids"]]
            self.assertEqual(sorted(words), sorted(it["id"] for it in items))
            by_id = {it["id"]: it for it in items}
            for line in lines:
                xs = [by_id[w]["box"][0][0] for w in line["word_ids"]]
                self.assertEqual(xs, sorted(xs), "words of a line are read left to right")
                self.assertEqual(line["text"], " ".join(by_id[w]["text"] for w in line["word_ids"]))
            bubbles = self.mb.group_lines_into_bubbles(lines)
            in_bubbles = [lid for b in bubbles for lid in b["line_ids"]]
            self.assertEqual(sorted(in_bubbles), sorted(line["line_id"] for line in lines))

    def test_far_apart_texts_are_never_one_bubble(self):
        rnd = random.Random(SEED + 1)
        for _ in range(200):
            blocks = self._layout(rnd)
            items = [it for block in blocks for it in block]
            block_of = {}
            lines = self.mb.build_text_lines(items, image_width=1000)
            for bi, block in enumerate(blocks):
                for it in block:
                    block_of[it["id"]] = bi
            line_words = {line["line_id"]: line["word_ids"] for line in lines}
            for b in self.mb.group_lines_into_bubbles(lines):
                sources = {block_of[w] for lid in b["line_ids"] for w in line_words[lid]}
                self.assertEqual(len(sources), 1, f"{b['text']!r} mixes {len(sources)} bubbles")

    def test_one_ordinary_bubble(self):
        items = _block(400, 300, [["WHY", "DIDN'T"], ["YOU", "RUN", "AWAY"], ["EARLIER?"]])
        bubbles = self.mb.group_lines_into_bubbles(self.mb.build_text_lines(items, image_width=1000))
        self.assertEqual([b["text"] for b in bubbles], ["WHY DIDN'T YOU RUN AWAY EARLIER?"])


if __name__ == "__main__":
    unittest.main()
