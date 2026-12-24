
# backend/scripts/ocr_cli.py

"""
OCR from the terminal, without the app's server: read one image (or a page / chapter of the app's database), print
what was read and save the result as files - for trying OCR settings and the bubble grouping on a page quickly.

Successor of the old backend/test_main.py (page id hard-coded in the file, modes switched by commenting lines). That
one also wrote into the PROJECT's processed folder (the page's real *_ocr.json and cleaned image, without the page
lock - edits made in the editor were lost) and, with translation on, logged requests into the study tables. This
script only READS the database and the page images; everything it makes goes to its own output folder.

    cd backend
    python scripts/ocr_cli.py page.png                       # one image by path (several paths: one after another)
    python scripts/ocr_cli.py --page 14                      # page id 14 of the app's database (read only)
    python scripts/ocr_cli.py --chapter 3 --limit 5          # the first 5 pages of chapter id 3
    python scripts/ocr_cli.py page.png --debug               # + picture with the boxes, lines, bubbles and slices
    python scripts/ocr_cli.py page.png --translate           # + plain translation with your keys (see below)
    python scripts/ocr_cli.py page.png --out D:/ocr_try      # output folder (default: %TEMP%/okt_ocr_cli)

Per image: <name>_ocr.json (the same layout the app saves), <name>_erased.png (text erased the simple way - the
editor's cleaning has more steps), with --debug <name>_debug.png and the console report of items / lines / bubbles,
with --translate <name>_translated.png. The slice markers (webtoon strips) are drawn only with
"ocr_marker_debug": true in settings.json. Page and chapter ids: the address bar of the editor (?page=...) or the
Settings > Storage database tools.

--translate sends the bubbles' text to your translation provider (Settings > Translation keys), WITHOUT the
correction memory, the glossary and the study logs - nothing is written to the database. The OCR settings are the
app's own (settings.json); OCR runs in this process, so with the app open the model is in memory twice (~1-2 GB).
"""

import argparse
import os
import sys
import tempfile
import time

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

for _stream in (sys.stdout, sys.stderr):        # a Polish console is cp1250; OCR text can hold any character
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(errors="replace")


def _sources(args) -> list[tuple[str, str, list[str]]]:
    """[(label, image path, protected glossary terms)] for the paths / page / chapter asked for. DB read only."""
    out = [(os.path.basename(p), os.path.abspath(p), []) for p in args.paths]
    if args.page is None and args.chapter is None:
        return out
    from core.database import SessionLocal
    from models.models import Chapter, Page
    from services.page_export import page_paths
    from services.glossary_service import load_glossary
    db = SessionLocal()
    try:
        if args.page is not None:
            page = db.get(Page, args.page)
            if page is None:
                raise SystemExit(f"No page with id {args.page} in the database.")
            pages = [page]
        else:
            chapter = db.get(Chapter, args.chapter)
            if chapter is None:
                raise SystemExit(f"No chapter with id {args.chapter} in the database.")
            pages = sorted(chapter.pages, key=lambda p: (p.order is None, p.order or 0, p.id))[: args.limit or None]
        for page in pages:
            project = page.chapter.project
            terms = [t.source_term for t in load_glossary(project.id, db)]     # names the text cleanup must not touch
            label = f"{project.name} / {page.chapter.number} / {page.file_name} (page id {page.id})"
            out.append((label, page_paths(page)["raw"], terms))
    finally:
        db.close()
    return out


def _run_one(label: str, path: str, terms: list[str], args, out_dir: str) -> bool:
    import cv2
    from services.ocr_pipeline import process_image, to_original_coords
    from services.page_export import save_ocr_json
    from utils.image_io import load_image_bgr, write_image, ImageLoadError
    from utils.inpainting import erase_text_from_image

    print(f"\n=== {label}\n    {path}")
    try:
        image = load_image_bgr(path)
    except (ImageLoadError, OSError) as e:
        print(f"    [X] cannot read the image: {e}")
        return False
    if image.ndim == 3 and image.shape[2] == 4:
        image = cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)
    original = image.copy()

    started = time.perf_counter()
    result = process_image(image, terms)
    print(f"    OCR {time.perf_counter() - started:.1f} s: {len(result['items'])} items, {len(result['lines'])} lines, "
          f"{len(result['bubbles'])} bubbles")

    if args.translate:
        from services.translation_service import translate_bubbles
        from utils.console_report import print_translations_to_console
        result["bubbles"] = translate_bubbles(result["bubbles"])      # no project / page / db: no memory, no logs
        print_translations_to_console(result["bubbles"])
    else:
        for n, b in enumerate(result["bubbles"], 1):
            print(f"    {n:>3}. {' '.join((b.get('text') or '').split())}")

    base = os.path.splitext(os.path.basename(path))[0]
    save_ocr_json(out_dir, base, result)
    erased = erase_text_from_image(image, result["lines"], to_original_coords)
    files = [os.path.join(out_dir, f"{base}_ocr.json"), os.path.join(out_dir, f"{base}_erased.png")]
    write_image(files[1], erased)

    if args.translate:
        from utils.typesetting import draw_translated_text_on_clean_image
        typed = draw_translated_text_on_clean_image(erased, original, result["bubbles"], to_original_coords)
        files.append(os.path.join(out_dir, f"{base}_translated.png"))
        write_image(files[-1], typed)

    if args.debug:
        from core.config import get_setting
        from utils import draw_debug as dd
        from utils.console_report import print_ocr_items_grouped, print_merged_lines, print_detected_bubbles
        scale = get_setting("ocr_scale")
        pic = dd.draw_merged_lines(original.copy(), result["lines"], to_original_coords)
        pic = dd.draw_text_boxes(result["items"], pic, to_original_coords)
        pic = dd.draw_bubbles(pic, result["bubbles"], to_original_coords)
        debug = result.get("debug") or {}
        if debug.get("slices"):
            pic = dd.draw_slices(pic, debug["slices"], scale)
        if debug.get("marker_records") and get_setting("ocr_marker_debug", False):   # slice markers: only on request
            pic = dd.draw_marker_debug(pic, debug["marker_records"], scale)
            pic = dd.draw_marker_relocation_debug(pic, debug["marker_records"], scale)
        files.append(os.path.join(out_dir, f"{base}_debug.png"))
        write_image(files[-1], pic)
        print_ocr_items_grouped(result["items"], to_original_coords)
        print_merged_lines(result["lines"])
        print_detected_bubbles(result["bubbles"])

    for f in files:
        print(f"    -> {f}")
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description="OCR of an image or of a page of the app's database, from the terminal "
                                             "(the app's server is not needed; the project folders are not written).")
    ap.add_argument("paths", nargs="*", help="image file(s)")
    ap.add_argument("--page", type=int, help="page id of the app's database")
    ap.add_argument("--chapter", type=int, help="chapter id of the app's database (its pages in order)")
    ap.add_argument("--limit", type=int, default=0, help="with --chapter: only the first N pages (0 = all)")
    ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "okt_ocr_cli"), help="output folder")
    ap.add_argument("--debug", action="store_true", help="also a picture with the boxes + the console report")
    ap.add_argument("--translate", action="store_true",
                    help="also translate (your keys; no memory, glossary or study logs) and letter the page")
    args = ap.parse_args()
    if not (args.paths or args.page is not None or args.chapter is not None):
        ap.error("give an image path, --page or --chapter")

    sources = _sources(args)
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)
    ok = 0
    for label, path, terms in sources:
        try:
            ok += _run_one(label, path, terms, args, out_dir)
        except Exception as e:                                     # one broken page must not stop a chapter run
            print(f"    [X] {type(e).__name__}: {e}")
    print(f"\n{ok} of {len(sources)} done; output in {out_dir}")
    return 0 if ok == len(sources) else 1


if __name__ == "__main__":
    sys.exit(main())
