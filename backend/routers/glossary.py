
# backend/routers/glossary.py

"""
API Router for the deterministic term-base (glossary): CRUD on fixed
English->Polish term pairs, plus a suggestion endpoint that mines
existing Corrections for recurring patterns (see services/glossary_service.py).
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from core.database import get_db
from models.models import Project, GlossaryTerm
from datetime import datetime, timezone
from services.glossary_service import suggest_glossary_terms, get_term_usage, term_usage_counts
from services.terminology import extract_terms_llm

router = APIRouter(prefix="/glossary", tags=["Glossary"])

# GlossaryTerm.origin values; "import" (last) only comes from a glossary file
ORIGINS = ("manual", "scan", "ai", "edit", "import")


@router.get("/by-project/{project_id}")
async def list_terms(project_id: int, db: Session = Depends(get_db)):
    """
    List every glossary term for a project. used / last_used: translated bubbles where the term fired (read from the
    translation logs, services/glossary_service.term_usage_counts) - occurrences is something else: in how many
    corrections a suggested term was seen when it was added.
    """
    terms = (
        db.query(GlossaryTerm)
        .filter(GlossaryTerm.project_id == project_id)
        .order_by(GlossaryTerm.source_term)
        .all()
    )
    usage = term_usage_counts(project_id, db)
    return [
        {"id": t.id, "source_term": t.source_term, "target_term": t.target_term,
         "auto_detected": t.auto_detected, "occurrences": t.occurrences,
         "origin": t.origin, "proposed_term": t.proposed_term,
         "used": usage.get(t.source_term.lower(), {}).get("used", 0),
         "last_used": usage.get(t.source_term.lower(), {}).get("last_used"),
         "created_at": t.created_at.isoformat() if t.created_at else None}   # "Added" column / sort on the Memory page
        for t in terms
    ]


@router.post("/by-project/{project_id}")
async def add_term(project_id: int, payload: dict, db: Session = Depends(get_db)):
    """Add a new glossary term (manual entry, or confirming a suggestion)."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    source_term = (payload.get("source_term") or "").strip()
    target_term = (payload.get("target_term") or "").strip()
    if not source_term or not target_term:
        raise HTTPException(status_code=400, detail="source_term and target_term are required")

    duplicate = (
        db.query(GlossaryTerm)
        .filter(GlossaryTerm.project_id == project_id)
        .all()
    )
    for existing_term in duplicate:
        if existing_term.source_term.strip().lower() == source_term.lower():
            raise HTTPException(
                status_code=409,
                detail=f"'{existing_term.source_term}' is already in the glossary "
                       f"(-> '{existing_term.target_term}'). Delete it first to change the translation.",
            )

    auto = bool(payload.get("auto_detected", False))
    # "edit" = accepted from the editor's "Add to glossary?" box right after a save (since 2026-11-19; before that the
    # box stored "scan", the same as Memory -> Glossary -> Scan)
    origin = payload.get("origin") if payload.get("origin") in ORIGINS[:-1] else ("scan" if auto else "manual")
    proposed = (payload.get("proposed_term") or "").strip() or None
    term = GlossaryTerm(
        project_id=project_id, source_term=source_term, target_term=target_term,
        auto_detected=auto, occurrences=payload.get("occurrences", 1),
        origin=origin, proposed_term=proposed if origin != "manual" else None,
    )
    db.add(term)
    db.commit()
    db.refresh(term)
    return {"message": "Term added", "id": term.id}


@router.delete("/{term_id}")
async def delete_term(term_id: int, db: Session = Depends(get_db)):
    """Remove a glossary term - it stops being injected into future translations."""
    term = db.query(GlossaryTerm).filter(GlossaryTerm.id == term_id).first()
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    db.delete(term)
    db.commit()
    return {"message": "Term deleted"}


@router.get("/suggestions/{project_id}")
async def get_suggestions(project_id: int, min_occurrences: int = 2, db: Session = Depends(get_db)):
    """Mine existing Corrections for recurring term-level fixes the user could promote to the glossary."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return suggest_glossary_terms(project_id, db, min_occurrences)

@router.post("/suggestions/{project_id}/llm")
def get_llm_suggestions(project_id: int, db: Session = Depends(get_db)):
    """
    LLM bilingual term extraction over the latest corrections (ONE provider request - services/terminology.py).
    Finds what the cheap heuristic cannot: translated (not transliterated) terms such as DRAGOONS -> JEZDZCY WYWERN.
    Suggestions only - nothing is saved until the user accepts one.
    """
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    from services.providers import get_provider
    try:
        return extract_terms_llm(project_id, db, get_provider())
    except RuntimeError as e:          # the key pool's own summary (no key could translate) - already readable
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Term extraction failed: {type(e).__name__}: {e}")


@router.get("/{term_id}/usage")
async def term_usage(term_id: int, db: Session = Depends(get_db)):
    """Every logged translation where this glossary term actually fired - for the glossary panel's expandable usage view."""
    term = db.query(GlossaryTerm).filter(GlossaryTerm.id == term_id).first()
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    return get_term_usage(term, term.project_id, db)


@router.get("/export/{project_id}")
async def export_glossary(project_id: int, db: Session = Depends(get_db)):
    """Dump every glossary term for a project as plain JSON, mirrors corrections export."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    terms = db.query(GlossaryTerm).filter(GlossaryTerm.project_id == project_id).all()
    return {
        "project_name": project.name,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "terms": [
            {"source_term": t.source_term, "target_term": t.target_term,
             "auto_detected": t.auto_detected, "occurrences": t.occurrences,
             "origin": t.origin, "proposed_term": t.proposed_term}
            for t in terms
        ],
    }


@router.post("/import/{project_id}")
async def import_glossary(project_id: int, payload: dict, db: Session = Depends(get_db)):
    """Re-import an exported glossary. Skips (source_term, target_term) pairs that already exist."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    existing = {
        (t.source_term.lower(), t.target_term.lower())
        for t in db.query(GlossaryTerm).filter(GlossaryTerm.project_id == project_id).all()
    }

    added = 0
    for row in payload.get("terms", []):
        source_term = (row.get("source_term") or "").strip()
        target_term = (row.get("target_term") or "").strip()
        if not source_term or not target_term:
            continue
        key = (source_term.lower(), target_term.lower())
        if key in existing:
            continue

        db.add(GlossaryTerm(
            project_id=project_id, source_term=source_term, target_term=target_term,
            auto_detected=row.get("auto_detected", False), occurrences=row.get("occurrences", 1),
            # a file written by this app keeps where the term came from; any other file = "import"
            origin=row.get("origin") if row.get("origin") in ORIGINS else "import",
            proposed_term=(row.get("proposed_term") or None),
        ))
        existing.add(key)
        added += 1

    db.commit()
    return {"message": f"Imported {added} term(s).", "added": added}