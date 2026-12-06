
# backend/services/translation_service.py

"""
LLM Translation Service Module
______________________________

This module acts as the localization (translation) engine for the application,
bridging the gap between the extracted OCR text and a pluggable LLM translation
backend (see services/providers/). It is responsible for context-aware,
English-to-Polish translation of manga and comic speech bubbles.

Key Architectural Features:
    1. Pluggable Backend: Delegates the actual API call to whichever provider
       is configured as active (see services/providers/__init__.py).
    2. Batch Processing: Aggregates all text bubbles from a page into a single
       provider call (the other bubbles are each other's context).
    3. Translation-Memory Injection (adaptive MT by in-context learning, Moslem 2024 ch. 4): before translating,
       each bubble's source is looked up in the project's TM (services/memory_service.py). Two lanes:
         - longer text ("fuzzy" lane): up to MEMORY_TOP_K similar entries injected as "examples" -
           EN -> PL PAIRS with similarity, kind (corrected / approved) and, for corrections, the rejected AI text;
         - short text ("exact" lane: interjections, sound effects): the user's latest
           translation of that EXACT line is injected as "exact".
    4. Terminology: glossary terms found in the source are injected per bubble; afterwards every output is checked
       for each term (inflection-tolerant, services/terminology.py) and bubbles that missed one get ONE extra
       post-editing call that inserts the term and keeps the rest (glossary_postedit).
    5. Case: an ALL-CAPS source gets an ALL-CAPS translation (translation_match_case) - deterministic, in code.
    6. Zero-Shot vs. Memory-Injected Logging (the thesis experiment): for bubbles with a memory match, a
       counterfactual is translated with the IDENTICAL payload minus the memory fields - same glossary, same page
       context (the other bubbles ride along as context_only). Only memory differs, so a difference between the
       two outputs is the memory effect, not a glossary or context effect. memory_ab_sample_rate limits how many
       runs pay for that second call. Both sides are compared on the MODEL output (before post-editing / case
       normalization: TranslationLog.injection_json["model_output"]); output_text is what was shown.
    7. Full provenance per bubble in TranslationLog.injection_json (see _injection_record) and memory_lane.
       Since 2026-11-05 also "memory_probe" on EVERY bubble (hit or not): size of the project memory at that moment,
       the threshold settings, entries compared and the best similarity even below the threshold - the data for
       "how does the hit rate grow with the memory, and which threshold would fire how often".
       Since 2026-11-07 also "temperature" (shown and counterfactual rows alike): the sampling temperature of the
       call. Older logs were filled in with 0.4 afterwards (scripts/backfill_log_temperature.py, marked
       "temperature_backfilled").
       Since 2026-11-21 Gemini rows (shown and counterfactual) also carry what the request set for thinking:
       "thinking_level" (minimal / low / medium / high sent to Gemini 3+, None = no level sent - a 2.5 budget or the
       model default) and "thinking_budget" (only when a 2.5 budget was sent); plus "temperature_ignored": true when
       the model that answered ignores temperature (Gemini 3.6 Flash, 3.5 Flash-Lite and later) - "temperature" of
       such a row is the setting, it had no effect. Rows without these keys: older rows or other providers.
       Since 2026-11-11 "retry" on a bubble the first answer left empty: "alone" (asked once more without the other
       bubbles, same key) or "other_id" (the only answer carried another id). Before, such a bubble stayed empty.
    8. Optional DB Context: project_id/page_id/db are optional. Without them translation still runs, just without
       memory, glossary or logging (e.g. test_main.py's test_ocr_from_path()).
    9. The same text twice on a page (since 2026-11-22, asked by the user): bubbles of one call whose source is
       identical (whitespace collapsed, case kept) are sent ONCE - the first of them; the others get its translation
       (their own case rule applied). They have no TranslationLog row of their own (the model never saw them) - the
       first bubble's row lists them in injection_json["same_text_bubbles"] - no memory lookup and no reuse count.
       batch_size counts the bubbles actually sent. Before, "HAH" x 6 on a page was six entries of one request.
"""

import json
import random
import uuid
from sqlalchemy.orm import Session

from core.config import get_setting, get_active_model_name   # LIVE values: Settings page applies without a restart
from models.models import Correction, TranslationLog
from services.memory_service import find_top_matches, is_short_phrase, entry_kind, memory_text
from services.glossary_service import load_glossary, match_glossary
from services.terminology import missing_terms, postedit_missing_terms
from services.providers import get_provider
from services import run_progress


def is_caps_line(text: str) -> bool:
    """>= 90% of the letters are upper case (OCR sometimes reads one 'Is' in an all-caps line)."""
    letters = [c for c in (text or "") if c.isalpha()]
    if len(letters) < 2:
        return False
    upper = sum(1 for c in letters if c.isupper())
    return upper / len(letters) >= 0.9


_KEEP_CASE = {"µ", "μ"}      # micro sign / Greek mu: a unit prefix ("92 μg/dL"), never a letter of the text


def caps(text: str) -> str:
    """
    upper() of a Polish text for an ALL-CAPS line (ą->Ą, ż->Ż...) - except the micro sign: "μ".upper() is the Greek
    capital "Μ", which reads as a Latin M ("92 ΜG/DL" in a medical caption, Black Jack test project, 22.11.2026).
    """
    return "".join(c if c in _KEEP_CASE else c.upper() for c in text)


def match_case(source: str, translation: str) -> str:
    """Upper-case the translation of an ALL-CAPS source line (see caps())."""
    if translation and is_caps_line(source) and translation != caps(translation):
        return caps(translation)
    return translation


def _example(correction: Correction, score: float) -> dict:
    """One memory example as the model sees it: an EN -> PL pair (+ what the user rejected, for corrections)."""
    en = memory_text(correction.source_text) or correction.source_text
    pl = correction.final_translation
    kind = entry_kind(correction)
    if is_caps_line(en):
        pl = caps(pl)
    ex = {"en": en, "pl": pl, "similarity": round(float(score), 2), "kind": kind}
    rejected = (correction.ai_translation or "").strip()
    if kind == "corrected" and rejected and rejected.lower() != correction.final_translation.strip().lower():
        ex["rejected"] = caps(rejected) if is_caps_line(en) else rejected
    return ex


def _memory_payload_fields(bubble: dict, found: list[tuple] | None) -> dict:
    """
    Memory-related keys for one bubble's provider payload entry:
    "exact" (one verbatim translation) for the short-phrase lane, or
    "examples" (EN -> PL pairs, best first) for the fuzzy lane. Empty dict when the bubble has no memory match.
    """
    if not found:
        return {}
    if is_short_phrase(bubble["text"]):
        exact = found[0][0].final_translation
        return {"exact": caps(exact) if is_caps_line(bubble["text"]) else exact}
    return {"examples": [_example(c, s) for c, s in found]}


def _lane(bubble: dict, found) -> str | None:
    if not found:
        return None
    return "exact" if is_short_phrase(bubble["text"]) else "fuzzy"


def translate_bubbles(
    bubbles: list[dict],
    project_id: int | None = None,
    page_id: int | None = None,
    db: Session | None = None,
    context: list[dict] | None = None,
) -> list[dict]:
    """
    Translate extracted speech bubble texts via the active LLM provider, with translation-memory examples,
    glossary terms, terminology post-editing and A/B logging (see module docstring).

    Params:
        bubbles (list[dict]): A list of bubble dictionaries. Each dictionary must
                              contain at least 'bubble_id' and 'text'.
        project_id (int | None): Scopes memory / glossary lookups to this project. Skipped entirely if None.
        page_id (int | None): Used to tag logged TranslationLog rows with their
                          source page. Required (together with db) for logging.
        db (Session | None): Active SQLAlchemy session, used for lookups and logging.
        context (list[dict] | None): neighbouring bubbles sent as context_only (single-bubble retranslation).

    Returns:
        list[dict]: The original list of bubbles, mutated to include a new
                    'translation' field containing the localized Polish text.
    """
    if not bubbles:
        return bubbles

    # Bubbles flagged skip (page numbers, "?!", "...": see utils/bubble_post.py) and empty ones are never sent to
    # the LLM, never logged and never counted as memory hits.
    for b in bubbles:
        if b.get("skip") or not (b.get("text") or "").strip():
            b["translation"] = ""
    all_bubbles = bubbles
    bubbles = [b for b in all_bubbles if not b.get("skip") and (b.get("text") or "").strip()]
    if not bubbles:
        return all_bubbles

    # The same text in several bubbles of this call: only the first is sent, the rest copy it (module docstring, 9).
    same_text: dict[str, list[dict]] = {}          # first bubble_id -> the later bubbles with the same source
    if len(bubbles) > 1:
        first_by_text: dict[str, dict] = {}
        sent = []
        for b in bubbles:
            key = " ".join(b["text"].split())
            first = first_by_text.get(key)
            if first is None:
                first_by_text[key] = b
                sent.append(b)
            else:
                same_text.setdefault(first["bubble_id"], []).append(b)
        bubbles = sent

    MEMORY_TOP_K = get_setting("memory_top_k", 3)
    MEMORY_SIMILARITY_THRESHOLD = get_setting("memory_similarity_threshold", 0.67)
    MEMORY_AB_TEST_LOGGING = get_setting("memory_ab_test_logging", False)
    AB_SAMPLE_RATE = float(get_setting("memory_ab_sample_rate", 1.0))
    POSTEDIT = get_setting("glossary_postedit", True)
    MATCH_CASE = get_setting("translation_match_case", True)
    ACTIVE_MODEL_NAME = get_active_model_name()

    provider = get_provider()
    run_id = str(uuid.uuid4())

    memory_enabled = project_id is not None and db is not None
    logging_enabled = memory_enabled and page_id is not None

    # 1. Memory + glossary lookups up front, before touching the LLM.
    #    bubble_id -> [(Correction, cosine), ...] best first.
    matches: dict[str, list[tuple]] = {}
    probes: dict[str, dict] = {}
    glossary_by_bubble: dict[str, list[dict]] = {}
    memory_failed = False
    # Settings > Correction memory > "Use the correction memory" off (memory_on, since 23.11.2026): no lookup, no
    # hints; the glossary still applies. Logged as memory_probe {"off": true} - such rows are not "no match" rows.
    memory_on = bool(get_setting("memory_on", True))
    if memory_enabled:
        run_progress.note("looking for similar lines in your corrections and glossary", code="memory_lookup")   # editor progress panel
        glossary_terms = load_glossary(project_id, db)
        tm_entries = db.query(Correction).filter(Correction.project_id == project_id).all()
        for b in bubbles:
            text = b["text"].strip()
            probe = {}
            try:
                if memory_on:
                    top = find_top_matches(text, project_id, db, top_k=MEMORY_TOP_K, corrections=tm_entries, probe=probe)
                else:
                    top, probe = [], {"off": True}
                probes[b["bubble_id"]] = probe
            except Exception as e:
                # embedder failed to load (offline first run, broken cache...): translate WITHOUT memory hints instead
                # of failing the whole page. Reported once per page, health banner shows the cause.
                if not memory_failed:
                    print(f"[TRANSLATION] memory lookup failed, continuing without hints: {type(e).__name__}: {e}")
                memory_failed = True
                top = []
            if top:
                matches[b["bubble_id"]] = top
            g = match_glossary(text, glossary_terms)
            if g:
                glossary_by_bubble[b["bubble_id"]] = g

    memory_fields = {b["bubble_id"]: _memory_payload_fields(b, matches.get(b["bubble_id"])) for b in bubbles}

    def glossary_field(bid: str) -> dict:
        return {"glossary": glossary_by_bubble[bid]} if bid in glossary_by_bubble else {}

    context_items = [
        {"id": c["bubble_id"], "text": c["text"], "context_only": True}
        for c in (context or []) if (c.get("text") or "").strip() and not c.get("skip")
    ]

    # 2. Main payload (memory + glossary where matched). This is the result that gets shown to the user.
    texts_payload = context_items + [
        {"id": b["bubble_id"], "text": b["text"], **memory_fields[b["bubble_id"]], **glossary_field(b["bubble_id"])}
        for b in bubbles
    ]
    model_output = provider.translate(texts_payload)
    shown_key_label = provider.current_key_label
    shown_key_id = provider.current_key_id                         # "provider/label" - the A/B pair is pinned to it
    shown_model = provider.current_model or ACTIVE_MODEL_NAME     # a key can have its own model (Settings)
    # what the SERVER said answered (since 2026-11-13; None = not reported). model_used keeps its meaning (the id the
    # key asks for); this one shows a silent re-route, e.g. gemini-2.5-flash -> its successor after the shutdown
    shown_served = getattr(provider, "current_served_model", None)
    temperature = getattr(provider, "temperature", None)          # same pool = same temperature for the A/B pair
    # provider-specific settings of THIS call (since 2026-11-21, Gemini: thinking_level / thinking_budget /
    # temperature_ignored) - read now, the retry / post-edit calls below overwrite the pool's current_* fields
    shown_call = dict(getattr(provider, "current_call_settings", None) or {})

    # 2b. Bubbles the model answered nothing for. Seen 2026-11-11 (gemini-2.5-flash): one bubble sent with four
    #     context_only neighbours came back without its entry four times in a row, while the same sentence had been
    #     translated in the page batch a minute earlier - so not a content filter (a blocked answer raises, it is not
    #     an empty one). They are asked ONCE more, alone, through the same key (same model in the log); a single bubble
    #     answered under another id is taken as it is. Logged per bubble as injection_json["retry"].
    retried: dict[str, str] = {}
    silent = [b for b in bubbles if not (model_output.get(b["bubble_id"]) or "").strip()]
    if silent:
        known = {b["bubble_id"] for b in bubbles} | {c["id"] for c in context_items}
        stray = [v for k, v in model_output.items() if k not in known and (v or "").strip()]
        print(f"[TRANSLATION] no translation for {[b['bubble_id'] for b in silent]} - the model returned ids "
              f"{sorted(model_output)} for a batch of {len(bubbles)} (+{len(context_items)} context)")
        if len(bubbles) == 1 and len(stray) == 1:
            model_output[bubbles[0]["bubble_id"]] = stray[0]
            retried[bubbles[0]["bubble_id"]] = "other_id"
        else:
            try:
                again = provider.translate(
                    [{"id": b["bubble_id"], "text": b["text"], **memory_fields[b["bubble_id"]],
                      **glossary_field(b["bubble_id"])} for b in silent], pin=shown_key_id)
            except Exception as e:
                again = {}
                print(f"[TRANSLATION] asking again for the empty bubbles failed: {type(e).__name__}: {e}")
            for b in silent:
                if (again.get(b["bubble_id"]) or "").strip():
                    model_output[b["bubble_id"]] = again[b["bubble_id"]]
                    retried[b["bubble_id"]] = "alone"

    # 3. Terminology check + constrained post-edit (one extra call, only for bubbles that missed a glossary term).
    terms_info: dict[str, dict] = {}
    final_text: dict[str, str] = {}
    to_fix = []
    for b in bubbles:
        bid = b["bubble_id"]
        draft = model_output.get(bid, "")
        final_text[bid] = draft
        if bid not in glossary_by_bubble:
            continue
        missing = missing_terms(glossary_by_bubble[bid], draft)
        terms_info[bid] = {"checked": [g["target_term"] for g in glossary_by_bubble[bid]],
                           "missing": [g["target_term"] for g in missing]}
        if missing and POSTEDIT:
            to_fix.append({"id": bid, "text": b["text"], "draft": draft, "missing_terms": missing})
    if to_fix:
        try:
            edited = postedit_missing_terms(provider, to_fix)
        except Exception as e:
            edited = {}
            print(f"[TRANSLATION] terminology post-edit failed, drafts kept: {type(e).__name__}: {e}")
            for item in to_fix:
                terms_info[item["id"]]["postedit_error"] = f"{type(e).__name__}: {e}"
        for item in to_fix:
            bid = item["id"]
            new = (edited.get(bid) or "").strip()
            info = terms_info[bid]
            if not new:
                continue
            still = missing_terms(glossary_by_bubble[bid], new)
            info["postedit"] = {"draft": item["draft"], "result": new,
                                "still_missing": [g["target_term"] for g in still]}
            # keep the edit only if it actually fixed something (never trade a fluent draft for a worse miss)
            if len(still) < len(item["missing_terms"]):
                final_text[bid] = new
                info["postedit"]["applied"] = True
            else:
                info["postedit"]["applied"] = False

    # 4. Counterfactual for the A/B experiment: identical payload, memory fields removed, same glossary and context.
    zero_shot_raw: dict[str, str] = {}
    zero_shot_key_label = None
    zero_shot_model = None
    zero_shot_served = None
    zero_shot_call: dict = {}
    ab_sampled = MEMORY_AB_TEST_LOGGING and logging_enabled and bool(matches) and random.random() < AB_SAMPLE_RATE
    if ab_sampled:
        counterfactual_payload = context_items + [
            ({"id": b["bubble_id"], "text": b["text"], **glossary_field(b["bubble_id"])}
             if b["bubble_id"] in matches else
             {"id": b["bubble_id"], "text": b["text"], "context_only": True})
            for b in bubbles
        ]
        try:
            # pinned to the key (and so the model) of the shown translation: the pool would otherwise move on to
            # another key - possibly another provider - on a rate limit, and the pair would compare two models.
            # A busy pinned key fails the call -> logged as ab = "failed" (since 2026-11-04; before, the call rotated).
            zero_shot_raw = provider.translate(counterfactual_payload, pin=shown_key_id)
            zero_shot_key_label = provider.current_key_label
            zero_shot_model = provider.current_model or ACTIVE_MODEL_NAME   # != shown_model = pair not comparable
            zero_shot_served = getattr(provider, "current_served_model", None)
            zero_shot_call = dict(getattr(provider, "current_call_settings", None) or {})
        except Exception as e:
            # the shown translation is already paid for - a failed experiment call must not fail the page
            print(f"[TRANSLATION] A/B counterfactual failed, skipped: {type(e).__name__}: {e}")
            zero_shot_raw = {}

    # 5. Apply the shown translation to every bubble and build the log rows (only if enabled).
    log_rows = []
    for b in bubbles:
        bid = b["bubble_id"]
        raw = model_output.get(bid, "")
        translation = final_text.get(bid, "")
        cased = match_case(b["text"], translation) if MATCH_CASE else translation
        b["translation"] = cased
        for twin in same_text.get(bid, []):
            twin["translation"] = match_case(twin["text"], translation) if MATCH_CASE else translation

        found = matches.get(bid)
        if found and memory_enabled:
            for correction, _ in found:
                correction.reuse_count = (correction.reuse_count or 0) + 1
                db.add(correction)

        if not logging_enabled:
            continue

        lane = _lane(b, found)
        injection = {
            "lane": lane,
            **memory_fields[bid],
            "glossary": glossary_by_bubble.get(bid, []),
            "batch_size": len(bubbles),
            "context_bubbles": len(context_items),
            "model_output": raw,
            "case_normalized": cased != translation,
            "temperature": temperature,
            **shown_call,
        }
        if shown_served:
            injection["served_model"] = shown_served
        if bid in terms_info:
            injection["terms"] = terms_info[bid]
        if bid in same_text:
            # these bubbles had the same text and got this translation without being sent (module docstring, 9)
            injection["same_text_bubbles"] = [t["bubble_id"] for t in same_text[bid]]
        if bid in retried:
            # the first answer had nothing for this bubble: "alone" = asked again without the other bubbles (so
            # batch_size / context_bubbles describe the FIRST call only), "other_id" = answered under another id
            injection["retry"] = retried[bid]
        if bid in probes:
            # hit-rate statistics (History > Research view): logged for every bubble, never sent to the model
            injection["memory_probe"] = {**probes[bid], "size": len(tm_entries), "threshold": MEMORY_SIMILARITY_THRESHOLD,
                                         "lexical_min": get_setting("memory_lexical_min", 25),
                                         "strong": get_setting("memory_strong_similarity", 0.90), "hit": bool(found)}
        if found:
            injection["ab"] = "counterfactual" if bid in zero_shot_raw else ("not_sampled" if not ab_sampled else "failed")
            # log only (never sent to the model): which memory entries these were, in the order of "examples" / the
            # one "exact" entry - the editor's "Used from memory" panel links each one to the Memory page
            injection["correction_ids"] = [c.id for c, _ in found]
        glossary_json = json.dumps(glossary_by_bubble[bid], ensure_ascii=False) if bid in glossary_by_bubble else None
        common = dict(page_id=page_id, bubble_id=bid, source_text=b["text"], model_used=shown_model,
                      run_id=run_id, glossary_terms_used=glossary_json)

        if found:
            best_correction, best_score = found[0]
            # The similarity threshold only applies to the fuzzy lane; exact-match hits have no threshold.
            threshold_used = None if lane == "exact" else MEMORY_SIMILARITY_THRESHOLD
            log_rows.append(TranslationLog(
                **common, variant="memory_injected", output_text=cased,
                matched_correction_id=best_correction.id, similarity_score=best_score, threshold_used=threshold_used,
                key_label=shown_key_label, memory_lane=lane,
                hints_json=json.dumps(memory_fields[bid], ensure_ascii=False),
                injection_json=json.dumps(injection, ensure_ascii=False),
            ))
            if bid in zero_shot_raw:
                zs_raw = zero_shot_raw[bid]
                log_rows.append(TranslationLog(
                    **dict(common, model_used=zero_shot_model or shown_model), variant="zero_shot",
                    output_text=match_case(b["text"], zs_raw) if MATCH_CASE else zs_raw,
                    matched_correction_id=best_correction.id, similarity_score=best_score,
                    threshold_used=threshold_used, key_label=zero_shot_key_label, memory_lane=lane,
                    injection_json=json.dumps({"lane": None, "counterfactual_of": lane,
                                               "glossary": glossary_by_bubble.get(bid, []),
                                               "batch_size": len(bubbles), "context_bubbles": len(context_items),
                                               "model_output": zs_raw, "temperature": temperature, **zero_shot_call,
                                               **({"served_model": zero_shot_served} if zero_shot_served else {})},
                                              ensure_ascii=False),
                ))
        else:
            log_rows.append(TranslationLog(
                **common, variant="zero_shot", output_text=cased,
                matched_correction_id=None, similarity_score=None,
                key_label=shown_key_label, memory_lane=None,
                injection_json=json.dumps(injection, ensure_ascii=False),
            ))

    if memory_enabled:
        # Logging / reuse counters are secondary: a failed commit (old DB schema, "database is locked") must NOT
        # throw away translations that were already paid for.
        try:
            if log_rows:
                db.add_all(log_rows)
            db.commit()
        except Exception as e:
            db.rollback()
            print(f"[TRANSLATION] logging FAILED, translations kept: {type(e).__name__}: {e}")

    return all_bubbles
