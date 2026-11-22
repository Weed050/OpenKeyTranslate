
# backend/services/bubble_refine.py

"""
Fixes for two OCR weaknesses, both found by looking at the bubble the OCR text sits in (utils/bubble_interior.py):

  1. A bubble CUT INTO PIECES. The OCR finds text lines, and bubbles are built afterwards by grouping lines; when
     lines are missing or far apart, one speech bubble comes out as two or three "bubbles". If the interiors of two
     neighbouring bubbles are one and the same outlined white area, they are merged.
  2. A bubble that is only HALF READ (lines 1, 2, 4, 6 found, 3 and 5 not). The analysis in utils/inpainting.analyze_bubble
     sees dark pixels inside the bubble that no OCR box explains ("missed_text"); the whole interior is then OCR'd
     again as ONE crop - bigger text on a clean background - and the result replaces the bubble's lines when it is
     clearly more complete (keeps most of the old words, has more of them).

The same region-reading is used by the editor's manual actions (services/bubble_edit.py): "Re-OCR bubble" and
"Add bubble" (draw a rectangle over text OCR never saw).

Everything works in ONE coordinate space (whatever the image passed in uses), ocr_region_fn(image, bbox) -> items
[{"text", "score", "box"}] in that same space.
"""

import math
import re

from rapidfuzz import fuzz

from utils.bubble_interior import find_interior, neck_ratio
from utils.inpainting import analyze_bubble, MIN_WHITE_BRIGHTNESS
from utils.merge_boxes import build_text_lines


# ------------------------------------------------------------------ geometry helpers

def bbox_of(box) -> tuple[float, float, float, float]:
    xs = [p[0] for p in box]
    ys = [p[1] for p in box]
    return min(xs), min(ys), max(xs), max(ys)


def union_bbox(a, b):
    return min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])


def rect_poly(bbox) -> list[list[float]]:
    x1, y1, x2, y2 = bbox
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def center(bbox) -> tuple[float, float]:
    return (bbox[0] + bbox[2]) / 2.0, (bbox[1] + bbox[3]) / 2.0


def expand(bbox, ratio: float, limit_w: int, limit_h: int, min_pad: int = 6):
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    px, py = max(min_pad, int(w * ratio)), max(min_pad, int(h * ratio))
    return (max(0, int(bbox[0] - px)), max(0, int(bbox[1] - py)), min(limit_w, int(bbox[2] + px)), min(limit_h, int(bbox[3] + py)))


def _norm_words(text: str) -> list[str]:
    return ["".join(c for c in w.lower() if c.isalnum()) for w in text.split() if any(c.isalnum() for c in w)]


# ------------------------------------------------------------------ reading a region as ONE bubble

SAME_LINE_SHARE = 0.5          # a reading covering this much of an existing line IS that line (same pixels read again)


def overlap_share(a, b) -> float:
    """Share (0..1) of the SMALLER of two boxes (4-point polygons) that the other one covers."""
    ax1, ay1, ax2, ay2 = bbox_of(a)
    bx1, by1, bx2, by2 = bbox_of(b)
    w, h = min(ax2, bx2) - max(ax1, bx1), min(ay2, by2) - max(ay1, by1)
    if w <= 0 or h <= 0:
        return 0.0
    smaller = min((ax2 - ax1) * (ay2 - ay1), (bx2 - bx1) * (by2 - by1))
    return (w * h) / smaller if smaller > 0 else 0.0


def read_region(image, bbox, ocr_region_fn, exclude=()) -> dict | None:
    """
    OCR a rectangle and treat everything found there as the lines of a single bubble.
    :param exclude: boxes of lines that belong to OTHER bubbles. The rectangle can graze the neighbour's text (a white
        area shared by two bubbles, page 12 "BUT THE"); a reading that sits on such a line is that line read a second
        time and is dropped, otherwise the same words end up in two bubbles and are translated and typeset twice.
    :return: None when nothing was read, else
             {"text", "box" (union of lines), "avg_score", "lines": [{"box", "text", "score"}], "items": [...]}
    """
    items = ocr_region_fn(image, bbox) or []
    if exclude:
        items = [it for it in items if not any(overlap_share(it["box"], e) >= SAME_LINE_SHARE for e in exclude)]
    if not items:
        return None
    for i, it in enumerate(items):
        it["id"] = f"rw_{i}"
    lines = build_text_lines(items, image_width=image.shape[1])
    if not lines:
        return None
    lines.sort(key=lambda l: (round(bbox_of(l["box"])[1] / 8), bbox_of(l["box"])[0]))   # top to bottom, left to right
    box = lines[0]["box"]
    union = bbox_of(box)
    for l in lines[1:]:
        union = union_bbox(union, bbox_of(l["box"]))
    return {
        "text": " ".join(l["text"] for l in lines),
        "box": rect_poly(union),
        "avg_score": sum(l["score"] for l in lines) / len(lines),
        "lines": [{"box": l["box"], "text": l["text"], "score": l["score"]} for l in lines],
        "items": items,
    }


def _more_complete(old_text: str, new_text: str) -> bool:
    """New reading is accepted only if it has MORE words and still contains most of the old ones."""
    old, new = _norm_words(old_text), _norm_words(new_text)
    if len(new) <= len(old) or not old:
        return len(new) > len(old)
    kept = sum(1 for w in old if any(fuzz.ratio(w, v) >= 80 for v in new))
    return kept / len(old) >= 0.6


# ------------------------------------------------------------------ pipeline step (result dict from process_image)

def _next_line_number(result: dict) -> int:
    nums = [int(l["line_id"].split("_")[-1]) for l in result["lines"] if l["line_id"].split("_")[-1].isdigit()]
    return max(nums, default=-1) + 1


def _bubble_target(result: dict, bubble: dict) -> dict:
    by_id = {l["line_id"]: l for l in result["lines"]}
    return {"bubble_id": bubble["bubble_id"], "bbox": bbox_of(bubble["box_coords"]),
            "boxes": [by_id[i]["box"] for i in bubble.get("line_ids", []) if i in by_id]}


MERGE_MAX_GAP_LINES = 3.5      # text blocks further apart than this many line heights are never merged

# Two lobes of one white area (connected balloons, two balloons whose outlines touch or overlap) are separate bubbles:
# the widest disc that gets from one text block to the other is narrower than NECK_RATIO x the disc that fits around
# the smaller block (utils/bubble_interior.neck_ratio). Measured 2026-11-20 on the 243 reviewed pages of all projects
# (stored lines regrouped): every merge the user kept had >= 0.85 (cut pieces of one balloon ~1.0), 13 of the 29 merges
# the user undid were < 0.8 (The Legendary Mechanic ch1 p1 connected balloons 0.23-0.34, Black Jack side-by-side
# balloons with touching outlines 0.49-0.76); between the first and last line of the 745 single reviewed bubbles only
# one pair is < 0.85 (two captions in one panel the user had merged by hand). None = rule off.
NECK_RATIO = 0.8


def _two_lobes(it, a, b, text_boxes) -> bool:
    if NECK_RATIO is None:
        return False
    ratio = neck_ratio(it, a, b, text_boxes)
    return ratio is not None and ratio < NECK_RATIO


def merge_split_bubbles(image, result: dict) -> int:
    """
    Merge bubbles whose texts lie in one and the same outlined white area. Returns how many bubbles disappeared.
    Distance limit (2026-11-05): besides the gap relative to the BLOCK size, the vertical gap must stay within
    MERGE_MAX_GAP_LINES line heights. A piece cut off by a missed line or two is 1-2 lines away; two text blocks in
    the two lobes of a connected balloon (Chapter_3/page_018: 7 line heights apart) or two labels in one frame
    (Chapter_4/page_005: 6) are separate bubbles - merged, their texts were typeset into the middle of the balloon.
    Of the 44 merges stored in the test project it undoes 2 (Chapter_4/page_005 at 6.0, Chapter_3/page_009 at 4.5).
    Closer lobes (2026-11-20): one white area, but a narrow waist between the two texts -> not merged (NECK_RATIO).
    """
    bubbles = result["bubbles"]
    n = len(bubbles)
    if n < 2:
        return 0
    boxes = [bbox_of(b["box_coords"]) for b in bubbles]
    by_line = {l["line_id"]: l for l in result["lines"]}
    line_boxes = [[bbox_of(by_line[i]["box"]) for i in b.get("line_ids", []) if i in by_line] for b in bubbles]
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(n):
        for j in range(i + 1, n):
            if bubbles[i].get("diagram_part") or bubbles[j].get("diagram_part"):
                continue                                          # split on purpose (split_at_operator_lines)
            if (bubbles[i].get("lobe_part") or bubbles[j].get("lobe_part")) \
                    and bubbles[i].get("split_from") == bubbles[j].get("split_from"):
                continue                                          # two lobes of one balloon (split_bubbles_by_interior)
            a, b = boxes[i], boxes[j]
            gap_x = max(0.0, max(a[0], b[0]) - min(a[2], b[2]))
            gap_y = max(0.0, max(a[1], b[1]) - min(a[3], b[3]))
            wa, wb, ha, hb = a[2] - a[0], b[2] - b[0], a[3] - a[1], b[3] - b[1]
            line_h = max(ha / max(1, bubbles[i].get("line_count") or 1), hb / max(1, bubbles[j].get("line_count") or 1))
            if gap_x > 0.5 * min(wa, wb) or gap_y > 2.5 * max(ha, hb) or gap_y > MERGE_MAX_GAP_LINES * line_h:
                continue                                          # too far apart to be pieces of one bubble
            if find(i) == find(j):
                continue
            u = union_bbox(a, b)
            it = find_interior(image, center(a), u)
            if it is not None and it.encloses(a) and it.encloses(b) \
                    and not _two_lobes(it, a, b, line_boxes[i] + line_boxes[j]):   # encloses: also a line touching the outline
                parent[find(j)] = find(i)

    groups: dict[int, list[int]] = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    if all(len(g) == 1 for g in groups.values()):
        return 0

    merged = []
    for members in groups.values():
        if len(members) == 1:
            merged.append(bubbles[members[0]])
            continue
        parts = [bubbles[i] for i in members]
        line_ids = [lid for p in parts for lid in p.get("line_ids", [])]
        lines = sorted((by_line[i] for i in line_ids if i in by_line), key=lambda l: (bbox_of(l["box"])[1], bbox_of(l["box"])[0]))
        total_lines = sum(p["line_count"] for p in parts)
        union = bbox_of(parts[0]["box_coords"])
        for p in parts[1:]:
            union = union_bbox(union, bbox_of(p["box_coords"]))
        merged.append({
            "bubble_id": parts[0]["bubble_id"],
            "text": " ".join(l["text"] for l in lines) if lines else " ".join(p["text"] for p in parts),
            "box_coords": rect_poly(union),
            "line_count": total_lines,
            "line_ids": [l["line_id"] for l in lines] or line_ids,
            "avg_score": sum(p["avg_score"] * p["line_count"] for p in parts) / max(1, total_lines),
            "merged_from": len(parts),
        })
    merged.sort(key=lambda b: center(bbox_of(b["box_coords"]))[1])
    for idx, b in enumerate(merged):                           # same numbering scheme as group_lines_into_bubbles
        b["bubble_id"] = f"bubble_{idx}"
    removed = n - len(merged)
    result["bubbles"] = merged
    return removed


def _bubble_from_lines(lines: list[dict], base_id: str) -> dict:
    lines = sorted(lines, key=lambda l: (bbox_of(l["box"])[1], bbox_of(l["box"])[0]))
    union = bbox_of(lines[0]["box"])
    for l in lines[1:]:
        union = union_bbox(union, bbox_of(l["box"]))
    return {"bubble_id": base_id, "text": " ".join(l["text"] for l in lines), "box_coords": rect_poly(union),
            "line_count": len(lines), "line_ids": [l["line_id"] for l in lines],
            "avg_score": sum(l["score"] for l in lines) / len(lines)}


def _renumber_by_position(result: dict) -> None:
    result["bubbles"].sort(key=lambda b: center(bbox_of(b["box_coords"]))[1])
    for idx, b in enumerate(result["bubbles"]):                # same numbering scheme as group_lines_into_bubbles
        b["bubble_id"] = f"bubble_{idx}"


# ------------------------------------------------------------------ a number glued to far-away text

_NUMERIC_LINE = re.compile(r"^[\W_]*\d[\d\W_]*$")
NUMBER_SPLIT_GAP = 1.5          # gap to every text line, in line heights, above which a number is not part of the bubble


def _box_gap(a, b) -> float:
    dx = max(0.0, max(a[0], b[0]) - min(a[2], b[2]))
    dy = max(0.0, max(a[1], b[1]) - min(a[3], b[3]))
    return math.hypot(dx, dy)


def split_distant_numbers(result: dict) -> int:
    """
    A digits-only line (page number, panel number, "183") that sits far from every text line of its bubble is a separate
    thing that the position-only grouping glued on. It becomes its own bubble (later skipped by the numeric filter).
    "far" = gap larger than NUMBER_SPLIT_GAP line heights; a number right above "DAYS LATER" stays where it is.
    Returns how many numbers were moved out.
    """
    by_line = {l["line_id"]: l for l in result["lines"]}
    out, extra = [], 0
    for b in result["bubbles"]:
        ids = [i for i in b.get("line_ids", []) if i in by_line]
        nums = [i for i in ids if _NUMERIC_LINE.match(by_line[i]["text"].strip())]
        texts = [i for i in ids if i not in nums]
        if len(ids) < 2 or not nums or not texts:
            out.append(b)
            continue
        heights = sorted(bbox_of(by_line[i]["box"])[3] - bbox_of(by_line[i]["box"])[1] for i in texts)
        med_h = heights[len(heights) // 2]
        far = []
        for i in nums:
            nb = bbox_of(by_line[i]["box"])
            ref_h = max(nb[3] - nb[1], med_h)
            if min(_box_gap(nb, bbox_of(by_line[t]["box"])) for t in texts) > NUMBER_SPLIT_GAP * ref_h:
                far.append(i)
        if not far:
            out.append(b)
            continue
        keep = [i for i in ids if i not in far]
        extra += len(far)
        nb0 = _bubble_from_lines([by_line[i] for i in keep], b["bubble_id"])
        nb0["split_from"] = b["bubble_id"]
        out.append(nb0)
        for i in far:
            nb1 = _bubble_from_lines([by_line[i]], b["bubble_id"])
            nb1["split_from"] = b["bubble_id"]
            out.append(nb1)
    if extra:
        result["bubbles"] = out
        _renumber_by_position(result)
    return extra


# ------------------------------------------------------------------ a diagram / a sum: "A + B + C = TOTAL"

_OPERATOR_CHARS = set("+=＋＝‖↓↑→←⇒⇓⇑⇐⬇⬆➡⬅")
# a vertical "=" (||) the OCR reads as letters - an operator only inside a diagram that already has a sure one
_WEAK_OPERATORS = {"||", "|", "II", "ll", "Il", "lI"}
SPLIT_OPERATORS = True


def _is_operator_line(text: str) -> bool:
    """Only +, =, ‖ or arrows. "II" / "||" alone are not enough: a misread "I" or a roman numeral look the same."""
    t = text.replace(" ", "")
    return bool(t) and all(c in _OPERATOR_CHARS for c in t)


def split_at_operator_lines(result: dict) -> int:
    """
    A line made only of +, =, ‖ or an arrow between other lines is not speech but a diagram or a sum (Black Jack
    Chapter_1/page_023: "FIRST VISIT CHARGE 250 POINTS + COMING AT NIGHT 480 POINTS + ... || TOTAL"). Read as one
    bubble, its translation was typeset as one block over the whole drawing. Every part between the signs becomes its
    own bubble, and every sign too (the symbols filter skips those - they stay on the page as drawn). In such a diagram
    a line read as "II" / "ll" is the vertical "=" (||): it is written as "||" and splits too.
    The user split this diagram the same way by hand on both Black Jack projects (only the signs were kept with an item).
    Returns how many extra bubbles appeared.
    """
    if not SPLIT_OPERATORS:
        return 0
    by_line = {l["line_id"]: l for l in result["lines"]}
    out, extra = [], 0
    for b in result["bubbles"]:
        ids = sorted((i for i in b.get("line_ids", []) if i in by_line),
                     key=lambda i: (bbox_of(by_line[i]["box"])[1], bbox_of(by_line[i]["box"])[0]))
        ops = {i for i in ids if _is_operator_line(by_line[i]["text"])}
        if len(ids) < 3 or not ops or len(ops) == len(ids):
            out.append(b)
            continue
        for i in ids:
            if i not in ops and by_line[i]["text"].replace(" ", "") in _WEAK_OPERATORS:
                by_line[i]["text"] = "||"                     # the symbols filter skips it, it stays drawn
                ops.add(i)
        blocks, current = [], []
        for i in ids:
            if i in ops:
                if current:
                    blocks.append(current)
                    current = []
                blocks.append([i])
            else:
                current.append(i)
        if current:
            blocks.append(current)
        extra += len(blocks) - 1
        for block in blocks:
            nb = _bubble_from_lines([by_line[i] for i in block], b["bubble_id"])
            nb["split_from"] = b["bubble_id"]
            nb["diagram_part"] = True                  # merge_split_bubbles must not glue the parts back together
            out.append(nb)
    if extra:
        result["bubbles"] = out
        _renumber_by_position(result)
    return extra


# Lines stacked this close (gap in line heights; boxes usually touch or overlap) are lines of ONE text block: two
# separate bubbles always have two outlines and their white margins between their texts. None = rule off.
TIGHT_GAP_LINES = 0.35


def _tight_pair(a, b) -> bool:
    """Box b right above / below box a with (almost) no gap, overlapping it horizontally by half the narrower one."""
    lh = min(a[3] - a[1], b[3] - b[1])
    gap = max(b[1] - a[3], a[1] - b[3])                        # negative = the boxes overlap vertically
    if TIGHT_GAP_LINES is None or gap > TIGHT_GAP_LINES * lh or gap < -0.5 * lh:   # < -0.5: same row, not stacked
        return False
    return min(a[2], b[2]) - max(a[0], b[0]) >= 0.5 * min(a[2] - a[0], b[2] - b[0])


def _with_tight_lines(inside: list, remaining: list, box_of) -> list:
    """inside + every remaining line chained to it by _tight_pair (the line under a wall line, the one under that...)."""
    inside = list(inside)
    grew = True
    while grew:
        grew = False
        for i in remaining:
            if i not in inside and any(_tight_pair(box_of(i), box_of(j)) for j in inside):
                inside.append(i)
                grew = True
    return inside


LOBE_GAP_LINES = 0.5            # a lobe boundary is looked for only where the next line starts this many line heights lower


def _union_of(ids, box_of):
    u = box_of(ids[0])
    for i in ids[1:]:
        u = union_bbox(u, box_of(i))
    return u


def _split_lobes(image, ids: list, box_of) -> list[list]:
    """
    Lines of one interior -> one list per lobe, top to bottom. The two lobes of a connected balloon are ONE white area,
    so the interior test above keeps their texts together (BJ ofcl Chapter_1/page_054 "...MAKIN' MONEY." / "Y'KNOW?").
    Candidate cuts: the next line starts LOBE_GAP_LINES line heights or more below the lines above it (the lines of one
    text are set close); a cut is made where the interior narrows between the two blocks (NECK_RATIO).
    """
    if NECK_RATIO is None or len(ids) < 2:
        return [ids]
    rows = sorted(ids, key=lambda i: (box_of(i)[1], box_of(i)[0]))
    blocks = [[rows[0]]]
    for i in rows[1:]:
        b = box_of(i)
        last = max((box_of(j) for j in blocks[-1]), key=lambda x: x[3])     # the lowest line above
        line_h = min(b[3] - b[1], last[3] - last[1])
        if b[1] - last[3] >= LOBE_GAP_LINES * line_h:
            blocks.append([i])
        else:
            blocks[-1].append(i)
    if len(blocks) == 1:
        return [ids]
    lobes = [list(blocks[0])]
    for prev, nxt in zip(blocks, blocks[1:]):
        a, b = _union_of(prev, box_of), _union_of(nxt, box_of)
        it = find_interior(image, center(a), union_bbox(a, b))
        if it is not None and it.encloses(a) and it.encloses(b) \
                and _two_lobes(it, a, b, [box_of(i) for i in prev + nxt]):
            lobes.append(list(nxt))
        else:
            lobes[-1].extend(nxt)
    return lobes


def split_bubbles_by_interior(image, result: dict) -> int:
    """
    The OCR groups text LINES into bubbles by their positions only, so lines that are close but belong to different
    outlined bubbles (two bubbles in one column, a bubble above a caption in the next panel) end up together.
    A line whose interior (flood fill) does not contain the bubble's other lines starts a new bubble. If no interior can
    be found for a line (text over artwork, open outline) nothing is split - no evidence, no change.

    Lines stacked tightly on a line that stays (_tight_pair) stay too (2026-11-10). Large lettering touches the outline
    on BOTH sides (Black Jack: "ACCIDENTS", "USHIDA!"); its letters then wall the interior off, and the line plus
    everything under it used to become a separate bubble - 6 of 7 bubbles on Chapter_1/page_024 were cut in two.
    Lines in one interior are further split into its lobes (_split_lobes, 2026-11-20); such parts get "lobe_part" so
    merge_split_bubbles does not put them back together.
    Returns how many extra bubbles appeared.
    """
    by_line = {l["line_id"]: l for l in result["lines"]}
    box_of = lambda i: bbox_of(by_line[i]["box"])   # noqa: E731
    out, extra = [], 0
    for b in result["bubbles"]:
        ids = [i for i in b.get("line_ids", []) if i in by_line]
        if len(ids) < 2:
            out.append(b)
            continue
        remaining = sorted(ids, key=lambda i: (box_of(i)[1], box_of(i)[0]))
        groups = []
        while remaining:
            first_box = box_of(remaining[0])
            it = find_interior(image, center(first_box), first_box)
            if it is None:
                groups.append(remaining)                       # cannot tell: keep the rest together
                break
            inside = [i for i in remaining if it.encloses(box_of(i))] or [remaining[0]]
            inside = _with_tight_lines(inside, remaining, box_of)
            groups.append(inside)
            remaining = [i for i in remaining if i not in inside]
        parts = []                                             # (line ids, is a lobe of a bigger white area)
        for g in groups:
            lobes = _split_lobes(image, g, box_of)
            parts.extend((lobe, len(lobes) > 1) for lobe in lobes)
        if len(parts) == 1:
            out.append(b)
            continue
        extra += len(parts) - 1
        for g, is_lobe in parts:
            nb = _bubble_from_lines([by_line[i] for i in g], b["bubble_id"])
            nb["split_from"] = b["bubble_id"]
            if is_lobe:
                nb["lobe_part"] = True
            out.append(nb)
    if extra:
        result["bubbles"] = out
        _renumber_by_position(result)
    return extra


def find_orphan_bubbles(image, result: dict, ocr_region_fn, max_candidates: int = 8) -> int:
    """
    EXPERIMENTAL (setting ocr_scan_missed_bubbles, off by default): look for white, compact, enclosed areas (bubbles /
    caption boxes) that contain letter-sized dark components NO detected text accounts for and no existing bubble sits in,
    OCR just that spot and add what is read as a new bubble - for simple bubbles the page pass did not find at all.
    Candidates are limited and only plausible English text with good confidence is accepted.
    """
    import cv2
    import numpy as np
    from utils.text_utils import _is_plausible_text

    ih, iw = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    covered = np.zeros((ih, iw), np.uint8)
    for l in result["lines"]:
        cv2.fillPoly(covered, [np.array(l["box"], np.int32).reshape(-1, 1, 2)], 255)
    covered = cv2.dilate(covered, np.ones((9, 9), np.uint8), iterations=1)
    centers = [center(bbox_of(b["box_coords"])) for b in result["bubbles"]]

    white = (gray >= 215).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(white, connectivity=4)
    page_area = ih * iw
    candidates = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 1500 or area > 0.12 * page_area or x <= 1 or y <= 1 or x + w >= iw - 1 or y + h >= ih - 1:
            continue
        comp = (labels[y:y + h, x:x + w] == i).astype(np.uint8)
        contours, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        big = max(contours, key=cv2.contourArea)
        hull_area = cv2.contourArea(cv2.convexHull(big))
        if hull_area <= 0 or cv2.contourArea(big) / hull_area < 0.9:
            continue
        hull = np.zeros((h, w), np.uint8)
        cv2.drawContours(hull, [big], -1, 255, -1)
        if any(hull[int(cy) - y, int(cx) - x] > 0 for cx, cy in centers if 0 <= cx - x < w and 0 <= cy - y < h):
            continue                                            # an existing bubble lives here (refine_missed_text handles it)
        ink = ((gray[y:y + h, x:x + w] < 150) & (hull > 0) & (cv2.erode(hull, np.ones((7, 7), np.uint8)) > 0)
               & (covered[y:y + h, x:x + w] == 0)).astype(np.uint8)
        k, _, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
        glyphs = [st[j] for j in range(1, k) if 6 <= st[j][3] <= 0.35 * h and st[j][2] <= 0.6 * w and st[j][4] >= 8]
        if len(glyphs) < 3:
            continue
        gx1 = min(g[0] for g in glyphs); gy1 = min(g[1] for g in glyphs)
        gx2 = max(g[0] + g[2] for g in glyphs); gy2 = max(g[1] + g[3] for g in glyphs)
        candidates.append((len(glyphs), (x + gx1 - 10, y + gy1 - 10, x + gx2 + 10, y + gy2 + 10)))
    added = 0
    for _, region in sorted(candidates, reverse=True)[:max_candidates]:
        reading = read_region(image, region, ocr_region_fn, exclude=[l["box"] for l in result["lines"]])
        if reading is None or reading["avg_score"] < 0.85 or not _is_plausible_text(reading["text"]):
            continue
        base = _next_line_number(result)
        lines = []
        for k_, l in enumerate(reading["lines"]):
            lines.append({"line_id": f"line_{base + k_}", "word_ids": [], "text": l["text"], "score": l["score"],
                          "box": l["box"], "stream_id": None})
        result["lines"].extend(lines)
        result["items"].extend(reading["items"])
        nb = _bubble_from_lines(lines, "bubble_new")
        nb["found_by_scan"] = True
        result["bubbles"].append(nb)
        added += 1
    if added:
        _renumber_by_position(result)
    return added


def refine_missed_text(image, result: dict, ocr_region_fn) -> int:
    """Re-OCR bubbles with text pixels no OCR box explains. Returns how many bubbles got a fuller reading."""
    refined = 0
    ih, iw = image.shape[:2]
    for bubble in result["bubbles"]:
        target = _bubble_target(result, bubble)
        it, info, _ = analyze_bubble(image, target)
        bubble["missed_text"] = bool(info["missed_text"])
        if it is None or not info["missed_text"] or it.brightness < MIN_WHITE_BRIGHTNESS:
            continue
        # Connected bubbles share one interior: the "missed" ink is the NEIGHBOUR's text, and reading the whole interior
        # gave both bubbles the same mixed text of the two (Chapter_1/page_035). Lines of another bubble in here: skip.
        own = set(bubble.get("line_ids", []))
        if any(it.encloses(bbox_of(l["box"])) for l in result["lines"] if l["line_id"] not in own):
            continue
        region = expand(it.bbox, 0.02, iw, ih)
        others = [l["box"] for l in result["lines"] if l["line_id"] not in own]
        reading = read_region(image, region, ocr_region_fn, exclude=others)
        if reading is None or not _more_complete(bubble["text"], reading["text"]):
            continue

        base = _next_line_number(result)
        old_ids = set(bubble.get("line_ids", []))
        old_word_ids = {w for l in result["lines"] if l["line_id"] in old_ids for w in l.get("word_ids", [])}
        new_lines, new_ids = [], []
        for k, l in enumerate(reading["lines"]):
            lid = f"line_{base + k}"
            new_ids.append(lid)
            new_lines.append({"line_id": lid, "word_ids": [], "text": l["text"], "score": l["score"], "box": l["box"], "stream_id": None})
        result["lines"] = [l for l in result["lines"] if l["line_id"] not in old_ids] + new_lines
        result["items"] = [i for i in result["items"] if i.get("id") not in old_word_ids] + reading["items"]
        bubble.update(text=reading["text"], box_coords=reading["box"], line_count=len(new_lines), line_ids=new_ids,
                      avg_score=reading["avg_score"], refined=True)
        # re-analyse with the new boxes: the leftover should be gone now
        _, info2, _ = analyze_bubble(image, _bubble_target(result, bubble))
        bubble["missed_text"] = bool(info2["missed_text"])
        refined += 1
    return refined


def refine_bubbles(image, result: dict, ocr_region_fn, merge: bool = True, reread: bool = True, split: bool = True,
                   scan: bool = False) -> dict:
    stats = {"numbers": 0, "operators": 0, "split": 0, "merged": 0, "refined": 0, "found": 0}
    stats["numbers"] = split_distant_numbers(result)
    stats["operators"] = split_at_operator_lines(result)
    if split:
        stats["split"] = split_bubbles_by_interior(image, result)
    if merge:
        stats["merged"] = merge_split_bubbles(image, result)
    if scan:
        stats["found"] = find_orphan_bubbles(image, result, ocr_region_fn)
    if reread:
        stats["refined"] = refine_missed_text(image, result, ocr_region_fn)
    return stats
