
# backend/services/page_trim.py

"""
Cutting off the top or the bottom of a page ("Crop page" in the editor, since 2026-11-28)
_________________________________________________________________________________________

Why: scanlation chapters often start or end with the group's own notice ("WARNING! ... read on our website",
credits, a recruitment banner) glued to the first or last webtoon strip. That part is not the comic: it should not be
translated, cleaned or exported - but it sits in the same image file as the story.

How - nothing is cut in a file; the page JSON gets

    "trim": {"top": y, "bottom": y}      (original image pixels; either may be missing = nothing cut on that side)

and the rows kept are top <= y < bottom. Every coordinate in the JSON (bubbles, lines, cleanups, lettering) stays as
it is, so the cut can be moved or taken back at any time and nothing else in the app has to know about it:

  - bubbles whose middle lies in a cut-off part are SKIPPED with skip_reason "trimmed" (apply_trim): not translated,
    not lettered, not counted as work left on the page; taking the cut back un-skips exactly those. A bubble skipped
    for another reason (by hand, a page number, the ignore list) keeps its own reason and is left alone;
  - Re-OCR keeps the cut and skips the bubbles in it again (routers/pages._run_page_pipeline);
  - export (services/render_service.page_exports) and the "download" of GET /pages/{id}/render crop the image;
    the editor keeps showing the whole page with the cut-off part shaded (js/editor-trim.js), so its overlays stay
    in image coordinates.

snap_cut(): a click on a zoomed-out webtoon strip is a few pixels off; when the clicked row is not a plain row but a
plain band (the gutter between the notice and the first panel) is close, the cut moves into that band. The editor asks
for the snapped row first (GET /pages/{id}/trim/snap) and shows THAT line before anything is cut, then sends the row it
showed with snap off - what the user sees is what is cut.

28.11.2026 (user: "the yellow line is higher than where I clicked"): the reach was ~6% of the page width in IMAGE pixels
(48 px on an 800 px strip = 68 px on screen at 141%), a black gutter followed by a white one counted as ONE band (its
middle lay in the black part, far above the click), and the menu shaded the clicked row, not the snapped one. Now the
editor passes the reach (~16 screen px in image pixels: a zoomed-in click is precise, a zoomed-out one is not), a band
is one colour, a band longer than the reach is cut at its edge next to the click, and the preview shows the real row.
"""

import numpy as np

MIN_KEPT_PX = 32                 # a cut must leave at least this many rows of the page
SNAP_FLAT_STD = 6.0              # a row is "plain" when its pixels vary less than this (grey levels, JPEG noise allowed)
SNAP_SAME_COLOUR = 8.0           # neighbouring plain rows further apart than this (mean grey) are different bands
MAX_SNAP_REACH = 120             # image pixels - a reach sent by a client is clamped to 1..this


def trim_of(data: dict) -> dict | None:
    """The page's cut as {"top"?: int, "bottom"?: int}, or None when nothing is cut."""
    trim = data.get("trim") if isinstance(data, dict) else None
    if not isinstance(trim, dict):
        return None
    out = {k: int(trim[k]) for k in ("top", "bottom") if isinstance(trim.get(k), (int, float))}
    return out or None


def kept_rows(trim: dict | None, height: int) -> tuple[int, int]:
    """(first row, end row) of the page kept by `trim` for an image `height` rows high (the whole page without a cut)."""
    top = max(0, min(int((trim or {}).get("top", 0)), height))
    bottom = max(0, min(int((trim or {}).get("bottom", height)), height))
    if bottom - top < 1:                     # a stale cut on a different image: never return an empty picture
        return 0, height
    return top, bottom


def crop_image(image, trim: dict | None):
    """The image (numpy array, rows first) without the cut-off rows; the image itself when nothing is cut."""
    if not trim:
        return image
    top, bottom = kept_rows(trim, image.shape[0])
    return image[top:bottom]


def _middle_y(box) -> float | None:
    try:
        ys = [float(p[1]) for p in box]
        return (min(ys) + max(ys)) / 2
    except (TypeError, ValueError, IndexError):
        return None


def is_cut_off(box, trim: dict | None) -> bool:
    """The middle of `box` (a polygon [[x, y], ...]) lies in a cut-off part of the page."""
    if not trim:
        return False
    y = _middle_y(box)
    if y is None:
        return False
    return ("top" in trim and y < trim["top"]) or ("bottom" in trim and y >= trim["bottom"])


def apply_trim(bubbles: list[dict], trim: dict | None, box_of=None) -> dict:
    """
    Skip ("trimmed") the bubbles in the cut-off part and un-skip the "trimmed" ones that are back in the page.
    Bubbles skipped for any other reason are left alone. box_of(bubble) -> polygon in original image pixels (default:
    the JSON's "box"; a fresh OCR result has "box_coords" in the OCR's scale). Mutates the bubbles; returns
    {"cut": [ids], "back": [ids]}.
    """
    cut, back = [], []
    for b in bubbles:
        box = box_of(b) if box_of else (b.get("box") or b.get("box_coords"))
        off = is_cut_off(box, trim)
        if off and not b.get("skip"):
            b["skip"], b["skip_reason"] = True, "trimmed"
            cut.append(b["bubble_id"])
        elif not off and b.get("skip_reason") == "trimmed":
            b.pop("skip", None)
            b.pop("skip_reason", None)
            back.append(b["bubble_id"])
    return {"cut": cut, "back": back}


def set_cut(data: dict, side: str, y: float | None, height: int) -> dict | None:
    """
    Cut everything "above" y (trim.top = y) or "below" y (trim.bottom = y); y None = take that side's cut back.
    Raises ValueError when the cut would leave less than MIN_KEPT_PX rows. Returns the new trim (None = nothing cut)
    and writes it into `data` (or removes the key).
    """
    if side not in ("above", "below"):
        raise ValueError("side must be 'above' or 'below'")
    trim = dict(trim_of(data) or {})
    key = "top" if side == "above" else "bottom"
    if y is None:
        trim.pop(key, None)
    else:
        y = int(round(max(0.0, min(float(y), float(height)))))
        trim[key] = y
        top, bottom = trim.get("top", 0), trim.get("bottom", height)
        if bottom - top < MIN_KEPT_PX:
            raise ValueError("That cut would leave nothing of the page - to drop a whole page, use Delete page "
                             "(More) instead.")
    if key == "top" and trim.get("top") == 0:
        trim.pop("top")                     # a cut at the very edge cuts nothing
    if key == "bottom" and trim.get("bottom") == height:
        trim.pop("bottom")
    if trim:
        data["trim"] = trim
    else:
        data.pop("trim", None)
    return trim or None


def snap_cut(gray, y: float, radius: int | None = None) -> int:
    """
    The row to cut at, near the clicked row `y` of the greyscale page `gray` (2-D array):
      - the clicked row is plain (one colour across the page) -> it stays;
      - else the nearest plain row within `radius` (the editor sends ~16 screen pixels in image pixels; default ~6% of
        the page width, 24-80 px) -> the middle of its band (plain rows of ONE colour) when that is within `radius`
        of the click, else the band's row next to the click;
      - no plain row near -> the clicked row (the click was meant).
    """
    h, w = gray.shape[:2]
    y = int(round(max(0, min(float(y), h - 1))))
    if radius is None:
        radius = int(max(24, min(80, round(0.06 * w))))
    radius = int(max(1, min(MAX_SNAP_REACH, radius)))
    # plain rows in a wider span than the snap reach: a band crossing the reach is measured whole
    lo, hi = max(0, y - 4 * radius), min(h, y + 4 * radius + 1)
    rows = gray[lo:hi].astype(np.float32)
    if rows.ndim == 3:                      # a colour array slipped in: judge the rows on all channels
        rows = rows.reshape(rows.shape[0], -1)
    flat = rows.std(axis=1) <= SNAP_FLAT_STD
    mean = rows.mean(axis=1)
    at = y - lo
    if flat[at]:
        return y
    near = np.flatnonzero(flat[max(0, at - radius):at + radius + 1]) + max(0, at - radius)
    if near.size == 0:
        return y
    f = int(near[np.argmin(np.abs(near - at))])

    def same_band(i: int, j: int) -> bool:
        return bool(flat[j]) and abs(float(mean[j]) - float(mean[i])) <= SNAP_SAME_COLOUR

    a = f                                   # the plain band around f: a black gutter + a white one = two bands
    while a - 1 >= 0 and same_band(a, a - 1):
        a -= 1
    b = f
    while b + 1 < flat.size and same_band(b, b + 1):
        b += 1
    middle = (a + b) // 2
    return int(lo + (middle if abs(middle - at) <= radius else f))
