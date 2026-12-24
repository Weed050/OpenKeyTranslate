
# backend/services/bubble_edit.py

"""
Manual bubble operations on a page's saved JSON (the editor's "Re-OCR bubble", "Add bubble", "Merge" - any number
of bubbles, picked with Shift+click on the page - and "Split" - lines of one bubble into two, translation divided):
pure functions on the ocr_data dict + image + an OCR function, so they are testable without a server.

JSON shape they work with (services/page_export.save_ocr_json):
  bubbles[]: {bubble_id, text, translation, ai_translation, box (4 points), line_count, avg_score,
              [text_raw, skip, skip_reason, interior_box, missed_text, refined]}
  lines[]:   {line_id, box, bubble_id}
All coordinates are original-image coordinates.
"""

import copy
import re
from difflib import SequenceMatcher

import cv2
import numpy as np

from core.config import get_setting
from services.bubble_refine import bbox_of, center, expand, read_region, rect_poly, union_bbox
from utils.bubble_interior import find_interior
from utils.inpainting import analyze_bubble
from utils.ocr_textfix import fix_ocr_text, skip_reason


class BubbleEditError(Exception):
    """User-facing (message is shown as is); .status is the HTTP status the router should use."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _find(ocr_data: dict, bubble_id: str) -> dict:
    for b in ocr_data.get("bubbles", []):
        if b["bubble_id"] == bubble_id:
            return b
    raise BubbleEditError("Bubble not found on this page", 404)


def _next_number(ids, prefix: str) -> int:
    nums = [int(i.split("_")[-1]) for i in ids if i.startswith(prefix) and i.split("_")[-1].isdigit()]
    return max(nums, default=-1) + 1


def _replace_lines(ocr_data: dict, bubble_id: str, new_lines: list[dict]) -> None:
    if "lines" not in ocr_data:
        return       # page processed before line data existed: creating a partial list would make a rebuild bring the old text back
    lines = ocr_data["lines"]
    base = _next_number([l["line_id"] for l in lines], "line_")
    kept = [l for l in lines if l.get("bubble_id") != bubble_id]
    for k, l in enumerate(new_lines):
        kept.append({"line_id": f"line_{base + k}", "box": [[round(x, 1), round(y, 1)] for x, y in l["box"]], "bubble_id": bubble_id,
                     "text": l.get("text", ""), **({"angle": l["angle"]} if "angle" in l else {})})
    ocr_data["lines"] = kept


def _target(ocr_data: dict, bubble: dict) -> dict:
    boxes = [l["box"] for l in ocr_data.get("lines", []) if l.get("bubble_id") == bubble["bubble_id"]]
    return {"bubble_id": bubble["bubble_id"], "bbox": bbox_of(bubble["box"]), "boxes": boxes}


def _refresh_info(image, ocr_data: dict, bubble: dict) -> None:
    if "lines" not in ocr_data:
        return       # no text boxes to compare against -> the analysis would flag every bubble
    _, info, _ = analyze_bubble(image, _target(ocr_data, bubble))
    bubble["interior_box"] = info["interior_box"]
    bubble["missed_text"] = bool(info["missed_text"])


def _clean(text: str, protected) -> str:
    return fix_ocr_text(text, protected) if get_setting("ocr_textfix", True) else text


def _reading_region(image, bubble: dict) -> tuple:
    """The whole bubble interior when it can be found, else the bubble box with some margin."""
    ih, iw = image.shape[:2]
    bbox = bbox_of(bubble["box"])
    it = find_interior(image, center(bbox), bbox)
    return expand(it.bbox if it else bbox, 0.02 if it else 0.3, iw, ih)


REREAD_REACH_LINES = 3          # a re-read keeps lines at most this many line heights from the bubble's own text


def _without_other_bubbles(image, ocr_data: dict, bubble_id: str, region) -> np.ndarray:
    """
    A copy of the page with the text lines of every OTHER bubble painted white inside `region` - what a re-read of
    this bubble must not take. The interior of a bubble can leak through a light drawing (a white face) into the next
    bubble: the read then took half of its "MEANING" ("THERE'S NO MEAI THE REASON..."), the bubble box spanned the
    face between them and the cleaning erased half of it (Black Jack, official, Chapter_3/page_007).
    """
    out = image.copy()
    x1, y1, x2, y2 = (int(v) for v in region)
    mask = np.zeros(image.shape[:2], np.uint8)
    for line in ocr_data.get("lines", []):
        if line.get("bubble_id") in (None, bubble_id) or not line.get("box"):
            continue
        try:
            cv2.fillPoly(mask, [np.array([[float(p[0]), float(p[1])] for p in line["box"]], np.float32).round().astype(np.int32)], 255)
        except (TypeError, ValueError, IndexError):
            continue
    mask = cv2.dilate(mask, np.ones((7, 7), np.uint8))
    part = np.zeros(mask.shape, bool)
    part[y1:y2, x1:x2] = True
    out[(mask > 0) & part] = 255
    return out


def _near_own_text(reading: dict, bubble: dict) -> dict:
    """
    Of a re-read, the lines joined to the bubble's own text: starting with those that overlap its current box, every
    line at most REREAD_REACH_LINES line heights from one already kept (a line the box missed sits right next to the
    others). Text found farther away in a leaked interior - the next bubble, junk in the drawing - is left out. When no
    line overlaps the old box (the box was wrong), everything read is kept, as before.
    """
    lines = reading["lines"]
    if len(lines) < 2:
        return reading
    boxes = [bbox_of(l["box"]) for l in lines]
    heights = sorted(b[3] - b[1] for b in boxes)
    reach = REREAD_REACH_LINES * max(8.0, heights[len(heights) // 2])
    ox1, oy1, ox2, oy2 = bbox_of(bubble["box"])
    kept = {i for i, (a, b, c, d) in enumerate(boxes) if a < ox2 and c > ox1 and b < oy2 and d > oy1}
    if not kept:
        return reading
    grew = True
    while grew:
        grew = False
        for i, (a, b, c, d) in enumerate(boxes):
            if i in kept:
                continue
            for j in list(kept):
                ka, kb, kc, kd = boxes[j]
                gap_x = max(0.0, max(ka, a) - min(kc, c))
                gap_y = max(0.0, max(kb, b) - min(kd, d))
                if gap_x <= reach / 2 and gap_y <= reach:
                    kept.add(i)
                    grew = True
                    break
    if len(kept) == len(lines):
        return reading
    keep = [l for i, l in enumerate(lines) if i in kept]
    union = bbox_of(keep[0]["box"])
    for l in keep[1:]:
        union = union_bbox(union, bbox_of(l["box"]))
    return {**reading, "lines": keep, "text": " ".join(l["text"] for l in keep), "box": rect_poly(union),
            "avg_score": sum(l["score"] for l in keep) / len(keep)}


def reocr_bubble(ocr_data: dict, bubble_id: str, image, ocr_region_fn, protected=(), box=None) -> dict:
    """
    Read the bubble's whole region again as one crop and replace its text + lines. The old text goes to text_raw.
    `box` = [x1, y1, x2, y2] drawn by the user: that exact area is read (for a bubble whose detected box misses a line,
    e.g. text below the box); without it the region is the bubble interior (flood fill) or the bubble box + margin.
    """
    bubble = _find(ocr_data, bubble_id)
    if box is not None:
        ih, iw = image.shape[:2]
        x1, y1, x2, y2 = (float(v) for v in box)
        x1, x2 = sorted((max(0.0, x1), min(float(iw), x2)))
        y1, y2 = sorted((max(0.0, y1), min(float(ih), y2)))
        if x2 - x1 < 12 or y2 - y1 < 12:
            raise BubbleEditError("The selected area is too small.", 400)
        region = (int(x1), int(y1), int(x2), int(y2))
        reading = read_region(image, region, ocr_region_fn)           # the area the user drew: read as it is
    else:
        # the interior found by itself: never the text of other bubbles, only lines joined to this one's (since
        # 2026-11-11 - see _without_other_bubbles)
        region = _reading_region(image, bubble)
        reading = read_region(_without_other_bubbles(image, ocr_data, bubble_id, region), region, ocr_region_fn)
        if reading is not None:
            reading = _near_own_text(reading, bubble)
    if reading is None:
        raise BubbleEditError("No text was found in this bubble's area.", 422)

    new_text = _clean(reading["text"], protected)
    changed = new_text != bubble["text"]
    if changed:
        bubble.setdefault("text_raw", bubble["text"])
        bubble["text"] = new_text
    bubble.update(box=[[round(x, 1), round(y, 1)] for x, y in reading["box"]], line_count=len(reading["lines"]),
                  avg_score=round(reading["avg_score"], 4))
    bubble.pop("refined", None)
    _replace_lines(ocr_data, bubble_id, reading["lines"])
    reason = skip_reason(bubble["text"], skip_symbols=get_setting("ocr_skip_symbols", True))
    if reason and not (reason == "number" and not get_setting("ocr_skip_numeric", True)) and not bubble.get("skip"):
        bubble["skip"], bubble["skip_reason"] = True, reason
    _refresh_info(image, ocr_data, bubble)
    return {"bubble": bubble, "text_changed": changed}


# what a bubble has NOW that an undo of its re-read must not take away (a re-read never changes these)
_KEEP_ON_RESTORE = ("translation", "ai_translation", "confirmed_translation", "confirmed_at", "confirmed_via",
                    "layout", "bulk_edits")


def snapshot_bubble(ocr_data: dict, bubble_id: str) -> dict:
    """Copy of one bubble and its text lines, for restore_bubble (the editor's "Put the old text back" after a re-read)."""
    bubble = _find(ocr_data, bubble_id)
    return {"bubble": copy.deepcopy(bubble),
            "lines": [copy.deepcopy(l) for l in ocr_data.get("lines", []) if l.get("bubble_id") == bubble_id]}


def restore_bubble(ocr_data: dict, snap: dict) -> dict:
    """
    Put a snapshot_bubble copy back: text, text_raw, box, flags and the text LINES (they decide what the cleaning
    erases - restoring only the text would leave the lines of a wrongly drawn area). The translation, review stamp
    and Lettering layout of the bubble as it is now stay. -> the restored bubble.
    """
    old = snap["bubble"]
    bubbles = ocr_data.get("bubbles", [])
    index = next((i for i, b in enumerate(bubbles) if b["bubble_id"] == old["bubble_id"]), None)
    if index is None:
        raise BubbleEditError("That bubble is not on the page any more - nothing to undo.", 404)
    current = bubbles[index]
    restored = copy.deepcopy(old)
    for key in _KEEP_ON_RESTORE:
        if key in current:
            restored[key] = current[key]
        else:
            restored.pop(key, None)
    bubbles[index] = restored
    if "lines" in ocr_data:
        ocr_data["lines"] = ([l for l in ocr_data["lines"] if l.get("bubble_id") != old["bubble_id"]]
                             + copy.deepcopy(snap["lines"]))
    return restored


OWN_KINDS = ("note", "target")
"""What an own-text bubble is (its "own_kind"): "note" = a translator's note - something the original does not say,
usually put on an empty spot; "target" = the translation of lettering on the page the user typed straight in the target
language (the OCR could not read the original). Both are drawn as typed and never translated; the kind only names it
in the editor and in the research data (manual_ops add_note / add_own_text)."""


def add_bubble(ocr_data: dict, box, image, ocr_region_fn, protected=(), manual_text: str | None = None,
               own_text: str | None = None, own_kind: str = "note") -> dict:
    """
    OCR a rectangle the user drew and add its content as a NEW bubble (text OCR never saw).
    `manual_text`: the OCR cannot read this text (drawn sound effects, hand lettering) and the user typed it - no OCR
    runs, the bubble is the drawn rectangle with that text, marked "manual_text": true. It has NO text lines, so the
    cleaning erases nothing for it: the original lettering is removed with the clean tools (Fill / Redraw).
    `own_text`: the user's OWN text in the target language (a translator's note, a sign the original has no words
    for) - no OCR and nothing to translate: "text" is empty, "translation" is the typed text, "own_text": true. Like a
    manual_text bubble it has no lines (nothing erased) and survives a Re-OCR (bubble_post.keep_typed_bubbles); page
    Retranslate never touches it (routers/pages.py). No AI draft, so the evaluation counts it as "no_draft". 2026-11-22.
    `own_kind`: one of OWN_KINDS, stored as "own_kind" (a bubble without it = "note", the first version).
    """
    ih, iw = image.shape[:2]
    x1, y1, x2, y2 = (float(v) for v in box)
    x1, x2 = sorted((max(0.0, x1), min(float(iw), x2)))
    y1, y2 = sorted((max(0.0, y1), min(float(ih), y2)))
    if x2 - x1 < 12 or y2 - y1 < 12:
        raise BubbleEditError("The selected area is too small.", 400)
    bubbles = ocr_data.setdefault("bubbles", [])
    bubble_id = f"bubble_{_next_number([b['bubble_id'] for b in bubbles], 'bubble_')}"

    if own_text is not None:
        written = " ".join(str(own_text).split())      # own line breaks: Lettering > Lines
        if not written:
            raise BubbleEditError("Type the text of the note.", 400)
        if own_kind not in OWN_KINDS:
            raise BubbleEditError(f"own_kind must be one of {', '.join(OWN_KINDS)}.", 400)
        bubble = {"bubble_id": bubble_id, "text": "", "translation": written, "ai_translation": "",
                  "box": rect_poly((round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1))), "line_count": 0,
                  "added_by_user": True, "manual_text": True, "own_text": True, "own_kind": own_kind}
        cy = (y1 + y2) / 2
        index = next((i for i, b in enumerate(bubbles) if center(bbox_of(b["box"]))[1] > cy), len(bubbles))
        bubbles.insert(index, bubble)
        return {"bubble": bubble, "index": index}

    if manual_text is not None:
        typed = " ".join(str(manual_text).split())
        if not typed:
            raise BubbleEditError("Type the text of the new bubble.", 400)
        bubble = {"bubble_id": bubble_id, "text": typed, "translation": "", "ai_translation": "",
                  "box": rect_poly((round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1))), "line_count": 0,
                  "added_by_user": True, "manual_text": True}
        cy = (y1 + y2) / 2
        index = next((i for i, b in enumerate(bubbles) if center(bbox_of(b["box"]))[1] > cy), len(bubbles))
        bubbles.insert(index, bubble)
        return {"bubble": bubble, "index": index}

    reading = read_region(image, (x1, y1, x2, y2), ocr_region_fn)
    if reading is None:
        raise BubbleEditError("No text was found in the selected area.", 422)

    text = _clean(reading["text"], protected)
    bubble = {
        "bubble_id": bubble_id, "text": text, "translation": "", "ai_translation": "",
        "box": [[round(x, 1), round(y, 1)] for x, y in reading["box"]], "line_count": len(reading["lines"]),
        "avg_score": round(reading["avg_score"], 4), "added_by_user": True,
    }
    if text != reading["text"]:
        bubble["text_raw"] = reading["text"]
    reason = skip_reason(text, skip_symbols=get_setting("ocr_skip_symbols", True))
    if reason and not (reason == "number" and not get_setting("ocr_skip_numeric", True)):
        bubble["skip"], bubble["skip_reason"] = True, reason

    cy = center(bbox_of(bubble["box"]))[1]
    index = next((i for i, b in enumerate(bubbles) if center(bbox_of(b["box"]))[1] > cy), len(bubbles))   # keep top-to-bottom order
    bubbles.insert(index, bubble)
    _replace_lines(ocr_data, bubble_id, reading["lines"])
    _refresh_info(image, ocr_data, bubble)
    return {"bubble": bubble, "index": index}


def _merge_parts(ocr_data: dict, bubble_id: str, other_ids, order=None) -> list[dict]:
    """
    The bubbles to merge, in the order their texts are joined. Default = the page's reading order (page JSON
    "bubble_order", else the setting bubble_order: ttb / rtl / ltr) applied to just these pieces, so two pieces side by
    side in a right-to-left manga join right piece first. `order` (every id exactly once, from the editor's merge
    preview) overrides it.
    """
    others = [other_ids] if isinstance(other_ids, str) else list(other_ids or [])
    ids = [bubble_id] + [i for i in dict.fromkeys(others) if i != bubble_id]
    if len(ids) < 2:
        raise BubbleEditError("Choose at least two different bubbles.", 400)
    parts = {i: _find(ocr_data, i) for i in ids}
    if order:
        if sorted(order) != sorted(ids):
            raise BubbleEditError("order must list every merged bubble exactly once", 400)
        return [parts[i] for i in order]
    return auto_order(list(parts.values()), ocr_data.get("bubble_order") or get_setting("bubble_order", "ttb"))


def _same_line(a: dict, b: dict) -> bool:
    """
    Two stored text lines are ONE line of the page, read twice: most of the smaller box lies in the other one and the
    texts agree. (Two readings may differ by a letter; with a text missing - older pages - the place has to match more.)
    """
    ax1, ay1, ax2, ay2 = bbox_of(a["box"])
    bx1, by1, bx2, by2 = bbox_of(b["box"])
    common = max(0.0, min(ax2, bx2) - max(ax1, bx1)) * max(0.0, min(ay2, by2) - max(ay1, by1))
    smaller = min((ax2 - ax1) * (ay2 - ay1), (bx2 - bx1) * (by2 - by1))
    if smaller <= 0:
        return False
    texts = ["".join(c for c in (line.get("text") or "").casefold() if c.isalnum()) for line in (a, b)]
    if not all(texts):
        return common >= 0.8 * smaller
    return common >= 0.6 * smaller and SequenceMatcher(None, *texts).ratio() >= 0.6


def _once_each(ocr_data: dict, parts: list[dict]) -> tuple[list[dict], set[str]]:
    """
    The pieces without what they repeat -> (copies of the pieces to join, ids of the text lines to drop).
    A bubble that was read again over a drawn area (or added over an area) also has the lines of its neighbour; merging
    the two then wrote those words twice (found on a real page 23.12.2026). The piece with fewer lines gives the repeated line up. One left without lines adds
    neither text nor translation; one that keeps some gets its text from them - unless the user edited that text, which
    is then joined as it is.
    """
    lines = {p["bubble_id"]: [l for l in ocr_data.get("lines") or [] if l.get("bubble_id") == p["bubble_id"] and l.get("box")]
             for p in parts}
    dropped: set[str] = set()
    longest_first = sorted(parts, key=lambda p: -len(lines[p["bubble_id"]]))       # stable: equal = reading order
    kept: list[dict] = []
    for p in longest_first:
        mine = lines[p["bubble_id"]]
        dropped.update(l["line_id"] for l in mine if any(_same_line(l, k) for k in kept))
        kept += [l for l in mine if l["line_id"] not in dropped]
    if not dropped:
        return parts, dropped

    letters = lambda t: "".join((t or "").split()).casefold()
    out = []
    for p in parts:
        mine = lines[p["bubble_id"]]
        rest = [l for l in mine if l["line_id"] not in dropped]
        if len(rest) == len(mine):
            out.append(p)
            continue
        q = {**p, "line_count": len(rest)}
        whole = " ".join(l.get("text") or "" for l in mine)
        if not rest:
            for key in ("text", "text_raw", "translation", "ai_translation"):
                q[key] = ""
        elif letters(p.get("text")) in (letters(whole), letters(_clean(whole, ()))):
            q["text"] = _clean(" ".join(l.get("text") or "" for l in rest), ())
            q.pop("text_raw", None)
        out.append(q)
    return out, dropped


def _joined(parts: list[dict], key: str) -> str:
    return " ".join(p[key].strip() for p in parts if (p.get(key) or "").strip())


def _union_of(parts: list[dict]):
    union = bbox_of(parts[0]["box"])
    for p in parts[1:]:
        union = union_bbox(union, bbox_of(p["box"]))
    return union


def merge_preview(ocr_data: dict, bubble_id: str, other_ids, order=None) -> dict:
    """
    What merge_bubbles would produce, without changing anything (the editor's merge dialog). `covered` = bubbles NOT
    being merged whose centre lies inside the merged box - the merged translation would be typeset over them.
    """
    parts, _ = _once_each(ocr_data, _merge_parts(ocr_data, bubble_id, other_ids, order))
    ids = [p["bubble_id"] for p in parts]
    x1, y1, x2, y2 = _union_of(parts)
    covered = [b["bubble_id"] for b in ocr_data.get("bubbles", []) if b["bubble_id"] not in ids
               and x1 <= center(bbox_of(b["box"]))[0] <= x2 and y1 <= center(bbox_of(b["box"]))[1] <= y2]
    return {"order": ids, "text": _joined(parts, "text"), "translation": _joined(parts, "translation"), "covered": covered}


def merge_bubbles(ocr_data: dict, bubble_id: str, other_ids, image=None, order=None) -> dict:
    """
    Merge one or more bubbles INTO `bubble_id` (one speech bubble the OCR cut into pieces; the pieces need not be
    neighbours in the list). Texts and translations are joined in reading order (see _merge_parts), a line that two of
    them have (read twice) counts once (_once_each). The merged bubble keeps `bubble_id` and takes the earliest list
    position of the pieces. Its "reviewed" stamp is dropped: the joined translation is new text nobody has confirmed yet.
    """
    parts, repeated = _once_each(ocr_data, _merge_parts(ocr_data, bubble_id, other_ids, order))
    a = _find(ocr_data, bubble_id)
    removed = [p["bubble_id"] for p in parts if p["bubble_id"] != bubble_id]
    first_index = min(i for i, x in enumerate(ocr_data["bubbles"]) if x["bubble_id"] in removed or x is a)
    if repeated:
        ocr_data["lines"] = [l for l in ocr_data["lines"] if l["line_id"] not in repeated]

    text_raw = (" ".join(filter(None, ((p.get("text_raw") or p.get("text") or "").strip() for p in parts)))
                if any(p.get("text_raw") for p in parts) else None)      # a piece without text_raw: its text IS the raw OCR
    a.update(text=_joined(parts, "text"), translation=_joined(parts, "translation"),
             ai_translation=_joined(parts, "ai_translation"), box=rect_poly(_union_of(parts)),
             line_count=sum(p.get("line_count", 0) for p in parts))
    if text_raw:
        a["text_raw"] = text_raw
    for key in ("skip", "skip_reason", "confirmed_translation", "confirmed_at", "confirmed_via", "layout"):   # layout: the area changed
        a.pop(key, None)
    a["merged_by_user"] = True
    for line in ocr_data.get("lines", []):
        if line.get("bubble_id") in removed:
            line["bubble_id"] = bubble_id
    rest = [x for x in ocr_data["bubbles"] if x["bubble_id"] not in removed and x is not a]
    rest.insert(first_index, a)
    ocr_data["bubbles"] = rest
    if image is not None:
        _refresh_info(image, ocr_data, a)
    return {"bubble": a, "removed": removed[0] if len(removed) == 1 else removed, "removed_ids": removed,
            "order": [p["bubble_id"] for p in parts]}


# ------------------------------------------------------------------ split

_SENTENCE_END = re.compile(r"(?<=[.!?…])\s+")


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in _SENTENCE_END.split((text or "").strip()) if s.strip()]


# English word that opens a piece -> Polish words the translation of that piece usually starts with
_LINKS = {
    "BUT": ("ALE", "LECZ", "JEDNAK", "A"), "AND": ("I", "A", "ORAZ"), "OR": ("ALBO", "LUB", "CZY"),
    "SO": ("WIĘC", "TO", "DLATEGO", "TAK"), "BECAUSE": ("BO", "PONIEWAŻ", "GDYŻ"), "SINCE": ("SKORO", "PONIEWAŻ", "OD"),
    "IF": ("JEŚLI", "JEŻELI", "GDY", "GDYBY"), "WHEN": ("GDY", "KIEDY"), "THEN": ("TO", "WTEDY", "POTEM"),
    "THAT": ("ŻE", "KTÓRY", "KTÓRA", "KTÓRE"), "WHICH": ("KTÓRY", "KTÓRA", "KTÓRE", "CO"), "WHO": ("KTÓRY", "KTÓRA", "KTO"),
    "ALTHOUGH": ("CHOĆ", "CHOCIAŻ", "MIMO"), "UNTIL": ("AŻ", "DOPÓKI"), "WHILE": ("PODCZAS", "GDY", "A"),
}
_CLAUSE_CUT = re.compile(r"(?<=[,;:–—-])\s+|\s+(?=[–—-]\s)")


def _clause_split(text: str, piece_sources: list[str]) -> list[str] | None:
    """
    One-sentence translation, several pieces ("... AT 9:55" | "BUT SINCE THERE IS SOME FREE TIME" ->
    "..., ALE PONIEWAŻ ..."): cut at clause boundaries (comma, semicolon, dash). A boundary whose next word is a
    Polish counterpart of the word opening the next source piece (BUT -> ALE) wins; otherwise the boundary whose
    share of the text is closest to the piece's share of the source. None when there are too few boundaries.
    """
    n = len(piece_sources)
    spots = [m.start() for m in _CLAUSE_CUT.finditer(text)]
    if len(spots) < n - 1:
        return None
    total = max(1, sum(max(1, len(p)) for p in piece_sources))
    cuts, prev = [], 0
    for k in range(1, n):
        share = sum(max(1, len(p)) for p in piece_sources[:k]) / total
        opener = (piece_sources[k].split() or [""])[0].strip(".,!?\"'").upper()
        links = _LINKS.get(opener, ())
        left = [p for p in spots if p > prev and len([q for q in spots if q > p]) >= n - 1 - k]
        if not left:
            return None
        def score(p):
            nxt = text[p:].lstrip(" ,;:-–—").split(" ", 1)[0].strip(".,!?\"'").upper()
            return (0 if links and nxt in links else 1, abs(p / len(text) - share))
        cut = min(left, key=score)
        cuts.append(cut)
        prev = cut
    bounds = [0] + cuts + [len(text)]
    parts = [text[a:b].strip() for a, b in zip(bounds, bounds[1:])]
    parts = [p.rstrip(" ,;:–—-").strip() for p in parts[:-1]] + parts[-1:]   # the cut comma does not end a bubble
    return parts if all(parts) else None


def split_translation(text: str, piece_sources: list[str]) -> tuple[list[str], str]:
    """
    Divide an existing translation between the pieces of a split bubble, in order, WITHOUT asking the translator:
      "sentences"    the translation has as many sentences as the source pieces together: each piece gets the same
                     number of sentences as its source text has ("WHAT... IS THIS?!" | "I DON'T KNOW." -> 2 | 1)
      "proportional" otherwise, with more sentences than pieces: cut between sentences where the share of the text
                     best matches the share of the source text of each piece
      "clauses"      fewer sentences than pieces: cut at commas / dashes, preferring a Polish conjunction that matches
                     the word opening the next source piece (BUT -> ALE), see _clause_split
      "unsplit"      not even that: the whole translation stays with the first piece, the rest is empty
    The editor marks "proportional" / "clauses" / "unsplit" pieces "check translation"; Retranslate is up to the user.
    """
    n = len(piece_sources)
    text = (text or "").strip()
    if n < 2 or not text:
        return [text] + [""] * max(0, n - 1), "sentences" if n < 2 else "unsplit"
    sents = _sentences(text)
    if len(sents) < n:
        clauses = _clause_split(text, piece_sources)
        return (clauses, "clauses") if clauses else ([text] + [""] * (n - 1), "unsplit")
    counts = [len(_sentences(s)) for s in piece_sources]
    if all(counts) and sum(counts) == len(sents):
        bounds = [sum(counts[:k]) for k in range(n + 1)]
        return [" ".join(sents[a:b]) for a, b in zip(bounds, bounds[1:])], "sentences"
    src = [max(1, len(s)) for s in piece_sources]
    targets = [sum(src[:k]) / sum(src) for k in range(1, n)]
    lengths = [len(s) + 1 for s in sents]
    shares = [sum(lengths[:i]) / sum(lengths) for i in range(1, len(sents))]   # share after sentence i (cut i)
    cuts, prev = [], 0
    for k, target in enumerate(targets, start=1):
        options = range(prev + 1, len(sents) - (n - k) + 1)                     # leave >= 1 sentence per later piece
        cut = min(options, key=lambda i: abs(shares[i - 1] - target))
        cuts.append(cut)
        prev = cut
    bounds = [0] + cuts + [len(sents)]
    return [" ".join(sents[a:b]) for a, b in zip(bounds, bounds[1:])], "proportional"


def bubble_lines(ocr_data: dict, bubble_id: str) -> list[dict]:
    """
    The bubble's text lines in reading order (top to bottom, then left to right): [{line_id, box, text}]. The text of
    a line comes from the page JSON (saved since 2026-11-02) or, for older pages, from the OCR words lying in the line
    box; "" when neither knows it (split_bubble then reads that piece again).
    """
    _find(ocr_data, bubble_id)
    items = ocr_data.get("items", [])
    out = []
    for l in ocr_data.get("lines", []):
        if l.get("bubble_id") != bubble_id:
            continue
        text = (l.get("text") or "").strip()
        if not text:
            x1, y1, x2, y2 = bbox_of(l["box"])
            words = [it for it in items if x1 - 2 <= center(bbox_of(it["box"]))[0] <= x2 + 2
                     and y1 - 2 <= center(bbox_of(it["box"]))[1] <= y2 + 2]
            text = " ".join(it["text"] for it in sorted(words, key=lambda it: bbox_of(it["box"])[0])).strip()
        out.append({"line_id": l["line_id"], "box": l["box"], "text": text})
    out.sort(key=lambda l: (round(bbox_of(l["box"])[1] / 6), bbox_of(l["box"])[0]))
    return out


def _manual_parts(translations, n: int) -> list[str] | None:
    """The user's own division of the translation (split dialog "I choose the cut"): n strings, or None."""
    if translations is None:
        return None
    if not (isinstance(translations, (list, tuple)) and len(translations) == n and all(isinstance(t, str) for t in translations)):
        raise BubbleEditError(f"translations must be a list of {n} texts (one per part, in reading order)", 400)
    return [t.strip() for t in translations]


def _union_of(lines: list[dict]) -> tuple:
    union = bbox_of(lines[0]["box"])
    for l in lines[1:]:
        union = union_bbox(union, bbox_of(l["box"]))
    return union


def _side_by_side(a, b) -> bool:
    """Two boxes next to each other, not one under the other: at least half of the smaller one's height is shared
    and they (almost) do not overlap in x."""
    shared_y = min(a[3], b[3]) - max(a[1], b[1])
    shared_x = min(a[2], b[2]) - max(a[0], b[0])
    return (shared_y >= 0.5 * min(a[3] - a[1], b[3] - b[1])
            and shared_x <= 0.2 * min(a[2] - a[0], b[2] - b[0]))


def _split_plan(ocr_data: dict, bubble_id: str, new_line_ids, image=None, ocr_region_fn=None, protected=(),
                translations=None) -> dict:
    """
    Pieces of the split (shared by the preview and the real split): kept lines first or in reading order of the page.
    `translations` = the user's own cut of the translation, one text per piece in reading order (method "manual");
    the AI draft (ai_translation) is still divided automatically - it stays the baseline the user's text is compared to.
    """
    bubble = _find(ocr_data, bubble_id)
    lines = bubble_lines(ocr_data, bubble_id)
    if len(lines) < 2:
        raise BubbleEditError("This bubble has only one text line - nothing to split.", 400)
    chosen = set(new_line_ids or [])
    unknown = chosen - {l["line_id"] for l in lines}
    if unknown:
        raise BubbleEditError("Some of the chosen lines do not belong to this bubble.", 400)
    groups = [[l for l in lines if l["line_id"] not in chosen], [l for l in lines if l["line_id"] in chosen]]
    if not groups[0] or not groups[1]:
        raise BubbleEditError("Pick some, but not all, lines of the bubble for the new bubble.", 400)
    groups.sort(key=lambda g: min((round(bbox_of(l["box"])[1] / 6), bbox_of(l["box"])[0]) for l in g))   # source order
    # Two bubbles NEXT to each other that the OCR read as one: the page's reading order decides which comes first
    # (right-to-left manga: the right one), not whose first line happens to sit a few pixels higher.
    mode = ocr_data.get("bubble_order") or get_setting("bubble_order", "ttb")
    if mode in ("rtl", "ltr"):
        boxes = [_union_of(g) for g in groups]
        if _side_by_side(*boxes):
            groups.sort(key=lambda g: center(_union_of(g))[0], reverse=(mode == "rtl"))

    pieces = []
    for g in groups:
        union = bbox_of(g[0]["box"])
        for l in g[1:]:
            union = union_bbox(union, bbox_of(l["box"]))
        text = " ".join(l["text"] for l in g if l["text"]).strip()
        reread = any(not l["text"] for l in g)
        if reread:
            if image is None or ocr_region_fn is None:
                text = ""                                     # preview: the real split reads it
            else:
                ih, iw = image.shape[:2]
                reading = read_region(image, expand(union, 0.15, iw, ih, min_pad=4), ocr_region_fn)
                text = _clean(reading["text"], protected) if reading else text
        pieces.append({"line_ids": [l["line_id"] for l in g], "bbox": union, "text": text, "reread": reread})

    sources = [p["text"] or " ".join(l["text"] for l in g) for p, g in zip(pieces, groups)]
    manual = _manual_parts(translations, len(pieces))
    if manual is not None:
        translations, method = manual, "manual"
    else:
        translations, method = split_translation(bubble.get("translation", ""), sources)
    if manual is not None and (bubble.get("translation") or "").strip() == (bubble.get("ai_translation") or "").strip():
        # the AI draft itself, only cut where the user chose: the parts must not look "edited" (nor become memory
        # "corrections" when saved) just because the automatic cut of ai_translation landed elsewhere
        ai_translations = list(manual)
    else:
        ai_translations, _ = split_translation(bubble.get("ai_translation", ""), sources)
    for p, t, a in zip(pieces, translations, ai_translations):
        p["translation"], p["ai_translation"] = t, a
    edited_source = bool(bubble.get("text_raw")) and bubble.get("text_raw") != bubble.get("text")
    return {"pieces": pieces, "method": method, "edited_source": edited_source}


def split_preview(ocr_data: dict, bubble_id: str, new_line_ids, translations=None) -> dict:
    """What split_bubble would produce (texts, divided translation, method) - nothing is changed, no OCR runs."""
    plan = _split_plan(ocr_data, bubble_id, new_line_ids, translations=translations)
    return {"method": plan["method"], "edited_source": plan["edited_source"],
            "pieces": [{k: p[k] for k in ("line_ids", "text", "translation", "reread")} for p in plan["pieces"]]}


def split_bubble(ocr_data: dict, bubble_id: str, new_line_ids, image=None, ocr_region_fn=None, protected=(),
                 translations=None) -> dict:
    """
    Split a bubble the OCR glued together (two speech bubbles, map labels) into two: `new_line_ids` form the new one.
    No OCR for lines whose text is known, and NO translation request: the existing translation is divided between
    the pieces (split_translation); a piece the division could not handle cleanly gets split_check=True (editor tag
    "check translation"). The first piece in reading order keeps the bubble id and list position. Review stamps are
    dropped (new text). Lines keep their boxes, so the clean image does not change.
    `translations`: the user chose the cut of the translation (one text per part, reading order) - no tag then.
    """
    bubble = _find(ocr_data, bubble_id)
    plan = _split_plan(ocr_data, bubble_id, new_line_ids, image, ocr_region_fn, protected, translations)
    index = next(i for i, b in enumerate(ocr_data["bubbles"]) if b is bubble)
    new_id = f"bubble_{_next_number([b['bubble_id'] for b in ocr_data['bubbles']], 'bubble_')}"
    check = plan["method"] not in ("sentences", "manual") and bool((bubble.get("translation") or "").strip())
    made = []
    for k, piece in enumerate(plan["pieces"]):
        b = {key: v for key, v in bubble.items()
             if key not in ("confirmed_translation", "confirmed_at", "confirmed_via", "text_raw","merged_by_user", "missed_text", "interior_box", "layout")}
        b.update(bubble_id=bubble_id if k == 0 else new_id, text=piece["text"], translation=piece["translation"],
                 ai_translation=piece["ai_translation"], box=rect_poly(piece["bbox"]), line_count=len(piece["line_ids"]),
                 split_from=bubble_id)
        if check:
            b["split_check"] = True
        if piece["text"]:
            reason = skip_reason(piece["text"], skip_symbols=get_setting("ocr_skip_symbols", True))
            if reason and not (reason == "number" and not get_setting("ocr_skip_numeric", True)):
                b["skip"], b["skip_reason"] = True, reason
            elif b.get("skip_reason") in ("number", "symbols"):
                b.pop("skip", None)
                b.pop("skip_reason", None)
        made.append(b)
        for line in ocr_data.get("lines", []):
            if line["line_id"] in piece["line_ids"]:
                line["bubble_id"] = b["bubble_id"]
                if piece["text"] and not line.get("text") and len(piece["line_ids"]) == 1:
                    line["text"] = piece["text"]
    ocr_data["bubbles"][index:index + 1] = made
    if image is not None:
        for b in made:
            _refresh_info(image, ocr_data, b)
    return {"bubbles": made, "method": plan["method"], "kept": bubble_id, "new": new_id}


def _check_move(ocr_data: dict, bubble_id: str, target_id: str) -> None:
    if target_id == bubble_id:
        raise BubbleEditError("Pick another bubble to move the lines to.", 400)
    target = _find(ocr_data, target_id)
    if target.get("skip"):
        raise BubbleEditError("That bubble is skipped - press Unskip on it first.", 400)


def _moved_piece(ocr_data: dict, split_result: dict, line_ids) -> str:
    owner = {l["line_id"]: l.get("bubble_id") for l in ocr_data.get("lines", [])}
    return owner[list(line_ids)[0]]


def move_lines_preview(ocr_data: dict, bubble_id: str, line_ids, target_id: str, translations=None) -> dict:
    """What move_lines would do - on a copy, no OCR: the divided translation and the target's joined text."""
    import copy
    _check_move(ocr_data, bubble_id, target_id)
    plan = split_preview(ocr_data, bubble_id, line_ids, translations)
    data = copy.deepcopy(ocr_data)
    result = split_bubble(data, bubble_id, line_ids, translations=translations)
    joined = merge_preview(data, target_id, [_moved_piece(data, result, line_ids)])
    return {**plan, "target": {"bubble_id": target_id, "text": joined.get("text", ""), "translation": joined.get("translation", "")}}


def move_lines(ocr_data: dict, bubble_id: str, line_ids, target_id: str, image=None, ocr_region_fn=None, protected=(),
               translations=None) -> dict:
    """
    Move some text lines of a bubble - with their part of the translation - into ANOTHER existing bubble (the OCR put
    a line into the wrong bubble). No translation request: it is split_bubble (the translation divided between the
    lines that stay and the ones that move) followed by merge_bubbles into the target (joined in reading order).
    Both bubbles lose their review stamps (new text); a division that was not clean tags them "check translation".
    """
    _check_move(ocr_data, bubble_id, target_id)
    result = split_bubble(ocr_data, bubble_id, line_ids, image, ocr_region_fn, protected, translations)
    moved = _moved_piece(ocr_data, result, line_ids)
    stays = next(b["bubble_id"] for b in result["bubbles"] if b["bubble_id"] != moved)
    split_check = any(b.get("split_check") for b in result["bubbles"])
    merged = merge_bubbles(ocr_data, target_id, [moved], image)
    target = _find(ocr_data, target_id)
    if split_check:
        target["split_check"] = True
    return {"method": result["method"], "source": stays, "target": target_id, "merged": merged}


# ------------------------------------------------------------------ lettering layout

def bubble_text_rect(ocr_data: dict, bubble: dict) -> list | None:
    """
    [cx, cy, w, h, angle] of a bubble whose text is TILTED (map labels, diagonal captions), from the four-corner boxes
    of the OCR words inside the bubble box (kept in the page JSON "items"), else None. Typesetting letters such a bubble
    along that slant by default (utils/typesetting.plan_bubble).
    """
    from utils.ocr_rescue import tilted_text_rect
    # Pages OCR'd since tilted lines are marked: the bubble's own lines decide (a diagonal label's bounding box also
    # holds the centres of neighbouring level labels, so the word test below would see "mixed" text there).
    ids = set(bubble.get("line_ids", []))
    own = [l for l in ocr_data.get("lines", []) if l.get("bubble_id") == bubble.get("bubble_id") or l.get("line_id") in ids]
    if own and any("angle" in l for l in own):
        return tilted_text_rect([l["box"] for l in own]) if all("angle" in l for l in own) else None
    x1, y1, x2, y2 = bbox_of(bubble["box"])
    words = [it["box"] for it in ocr_data.get("items", [])
             if len(it.get("box", [])) == 4 and x1 - 3 <= center(bbox_of(it["box"]))[0] <= x2 + 3
             and y1 - 3 <= center(bbox_of(it["box"]))[1] <= y2 + 3]
    return tilted_text_rect(words)



LAYOUT_ALIGNS = ("center", "left", "right")
LAYOUT_VALIGNS = ("middle", "top", "bottom")
LAYOUT_STROKES = ("none", "thin", "thick")
LAYOUT_COLORS = ("black", "white")


def set_layout(ocr_data: dict, bubble_id: str, changes: dict, base: dict | None = None) -> dict:
    """
    Store the user's Lettering choices of a bubble (page JSON bubble["layout"], read by utils/typesetting.plan_bubble):
      box        [x1, y1, x2, y2] text area in image coordinates; null = automatic (bubble interior)
      font_size  px; null = automatic (largest size that fits)
      angle      degrees clockwise, -180..180; null = automatic (level, or the slant of tilted original text)
      align      center | left | right
      stroke     none | thin | thick (outline in the other colour than the letters, for text over artwork)
      color      black | white (the letters); "color_explicit": true keeps the value even when it is the default
                 (the letters were white automatically on a dark background and the user wants black);
                 null = automatic (the project's colour, white on a dark area)
      valign     middle | top | bottom
      font       font family name (services/font_service.py); null = the default font (Settings)
      bold / italic  true / false (imitated when the family has no such file)
      opacity    percent 5..100 of the letters and the outline (100 / null = opaque, not stored)
      lines      the translation with the user's OWN line breaks: a list of lines or one text with "\n"; null / [] =
                 automatic wrap. Only the breaks may differ from the translation (spaces and letter case are free, a
                 break may fall inside a word) - the words are edited in Translate. Ignored by the renderer once the
                 translation no longer matches.
      reset      true = forget everything (back to automatic)
    Only values that differ from the defaults are kept, so an untouched bubble has no "layout" and renders exactly as
    before. `base` = the project's lettering style (services/project_prefs.py): font / bold / italic / stroke / color
    equal to it are not stored (the bubble follows the project), a built-in default that differs from it IS stored
    (font "" = the Settings font, bold false, color black...).
    """
    base = base or {}
    bubble = _find(ocr_data, bubble_id)
    layout = {} if changes.get("reset") else dict(bubble.get("layout") or {})
    if "box" in changes:
        box = changes["box"]
        if box is None:
            layout.pop("box", None)
        else:
            try:
                x1, y1, x2, y2 = (round(float(v), 1) for v in box)
            except (TypeError, ValueError):
                raise BubbleEditError("box must be [x1, y1, x2, y2]", 400)
            x1, x2 = sorted((x1, x2))
            y1, y2 = sorted((y1, y2))
            if x2 - x1 < 8 or y2 - y1 < 8:
                raise BubbleEditError("The text area is too small.", 400)
            layout["box"] = [x1, y1, x2, y2]
    if "lines" in changes:
        raw = changes["lines"]
        if isinstance(raw, str):
            raw = raw.replace("\r", "").split("\n")
        if raw in (None, []) or not isinstance(raw, (list, tuple)) or not all(isinstance(l, str) for l in raw):
            if raw not in (None, []):
                raise BubbleEditError("lines must be a list of text lines", 400)
            layout.pop("lines", None)
        else:
            lines = [" ".join(l.split()) for l in raw][:80]
            while lines and not lines[0]:
                lines.pop(0)
            while lines and not lines[-1]:
                lines.pop()
            current = bubble.get("translation") or bubble.get("text") or ""
            if "".join("".join(lines).split()).casefold() != "".join(current.split()).casefold():
                raise BubbleEditError("Only the line breaks can be changed here - edit the words in Translate.", 400)
            if len(lines) > 1:
                layout["lines"] = lines
            else:
                layout.pop("lines", None)        # one line = nothing forced: automatic wrap
    if "opacity" in changes:
        if changes["opacity"] in (None, ""):
            layout.pop("opacity", None)
        else:
            try:
                value = max(5, min(100, int(round(float(changes["opacity"])))))
            except (TypeError, ValueError):
                raise BubbleEditError("opacity must be a number (percent)", 400)
            if value >= 100:
                layout.pop("opacity", None)
            else:
                layout["opacity"] = value
    if "font_size" in changes:
        if changes["font_size"] in (None, "", 0):
            layout.pop("font_size", None)
        else:
            try:
                layout["font_size"] = max(6, min(300, int(changes["font_size"])))
            except (TypeError, ValueError):
                raise BubbleEditError("font_size must be a number", 400)
    if "angle" in changes and changes["angle"] is None:
        layout.pop("angle", None)
    elif "angle" in changes:
        try:
            angle = float(changes["angle"] or 0) % 360
        except (TypeError, ValueError):
            raise BubbleEditError("angle must be a number", 400)
        angle = round(angle - 360 if angle > 180 else angle, 1)
        if angle or bubble_text_rect(ocr_data, bubble):
            layout["angle"] = angle          # 0 is kept for tilted text: "level" overrides the automatic slant
        else:
            layout.pop("angle", None)
    if "font" in changes:
        name = changes["font"]
        if name is not None and not (isinstance(name, str) and len(name) <= 200):
            raise BubbleEditError("font must be a font family name", 400)
        name = (name or "").strip()
        if name == base.get("font", ""):
            layout.pop("font", None)
        else:
            layout["font"] = name            # "" = the Settings font although the project has another one
    for key in ("bold", "italic"):
        if key in changes:
            if bool(changes[key]) == bool(base.get(key, False)):
                layout.pop(key, None)
            else:
                layout[key] = bool(changes[key])
    for key, allowed, default in (("align", LAYOUT_ALIGNS, "center"), ("stroke", LAYOUT_STROKES, "none"),
                                  ("valign", LAYOUT_VALIGNS, "middle"), ("color", LAYOUT_COLORS, "black")):
        if key == "color" and key in changes and changes[key] is None:
            layout.pop(key, None)
        elif key in changes:
            if changes[key] not in allowed:
                raise BubbleEditError(f"{key} must be one of {', '.join(allowed)}", 400)
            if changes[key] == base.get(key, default) and not (key == "color" and changes.get("color_explicit")):
                layout.pop(key, None)
            else:
                layout[key] = changes[key]
    if layout:
        bubble["layout"] = layout
    else:
        bubble.pop("layout", None)
    return {"bubble_id": bubble_id, "layout": layout}


# ------------------------------------------------------------------ reading order

def _center_of(b: dict):
    return center(bbox_of(b["box"] if "box" in b else b["box_coords"]))


def auto_order(bubbles: list[dict], mode: str = "ttb") -> list[dict]:
    """
    Order bubbles for the translator / the LLM.
      ttb  top to bottom (then left to right) - what the OCR produces
      rtl  rows top to bottom, inside a row RIGHT to LEFT   (Japanese manga)
      ltr  rows top to bottom, inside a row left to right   (western comics, webtoon columns)
    A "row" is a group of bubbles whose centres are within ~0.8 of a bubble height of each other.
    LIMITATION: there is no panel detection. On a page whose panels are not in clean rows (a tall panel next to two
    stacked ones) the heuristic can be wrong - use "Move bubble up / down the list" in the editor to fix single bubbles.
    """
    if mode not in ("ttb", "rtl", "ltr") or len(bubbles) < 2:
        return list(bubbles)
    if mode == "ttb":
        return sorted(bubbles, key=lambda b: (_center_of(b)[1], _center_of(b)[0]))

    heights = sorted(bbox_of(b.get("box") or b["box_coords"])[3] - bbox_of(b.get("box") or b["box_coords"])[1] for b in bubbles)
    tolerance = 0.8 * heights[len(heights) // 2]
    ordered = sorted(bubbles, key=lambda b: _center_of(b)[1])
    rows, current = [], [ordered[0]]
    for b in ordered[1:]:
        if abs(_center_of(b)[1] - sum(_center_of(x)[1] for x in current) / len(current)) <= tolerance:
            current.append(b)
        else:
            rows.append(current)
            current = [b]
    rows.append(current)
    out = []
    for row in rows:
        out.extend(sorted(row, key=lambda b: _center_of(b)[0], reverse=(mode == "rtl")))
    return out


def reorder_bubbles(ocr_data: dict, order: list[str] | None = None, auto: str | None = None) -> list[str]:
    """Reorder ocr_data['bubbles'] by an explicit id list, or automatically (see auto_order). Returns the new id order."""
    bubbles = ocr_data.get("bubbles", [])
    by_id = {b["bubble_id"]: b for b in bubbles}
    if auto:
        if auto not in ("ttb", "rtl", "ltr"):
            raise BubbleEditError("auto must be ttb, rtl or ltr", 400)
        new = auto_order(bubbles, auto)
    else:
        if not order or sorted(order) != sorted(by_id):
            raise BubbleEditError("order must list every bubble of the page exactly once", 400)
        new = [by_id[i] for i in order]
    ocr_data["bubbles"] = new
    if auto:
        ocr_data["bubble_order"] = auto          # the page's own reading order: shown by the editor, kept by Re-OCR
    return [b["bubble_id"] for b in new]
