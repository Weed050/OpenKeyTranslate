
# backend/routers/pages.py

"""
API Router for running the OCR/translation pipeline on a page, reading its
resulting bubble data, and serving the inpainted page image to the frontend
editor.

The /process endpoint is the one-click version of what the old test_main.py did
from a terminal (now scripts/ocr_cli.py, which writes elsewhere): same pipeline (process_image -> translate_bubbles ->
erase_text_from_image -> save_ocr_json), just triggered from the browser
instead of a second terminal. It is synchronous - for a single manga page
this typically finishes in seconds to a couple of minutes depending on page
size and the active translation provider, which is acceptable for a
single-user local tool. Revisit with a background task queue only if this
becomes an actual bottleneck.

CAVEAT: box coordinates in the saved JSON are in the OCR pipeline's *scaled*
pixel space (saved before to_original_coords is ever applied). They only
line up 1:1 with the inpainted image served below when ocr_scale == 1.0
(today's default in core/config.py).
"""

import os
import json
import time
import cv2
import numpy as np
from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from core.database import get_db, SessionLocal
from core.config import get_setting
from models.models import Project, Page
from services.ocr_pipeline import process_image, ocr_region, page_rotation, to_original_coords
from services.translation_service import translate_bubbles
from services.page_export import (save_ocr_json, page_paths, load_page_json, write_page_json, record_manual_op,
                                  page_json_lock)
from services.inpaint_service import reinpaint_from_json, targets_from_result, apply_info
from services import bubble_edit, project_prefs, run_progress
from services.providers.base import NoKeyCouldTranslate, TranslationCancelled
from services.glossary_service import load_glossary
from utils.bubble_post import carry_over, keep_typed_bubbles
import threading
from utils.inpainting import (CLEANUP_MODES, CLEANUP_POLYGON_MAX, CLEANUP_SHAPES, TEXT_MODES, build_erase_mask,
                              erase_report, inpaint, polygon_points)
from services.job_queue import enqueue_page_processing, is_queued_or_running, OCR_LOCK
from utils.image_io import load_image_bgr, write_image, ImageLoadError

# Last failure reason per page (in memory). Shown by GET /pages/{id}/status so the editor can tell the
# user WHY a page is "failed" instead of a bare status string. Lost on restart (fine: re-run to see it again).
LAST_ERRORS: dict[int, str] = {}

# One-step undo of the last bubble re-read per page (the editor's "Put the old text back" right after Re-OCR bubble /
# Set area & re-OCR): {page_id: {"bubble_id", "snap" (bubble_edit.snapshot_bubble), "at"}}. In memory on purpose -
# any other edit of the page drops it, because a page Re-OCR renumbers bubbles and a split / merge moves lines, so an
# older snapshot could be written over a different bubble.
REOCR_UNDO: dict[int, dict] = {}
REOCR_UNDO_SECONDS = 15 * 60

# One-step undo of the last "Retranslate page" per page (the editor's "Bring back the previous translations", asked by
# the user 04.12.2026: a Retranslate clicked by mistake replaced accepted AI drafts with no way back):
# {page_id: {"at", "bubbles": {bubble_id: {"before": {translation, ai_translation, split_check}, "after": new text}}}}.
# In memory like REOCR_UNDO; a page Re-OCR drops it (new bubble ids). A bubble changed after the retranslation keeps its
# change (the undo only puts back bubbles that still have exactly the retranslated text).
RETRANSLATE_UNDO: dict[int, dict] = {}


def _follow_source(db: Session, page_id: int, bubble_id: str, old_text: str, new_text: str) -> None:
    """The bubble's source changed: its unused memory rows follow (memory_service.follow_source_edit). Never fails the edit."""
    if not old_text or not new_text or old_text == new_text:
        return
    try:
        from services.memory_service import follow_source_edit
        page = db.query(Page).filter(Page.id == page_id).first()
        if page is not None:
            follow_source_edit(db, page.chapter.project_id, page_id, bubble_id, old_text, new_text)
    except Exception as e:                          # embedder not loaded, DB busy: the edit itself is saved anyway
        db.rollback()
        print(f"[MEMORY] could not move memory rows of {bubble_id} to the edited source: {type(e).__name__}: {e}")


def reset_stale_statuses(db: Session) -> int:
    """
    Call once at startup (main.py lifespan), when no worker can possibly be running:
    pages left as 'queued'/'processing' by a crash/kill would otherwise stay that way forever and the
    editor disables its "Run" button for them. They go back to 'pending'.
    """
    n = (db.query(Page).filter(Page.status.in_(("queued", "processing")))
         .update({Page.status: "pending"}, synchronize_session=False))
    db.commit()
    if n:
        print(f"[STARTUP] reset {n} stale queued/processing page(s) to pending.")
    return n

router = APIRouter(prefix="/pages", tags=["Pages"])


@router.get("/by-project/{project_id}")
async def list_pages(project_id: int, include_excluded: bool = False, db: Session = Depends(get_db)):
    """List every page across all chapters of a project, for the page picker / chapter nav. Excludes soft-deleted pages unless include_excluded=true."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # work stage + export state of every page: one rule for the list, the chapter bars and the project cards
    from services.page_progress import page_progress, load_export_log
    export_log = load_export_log(project)

    def progress(page, chapter) -> dict:
        return page_progress(page, chapter, project, export_log)

    return [
        {
            "page_id": page.id,
            "chapter_id": chapter.id,
            "chapter": chapter.number,
            "file_name": page.file_name,
            "order": page.order,
            "status": page.status,
            "error": LAST_ERRORS.get(page.id) if page.status == "failed" else None,
            **progress(page, chapter),
        }
        for chapter in project.chapters
        for page in chapter.pages
        if include_excluded or page.status != "excluded"
    ]


@router.get("/{page_id}/ocr-debug")
async def get_page_ocr_debug(page_id: int, db: Session = Depends(get_db)):
    """
    The editor's OCR debug view (Settings > Editor): every reading the OCR kept (score, slice, "rescued" = second-chance
    reading), the merged text lines, and - for pages OCR'd since 2026-11-04 - what it saw but did not use: readings under
    the text threshold, readings / lines / bubbles a later step removed (with the reason) and the slice cuts.
    Read only, original image coordinates.
    """
    from core.config import TEXT_THRESHOLD
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page not processed yet")
    with open(paths["json"], "r", encoding="utf-8") as f:
        data = json.load(f)
    return {
        "items": data.get("items", []),
        "lines": [{"box": l.get("box"), "text": l.get("text", ""), "bubble_id": l.get("bubble_id")}
                  for l in data.get("lines", [])],
        "debug": data.get("ocr_debug"),
        "threshold": (data.get("ocr_debug") or {}).get("threshold", TEXT_THRESHOLD),
    }


@router.get("/{page_id}")
async def get_page(page_id: int, db: Session = Depends(get_db)):
    """Return bubble data (source text, current + AI-original translation, box) for one page."""
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")

    with open(paths["json"], "r", encoding="utf-8") as f:
        ocr_data = json.load(f)

    return {
        "page_id": page.id,
        "project_id": page.chapter.project_id,
        "bubbles": ocr_data.get("bubbles", []),
        "json_path": paths["json"],
        "page_folder": paths["out_dir"],   # editor.js reads data.page_folder ("Open folder" button was a silent no-op)
        "raw_path": paths["raw"],          # More > "Show original file" (selected in Explorer)
        "has_lines": ocr_data.get("lines") is not None,                # False for pages processed before line data was saved
        "pending_translation": _waits_for_translation(ocr_data),           # prefetched page: translate when opened (fresh memory)
        # the last translation of the waiting page failed or was stopped ({at, kind}): the editor asks before trying again
        "pending_failed": ocr_data.get("pending_failed") if _waits_for_translation(ocr_data) else None,
        "retranslate_undo": len((RETRANSLATE_UNDO.get(page_id) or {}).get("bubbles") or {}),
        # whole-page orientation step: the page's own choice (Re-OCR dialog) or, when it never made one, the setting
        "detect_rotation": bool(ocr_data["detect_rotation"]) if "detect_rotation" in ocr_data
                           else bool(get_setting("ocr_detect_page_rotation", False)),
        "cleanups": ocr_data.get("cleanups", []),                       # manual "Clean area" rectangles (editor)
        # reading order of this page: chosen in the editor, else the setting the OCR used
        "bubble_order": ocr_data.get("bubble_order") or get_setting("bubble_order", "ttb"),
        # the user marked the bubbles of this page (boxes, order, cleaning, lettering) as checked (POST /review)
        "layout_checked_at": ocr_data.get("layout_checked_at"),
        # "Crop page": rows cut off in exports {top?, bottom?} or null (services/page_trim.py)
        "trim": ocr_data.get("trim") or None,
    }


@router.get("/{page_id}/image")
async def get_page_image(page_id: int, db: Session = Depends(get_db)):
    """Serve the inpainted (clean, text-erased) page image the editor overlays text on."""
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    paths = page_paths(page)
    if not os.path.exists(paths["image"]):
        raise HTTPException(status_code=404, detail="Inpainted image not found - run the pipeline first")

    return FileResponse(paths["image"], media_type="image/png")


@router.get("/{page_id}/original")
async def get_page_original(page_id: int, db: Session = Depends(get_db)):
    """
    The ORIGINAL page (raw file, text not erased) - the editor's "Original" view, to see what the OCR / the cleaning
    had to work with. Same size as the clean image, so the bubble outlines stay where they are.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    raw = page_paths(page)["raw"]
    if not os.path.exists(raw):
        raise HTTPException(status_code=404, detail="Original image not found")
    ext = os.path.splitext(raw)[1].lower()
    media = {".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp"}.get(ext, "image/jpeg")
    if ext in (".png", ".jpg", ".jpeg", ".jfif", ".webp", ".gif", ".bmp"):
        return FileResponse(raw, media_type=media)
    # TIFF / AVIF ...: a browser may not show it - send a PNG
    ok, buf = cv2.imencode(".png", load_image_bgr(raw))
    if not ok:
        raise HTTPException(status_code=500, detail="Could not encode the original image")
    return Response(content=buf.tobytes(), media_type="image/png")


@router.get("/{page_id}/render")
def render_page_png(page_id: int, download: bool = False, db: Session = Depends(get_db)):
    """
    The page with the TRANSLATION typeset into the bubbles (preview in the editor, 'download' = a file). Skipped bubbles and
    bubbles without a translation are not drawn. Rendered on every request from the saved JSON, so it always shows the
    latest edits.
    """
    import cv2
    from services.render_service import render_page
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    try:
        data = load_page_json(paths["json"])
        image = render_page(paths, data)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Inpainted image not found - run the pipeline first")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if download:                        # a file = the finished page: without the part cut off ("Crop page")
        from services.page_trim import crop_image, trim_of
        image = crop_image(image, trim_of(data))
    ok, buf = cv2.imencode(".png", image)
    if not ok:
        raise HTTPException(status_code=500, detail="Could not encode the rendered page")
    headers = {"Content-Disposition": f'attachment; filename="{paths["file_base_name"]}_translated.png"'} if download else {}
    return Response(content=buf.tobytes(), media_type="image/png", headers=headers)


def _rendered_page(page_id: int, db: Session):
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    return page, paths


@router.get("/{page_id}/layout")
def page_text_layout(page_id: int, db: Session = Depends(get_db)):
    """
    Lettering mode: where every drawn bubble's text sits now (automatic area or the user's box), with the font size in
    use and whether it overflows - [{bubble_id, box, manual_box, manual_size, font_size, angle, align, stroke, overflow}]
    - and the text itself as a transparent picture (text_image at text_at), shown over the clean page.
    """
    from services.render_service import page_layout
    _, paths = _rendered_page(page_id, db)
    try:
        return {"bubbles": page_layout(paths)}
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Inpainted image not found - run the pipeline first")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))


def _layout_items(payload: dict | None) -> list[tuple[str, dict]]:
    """[(bubble id, changes)] of {"items": [{"bubble_id": ..., <changes as in set_bubble_layout>}]}."""
    items = (payload or {}).get("items")
    if (not isinstance(items, list) or not items or len(items) > 2000
            or not all(isinstance(i, dict) and isinstance(i.get("bubble_id"), str) for i in items)):
        raise HTTPException(status_code=400, detail="items must be a list of {bubble_id, ...changes}")
    return [(i["bubble_id"], {k: v for k, v in i.items() if k != "bubble_id"}) for i in items]


@router.patch("/{page_id}/layout")
def set_page_layout(page_id: int, payload: dict = Body(...), db: Session = Depends(get_db)):
    """
    Lettering mode, several bubbles in ONE step (texts selected together: moved, lined up, one font size for all...):
    {"items": [{"bubble_id": ..., <changes as in PATCH .../bubbles/{id}/layout>}], "how": "align_left"}.
    All or nothing: one refused change leaves the page as it was. One entry in manual_ops ("layout_bulk" with `how`),
    as one click of the user - it used to take one request per bubble.
    Returns {"layouts": {bubble id: layout}, "bubbles": the placements of the whole page, as GET /layout}.
    """
    from services.render_service import page_layout
    items = _layout_items(payload)
    _, paths = _rendered_page(page_id, db)
    base = project_prefs.lettering_style(paths["project_dir"])
    with page_json_lock(paths["json"]):
        ocr_data = load_page_json(paths["json"])
        try:
            layouts = {bid: bubble_edit.set_layout(ocr_data, bid, changes, base=base)["layout"] for bid, changes in items}
        except bubble_edit.BubbleEditError as e:
            raise HTTPException(status_code=e.status, detail=str(e))
        record_manual_op(ocr_data, "layout_bulk", how=str(payload.get("how") or "several")[:30])
        write_page_json(paths["json"], ocr_data)
    try:
        placed = page_layout(paths, ocr_data)
    except (FileNotFoundError, ImageLoadError):
        placed = None
    return {"layouts": layouts, "bubbles": placed}


@router.post("/{page_id}/layout/preview")
def preview_page_layout(page_id: int, payload: dict = Body(...), db: Session = Depends(get_db)):
    """
    How bubbles would look with these changes ({"items": [...]} as in PATCH /layout) - NOTHING is saved or logged:
    the text while a corner of its box is being dragged. Returns {"bubbles": placements of these bubbles only}.
    """
    from services.render_service import page_layout
    items = _layout_items(payload)
    _, paths = _rendered_page(page_id, db)
    ocr_data = load_page_json(paths["json"])           # a fresh copy of the file: changing it here changes nothing
    base = project_prefs.lettering_style(paths["project_dir"])
    try:
        for bid, changes in items:
            bubble_edit.set_layout(ocr_data, bid, changes, base=base)
        return {"bubbles": page_layout(paths, ocr_data, only={bid for bid, _ in items})}
    except bubble_edit.BubbleEditError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Inpainted image not found - run the pipeline first")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.patch("/{page_id}/bubbles/{bubble_id}/layout")
def set_bubble_layout(page_id: int, bubble_id: str, payload: dict, db: Session = Depends(get_db)):
    """
    Lettering mode: {"box": [x1, y1, x2, y2] | null, "font_size": n | null, "angle": deg, "align": ..., "stroke": ...,
    "reset": true} - see bubble_edit.set_layout. Only the rendering changes (no OCR, no translation, no cleaning).
    Returns the bubble's layout, its new placement (as GET /layout) and those of the whole page ("bubbles": two bubbles
    in one outline share it, so a change here can move the automatic area of the other one).
    """
    from services.render_service import page_layout
    _, paths = _rendered_page(page_id, db)
    with page_json_lock(paths["json"]):
        ocr_data = load_page_json(paths["json"])
        try:
            result = bubble_edit.set_layout(ocr_data, bubble_id, payload or {}, base=project_prefs.lettering_style(paths["project_dir"]))
        except bubble_edit.BubbleEditError as e:
            raise HTTPException(status_code=e.status, detail=str(e))
        bulk = (payload or {}).get("bulk")    # one click styling many bubbles (editor-lettering.js) = ONE manual operation
        if bulk:
            record_manual_op(ocr_data, "layout_bulk", how=str(bulk)[:30])
        else:
            record_manual_op(ocr_data, "layout_reset" if (payload or {}).get("reset") else "layout", bubble_id)
        write_page_json(paths["json"], ocr_data)
    try:
        placed = page_layout(paths, ocr_data)
    except (FileNotFoundError, ImageLoadError):
        placed = None
    return {**result, "placement": next((p for p in placed or [] if p["bubble_id"] == bubble_id), None), "bubbles": placed}


@router.post("/{page_id}/export")
def export_page(page_id: int, payload: dict | None = Body(default=None), db: Session = Depends(get_db)):
    """
    The editor's "Export page": {"content": "translated" | "clean" | "both", "format": "png" | "jpg", "quality": 92,
    "path"?: a folder} -> files in <project folder>/exported/<chapter>/ (the same place the project page's export uses
    by default), or <path>/<project>/<chapter>/ for a folder picked in the editor (as the project page's export).
    """
    from services.render_service import export_one_page, EXPORT_CONTENT, EXPORT_FORMATS
    page, _ = _rendered_page(page_id, db)
    payload = payload or {}
    content, fmt = payload.get("content", "translated"), payload.get("format", "png")
    if content not in EXPORT_CONTENT or fmt not in EXPORT_FORMATS:
        raise HTTPException(status_code=400, detail=f"content must be one of {EXPORT_CONTENT}, format one of {EXPORT_FORMATS}")
    dest = payload.get("path")
    if dest is not None and not isinstance(dest, str):
        raise HTTPException(status_code=400, detail="path must be a folder")
    try:
        files = export_one_page(page, content, fmt, int(payload.get("quality", 92)), (dest or "").strip() or None)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Inpainted image not found - run the pipeline first")
    except (ImageLoadError, ValueError) as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"files": files, "folder": os.path.dirname(files[0]) if files else None}


@router.post("/{page_id}/review")
def review_page_endpoint(page_id: int, payload: dict | None = Body(default=None), db: Session = Depends(get_db)):
    """
    Page-level review from the editor: {"layout": true | false (bubbles checked / not), "accept": true (stamp every
    unreviewed translated bubble as accepted, confirmed_via = "page"), "unaccept": [bubble ids] (undo of an accept)}.
    Any key may be left out. -> {"accepted", "unaccepted", "layout_checked_at"} (services/page_export.review_page).
    """
    from services.page_export import review_page
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    payload = payload or {}
    layout = payload.get("layout")
    unaccept = payload.get("unaccept") or []
    if (layout is not None and not isinstance(layout, bool)) or not isinstance(unaccept, list):
        raise HTTPException(status_code=400, detail="layout must be true / false, unaccept a list of bubble ids")
    return review_page(paths["json"], layout=layout, accept=bool(payload.get("accept")), unaccept=[str(u) for u in unaccept])


@router.get("/{page_id}/exported")
def exported_file(page_id: int, db: Session = Depends(get_db)):
    """
    The page's last export as an image - "View export" in the editor: the newest <page>.png|jpg in
    <project>/exported/<chapter>/ or in the folder of its last export (export_log.json; another folder picked for
    Export page / Export pages - a ZIP is not looked into).
    """
    from fastapi.responses import FileResponse
    from services.render_service import default_export_root
    from services.page_progress import load_export_log
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    project = page.chapter.project
    folders = [os.path.join(default_export_root(project), page.chapter.number)]
    entry = load_export_log(project).get(str(page.id))
    dest = entry.get("dest") if isinstance(entry, dict) else None
    if isinstance(dest, str) and dest and os.path.isdir(dest):
        folders += [dest, os.path.join(dest, page.chapter.number)]
    stem = os.path.splitext(page.file_name)[0]
    found = [f for folder in folders for f in (os.path.join(folder, f"{stem}.{ext}") for ext in ("png", "jpg"))
             if os.path.exists(f)]
    if not found:
        raise HTTPException(status_code=404, detail="This page has not been exported yet")
    newest = max(found, key=os.path.getmtime)
    return FileResponse(newest, media_type="image/png" if newest.endswith(".png") else "image/jpeg",
                        headers={"Cache-Control": "no-store"})


@router.delete("/{page_id}/bubbles/{bubble_id}")
def delete_bubble(page_id: int, bubble_id: str, db: Session = Depends(get_db)):
    """
    Remove a single bubble from this page's saved OCR/translation data - for OCR false positives (a "bubble"
    detected where there's no real text).

    The clean image is then REBUILT from the original file without that bubble's text lines
    (services/inpaint_service) - exact artwork comes back, nothing is pasted over neighbouring bubbles.
    Pages processed before line data existed fall back to pasting the original pixels back into the bubble box.
    Does not touch correction memory.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")

    with page_json_lock(paths["json"]):
        ocr_data = load_page_json(paths["json"])
        target_bubble = next((b for b in ocr_data.get("bubbles", []) if b["bubble_id"] == bubble_id), None)
        if target_bubble is None:
            raise HTTPException(status_code=404, detail="Bubble not found on this page")

        ocr_data["bubbles"] = [b for b in ocr_data.get("bubbles", []) if b["bubble_id"] != bubble_id]

        reinpainted = False
        try:
            reinpainted = reinpaint_from_json(paths, ocr_data)
        except Exception as e:
            print(f"[REINPAINT] failed after delete: {type(e).__name__}: {e}")
        record_manual_op(ocr_data, "delete_bubble", bubble_id)
        write_page_json(paths["json"], ocr_data)
    if not reinpainted:
        _restore_bubble_artwork(paths, target_bubble)

    return {"message": "Bubble deleted", "remaining": len(ocr_data["bubbles"]), "reinpainted": reinpainted}


def _restore_bubble_artwork(paths: dict, bubble: dict) -> None:
    """
    Paste the original (pre-inpainting) pixels back into the bubble's box
    on the saved inpainted image. Best-effort: logs and continues on any
    failure instead of failing the whole delete.

    CAVEAT: only lines up 1:1 with raw/inpainted images when ocr_scale == 1.0
    (see this router's module docstring).
    """
    try:
        if not os.path.exists(paths["raw"]) or not os.path.exists(paths["image"]):
            return

        raw = cv2.imdecode(np.fromfile(paths["raw"], np.uint8), cv2.IMREAD_COLOR)
        inpainted = cv2.imdecode(np.fromfile(paths["image"], np.uint8), cv2.IMREAD_COLOR)
        if raw is None or inpainted is None or raw.shape != inpainted.shape:
            print(f"[RESTORE] raw/inpainted missing or shape mismatch - skipping artwork restore.")
            return

        xs = [p[0] for p in bubble["box"]]
        ys = [p[1] for p in bubble["box"]]
        margin = 6
        x1 = max(0, int(min(xs)) - margin)
        y1 = max(0, int(min(ys)) - margin)
        x2 = min(inpainted.shape[1], int(max(xs)) + margin)
        y2 = min(inpainted.shape[0], int(max(ys)) + margin)
        if x2 <= x1 or y2 <= y1:
            return

        inpainted[y1:y2, x1:x2] = raw[y1:y2, x1:x2]
        cv2.imwrite(paths["image"], inpainted)
        print(f"[RESTORE] Restored original artwork under deleted bubble at ({x1},{y1})-({x2},{y2}).")
    except Exception as e:
        print(f"[RESTORE] Failed to restore artwork for deleted bubble: {e}")


@router.post("/{page_id}/exclude")
async def exclude_page(page_id: int, db: Session = Depends(get_db)):
    """
    Soft-delete a page: marks it excluded so it drops out of the page
    list, chapter nav, and prev/next navigation - without touching files
    on disk. For scraped junk pages / stray images. Reversible via /restore.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    page.status = "excluded"
    db.commit()
    return {"message": "Page excluded", "page_id": page.id}


@router.post("/{page_id}/restore")
async def restore_page(page_id: int, db: Session = Depends(get_db)):
    """Undo /exclude - page reappears as 'processed' or 'pending' depending on prior state."""
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    if page.status != "excluded":
        raise HTTPException(status_code=400, detail="Page is not excluded")

    paths = page_paths(page)
    page.status = "processed" if os.path.exists(paths["json"]) else "pending"
    db.commit()
    return {"message": "Page restored", "page_id": page.id, "status": page.status}


def _bubble_edited(b: dict) -> bool:
    """User changed the AI draft (translation differs from the frozen ai_translation)."""
    return (b.get("translation") or "") != (b.get("ai_translation") or "")


def _translation_failed(e: Exception) -> HTTPException:
    """
    A failed retranslation as an API error. The key pool's own failures carry a `kind` the editor words in the user's
    language (js/editor-shared.js translationErrorText): detail = {"message", "kind", "keys", "models", "retry_in"},
    502 = the provider side, 409 = the user stopped it. Anything else stays a 500 with its text, as before.
    """
    if isinstance(e, TranslationCancelled):
        return HTTPException(status_code=409, detail=e.info())
    if isinstance(e, NoKeyCouldTranslate):
        info = e.info()
        info["message"] = f"Translation failed: {info['message']}"
        return HTTPException(status_code=502, detail=info)
    return HTTPException(status_code=500, detail=f"Translation failed: {e}")


def _error_info(e: Exception) -> dict | None:
    """kind / keys / models of a translation failure inside a page run (None = not one of the pool's own)."""
    return e.info() if isinstance(e, (NoKeyCouldTranslate, TranslationCancelled)) else None


BUSY_MESSAGES = {
    "retranslate": "This page is being translated right now - wait for it to finish (or stop it).",
    "bubble": "A bubble of this page is being translated right now - wait for it to finish (or stop it).",
    "process": "This page is being processed - wait for it to finish.",
    "reocr": "This page is being processed - wait for it to finish.",
}
"""409 texts when a translation of a page meets another run of it (the editor words them in the user's language)."""


def page_busy(page_id: int) -> bool:
    """A run of the page goes on (translation, OCR) or waits in the queue - routers/projects.py refuses a rename then."""
    if run_progress.running(page_id):
        return True
    with _SYNC_LOCK:
        return page_id in _SYNC_RUNNING or is_queued_or_running(page_id)


def _refuse_if_busy(page_id: int) -> None:
    """409 when the page has a run going on: a translation (run_progress) or an OCR run / one waiting in the queue."""
    kind = run_progress.running(page_id)
    if kind:
        raise HTTPException(status_code=409, detail=BUSY_MESSAGES.get(kind, BUSY_MESSAGES["process"]))
    with _SYNC_LOCK:
        if page_id in _SYNC_RUNNING or is_queued_or_running(page_id):
            raise HTTPException(status_code=409, detail=BUSY_MESSAGES["process"])


def _pending_ids(ocr_data: dict) -> set | None:
    """The bubbles a waiting page still needs translated: the ids listed in `pending_translation` (since 04.12.2026 a
    page run that leaves its translation to the editor lists the bubbles it did not carry over), None = every bubble
    (older pages: `true`)."""
    flag = ocr_data.get("pending_translation")
    return {str(i) for i in flag} if isinstance(flag, list) else None


def _translation_work(ocr_data: dict, overwrite_edited: bool = False, pending: bool = False) -> tuple[list[dict], set]:
    """What a retranslation of the page sends: ([{bubble_id, text}], ids of the bubbles that keep their text because
    they are skipped, the user's own text or edited). pending: only what a waiting page still needs."""
    bubbles = ocr_data.get("bubbles", [])
    # own text (translator's note): no English original - never translated, also not with "overwrite edited"
    keep_ids = {b["bubble_id"] for b in bubbles
                if b.get("skip") or b.get("own_text") or (not overwrite_edited and _bubble_edited(b))}
    waiting = _pending_ids(ocr_data) if pending else None
    # a waiting page after a Re-OCR: the carried-over bubbles keep their draft (neither sent nor counted as "kept")
    carried = {b["bubble_id"] for b in bubbles if waiting is not None and str(b["bubble_id"]) not in waiting
               and ((b.get("translation") or "").strip() or (b.get("ai_translation") or "").strip())} - keep_ids
    return [{"bubble_id": b["bubble_id"], "text": b["text"]} for b in bubbles
            if b["bubble_id"] not in keep_ids and b["bubble_id"] not in carried], keep_ids


def _waits_for_translation(ocr_data: dict) -> bool:
    """The page is marked as waiting AND has a bubble to translate. Older pages carry the mark without one (a splash page
    with no text, everything skipped since): opening them asked for a translation, got "No bubbles found" and showed
    it as a failure with "Translate now" (user 23.12.2026)."""
    return bool(ocr_data.get("pending_translation")) and any(
        (b.get("text") or "").strip() for b in _translation_work(ocr_data, pending=True)[0])


def _note_pending_failed(json_path: str, e: Exception) -> None:
    """A waiting page's translation failed or was stopped: remember it in the page, so opening the page again does not
    start the same request by itself (the editor asks instead). Never fails the answer."""
    info = _error_info(e) or {}
    try:
        with page_json_lock(json_path):
            fresh = load_page_json(json_path)
            if not fresh.get("pending_translation"):
                return
            # kind + key names / models / skipped: the editor's message for it (editor-shared.translationErrorText);
            # key NAMES only (labels shown in Settings), never a key
            fresh["pending_failed"] = {"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "kind": info.get("kind"),
                                       **{k: info[k] for k in ("keys", "models", "skipped", "retry_in") if info.get(k)}}
            write_page_json(json_path, fresh)
    except Exception as err:
        print(f"[RETRANSLATE] could not note the failed translation in {json_path}: {type(err).__name__}: {err}")


@router.post("/{page_id}/retranslate")
def retranslate_page(page_id: int, overwrite_edited: bool = False, pending: bool = False, db: Session = Depends(get_db)):
    """
    Re-run translation only, reusing the OCR text/boxes already saved in this page's JSON - no OCR or inpainting.
    For pages where the AI failed / returned empty translations, after adding corrections or glossary terms,
    and for prefetched pages that wait for fresh memory (pending_translation).

    Bubbles the user already EDITED (translation != ai_translation) are KEPT unless overwrite_edited=true - the old
    version silently destroyed manual work. Skipped bubbles (numbers, "?!") are never translated.
    A retranslation becomes the new AI baseline ("Reset to AI" reverts to it).

    The user may go on working on the page while it waits (since 2026-11-22 - a slow server takes minutes): the result
    is written into the page as it is THEN (read again under page_json_lock), not over the copy read at the start - an
    "Erase text", a saved translation, a merge made meanwhile used to be overwritten. A bubble whose text or
    translation changed meanwhile, or that was skipped / merged away, keeps the user's version ("changed_meanwhile";
    its TranslationLog row stays - the model did answer it). One translation per page at a time: a second one, or a
    Re-OCR, gets 409 while this one runs.

    pending=true (the editor translating a WAITING page - prefetched, or read by a page run that left the translation
    to the editor): only the bubbles the page run listed in `pending_translation` (plus bubbles with no translation at
    all, e.g. added meanwhile) - carried-over drafts of a Re-OCR are not translated again. A failure / Stop of such a
    run is noted in the page ("pending_failed"), so the editor asks before trying again instead of starting it by itself
    every time the page is opened (user 04.12.2026: Back + Forward after a 503 sent the same request again).
    A normal retranslation can be taken back once (POST /retranslate/undo, "undo" = how many bubbles it would put back).
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    _refuse_if_busy(page_id)

    ocr_data = load_page_json(paths["json"])
    all_bubbles = ocr_data.get("bubbles", [])
    work, keep_ids = _translation_work(ocr_data, overwrite_edited, pending)
    if not all_bubbles and not pending:
        raise HTTPException(status_code=422, detail="No bubbles found on this page to translate")
    if not work:
        with page_json_lock(paths["json"]):
            fresh = load_page_json(paths["json"])
            fresh.pop("pending_translation", None)
            fresh.pop("pending_failed", None)
            write_page_json(paths["json"], fresh)
        return {"message": "Nothing to translate (all bubbles are edited or skipped)", "bubble_count": 0,
                "empty_count": 0, "kept_edited": len(keep_ids)}
    sent_text = {b["bubble_id"]: b["text"] for b in work}
    before = {b["bubble_id"]: b.get("translation") or "" for b in all_bubbles if b["bubble_id"] in sent_text}

    try:
        # tracked like a page run: the editor shows what it waits for and can stop it (run_progress.cancel)
        with run_progress.track(page_id, kind="retranslate", steps=["translate"], exclusive=True):
            sent = sum(1 for b in work if (b.get("text") or "").strip())
            run_progress.step("translate", f"{sent} bubble(s)", code="bubbles", n=sent)
            translated = translate_bubbles(work, project_id=page.chapter.project_id, page_id=page.id, db=db)
    except run_progress.RunBusy as e:
        raise HTTPException(status_code=409, detail=BUSY_MESSAGES.get(e.kind, BUSY_MESSAGES["process"]))
    except Exception as e:
        if pending:
            _note_pending_failed(paths["json"], e)
        raise _translation_failed(e)

    translation_by_id = {b["bubble_id"]: b["translation"] for b in translated}
    applied = 0
    undo: dict = {}
    with page_json_lock(paths["json"]):
        fresh = load_page_json(paths["json"])
        for b in fresh.get("bubbles", []):
            bid = b.get("bubble_id")
            if bid not in translation_by_id:
                continue
            if b.get("skip") or b.get("text") != sent_text[bid] or (b.get("translation") or "") != before[bid]:
                continue                       # changed while it was being translated: the user's version stays
            old = {k: b.get(k) for k in ("translation", "ai_translation", "split_check")}
            new = translation_by_id[bid]
            b["translation"] = b["ai_translation"] = new
            b.pop("split_check", None)
            applied += 1
            # what "Bring back the previous translations" puts back: only bubbles that had a text and got another one
            if ((old["translation"] or "").strip() or (old["ai_translation"] or "").strip()) \
                    and ((old["translation"] or "") != new or (old["ai_translation"] or "") != new):
                undo[bid] = {"before": old, "after": new}
        fresh.pop("pending_translation", None)
        fresh.pop("pending_failed", None)
        write_page_json(paths["json"], fresh)
    if undo:
        RETRANSLATE_UNDO[page_id] = {"at": time.time(), "bubbles": undo}
    elif not pending:
        RETRANSLATE_UNDO.pop(page_id, None)

    empty_count = sum(1 for t in translation_by_id.values() if not t.strip())
    kept = len(keep_ids)
    changed = len(translation_by_id) - applied
    return {
        "message": "Retranslated" + (f" ({empty_count} bubble(s) still came back empty)" if empty_count else "")
                   + (f"; kept {kept} edited/skipped bubble(s)" if kept else "")
                   + (f"; {changed} bubble(s) changed meanwhile kept your version" if changed else ""),
        "bubble_count": len(work),
        "empty_count": empty_count,
        "kept_edited": kept,
        "changed_meanwhile": changed,
        "undo": len(undo),
    }


@router.post("/{page_id}/retranslate/undo")
def undo_retranslate(page_id: int, db: Session = Depends(get_db)):
    """
    Put back the translations the last "Retranslate page" replaced (RETRANSLATE_UNDO) - a retranslation clicked by
    mistake overwrote accepted drafts with no way back. Only bubbles that still have exactly the retranslated text are
    put back (one edited since keeps the edit); their review stamp (confirmed_translation) was never touched, so an
    accepted bubble is accepted again. The TranslationLog rows stay - the model did answer. -> {restored, kept}.
    """
    snap = RETRANSLATE_UNDO.get(page_id)
    if not snap:
        raise HTTPException(status_code=409, detail="There is no retranslation of this page to take back "
                            "(only the last one, until the page is read again or the program restarts).")
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    _refuse_if_busy(page_id)
    restored = 0
    with page_json_lock(paths["json"]):
        fresh = load_page_json(paths["json"])
        for b in fresh.get("bubbles", []):
            s = snap["bubbles"].get(b.get("bubble_id"))
            if not s or b.get("skip"):
                continue
            if (b.get("translation") or "") != s["after"] or (b.get("ai_translation") or "") != s["after"]:
                continue                                    # edited after the retranslation: the edit stays
            for key, value in s["before"].items():
                if value is None:
                    b.pop(key, None)
                else:
                    b[key] = value
            restored += 1
        if restored:
            record_manual_op(fresh, "retranslate_undo", count=restored)
            write_page_json(paths["json"], fresh)
    RETRANSLATE_UNDO.pop(page_id, None)
    return {"restored": restored, "kept": len(snap["bubbles"]) - restored}


@router.post("/{page_id}/bubbles/{bubble_id}/retranslate")
def retranslate_bubble(page_id: int, bubble_id: str, db: Session = Depends(get_db)):
    """
    Translate ONE bubble again (e.g. after fixing its source text). Up to 2 neighbours on each side are sent as
    context_only so the model still sees the scene; correction-memory hints and glossary terms apply as usual.
    Overwrites the bubble's translation + ai_translation (the editor confirms first when the user had edited it).
    Tracked like a page retranslation (since 2026-11-22: progress + Stop in the editor, one translation per page at a
    time, the answer written into the page as it is then - unless the bubble's text changed meanwhile).
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    _refuse_if_busy(page_id)

    ocr_data = load_page_json(paths["json"])
    bubbles = ocr_data.get("bubbles", [])
    idx = next((i for i, b in enumerate(bubbles) if b["bubble_id"] == bubble_id), None)
    if idx is None:
        raise HTTPException(status_code=404, detail="Bubble not found on this page")
    target = bubbles[idx]
    if target.get("skip"):
        raise HTTPException(status_code=400, detail="This bubble is skipped - press Unskip first")
    if not (target.get("text") or "").strip():
        raise HTTPException(status_code=422, detail="Bubble has no source text")

    context = bubbles[max(0, idx - 2):idx] + bubbles[idx + 1:idx + 3]
    work = [{"bubble_id": bubble_id, "text": target["text"]}]
    try:
        with run_progress.track(page_id, kind="bubble", steps=["translate"], exclusive=True, bubble=bubble_id):
            run_progress.step("translate", "1 bubble", code="bubbles", n=1)
            translated = translate_bubbles(work, project_id=page.chapter.project_id, page_id=page.id, db=db,
                                           context=context)
    except run_progress.RunBusy as e:
        raise HTTPException(status_code=409, detail=BUSY_MESSAGES.get(e.kind, BUSY_MESSAGES["process"]))
    except Exception as e:
        raise _translation_failed(e)

    new_translation = translated[0].get("translation", "")
    if not new_translation.strip():
        # the model answered, but with nothing for this bubble (asked twice, see translate_bubbles 2b): writing ""
        # would wipe the text the bubble had and the editor used to report "Bubble retranslated"
        raise HTTPException(status_code=502, detail="The AI returned no translation for this bubble (asked twice). "
                            "The text it had was kept - press Retranslate again or type your own.")
    with page_json_lock(paths["json"]):
        fresh = load_page_json(paths["json"])
        current = next((b for b in fresh.get("bubbles", []) if b["bubble_id"] == bubble_id), None)
        if current is None or current.get("text") != work[0]["text"]:
            raise HTTPException(status_code=409, detail="The bubble changed while it was being translated (merged, "
                                "split or re-read) - the translation was not written. Retranslate it again.")
        current["translation"] = current["ai_translation"] = new_translation
        current.pop("split_check", None)            # a fresh translation of this piece: nothing left to check
        record_manual_op(fresh, "retranslate_bubble", bubble_id)
        write_page_json(paths["json"], fresh)
    return {"message": "Bubble retranslated", "translation": new_translation, "ai_translation": new_translation}


@router.patch("/{page_id}/bubbles/{bubble_id}")
def patch_bubble(page_id: int, bubble_id: str, payload: dict, db: Session = Depends(get_db)):
    """
    Edit a bubble's SOURCE side (the translation text itself is saved via /corrections):
      {"text": "..."}  fix an OCR mistake (the previous text is kept once in text_raw; nothing is retranslated here -
                       the editor offers 'Retranslate bubble' next)
      {"skip": true}   do not translate this bubble and put the original pixels back (skip_reason = "manual")
      {"skip": false}  translate it after all (page numbers, ignore-list text, a bubble in a cut-off part ("trimmed")
                       can be forced); the text is erased again
      {"auto_erase": false}  keep translating + lettering it, but put its ORIGINAL pixels back (bubble
                       "no_auto_erase": true; manual_ops "erase_off") - the automatic erase did a bad job and the user
                       cleans that spot with the clean tools; true = erased automatically again ("erase_on")
      {"own_text": true, "own_kind": "note" | "target"}  the bubble has no original any more: it becomes the user's
                       own text (a translator's note / the Polish text of that lettering), drawn as typed, never
                       translated or stored in the memory (manual_ops "to_own_text"). Its English goes to text_raw and
                       its letters are still erased (the OCR lines stay). Since 2026-12-15: emptying the source text
                       used to be refused, and a note over an OCR bubble meant Delete + Add bubble + paste.
    A skip / auto_erase change rebuilds the clean image from the saved line data when the page has it.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")

    with page_json_lock(paths["json"]):
        ocr_data = load_page_json(paths["json"])
        bubble = next((b for b in ocr_data.get("bubbles", []) if b["bubble_id"] == bubble_id), None)
        if bubble is None:
            raise HTTPException(status_code=404, detail="Bubble not found on this page")

        skip_changed = False
        old_text = bubble["text"]
        if payload.get("own_text") is True and not bubble.get("own_text"):
            kind = payload.get("own_kind", "note")
            if kind not in ("note", "target"):
                raise HTTPException(status_code=400, detail="own_kind must be 'note' or 'target'")
            REOCR_UNDO.pop(page_id, None)
            record_manual_op(ocr_data, "to_own_text", bubble_id)
            if bubble["text"]:
                bubble.setdefault("text_raw", bubble["text"])
            bubble["text"] = ""
            bubble["own_text"], bubble["own_kind"] = True, kind
            if bubble.get("skip"):                    # a skipped bubble turned into a note: lettered and erased now
                bubble.pop("skip", None)
                bubble.pop("skip_reason", None)
                skip_changed = True
            bubble.pop("split_check", None)
        elif "text" in payload:
            new_text = str(payload["text"]).strip()
            if not new_text:
                raise HTTPException(status_code=400, detail="Source text cannot be empty (use Delete or Skip instead)")
            if new_text != bubble["text"]:
                REOCR_UNDO.pop(page_id, None)
                record_manual_op(ocr_data, "edit_source", bubble_id)
                if bubble.pop("own_text", None):      # an own-text bubble made from an emptied original ("Use raw OCR"
                    bubble.pop("own_kind", None)      # puts the reading back): a bubble with an original again
                    record_manual_op(ocr_data, "from_own_text", bubble_id)
                bubble.setdefault("text_raw", bubble["text"])
                bubble["text"] = new_text
                reason = bubble.get("skip_reason") if bubble.get("skip") else None
                if reason == "ignored":
                    from utils.ignore_filter import is_ignored_text
                    if is_ignored_text(new_text):
                        reason = None                 # still matches the ignore list: stays skipped
                if reason in ("number", "symbols", "empty", "ignored"):
                    bubble.pop("skip", None)          # text now contains letters -> no longer a number/symbol bubble
                    bubble.pop("skip_reason", None)
                    skip_changed = True
        if "skip" in payload:
            want = bool(payload["skip"])
            if want != bool(bubble.get("skip")):
                skip_changed = True
                record_manual_op(ocr_data, "skip" if want else "unskip", bubble_id)
                if want:
                    bubble["skip"], bubble["skip_reason"] = True, "manual"
                else:
                    bubble.pop("skip", None)
                    bubble.pop("skip_reason", None)
        if "auto_erase" in payload:
            off = not bool(payload["auto_erase"])
            if off != bool(bubble.get("no_auto_erase")):
                skip_changed = True                   # same consequence: the clean image is rebuilt
                record_manual_op(ocr_data, "erase_off" if off else "erase_on", bubble_id)
                if off:
                    bubble["no_auto_erase"] = True
                else:
                    bubble.pop("no_auto_erase", None)

        reinpainted = needs_reocr = False
        if skip_changed:
            try:
                reinpainted = reinpaint_from_json(paths, ocr_data)
            except Exception as e:
                print(f"[REINPAINT] failed after patch: {type(e).__name__}: {e}")
            needs_reocr = not reinpainted
        write_page_json(paths["json"], ocr_data)
    _follow_source(db, page_id, bubble_id, old_text, bubble["text"])
    return {"bubble": bubble, "reinpainted": reinpainted, "needs_reocr": needs_reocr}


@router.post("/{page_id}/reinpaint")
def reinpaint_page(page_id: int, db: Session = Depends(get_db)):
    """Rebuild the clean image from the original + saved text lines (after deletes / skips). No OCR, no translation."""
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    try:
        with page_json_lock(paths["json"]):
            ocr_data = load_page_json(paths["json"])
            ok = reinpaint_from_json(paths, ocr_data)
            if ok:
                write_page_json(paths["json"], ocr_data)
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Raw image not found")
    if not ok:
        raise HTTPException(status_code=409, detail="This page was processed before line data was saved - use Re-OCR once.")
    return {"message": "Clean image rebuilt"}


def _image_area(path: str, box, margin: int = 12) -> np.ndarray | None:
    """The pixels of `box` (+ margin: the letter masks are widened a little) in the cleaned page image on disk, or
    None when it cannot be read."""
    try:
        image = load_image_bgr(path)
        x1, x2 = sorted(int(round(float(v))) for v in (box[0], box[2]))
        y1, y2 = sorted(int(round(float(v))) for v in (box[1], box[3]))
    except Exception:                                   # no image yet, unreadable: treated as "changed"
        return None
    h, w = image.shape[:2]
    return image[max(0, y1 - margin):min(h, y2 + margin), max(0, x1 - margin):min(w, x2 + margin)].copy()


def _cleanup_extent(entry: dict) -> list | None:
    """The box a cleanup entry can change: its box, widened by the polygons of the text lines an "Erase text" area
    erases (a line whose centre is inside may reach past the drawn box)."""
    box = entry.get("box")
    if not box:
        return None
    xs, ys = [float(box[0]), float(box[2])], [float(box[1]), float(box[3])]

    def walk(value):
        if isinstance(value, (list, tuple)):
            if len(value) == 2 and all(isinstance(v, (int, float)) for v in value):
                xs.append(float(value[0]))
                ys.append(float(value[1]))
            else:
                for v in value:
                    walk(v)
    walk(entry.get("lines") or [])
    return [min(xs), min(ys), max(xs), max(ys)]


def _same_area(a: np.ndarray | None, b: np.ndarray | None) -> bool:
    """No pixel of the area differs by more than a few levels (same file format, same code: equal or nearly)."""
    if a is None or b is None or a.shape != b.shape or not a.size:
        return False
    return not np.any(np.abs(a.astype(np.int16) - b.astype(np.int16)) > 4)


def _edit_cleanups(page_id: int, db: Session, change, op: str, **detail) -> dict:
    """
    Load the page JSON, apply `change(cleanups_list)`, rebuild the clean image, save. Shared by add / undo / clear.
    `op` (+ detail) goes to the page's manual_ops: the cleanups list only holds what is left, not how often it changed.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    if not _claim(page_id):
        raise HTTPException(status_code=409, detail="This page is being processed - wait for it to finish.")
    try:
        with page_json_lock(paths["json"]):
            ocr_data = load_page_json(paths["json"])
            previous = list(ocr_data.get("cleanups") or [])
            cleanups = list(previous)
            change(cleanups)
            ocr_data["cleanups"] = cleanups
            if not cleanups:
                ocr_data.pop("cleanups")
            area = _cleanup_extent(cleanups[-1]) if op == "cleanup_add" and cleanups else None
            seen = _image_area(paths["image"], area) if area else None
            with erase_report() as filled:
                if not reinpaint_from_json(paths, ocr_data):
                    raise HTTPException(status_code=409, detail="This page was processed before line data was saved - use Re-OCR once.")
            if seen is not None and _same_area(seen, _image_area(paths["image"], area)):
                # nothing in the area changed (its letters were erased already, a plain spot): no entry in Undo clean
                # that does nothing (user 04.12.2026); the image just written is the page without it, as before
                return {"cleanups": previous, "unchanged": True}
            record_manual_op(ocr_data, op, **detail)
            write_page_json(paths["json"], ocr_data)
        result = {"cleanups": cleanups}
        if op == "cleanup_add" and cleanups:
            # how the new "Erase text" area was filled (colour / tone / ai / telea) - the editor's message says it
            result["filled"] = filled.get(len(cleanups) - 1)
        return result
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Raw image not found")
    finally:
        _release(page_id)


@router.post("/{page_id}/cleanups")
def add_cleanup(page_id: int, payload: dict, db: Session = Depends(get_db)):
    """
    The editor's clean tools: {"box": [x1, y1, x2, y2], "mode"?: "clean" | "fill" | "redraw" | "text" | "text_ai",
    "shape"?: "rect" | "ellipse" | "polygon", "points"?: [[x, y], ...] (polygon: 3..CLEANUP_POLYGON_MAX corners; the
    box is then their bounding box)} (image coordinates) - a leftover trace the automatic cleaning missed. Stored in the
    page JSON ("cleanups"; "mode" only when not "clean", "shape" only when not "rect"), so Rebuild image and Re-OCR keep
    it. clean = remove the marks inside (lines crossing the edge stay), fill = paint the whole area with the background
    colour, redraw = the optional AI model redraws it, text = "Erase text": only the letters inside (each hole filled
    from around: colour / screentone / the AI model on a drawing when installed), text_ai = "Erase text (AI)": the
    same letters, all redrawn by the model (needs it); ellipse = only the ellipse inside the box
    (utils.inpainting._add_cleanups, services/lama_service.py).
    "text" / "text_ai" store the text lines they erase with the entry ("lines": polygons), so a rebuild needs no OCR:
    the page's own OCR lines whose centre lies in the area (also of skipped bubbles), else the area is read now
    (_text_lines). The answer's "filled" says how the new letters were filled: ["colour" | "tone" | "ai" | "telea"].
    """
    box = payload.get("box")
    if not (isinstance(box, (list, tuple)) and len(box) == 4):
        raise HTTPException(status_code=400, detail="box must be [x1, y1, x2, y2]")
    try:
        box = [round(float(v), 1) for v in box]
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="box must hold 4 numbers")
    if abs(box[2] - box[0]) < 3 or abs(box[3] - box[1]) < 3:
        raise HTTPException(status_code=400, detail="The selected area is too small.")
    mode = payload.get("mode") or "clean"
    if mode not in CLEANUP_MODES:
        raise HTTPException(status_code=400, detail=f"mode must be one of {', '.join(CLEANUP_MODES)}")
    if mode in ("redraw", "text_ai"):
        from services.lama_service import installed
        if not installed():
            raise HTTPException(status_code=409, detail="The AI redraw model is not installed - Settings > Add-ons.")
    shape = payload.get("shape") or "rect"
    if shape not in CLEANUP_SHAPES:
        raise HTTPException(status_code=400, detail=f"shape must be one of {', '.join(CLEANUP_SHAPES)}")
    points = None
    if shape == "polygon":
        poly = polygon_points(payload.get("points"))
        if poly is None or len(poly) > CLEANUP_POLYGON_MAX:
            raise HTTPException(status_code=400, detail=f"a polygon needs 3 to {CLEANUP_POLYGON_MAX} points [x, y]")
        points = [[round(float(x), 1), round(float(y), 1)] for x, y in poly]
        # the box = the polygon's bounding box (whatever the client sent)
        box = [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)]
        if box[2] - box[0] < 3 or box[3] - box[1] < 3:
            raise HTTPException(status_code=400, detail="The selected area is too small.")
    entry = {"box": box} if mode == "clean" else {"box": box, "mode": mode}
    if shape != "rect":
        entry["shape"] = shape
    if points:
        entry["points"] = points
    if mode in TEXT_MODES:
        entry["lines"] = _text_lines(page_id, db, box, points)
        if not entry["lines"]:
            raise HTTPException(status_code=422, detail="No text was found in that area - draw it over the letters, "
                                "or use Redraw (AI) / Clean area for marks the OCR cannot read.")
    return _edit_cleanups(page_id, db, lambda cl: cl.append(entry), "cleanup_add", mode=None if mode == "clean" else mode,
                          shape=None if shape == "rect" else shape)


def _text_lines(page_id: int, db: Session, box: list, points: list | None = None) -> list:
    """
    Text-line polygons for an "Erase text" area (image coordinates, 1 decimal): the page's saved OCR lines whose
    centre lies in the area (in the polygon `points` when the area is one) - any owner, a skipped bubble too (its
    letters are on the page) - or, when there are none, what the OCR reads in the area now (text the page pass never saw).
    """
    x1, x2 = sorted((box[0], box[2]))
    y1, y2 = sorted((box[1], box[3]))
    contour = np.array(points, np.float32).reshape(-1, 1, 2) if points else None

    def inside(poly) -> bool:
        try:
            cx = sum(float(p[0]) for p in poly) / len(poly)
            cy = sum(float(p[1]) for p in poly) / len(poly)
        except (TypeError, ValueError, IndexError, ZeroDivisionError):
            return False
        if contour is not None:
            return cv2.pointPolygonTest(contour, (cx, cy), False) >= 0
        return x1 <= cx <= x2 and y1 <= cy <= y2

    def rounded(poly) -> list:
        return [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in poly]

    _, paths, ocr_data, _ = _edit_context(page_id, db)
    found = [rounded(l["box"]) for l in ocr_data.get("lines") or [] if l.get("box") and inside(l["box"])]
    if found:
        return found
    try:
        image = load_image_bgr(paths["raw"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Raw image not found")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    with OCR_LOCK, page_rotation(ocr_data.get("detect_rotation")):
        items = ocr_region(image, (x1, y1, x2, y2))
    return [rounded(it["box"]) for it in items if it.get("box") and inside(it["box"])]


@router.delete("/{page_id}/cleanups")
def remove_cleanups(page_id: int, all: bool = False, index: int | None = None, db: Session = Depends(get_db)):
    """Undo the last "Clean area" of the page (?all=true: every one of them; ?index=n: that one, 0 = the oldest)."""
    def change(cl):
        if not cl:
            raise HTTPException(status_code=404, detail="This page has no cleaned areas")
        if all:
            cl.clear()
        elif index is not None:
            if not 0 <= index < len(cl):
                raise HTTPException(status_code=404, detail="No such cleaned area (the page changed - reload it)")
            cl.pop(index)
        else:
            cl.pop()
    return _edit_cleanups(page_id, db, change, "cleanup_clear" if all else "cleanup_undo", index=None if all else index)


_SNAP_GRAY: dict = {}          # {(raw path, mtime): grey page} - only the last page; a user tries a few clicks in a row


def _snap_gray(raw_path: str):
    """The raw page in grey for snap_cut (cached for the next click on the same page)."""
    key = (raw_path, os.path.getmtime(raw_path))
    gray = _SNAP_GRAY.get(key)
    if gray is None:
        image = load_image_bgr(raw_path)
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
        _SNAP_GRAY.clear()
        _SNAP_GRAY[key] = gray
    return gray


@router.get("/{page_id}/trim/snap")
def snap_page_trim(page_id: int, y: float, reach: int | None = None, db: Session = Depends(get_db)):
    """
    Where "Crop page" would cut for a click on row y (services/page_trim.snap_cut) - read only. reach = how far the cut
    may move, in image pixels (the editor sends ~16 screen pixels at its zoom). The editor shows this row as the line
    before the user picks "Cut off everything above / below", then sends it with snap off.
    -> {"y": the row to cut at, "clicked": y, "height": page rows}
    """
    from services.page_trim import snap_cut
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    try:
        gray = _snap_gray(page_paths(page)["raw"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Raw image not found")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    clicked = int(round(max(0.0, min(float(y), gray.shape[0] - 1.0))))
    return {"y": snap_cut(gray, clicked, reach), "clicked": clicked, "height": int(gray.shape[0])}


@router.post("/{page_id}/trim")
def set_page_trim(page_id: int, payload: dict = Body(...), db: Session = Depends(get_db)):
    """
    The editor's "Crop page" (services/page_trim.py): the part of the page that is not the comic (a scanlation notice
    at the start / end of a chapter) is left out of the exports, not translated and not counted as work left.
      {"side": "above" | "below", "y": row, "snap": true}   cut everything above / below row y (original image pixels);
                                                            snap = move the cut into a plain band close by (gutter),
                                                            optional "reach" (image px); the editor snaps first (GET
                                                            trim/snap), shows that row and sends it with snap: false
      {"side": "above" | "below", "y": null}                take that side's cut back
      {"clear": true}                                       take both back
    Nothing is cut in a file: the JSON gets "trim" {top, bottom}. Bubbles whose middle is in a cut-off part are skipped
    ("trimmed"), the ones back in the page un-skipped, and the clean image is rebuilt when that changed a bubble.
    manual_ops: "trim" {side, y} / "trim_clear" {side}. Allowed while the page is being translated (the translation
    leaves bubbles skipped meanwhile alone), not during an OCR run of it.
    -> {"trim": {...} | null, "y": the row used (after snapping) | null, "cut": [bubble ids], "back": [bubble ids]}
    """
    from services.page_trim import set_cut, apply_trim, snap_cut, trim_of
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    clear = bool(payload.get("clear"))
    side = payload.get("side")
    y = payload.get("y")
    if not clear:
        if side not in ("above", "below"):
            raise HTTPException(status_code=400, detail="side must be 'above' or 'below' (or clear: true)")
        if y is not None:
            try:
                y = float(y)
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail="y must be a number (a row of the page) or null")
    try:
        image = load_image_bgr(paths["raw"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Raw image not found")
    except ImageLoadError as e:
        raise HTTPException(status_code=422, detail=str(e))
    height = image.shape[0]
    if not clear and y is not None and payload.get("snap", True):
        reach = payload.get("reach")
        reach = int(reach) if isinstance(reach, (int, float)) and not isinstance(reach, bool) else None
        y = snap_cut(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image, y, reach)
    if not _claim(page_id):
        raise HTTPException(status_code=409, detail="This page is being processed - wait for it to finish.")
    try:
        with page_json_lock(paths["json"]):
            ocr_data = load_page_json(paths["json"])
            if clear:
                had = trim_of(ocr_data)
                ocr_data.pop("trim", None)
                trim = None
                if had:
                    record_manual_op(ocr_data, "trim_clear", side="both")
            else:
                before = trim_of(ocr_data) or {}
                try:
                    trim = set_cut(ocr_data, side, y, height)
                except ValueError as e:
                    raise HTTPException(status_code=422, detail=str(e))
                if y is None:
                    if ("top" if side == "above" else "bottom") in before:
                        record_manual_op(ocr_data, "trim_clear", side=side)
                else:
                    record_manual_op(ocr_data, "trim", side=side, y=int(round(y)))
            changed = apply_trim(ocr_data.get("bubbles", []), trim)
            if changed["cut"] or changed["back"]:
                REOCR_UNDO.pop(page_id, None)
                try:
                    reinpaint_from_json(paths, ocr_data)     # skipped bubbles keep their original pixels, as always
                except Exception as e:                       # noqa: BLE001 - the cut itself is saved anyway
                    print(f"[TRIM] page {page_id}: clean image not rebuilt: {type(e).__name__}: {e}")
            write_page_json(paths["json"], ocr_data)
    finally:
        _release(page_id)
    return {"trim": trim, "y": None if (clear or y is None) else int(round(y)), **changed}


_SYNC_RUNNING: set[int] = set()
_SYNC_LOCK = threading.Lock()


def _claim(page_id: int) -> bool:
    """One pipeline run per page at a time (sync button, re-OCR and the background worker all share this)."""
    with _SYNC_LOCK:
        if page_id in _SYNC_RUNNING or is_queued_or_running(page_id):
            return False
        _SYNC_RUNNING.add(page_id)
        return True


def _release(page_id: int) -> None:
    with _SYNC_LOCK:
        _SYNC_RUNNING.discard(page_id)


def _process_page_pipeline(page_id: int, reocr: bool = False, translate: bool = True, detect_rotation: bool | None = None) -> dict:
    """The page run below, with its progress shown in the editor while it runs (services/run_progress.py)."""
    with run_progress.track(page_id, kind="reocr" if reocr else "process",
                            translate=translate and bool(get_setting("translation_on", True))):
        return _run_page_pipeline(page_id, reocr, translate, detect_rotation)


def _run_page_pipeline(page_id: int, reocr: bool = False, translate: bool = True, detect_rotation: bool | None = None) -> dict:
    """
    Runs the full OCR -> translate -> inpaint pipeline for one page and persists results. Opens its OWN DB session -
    required to be safe from a background thread. Sets page.status along the way ("processing" -> "processed",
    or "failed") so the frontend can poll and reflect real state.

    reocr=True   page already processed: OCR + inpainting run again, but translations / manual skips / corrected
                 source text of bubbles whose text did not change are CARRIED OVER (utils.bubble_post.carry_over),
                 only new or changed bubbles are translated. A failure leaves the old result and status intact.
    translate=False  OCR + inpainting only; the JSON is flagged pending_translation and the editor translates when the
                 page is OPENED - with all corrections made since (prefetch used to translate immediately, i.e.
                 BEFORE the user had corrected the previous page, which defeats the correction-memory idea).
    detect_rotation  the page's own choice for PaddleOCR's whole-image orientation step (Re-OCR dialog), stored in the
                 page JSON; None = keep the choice an earlier Re-OCR stored, or use the setting ocr_detect_page_rotation.
    """
    db = SessionLocal()
    previous_status = None
    try:
        page = db.query(Page).filter(Page.id == page_id).first()
        if not page:
            raise ValueError(f"Page {page_id} not found")

        previous_status = page.status
        page.status = "processing"
        db.commit()

        paths = page_paths(page)
        if not os.path.exists(paths["raw"]):
            raise ValueError(f"Raw image not found at {paths['raw']}")

        image = load_image_bgr(paths["raw"])   # raises ImageLoadError with the real reason (format sniffing + Pillow fallback)
        project_id = page.chapter.project_id
        protected = [t.source_term for t in load_glossary(project_id, db)]   # names the text cleanup must not touch

        old_data = load_page_json(paths["json"]) if reocr and os.path.exists(paths["json"]) else {}
        if detect_rotation is None and "detect_rotation" in old_data:
            detect_rotation = bool(old_data["detect_rotation"])

        busy_ocr = OCR_LOCK.locked()
        run_progress.step("ocr", "waiting for the OCR to finish another page" if busy_ocr else "",
                          code="ocr_wait" if busy_ocr else None)
        with OCR_LOCK:   # never two PaddleOCR runs at once (sync /process vs background worker)
            run_progress.note("")
            ocr_result = process_image(image, protected, detect_rotation=detect_rotation)
        # the page's own order survives Re-OCR; a new page takes the project's order ("Use this order for the whole
        # project", services/project_prefs.py) - before, prefetched pages fell back to the global setting
        page_order = old_data.get("bubble_order") or project_prefs.bubble_order(paths["project_dir"])
        if page_order in ("ttb", "rtl", "ltr") and page_order != get_setting("bubble_order", "ttb"):
            ocr_result["bubbles"] = bubble_edit.auto_order(ocr_result["bubbles"], page_order)

        old_bubbles = old_data.get("bubbles", [])
        carried = carry_over(old_bubbles, ocr_result["bubbles"]) if old_bubbles else set()
        if old_bubbles:          # typed-in bubbles (manual_text / own text) have no OCR lines: put them back
            carried |= keep_typed_bubbles(old_bubbles, ocr_result["bubbles"])
        # "Crop page" stays: the bubbles in the cut-off part are skipped again before anything is translated
        from services.page_trim import trim_of, apply_trim
        trim = trim_of(old_data)
        if trim:
            apply_trim(ocr_result["bubbles"], trim,
                       box_of=lambda b: to_original_coords(b["box_coords"]) if "box_coords" in b else b.get("box"))

        # A translation failure (no internet / DNS, exhausted keys, API outage) must NOT throw away minutes of GPU
        # OCR work: keep the bubbles with empty translations, mark the page processed and report the error - the
        # editor shows "(no AI translation)" and Retranslate re-runs ONLY the translation later.
        translation_error = None
        translation_error_info = None
        pending = False
        to_translate = [b for b in ocr_result["bubbles"] if b["bubble_id"] not in carried]
        # No usable key yet (first start): the page is read and cleaned and its translation WAITS - like a prefetched
        # page, translated when opened once a key is added - instead of ending in "no key could translate".
        no_keys = False
        if get_setting("translation_on", True) and translate:
            from routers.system import translation_keys
            no_keys = translation_keys()["usable_keys"] == 0
            if no_keys:
                translate = False
                print(f"[PIPELINE] page {page_id}: no usable translation key - OCR only, translation waits")
        if get_setting("translation_on", True) and translate:
            sent = sum(1 for b in to_translate if not b.get("skip") and (b.get("text") or "").strip())
            run_progress.step("translate", f"{sent} bubble(s)" if sent else "nothing new to translate",
                              code="bubbles" if sent else "nothing_new", n=sent)
            try:
                translate_bubbles(to_translate, project_id=project_id, page_id=page.id, db=db)
            except Exception as e:
                translation_error = f"{type(e).__name__}: {e}"
                translation_error_info = _error_info(e)
                # an editor reloaded meanwhile learns it from GET /status last_run (the answer went to the old page)
                run_progress.outcome(error=translation_error_info or {"message": translation_error, "kind": None})
                print(f"[PIPELINE] page {page_id}: translation FAILED, OCR result kept -> {translation_error}")
                db.rollback()
                for b in to_translate:
                    b.setdefault("translation", "")
        elif translate is False and get_setting("translation_on", True):
            # the bubbles the editor translates when the page is opened (retranslate?pending=true): only these - the
            # carried-over drafts of a Re-OCR stay (since 04.12.2026 a list; before, `true` = every bubble)
            pending = [b["bubble_id"] for b in to_translate if not b.get("skip") and not b.get("own_text")
                       and (b.get("text") or "").strip()]
            for b in to_translate:
                b.setdefault("translation", "")

        # What to erase: the line boxes of every non-skipped bubble (numbers / "?!" keep their original pixels), plus - inside
        # verified white bubbles - dark pixels no OCR box explained. Built BEFORE the JSON is saved because the analysis also
        # yields each bubble's interior_box / missed_text flag (shown in the editor). It is fail-safe: on any error the
        # plain box mask is used.
        run_progress.step("clean")
        boxes, bubble_targets = targets_from_result(ocr_result, to_original_coords)
        cleanups = old_data.get("cleanups") or []             # manual "Clean area" rectangles survive a Re-OCR
        try:
            mask, info, flats = build_erase_mask(image, boxes, bubble_targets, use_interior=get_setting("inpaint_use_interior", True),
                                                 cleanups=cleanups)
            apply_info(ocr_result["bubbles"], info)
        except Exception as e:
            print(f"[PIPELINE] page {page_id}: interior analysis failed ({type(e).__name__}: {e}) - erasing OCR boxes only")
            mask, _, flats = build_erase_mask(image, boxes, None, use_interior=False, mode="box", cleanups=cleanups)

        # the user's manual fixes so far survive a Re-OCR, and the Re-OCR itself is one (the user asked for it)
        ops_holder = {"manual_ops": list(old_data.get("manual_ops") or [])}
        if reocr and old_data:
            record_manual_op(ops_holder, "reocr_page", detect_rotation=detect_rotation)

        run_progress.step("save")
        os.makedirs(paths["out_dir"], exist_ok=True)
        save_ocr_json(paths["out_dir"], paths["file_base_name"], ocr_result, pending_translation=pending,
                      detect_rotation=detect_rotation, cleanups=cleanups, bubble_order=page_order,
                      manual_ops=ops_holder["manual_ops"], trim=trim)
        write_image(paths["image"], inpaint(image, mask, flats))

        page.status = "processed"
        db.commit()
        LAST_ERRORS.pop(page_id, None)

        skipped = sum(1 for b in ocr_result["bubbles"] if b.get("skip"))
        return {"page_id": page_id, "bubble_count": len(ocr_result["bubbles"]), "skipped": skipped,
                "carried_over": len(carried), "translation_error": translation_error,
                "translation_error_info": translation_error_info, "pending_translation": bool(pending), "no_keys": no_keys}
    except Exception as e:
        LAST_ERRORS[page_id] = f"{type(e).__name__}: {e}"
        db.rollback()
        page = db.query(Page).filter(Page.id == page_id).first()
        if page:
            # failed Re-OCR of a page that was fine must not turn it into a "failed" page
            page.status = "processed" if (reocr and previous_status == "processed") else "failed"
            db.commit()
        raise
    finally:
        db.close()


def _run_sync(page_id: int, **kwargs) -> dict:
    busy = run_progress.running(page_id)            # a retranslation waiting for its answer (it does not claim)
    if busy:
        raise HTTPException(status_code=409, detail=BUSY_MESSAGES.get(busy, BUSY_MESSAGES["process"]))
    if not _claim(page_id):
        raise HTTPException(status_code=409, detail="This page is already being processed - wait for it to finish.")
    try:
        return _process_page_pipeline(page_id, **kwargs)
    except ImageLoadError as e:                      # file exists but is not a decodable image: NOT a 404
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pipeline failed: {e}")
    finally:
        _release(page_id)


@router.post("/{page_id}/process")
def process_page(page_id: int, translate_later: bool = False, db: Session = Depends(get_db)):
    """
    Run OCR -> translation -> inpainting for one page, synchronously - blocks until done. Used by the editor's manual
    "Run OCR + translation" button. See /process-async for the non-blocking background variant.
    translate_later=true (the editor since 04.12.2026): OCR + cleaning only, the page is marked pending_translation and
    the editor translates it right after it opens - the page can be cleaned / edited while the translation server is
    slow (before, the cleaning step waited for the translation: up to 2 minutes on an overloaded Gemini).
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    RETRANSLATE_UNDO.pop(page_id, None)
    result = _run_sync(page_id, translate=not translate_later)
    message = "Page processed"
    if result.get("translation_error"):
        message += " - BUT translation failed (OCR kept). Fix the connection/keys, then click Retranslate."
    return {"message": message, **result}


@router.post("/{page_id}/reocr")
def reocr_page(page_id: int, payload: dict | None = Body(default=None), translate_later: bool = False,
               db: Session = Depends(get_db)):
    """
    Run OCR + inpainting AGAIN on an already processed page (changed ignore patterns / text-cleanup options, bad OCR,
    old page without line data). Translations and manual edits of bubbles whose text is unchanged are carried over;
    new / changed bubbles are translated. Blocks until done.
    Optional {"detect_rotation": true | false}: the whole page scan is (not) rotated - see ocr_pipeline.PageOCR.
    translate_later=true (the editor since 04.12.2026): the new / changed bubbles are listed in pending_translation and
    the editor translates them after the page is shown again (as /process).
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    detect = (payload or {}).get("detect_rotation")
    REOCR_UNDO.pop(page_id, None)                   # bubbles get new ids: an old snapshot could hit another bubble
    RETRANSLATE_UNDO.pop(page_id, None)
    result = _run_sync(page_id, reocr=True, detect_rotation=None if detect is None else bool(detect),
                       translate=not translate_later)
    msg = f"Re-OCR done: {result['bubble_count']} bubble(s), {result['carried_over']} kept their translation"
    if result.get("translation_error"):
        msg += " - BUT translating the new ones failed (use Retranslate)."
    return {"message": msg, **result}


@router.post("/{page_id}/process-async")
def process_page_async(page_id: int, translate: bool = True, db: Session = Depends(get_db)):
    """
    Non-blocking variant of /process: schedules the pipeline on the background worker (services/job_queue.py) and
    returns immediately. Used to prefetch the next page: with translate=false only OCR + inpainting run and the
    translation happens when the page is opened (see _process_page_pipeline).
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")

    if page.status == "processed":
        return {"message": "Already processed", "page_id": page_id, "status": "processed"}

    if not os.path.exists(page_paths(page)["raw"]):
        raise HTTPException(status_code=404, detail="Raw image not found")

    scheduled = enqueue_page_processing(page_id, lambda: _process_page_pipeline(page_id, translate=translate))

    if scheduled:
        page.status = "queued"
        db.commit()
        return {"message": "Queued for background processing", "page_id": page_id, "status": "queued"}
    return {"message": "Already queued or running", "page_id": page_id, "status": page.status}


def _page_lock(page_id: int, db: Session):
    """page_json_lock of this page's JSON (services/page_export.py) - for code that reads the JSON in a helper."""
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    return page_json_lock(page_paths(page)["json"])


def _edit_context(page_id: int, db: Session):
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    protected = [t.source_term for t in load_glossary(page.chapter.project_id, db)]
    return page, paths, load_page_json(paths["json"]), protected


def _run_bubble_edit(page_id: int, db: Session, operation, op: str | None = None, note=None):
    """
    Shared shell of the manual bubble operations: load JSON + raw image, run `operation(ocr_data, image, protected)`
    (OCR calls inside it are serialised with OCR_LOCK), rebuild the clean image from the NEW lines, save the JSON.
    `op` names the operation in the page's manual_ops; `note(result)` -> dict adds its details (bubble ids, pieces).
    """
    if not _claim(page_id):
        raise HTTPException(status_code=409, detail="This page is being processed - wait for it to finish.")
    REOCR_UNDO.pop(page_id, None)                   # see REOCR_UNDO: only the edit right after a re-read can be undone
    try:
        with _page_lock(page_id, db):           # read inside: a save / retranslation meanwhile is not overwritten
            _, paths, ocr_data, protected = _edit_context(page_id, db)
            try:
                image = load_image_bgr(paths["raw"])
            except FileNotFoundError:
                raise HTTPException(status_code=404, detail="Raw image not found")
            except ImageLoadError as e:
                raise HTTPException(status_code=422, detail=str(e))
            try:
                with OCR_LOCK, page_rotation(ocr_data.get("detect_rotation")):   # bubble re-reads follow the page's choice
                    result = operation(ocr_data, image, protected)
            except bubble_edit.BubbleEditError as e:
                raise HTTPException(status_code=e.status, detail=str(e))

            reinpainted = False
            try:
                reinpainted = reinpaint_from_json(paths, ocr_data)
            except Exception as e:
                print(f"[REINPAINT] failed after bubble edit: {type(e).__name__}: {e}")
            if op:
                try:
                    detail = note(result) if note else {}
                except Exception:                         # a missing key in the result must never fail the user's edit
                    detail = {}
                record_manual_op(ocr_data, op, **detail)
            write_page_json(paths["json"], ocr_data)
            return {**result, "reinpainted": reinpainted}
    finally:
        _release(page_id)


@router.post("/{page_id}/bubbles/{bubble_id}/reocr")
def reocr_bubble(page_id: int, bubble_id: str, payload: dict | None = Body(default=None), db: Session = Depends(get_db)):
    """
    Read ONE bubble again: its whole interior (flood fill) is OCR'd as a single crop and replaces the bubble's text and
    lines. For bubbles the page pass only half read (lines 1, 2, 4, 6 found, 3 and 5 missing). The previous text is kept in
    text_raw ("Use raw OCR" in the editor brings it back); the translation is left alone - the editor offers Retranslate.
    """
    box = (payload or {}).get("box")      # optional: the area the user drew (bubble whose detected box misses a line)
    if box is not None and not (isinstance(box, (list, tuple)) and len(box) == 4):
        raise HTTPException(status_code=400, detail="box must be [x1, y1, x2, y2]")

    def operation(data, image, prot):
        snap = bubble_edit.snapshot_bubble(data, bubble_id)
        return {**bubble_edit.reocr_bubble(data, bubble_id, image, ocr_region, prot, box),
                "previous_text": snap["bubble"]["text"], "_snap": snap}

    result = _run_bubble_edit(page_id, db, operation,
                              op="reocr_bubble", note=lambda r: {"bubble": bubble_id, "drawn_box": True if box else None,
                                                                  "text_changed": bool(r.get("text_changed"))})
    REOCR_UNDO[page_id] = {"bubble_id": bubble_id, "snap": result.pop("_snap"), "at": time.time()}
    if result.get("text_changed"):
        _follow_source(db, page_id, bubble_id, result["previous_text"], result["bubble"]["text"])
    return {**result, "can_undo": True}


@router.post("/{page_id}/bubbles/{bubble_id}/reocr/undo")
def undo_reocr_bubble(page_id: int, bubble_id: str, db: Session = Depends(get_db)):
    """
    Undo the last re-read of this bubble (text, box and text lines back as they were; the translation stays) - offered
    by the editor right after Re-OCR bubble / Set area & re-OCR. Any other edit of the page in between makes it 409.
    """
    entry = REOCR_UNDO.get(page_id)
    if not entry or entry["bubble_id"] != bubble_id or time.time() - entry["at"] > REOCR_UNDO_SECONDS:
        raise HTTPException(status_code=409, detail="Nothing to undo: only the last re-read of a bubble can be undone, "
                                                    "right after it (before any other change of the page).")
    snap = entry["snap"]

    def operation(data, image, prot):
        before = next((b["text"] for b in data.get("bubbles", []) if b["bubble_id"] == bubble_id), "")
        return {"bubble": bubble_edit.restore_bubble(data, snap), "text_before_undo": before}

    result = _run_bubble_edit(page_id, db, operation, op="reocr_undo", note=lambda r: {"bubble": bubble_id})
    _follow_source(db, page_id, bubble_id, result.get("text_before_undo", ""), result["bubble"]["text"])
    return result


@router.post("/{page_id}/bubbles/reorder")
def reorder_bubbles(page_id: int, payload: dict, db: Session = Depends(get_db)):
    """
    Change the order of the bubbles (the order the translator reads them and the LLM receives them):
    {"order": [bubble ids...]} for an explicit order or {"auto": "ttb" | "rtl" | "ltr"} (see bubble_edit.auto_order).
    With "auto", "scope": "chapter" | "project" sorts every processed page of this page's chapter / project the same
    way ({"pages": n}). Ids are not renamed; nothing is re-translated or re-inpainted.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    scope = payload.get("scope")
    if scope in ("chapter", "project"):
        mode = payload.get("auto")
        if mode not in ("ttb", "rtl", "ltr"):
            raise HTTPException(status_code=400, detail="auto must be ttb, rtl or ltr")
        chapters = page.chapter.project.chapters if scope == "project" else [page.chapter]
        if scope == "project":           # pages OCR'd later (prefetch, new chapters) get the same order
            project_prefs.save(page.chapter.project.workspace_path, {"bubble_order": mode})
        done = 0
        for ch in chapters:
            for p in ch.pages:
                pp = page_paths(p)
                if p.status != "processed" or not os.path.exists(pp["json"]):
                    continue
                with page_json_lock(pp["json"]):
                    data = load_page_json(pp["json"])
                    bubble_edit.reorder_bubbles(data, auto=mode)
                    if p.id == page.id:      # one click: counted once, on the page it was made from
                        record_manual_op(data, "reorder", how=mode, scope=scope)
                    write_page_json(pp["json"], data)
                done += 1
        return {"pages": done}
    paths = page_paths(page)
    if not os.path.exists(paths["json"]):
        raise HTTPException(status_code=404, detail="Page has not been OCR-processed yet")
    with page_json_lock(paths["json"]):
        ocr_data = load_page_json(paths["json"])
        before = [b["bubble_id"] for b in ocr_data.get("bubbles", [])]
        try:
            order = bubble_edit.reorder_bubbles(ocr_data, payload.get("order"), payload.get("auto"))
        except bubble_edit.BubbleEditError as e:
            raise HTTPException(status_code=e.status, detail=str(e))
        if [b["bubble_id"] for b in ocr_data.get("bubbles", [])] != before:
            record_manual_op(ocr_data, "reorder", how="manual" if payload.get("order") else payload.get("auto"))
        write_page_json(paths["json"], ocr_data)
    return {"order": order}


@router.post("/{page_id}/bubbles")
def add_bubble(page_id: int, payload: dict, db: Session = Depends(get_db)):
    """
    Add a bubble from a rectangle the user drew over text the OCR never saw: {"box": [x1, y1, x2, y2]} (image
    coordinates). With "text": "..." nothing is read - the bubble gets the text the user typed (drawn sound effects
    the OCR cannot read; manual_ops "add_bubble_manual"; "translate": false = the user chose to type the translation
    without asking the AI, kept in the op as translate=False). With "own_text": "..." the bubble holds the user's own text
    in the target language, nothing to read or translate (2026-11-22): "own_kind": "note" (default) = a translator's
    note (manual_ops "add_note"), "target" = the translation of lettering the OCR could not read, typed straight in
    the target language (manual_ops "add_own_text").
    """
    box = payload.get("box")
    if not (isinstance(box, (list, tuple)) and len(box) == 4):
        raise HTTPException(status_code=400, detail="box must be [x1, y1, x2, y2]")
    typed = payload.get("text")
    if typed is not None and not isinstance(typed, str):
        raise HTTPException(status_code=400, detail="text must be a string")
    own = payload.get("own_text")
    if own is not None and not isinstance(own, str):
        raise HTTPException(status_code=400, detail="own_text must be a string")
    own_kind = payload.get("own_kind") or "note"
    if own is not None and own_kind not in bubble_edit.OWN_KINDS:
        raise HTTPException(status_code=400, detail=f"own_kind must be one of {', '.join(bubble_edit.OWN_KINDS)}")
    op = (("add_own_text" if own_kind == "target" else "add_note") if own is not None
          else "add_bubble" if typed is None else "add_bubble_manual")
    no_ai = typed is not None and own is None and payload.get("translate") is False

    def note(r):
        fields = {"bubble": r["bubble"]["bubble_id"]}
        if no_ai:
            fields["translate"] = False
        return fields

    return _run_bubble_edit(page_id, db,
                            lambda data, image, prot: bubble_edit.add_bubble(data, box, image, ocr_region, prot,
                                                                             manual_text=typed, own_text=own,
                                                                             own_kind=own_kind),
                            op=op, note=note)


@router.post("/{page_id}/bubbles/{bubble_id}/merge")
def merge_bubble(page_id: int, bubble_id: str, payload: dict, db: Session = Depends(get_db)):
    """
    Merge bubbles into this one (one speech bubble the OCR cut into pieces):
      {"with": other_id | [other ids...], "order": [all ids, optional], "preview": false}
    The joined text follows the reading-order setting unless "order" gives it explicitly. "preview": true returns
    {order, text, translation, covered} and changes nothing (the editor's merge dialog).
    """
    other = payload.get("with")
    others = [str(o) for o in other] if isinstance(other, list) else ([str(other)] if other else [])
    if not others:
        raise HTTPException(status_code=400, detail="'with' (the other bubble_id or a list of ids) is required")
    order = payload.get("order")
    if order is not None and not (isinstance(order, list) and all(isinstance(i, str) for i in order)):
        raise HTTPException(status_code=400, detail="order must be a list of bubble ids")
    if payload.get("preview"):
        _, _, ocr_data, _ = _edit_context(page_id, db)
        try:
            return bubble_edit.merge_preview(ocr_data, bubble_id, others, order)
        except bubble_edit.BubbleEditError as e:
            raise HTTPException(status_code=e.status, detail=str(e))
    return _run_bubble_edit(page_id, db, lambda data, image, prot: bubble_edit.merge_bubbles(data, bubble_id, others, image, order),
                            op="merge", note=lambda r: {"bubble": bubble_id, "pieces": 1 + len(r.get("removed_ids") or others)})


@router.get("/{page_id}/bubbles/{bubble_id}/lines")
def bubble_lines(page_id: int, bubble_id: str, db: Session = Depends(get_db)):
    """The bubble's text lines [{line_id, box, text}] in reading order - the editor's Split mode draws and picks them."""
    _, _, ocr_data, _ = _edit_context(page_id, db)
    if ocr_data.get("lines") is None:
        raise HTTPException(status_code=409, detail="This page was processed before line data was saved - use Re-OCR once.")
    try:
        return {"lines": bubble_edit.bubble_lines(ocr_data, bubble_id)}
    except bubble_edit.BubbleEditError as e:
        raise HTTPException(status_code=e.status, detail=str(e))


@router.post("/{page_id}/bubbles/{bubble_id}/split")
def split_bubble(page_id: int, bubble_id: str, payload: dict, db: Session = Depends(get_db)):
    """
    Split a bubble in two: {"new_lines": [line ids of the NEW bubble], "preview": false}. No translation request - the
    existing translation is divided (bubble_edit.split_translation); "preview": true returns the pieces and changes nothing.
    With "target": bubble_id the picked lines (and their part of the translation) go into that existing bubble instead.
    "translations": [first part, second part] (reading order) = the cut of the translation the user chose in the dialog.
    """
    new_lines = payload.get("new_lines")
    translations = payload.get("translations")
    if not (isinstance(new_lines, list) and new_lines and all(isinstance(i, str) for i in new_lines)):
        raise HTTPException(status_code=400, detail="new_lines must be a non-empty list of line ids")
    target = payload.get("target")                 # an existing bubble: MOVE the lines there instead of a new bubble
    if target is not None:
        if not isinstance(target, str):
            raise HTTPException(status_code=400, detail="target must be a bubble id")
        if payload.get("preview"):
            _, _, ocr_data, _ = _edit_context(page_id, db)
            try:
                return bubble_edit.move_lines_preview(ocr_data, bubble_id, new_lines, target, translations)
            except bubble_edit.BubbleEditError as e:
                raise HTTPException(status_code=e.status, detail=str(e))
        return _run_bubble_edit(page_id, db, lambda data, image, prot: bubble_edit.move_lines(
            data, bubble_id, new_lines, target, image, ocr_region, prot, translations),
            op="move_lines", note=lambda r: {"bubble": bubble_id, "target": target, "lines": len(new_lines),
                                             "translation_cut": "manual" if translations else r.get("method")})
    if payload.get("preview"):
        _, _, ocr_data, _ = _edit_context(page_id, db)
        try:
            return bubble_edit.split_preview(ocr_data, bubble_id, new_lines, translations)
        except bubble_edit.BubbleEditError as e:
            raise HTTPException(status_code=e.status, detail=str(e))
    return _run_bubble_edit(page_id, db, lambda data, image, prot: bubble_edit.split_bubble(
        data, bubble_id, new_lines, image, ocr_region, prot, translations),
        op="split", note=lambda r: {"bubble": bubble_id, "new": r.get("new"), "lines": len(new_lines),
                                    "translation_cut": "manual" if translations else r.get("method")})


@router.post("/{page_id}/run/cancel")
def cancel_page_run(page_id: int):
    """
    Stop waiting for the translation of the run going on for this page (a page run's translate step, or a page
    retranslation): the key pool stops at its next check (within ~0.25 s, also in the middle of a request) and the run
    goes on without it - a new page keeps its OCR result like after any translation failure. {"cancelled": false} =
    no run of this page is going on (it already ended).
    """
    return {"cancelled": run_progress.cancel(page_id)}


@router.get("/{page_id}/status")
async def get_page_status(page_id: int, db: Session = Depends(get_db)):
    """
    Lightweight polling endpoint - the page's current status string, the run going on now (`progress`) and, when none
    goes on, how the last one ended in the last 10 minutes (`last_run`: {"kind", "ended", "ok", "error"?: {"message",
    "kind", ...}, "cancelled", "bubble"?}) - an editor reloaded during a slow translation follows it and reports it.
    """
    page = db.query(Page).filter(Page.id == page_id).first()
    if not page:
        raise HTTPException(status_code=404, detail="Page not found")
    progress = run_progress.snapshot(page_id)
    return {
        "page_id": page_id,
        "status": page.status,
        "error": LAST_ERRORS.get(page_id) if page.status == "failed" else None,
        "raw_path": page_paths(page)["raw"],   # editor: "Show file" button on the failed-page screen
        "progress": progress,                  # step / counter / elapsed of a run going on now, else None
        "last_run": None if progress else run_progress.last(page_id),
    }
