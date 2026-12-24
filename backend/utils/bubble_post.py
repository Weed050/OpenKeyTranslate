
# backend/utils/bubble_post.py

"""
Post-OCR handling of bubbles that happens AFTER grouping and BEFORE translation / inpainting:

  1. text cleanup (utils/ocr_textfix.py): joins "SQUAD- RON", fixes LNIT -> UNIT. The raw OCR string is kept in
     bubble["text_raw"] (only when it differs) so nothing is ever lost and the editor can show both.
  2. skip flags: bubbles with no letters ("11", "9:55", "?!", "...") get bubble["skip"] = True +
     bubble["skip_reason"]. They stay in the editor list, are NOT sent to the LLM and their text lines are NOT
     inpainted (the original pixels stay on the page). Bubbles the ignore list skipped (skip_reason "ignored",
     utils/ignore_filter.py) keep that reason and their lines ARE inpainted - watermarks are erased, as before.
  3. carry_over(): used by Re-OCR to keep translations / manual edits of bubbles whose text did not change.

Both options are read LIVE from settings (ocr_textfix, ocr_skip_numeric, ocr_skip_symbols).
"""

import re

from core.config import get_setting
from utils.ocr_textfix import fix_ocr_text, skip_reason


def apply_bubble_postprocess(ocr_result: dict, protected=()) -> list[dict]:
    """
    Mutates ocr_result["bubbles"] (text / text_raw / skip / skip_reason) and returns the list of text LINES that
    should be inpainted (all lines except those of skipped bubbles). Also stored in ocr_result["inpaint_lines"].
    """
    textfix = get_setting("ocr_textfix", True)
    skip_numeric = get_setting("ocr_skip_numeric", True)
    skip_symbols = get_setting("ocr_skip_symbols", True)

    skipped_line_ids: set[str] = set()
    for b in ocr_result["bubbles"]:
        if textfix:
            fixed = fix_ocr_text(b["text"], protected)
            if fixed != b["text"]:
                b["text_raw"] = b["text"]
                b["text"] = fixed

        if b.get("skip_reason") == "ignored":
            continue                        # ignore list: skipped, but erased like a watermark
        reason = skip_reason(b["text"], skip_symbols=skip_symbols)
        if reason == "number" and not skip_numeric:
            reason = None
        if reason:
            b["skip"] = True
            b["skip_reason"] = reason
            skipped_line_ids.update(b.get("line_ids", []))

    inpaint_lines = [l for l in ocr_result["lines"] if l["line_id"] not in skipped_line_ids]
    ocr_result["inpaint_lines"] = inpaint_lines
    return inpaint_lines


def _key(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", "", (text or "").lower()).split())


def carry_over(old_bubbles: list[dict], new_bubbles: list[dict]) -> set[str]:
    """
    Re-OCR: copy translation / ai_translation / the review stamp (confirmed_*) / manual skip / "Erase: off" / edited source text from OLD bubbles to NEW bubbles
    whose text is the same (case-, punctuation- and whitespace-insensitive; matched against old text AND text_raw).
    Each old bubble is used at most once. Returns the new bubble_ids that need no (re)translation.
    Ignore-list bubbles (skip_reason "ignored", since 2026-11-28): the user's "Erase: off" on one is kept for the same
    text; one the user un-skipped and translated stays un-skipped (it is in the pool by its translation).
    """
    pool = [o for o in old_bubbles if (o.get("translation") or "").strip() or o.get("skip_reason") == "manual"]
    carried: set[str] = set()
    for nb in new_bubbles:
        keys = {_key(nb["text"]), _key(nb.get("text_raw", ""))} - {""}
        for i, ob in enumerate(pool):
            if keys & {_key(ob.get("text", "")), _key(ob.get("text_raw", ""))}:
                if ob.get("text_raw"):                      # user had corrected the source text: keep their version
                    nb["text_raw"], nb["text"] = ob["text_raw"], ob["text"]
                if ob.get("skip_reason") == "manual":
                    nb["skip"], nb["skip_reason"] = True, "manual"
                elif nb.get("skip_reason") == "ignored" and not ob.get("skip"):
                    nb.pop("skip", None)                    # the user chose to translate this ignore-list text
                    nb.pop("skip_reason", None)
                if (ob.get("translation") or "").strip():
                    nb["translation"] = ob["translation"]
                    nb["ai_translation"] = ob.get("ai_translation", ob["translation"])
                    if ob.get("confirmed_at") and ob.get("confirmed_translation") == ob["translation"]:
                        # the "reviewed" stamp (editor marker "accepted", evaluation) belongs to this text: keep it
                        nb["confirmed_translation"], nb["confirmed_at"] = ob["confirmed_translation"], ob["confirmed_at"]
                        if ob.get("confirmed_via"):
                            nb["confirmed_via"] = ob["confirmed_via"]   # "page" = accepted with the whole page
                if ob.get("layout"):
                    nb["layout"] = ob["layout"]             # Lettering placement of the same text stays
                if ob.get("no_auto_erase"):
                    nb["no_auto_erase"] = True              # "Erase: off" - the user cleans this spot by hand
                if ob.get("own_text"):                      # turned into the user's own text (pages.patch_bubble)
                    nb["own_text"], nb["own_kind"] = True, ob.get("own_kind", "note")
                if ob.get("bulk_edits") and nb.get("translation") == ob.get("translation"):
                    nb["bulk_edits"] = ob["bulk_edits"]     # find & replace history of this text (translation_replace)
                carried.add(nb["bubble_id"])
                pool.pop(i)
                break
    # "Erase: off" on an ignore-list bubble (not translated, so not in the pool above)
    kept_letters = [o for o in old_bubbles if o.get("skip_reason") == "ignored" and o.get("no_auto_erase")]
    for nb in new_bubbles:
        if nb.get("skip_reason") != "ignored" or not kept_letters:
            continue
        keys = {_key(nb["text"]), _key(nb.get("text_raw", ""))} - {""}
        for i, ob in enumerate(kept_letters):
            if keys & {_key(ob.get("text", "")), _key(ob.get("text_raw", ""))}:
                nb["no_auto_erase"] = True
                kept_letters.pop(i)
                break
    return carried


def keep_typed_bubbles(old_bubbles: list[dict], new_bubbles: list[dict]) -> set[str]:
    """
    Re-OCR: bubbles the user TYPED in (manual_text - "Add bubble" with the English text typed because the OCR could not
    read it, or an own text / translator's note, own_text) have no OCR lines, so the new reading never finds them and
    they were lost. They are put back as they were (translation, layout, review stamp), at their height in the list;
    an id already used by the new reading gets the next free number. Returns the ids put back (nothing to translate).
    Since 2026-11-22.
    """
    import copy
    taken = {b["bubble_id"] for b in new_bubbles}
    numbers = [int(m.group(1)) for i in taken for m in [re.fullmatch(r"bubble_(\d+)", i)] if m]
    nxt = max(numbers, default=-1) + 1
    kept: set[str] = set()
    for ob in old_bubbles:
        if not ob.get("manual_text"):
            continue
        nb = copy.deepcopy(ob)
        if nb["bubble_id"] in taken:
            while f"bubble_{nxt}" in taken:
                nxt += 1
            nb["bubble_id"] = f"bubble_{nxt}"
        taken.add(nb["bubble_id"])
        cy = _center_y(nb)
        index = next((i for i, b in enumerate(new_bubbles) if cy is not None and (_center_y(b) or 0) > cy), len(new_bubbles))
        new_bubbles.insert(index, nb)
        kept.add(nb["bubble_id"])
    return kept


def _center_y(b: dict) -> float | None:
    box = b.get("box") or b.get("box_coords")
    try:
        ys = [float(p[1]) for p in box]
        return (min(ys) + max(ys)) / 2
    except (TypeError, ValueError, IndexError):
        return None
