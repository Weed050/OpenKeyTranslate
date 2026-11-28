
# backend/services/inpaint_service.py

"""
Building the clean (text-erased) page image - one place for the first processing pass AND every later rebuild.

What is erased (utils/inpainting.build_erase_mask):
  - the text-line boxes of all bubbles that are not skipped, + of the bubbles the ignore list skipped (skip_reason
    "ignored": watermarks / scanlation notes, since 2026-11-28 listed as bubbles - "Erase: off" keeps them), + lines no
    bubble owns (watermarks the ignore list dropped on pages read before 2026-11-28)
  - inside verified white bubbles also dark pixels no OCR box explained (setting inpaint_use_interior)

The JSON keeps the text LINES with the bubble that owns each one (page_export.save_ocr_json), so the clean image can be
rebuilt at any time from the ORIGINAL file without OCR:
  - delete a false-positive bubble  -> its lines are no longer erased (real artwork comes back exactly)
  - skip / un-skip a bubble          -> the original pixels return / the text is erased
  - "Erase: off" on a bubble         -> its original pixels return although it IS translated and lettered
                                        (bubble "no_auto_erase": true, since 2026-11-11): the automatic erase did a
                                        bad job and the user cleans that spot by hand with the clean tools.
Pages processed before line data existed have no "lines" in their JSON -> reinpaint_from_json() returns False.
"""

from core.config import get_setting
from utils.image_io import load_image_bgr, write_image
from utils.inpainting import build_erase_mask, inpaint


def _bbox(box):
    xs, ys = [p[0] for p in box], [p[1] for p in box]
    return min(xs), min(ys), max(xs), max(ys)


def _erased(bubble: dict) -> bool:
    """The automatic pass erases this bubble's text: not skipped and not switched to "Erase: off" by the user."""
    return not bubble.get("skip") and not bubble.get("no_auto_erase")


def _erases_lines(bubble: dict) -> bool:
    """
    This bubble's text LINES are erased: every _erased bubble, and an ignore-list bubble (skip_reason "ignored" - a
    watermark: skipped for the translation, erased as before 2026-11-28 when it was dropped and its lines had no owner)
    unless the user switched it to "Erase: off". It is not analysed as a bubble (no interior pass) - as before.
    """
    if bubble.get("no_auto_erase"):
        return False
    return not bubble.get("skip") or bubble.get("skip_reason") == "ignored"


def targets_from_result(ocr_result: dict, to_original_coords):
    """(boxes to erase, bubbles to analyse) from a fresh process_image() result; converted to original coordinates."""
    by_id = {l["line_id"]: l for l in ocr_result["lines"]}
    kept = {i for b in ocr_result["bubbles"] if b.get("no_auto_erase")
            for i in b.get("line_ids", [])}              # "Erase: off" carried over by a Re-OCR (bubble_post.carry_over)
    boxes = [to_original_coords(l["box"]) for l in ocr_result.get("inpaint_lines", ocr_result["lines"])
             if l.get("line_id") not in kept]
    bubbles = []
    for b in ocr_result["bubbles"]:
        if not _erased(b):
            continue
        # a typed bubble put back by Re-OCR (bubble_post.keep_typed_bubbles) is in JSON form: "box", original coordinates
        box = to_original_coords(b["box_coords"]) if "box_coords" in b else b["box"]
        bubbles.append({
            "bubble_id": b["bubble_id"], "bbox": _bbox(box),
            "boxes": [to_original_coords(by_id[i]["box"]) for i in b.get("line_ids", []) if i in by_id],
        })
    return boxes, bubbles


def targets_from_json(ocr_data: dict):
    """(boxes, bubbles) from a saved page JSON, or None when it has no line data (old page)."""
    lines = ocr_data.get("lines")
    if lines is None:
        return None
    alive = {b["bubble_id"]: b for b in ocr_data.get("bubbles", [])}
    boxes, owned = [], {}
    for line in lines:
        owner = line.get("bubble_id")
        if owner is None or (owner in alive and _erases_lines(alive[owner])):
            boxes.append(line["box"])            # unowned lines (watermarks dropped before 2026-11-28) are always erased
            if owner is not None and _erased(alive[owner]):
                owned.setdefault(owner, []).append(line["box"])
    bubbles = [{"bubble_id": bid, "bbox": _bbox(b["box"]), "boxes": owned.get(bid, [])}
               for bid, b in alive.items() if _erased(b)]
    return boxes, bubbles


def apply_info(bubble_dicts: list[dict], info: dict, key: str = "bubble_id") -> None:
    """Copy interior_box / missed_text from build_erase_mask's info into bubble dicts (result or JSON)."""
    for b in bubble_dicts:
        got = info.get(b[key])
        if got is not None:
            b["interior_box"] = got["interior_box"]
            b["missed_text"] = bool(got["missed_text"])


def reinpaint_from_json(paths: dict, ocr_data: dict) -> bool:
    """
    Rebuild paths["image"] from the raw file + saved lines + the user's manual cleanup areas (ocr_data["cleanups"]).
    False when the JSON has no line data.
    Also refreshes interior_box / missed_text of the bubbles in `ocr_data` (the caller writes the JSON afterwards).
    """
    targets = targets_from_json(ocr_data)
    if targets is None:
        return False
    boxes, bubbles = targets
    image = load_image_bgr(paths["raw"])
    mask, info, flats = build_erase_mask(image, boxes, bubbles, use_interior=get_setting("inpaint_use_interior", True),
                                         cleanups=ocr_data.get("cleanups"))
    apply_info(ocr_data.get("bubbles", []), info)
    write_image(paths["image"], inpaint(image, mask, flats))
    return True
