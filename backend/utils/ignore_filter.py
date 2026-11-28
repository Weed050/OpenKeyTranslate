
# backend/utils/ignore_filter.py

"""
Ignore-list for OCR bubbles that are not worth translating
___________________________________________________________

Scanlation pages carry text that is not story dialogue: the group's
watermark ("SOMETHINGSCANS.COM"), promo lines ("READ AT ... FOR THE FASTEST
RELEASES"), Discord links. Left alone, each one costs a translation slot,
shows up as a bubble in the editor and pollutes the translation logs the
thesis statistics are computed from.

A bubble is set aside when its text matches ANY pattern in
core.config.OCR_IGNORE_PATTERNS (settings.json -> "ocr_ignore_patterns",
editable on the Settings page). Patterns are regular expressions matched
case-insensitively with re.search, i.e. "contains" - anchor with ^...$ to
require a whole-text match (for example r"^\\W*\\d+\\W*$" drops number-only
bubbles such as page numbers).

Since 2026-11-28 such a bubble is NOT thrown away any more but comes back as a
SKIPPED bubble (skip_reason "ignored", split_ignored_bubbles): never translated,
never logged, but listed in the editor. Before, it vanished while its lines were
still erased - a scanlation notice at the top of a chapter came out smeared and
the user had no bubble to see why or to undo it. Its lines are still erased like a
watermark (services/inpaint_service._erases_lines); "Erase: off" on the bubble
puts the original pixels back, "Unskip" translates it after all.

It is set aside right after bubble grouping (next to merge_boxes.filter_noise_bubbles)
and put back after the bubble fixes of services/bubble_refine.py, so the grouping
of every other bubble is exactly what it was when the bubble was dropped.

Caveat of "contains" matching: if OCR ever glued a watermark line onto a real
dialogue bubble, the whole bubble would be dropped. In practice watermarks
sit away from speech bubbles and are grouped on their own.
"""

import re

from core.config import get_setting


def compile_patterns(patterns) -> list[re.Pattern]:
    """Compile pattern strings case-insensitively; invalid ones are skipped with a log line, never fatal."""
    compiled = []
    for pattern in patterns or []:
        try:
            compiled.append(re.compile(pattern, re.IGNORECASE))
        except re.error as e:
            print(f"[IGNORE FILTER] skipping invalid pattern {pattern!r}: {e}")
    return compiled


_cache: dict = {"patterns": None, "compiled": []}


def current_patterns() -> list[re.Pattern]:
    """Compiled LIVE patterns from settings (recompiled only when the list changed) - no restart needed."""
    patterns = tuple(get_setting("ocr_ignore_patterns", []) or [])
    if _cache["patterns"] != patterns:
        _cache["patterns"] = patterns
        _cache["compiled"] = compile_patterns(patterns)
    return _cache["compiled"]


def is_ignored_text(text: str, compiled: list[re.Pattern] | None = None) -> bool:
    """True if `text` matches any ignore pattern (the configured ones unless `compiled` is given)."""
    active = current_patterns() if compiled is None else compiled
    return any(rx.search(text or "") for rx in active)


def split_ignored_bubbles(bubbles: list[dict], compiled: list[re.Pattern] | None = None) -> tuple[list[dict], list[dict]]:
    """
    (kept, ignored): bubbles whose text matches an ignore pattern go to `ignored`, marked skip / skip_reason
    "ignored" (see module docstring). Each one is printed, so the app log shows what was set aside.
    """
    kept, ignored = [], []
    for bubble in bubbles:
        if is_ignored_text(bubble.get("text", ""), compiled):
            print(f"[IGNORE FILTER] skipped {bubble.get('bubble_id')}: {bubble.get('text')!r}")
            bubble["skip"], bubble["skip_reason"] = True, "ignored"
            ignored.append(bubble)
        else:
            kept.append(bubble)
    return kept, ignored


def filter_ignored_bubbles(bubbles: list[dict], compiled: list[re.Pattern] | None = None) -> list[dict]:
    """The bubbles that do NOT match an ignore pattern (the old behaviour: the others are dropped)."""
    return split_ignored_bubbles(bubbles, compiled)[0]


def put_back_ignored(bubbles: list[dict], ignored: list[dict], box_key: str = "box_coords") -> list[dict]:
    """
    The bubbles set aside by split_ignored_bubbles back in the list, at their height on the page (top to bottom). An id
    the bubble fixes gave to another bubble meanwhile (they renumber by position) is replaced by the next free number.
    """
    if not ignored:
        return bubbles
    taken = {b["bubble_id"] for b in bubbles}
    numbers = [int(m.group(1)) for i in taken for m in [re.fullmatch(r"bubble_(\d+)", str(i))] if m]
    nxt = max(numbers, default=-1) + 1
    out = list(bubbles)
    for b in ignored:
        if b["bubble_id"] in taken:
            while f"bubble_{nxt}" in taken:
                nxt += 1
            b["bubble_id"] = f"bubble_{nxt}"
        taken.add(b["bubble_id"])
        cy = _center_y(b.get(box_key))
        index = next((i for i, x in enumerate(out) if cy is not None and (_center_y(x.get(box_key)) or 0) > cy), len(out))
        out.insert(index, b)
    return out


def _center_y(box) -> float | None:
    try:
        ys = [float(p[1]) for p in box]
        return (min(ys) + max(ys)) / 2
    except (TypeError, ValueError, IndexError):
        return None