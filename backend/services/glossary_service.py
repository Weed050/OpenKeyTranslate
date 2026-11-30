
# backend/services/glossary_service.py

"""
Deterministic term-base for the translation pipeline.

Separate from services/memory_service.py (fuzzy, embedding, whole-bubble,
rarely clears threshold - see logs). Here: fixed English->Polish term
pairs, matched by exact word presence (word-boundary), injected into
EVERY bubble containing that term, regardless of the rest of the sentence.

Terms are added manually or extracted from existing Corrections (see
suggest_glossary_terms) - suggestions never auto-save, per the project's
HITL philosophy (see README "Core idea").
"""

import re
import json
from collections import Counter
from difflib import SequenceMatcher
from sqlalchemy.orm import Session
from rapidfuzz import fuzz

from models.models import Correction, GlossaryTerm

# Which heuristic makes the glossary suggestions - stored with every suggestion the editor shows
# (models.GlossarySuggestionLog.rule), so the study can split its data where the rule changed. Give it a new name
# whenever repeated_fixes changes what it proposes.
SUGGESTION_RULE = "repeated_fixes 2026-11-19"


def load_glossary(project_id: int, db: Session) -> list[GlossaryTerm]:
    """Load once per page, not per bubble."""
    return db.query(GlossaryTerm).filter(GlossaryTerm.project_id == project_id).all()


def _term_regex(source_term: str) -> re.Pattern:
    """
    Whole-word, case-insensitive pattern for a glossary source term. Hyphens / spaces inside the term are
    flexible, so OCR line-wrap leftovers still match ("QUA- TOYNE", "QUA TOYNE" for "QUA-TOYNE"). English
    plural / possessive endings count as the same word (WYVERN matches WYVERNS, WYVERN'S, WYVERNES).
    """
    parts = [p for p in re.split(r"[\s\-]+", source_term.strip()) if p]
    # a term saved in the plural ("DRAGOONS") must still match the singular / possessive ("DRAGOON'S HONOR")
    if len(parts[-1]) > 3 and parts[-1][-1] in "sS" and parts[-1][-2] not in "sS":
        parts[-1] = parts[-1][:-1]
    body = r"(?:\s*-\s*|\s+)".join(re.escape(p) for p in parts)
    return re.compile(rf"(?<!\w){body}(?:['’]?s|es)?(?!\w)", re.IGNORECASE)


def match_glossary(source_text: str, terms: list[GlossaryTerm]) -> list[dict]:
    """
    Every term whose source_term appears in the text - the LLM is told to inflect the Polish target itself.
    Longest terms first, and a shorter term that overlaps a longer one already matched is dropped
    ("WYVERN KNIGHTS" wins over "WYVERN" inside it - two conflicting constraints for the same words confuse the
    model; Moslem 2024 recommends exactly this for overlapping glossary entries).
    """
    if not source_text or not terms:
        return []
    taken: list[tuple[int, int]] = []
    matches = []
    for t in sorted(terms, key=lambda t: len(t.source_term or ""), reverse=True):
        if not (t.source_term or "").strip():
            continue
        spans = [m.span() for m in _term_regex(t.source_term).finditer(source_text)]
        free = [sp for sp in spans if not any(sp[0] < e and b < sp[1] for b, e in taken)]
        if not free:
            continue
        taken.extend(free)
        matches.append({"source_term": t.source_term, "target_term": t.target_term})
    return matches


def _sim(a: str, b: str) -> float:
    return fuzz.ratio(a.lower(), b.lower())


def _pick_form(forms: Counter) -> str:
    """
    Pick the spelling to show/store for a suggestion. Manga lettering is
    ALL-CAPS, so an all-caps form says nothing about the term's real casing:
    prefer mixed/lower-case forms, then the most frequent one, and on a tie
    the all-lowercase one (common nouns are lowercase mid-sentence; proper
    nouns only ever show up capitalized, so they never tie with a lowercase form).
    """
    pool = [f for f in forms if not f.isupper()] or list(forms)
    return max(pool, key=lambda f: (forms[f], f.islower()))


def suggest_glossary_terms(project_id: int, db: Session, min_occurrences: int = 2) -> list[dict]:
    """
    Recurring fixes in the project's corrections that the user could promote to the glossary (repeated_fixes).
    Terms already in the glossary are not suggested again. Never saves anything.
    """
    corrections = db.query(Correction).filter(Correction.project_id == project_id).all()
    already_in_glossary = {
        t.source_term.strip().upper()
        for t in db.query(GlossaryTerm).filter(GlossaryTerm.project_id == project_id).all()
    }
    return repeated_fixes(corrections, already_in_glossary, min_occurrences)


# ---------------------------------------------------------------- repeated fixes (since 2026-11-19)
# Before 2026-11-19 a fix counted only for an English word whose spelling looked like the Polish word on BOTH sides
# (fuzzy >= 55, a transliterated name) and only when the two Polish words were EXACTLY the same each time. So
# WIWERNY -> WYWERNY and WIWERNA -> WYWERNA were two different fixes, a translated term (DRAGOON -> SMOCZY JEZDZIEC)
# was never found, and QUA-TOYNE -> QUA-TOYN was dropped as "only a case ending". Now the fix is read from the edit
# itself (word diff of the AI draft and the final text) and tied to the English words by where it happens.

STEM_LEN = 5             # Polish forms compared by their first 5 letters (no diacritics): WIWERNY / WIWERNA -> wiwer
MAX_TERM_WORDS = 3       # a fix longer than this on either side is a rewritten sentence, not a term
SPELLING_SIM = 60        # a word re-spelled inside a longer rewrite (fuzzy ratio of the two forms)
NAME_SIM = 55            # an English word spelled like the Polish one = a transliterated name (strong evidence)
MIN_ASSOCIATION = 0.5    # otherwise: at least half of the corrections with the English words must have the fix

_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)*")
_PLAIN = str.maketrans("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzACELNOSZZ")

# Polish function words (no diacritics): a fix made only of these is grammar / style (CO -> COZ), not a term
PL_FUNCTION = {w.translate(_PLAIN) for w in """
i a w we z ze na do od po o u za przy przez pod nad dla bez to ten ta te tego tej tym tych temu tę tą jest są był
była było byli były być się nie tak już jeszcze tylko też że ale czy co cóż coś czego czym jak gdy kiedy gdzie jego
jej ich mu go mi mnie ci cię ciebie nam nas wam was my wy on ona ono oni one ja ty pan pani panie sobie siebie jestem
jesteś jesteśmy będzie będę może można no och ach hej ej eh hm oj ojej więc bo by aby żeby jakby jeśli jeżeli tam tu
tutaj teraz wtedy bardzo taki taka takie takiego takim takich tamten sam sama samo swój swoja swoje mój moja moje twój
twoja twoje nasz nasza nasze wasz który która które którego której którym kto kogo komu nic niczego ktoś wszystko
wszyscy każdy inny inna inne jaki jaka jakie jakiś jakoś zawsze nigdy chyba właśnie przecież nawet także oraz lub albo
każda każde każdego żaden żadna żadne żadnego wszystkie wszystkich kilka wiele dużo mało trochę więcej mniej istnieje
""".split()}
EN_FUNCTION = set("""
a about above after again against all am an and any are as at be because been before being below between both but by
can could did do does doing down during each few for from further had has have having he her here hers herself him
himself his how i if in into is it its itself just let me more most my myself no nor not now of off on once only or
other our ours ourselves out over own same she should so some such than that the their theirs them themselves then
there these they this those through to too under until up very was we were what when where which while who whom why
will with would you your yours yourself yourselves yes yeah okay ok oh ah ahh uh um huh hey hmm eh wow whoa ugh ha
heh well right really gonna wanna gotta got get go going come one also even still yet thing things something
anything nothing everything someone anyone everyone way much many lot like know think see say said tell make made take
want need back us shall may might must cannot can't won't don't didn't doesn't isn't aren't wasn't weren't haven't
hasn't hadn't couldn't shouldn't wouldn't i'm you're he's she's it's we're they're i've you've we've they've i'll
you'll he'll she'll we'll they'll i'd you'd he'd she'd we'd they'd that's what's there's here's let's who's
every ever never always already maybe sure please thank thanks sorry none
""".split())
CONSISTENCY = 2 / 3      # the user's form must be in >= 2/3 of all finals whose source has the English term


def _stem(word: str) -> str:
    return word.lower().translate(_PLAIN)[:STEM_LEN]


def _pl_function(word: str) -> bool:
    return word.lower().translate(_PLAIN) in PL_FUNCTION


def _en_content(word: str) -> bool:
    return len(word) >= 3 and word.lower() not in EN_FUNCTION


# Polish inflection endings without diacritics (KRAJ-U / KRAJ-OW, MAIHARK-A / MAIHARK-): two forms that differ only
# by these after a common start of >= 3 letters are one word in another case
PL_ENDINGS = set("""a e i y u o ie ow om ami ach owi owie em ego emu ej ym ymi ich im imi mi ia iu io iem iego iej iom
iami iach ii""".split()) | {""}


def _same_word(a: str, b: str) -> bool:
    a, b = a.lower().translate(_PLAIN), b.lower().translate(_PLAIN)
    p = 0
    while p < min(len(a), len(b)) and a[p] == b[p]:
        p += 1
    return p >= 3 and a[p:] in PL_ENDINGS and b[p:] in PL_ENDINGS


def _fixes(ai: str, final: str, source: str = "") -> dict:
    """
    Word fixes of one correction: {(old stems, new stems): (old words, new words)}. The draft and the final text are
    compared by stems, and a changed ending alone (KRAJU -> KRAJOW, MAIHARKA -> MAIHARK: the user declining a word) is
    no fix - unless the draft word is the English word itself, copied untranslated (QUA-TOYNE -> QUA-TOYN: the user
    adapted the spelling of a name). A replaced span of up to 3 words is one fix; inside a longer rewrite only words
    re-spelled on their own count (WIWERNY in a sentence that was also reworded). A fix needs a content word on BOTH
    sides: CO -> COZ (grammar) and ZE JEST -> ISTNIEJE TAKI (a reworded clause) are left out.
    """
    english = {w.lower() for w in _WORD.findall(source or "")}

    def declined(o: list, n: list) -> bool:
        return len(o) == len(n) and all(_same_word(x, y) and x.lower() not in english for x, y in zip(o, n))

    a, b = _WORD.findall(ai or ""), _WORD.findall(final or "")
    out = {}
    matcher = SequenceMatcher(a=[_stem(w) for w in a], b=[_stem(w) for w in b], autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag != "replace":
            continue
        old, new = a[i1:i2], b[j1:j2]
        pairs = [(old, new)] if len(old) <= MAX_TERM_WORDS and len(new) <= MAX_TERM_WORDS else []
        if len(old) > 1 or len(new) > 1:
            for o in old:
                n = max(new, key=lambda w: _sim(o, w))
                if _sim(o, n) >= SPELLING_SIM:
                    pairs.append(([o], [n]))
        for o, n in pairs:
            if all(_pl_function(w) for w in o) or all(_pl_function(w) for w in n) or declined(o, n):
                continue
            out[(tuple(map(_stem, o)), tuple(map(_stem, n)))] = (o, n)
    return out


def _source_grams(text: str) -> dict:
    """{lower-cased 1-3 word sequence: its spelling in the text} - the sequences that start and end on a content word
    (an English possessive is dropped: DRAGOON'S -> DRAGOON; the glossary matches both)."""
    words = [re.sub(r"['’]s$", "", w, flags=re.IGNORECASE) for w in _WORD.findall(text or "")]
    out = {}
    for i in range(len(words)):
        for n in range(1, MAX_TERM_WORDS + 1):
            part = words[i:i + n]
            if len(part) < n or not (_en_content(part[0]) and _en_content(part[-1])):
                continue
            out.setdefault(" ".join(w.lower() for w in part), " ".join(part))
    return out


def _term_words(text: str) -> tuple:
    """Lower-case words without an English plural -s (WYVERNS -> wyvern), for comparing terms with source words."""
    return tuple(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w
                 for w in (x.lower() for x in _WORD.findall(text or "")))


def _inside(part: tuple, whole: tuple) -> bool:
    return any(whole[i:i + len(part)] == part for i in range(len(whole) - len(part) + 1))


def repeated_fixes(corrections, already_in_glossary: set[str], min_occurrences: int = 2) -> list[dict]:
    """
    The same fix of the AI draft in >= min_occurrences corrections, tied to the English words it belongs to - a
    suggestion for the glossary: {source_term, old_translation, new_translation, occurrences, example_source_text}.
    Works on any objects with source_text / ai_translation / final_translation (no database), so a study script can
    replay it on the corrections known at any moment.

    1. Fixes per correction (_fixes): word diff of ai_translation and final_translation, by stems.
    2. A fix seen in >= min_occurrences corrections with different source texts is a candidate.
    3. Its English term: a 1-3 word sequence found in (almost) every source where the fix was made, and either
       spelled like the Polish words (a transliterated name, WYVERN ~ WIWERN) or specific to the fix - at least half
       of all corrections containing it have the fix (so TIME, met in many lines, is not tied to a fix in two of
       them). The most specific one wins; on a tie the shorter one.
    4. The user's form must be consistent: in >= 2/3 of ALL corrections whose source has the English term, the final
       text has it (a glossary entry forces one rendering - not for a word translated differently by context).
    5. Not when a glossary term already covers it: a term containing these words is in every such source line
       (QUA-TOYNE in the glossary covers TOYNE).
    6. Shown forms: the user's newest spelling of the fix and the AI's most frequent one (_pick_form for the case).

    Checked 2026-11-19 on the corrections of all projects replayed in time order, every offer judged only on the
    corrections that came after it (scratchpad replay, see CLAUDE.md): see the CHANGELOG entry for the numbers.
    """
    glossary = [(_term_words(t), _term_regex(t)) for t in already_in_glossary if (t or "").strip()]

    def covered(gram: str, hits) -> bool:
        words = _term_words(gram)
        terms = [rx for tw, rx in glossary if _inside(words, tw)]
        return bool(terms) and all(any(rx.search(h[0].source_text) for rx in terms) for h in hits if gram in h[1])

    rows = []
    for c in corrections:
        if c.ai_translation and c.final_translation and c.source_text:
            rows.append((c, _source_grams(c.source_text), _fixes(c.ai_translation, c.final_translation, c.source_text),
                         {_stem(w) for w in _WORD.findall(c.final_translation)}))
    finals_by_gram: dict = {}                    # English term -> final-text stems of every correction with it
    for _, grams, _, final in rows:
        for gram in grams:
            finals_by_gram.setdefault(gram, []).append(final)

    def consistency(gram: str, want: set) -> float:
        """Share of all corrections with this English term whose final text has the user's form."""
        with_term = finals_by_gram[gram]
        return sum(want <= final for final in with_term) / len(with_term)

    by_fix: dict = {}
    for c, grams, fixes, _ in rows:
        for key, (old, new) in fixes.items():
            by_fix.setdefault(key, []).append((c, grams, old, new))

    best: dict = {}
    for key, hits in by_fix.items():
        sources = {}
        for hit in hits:
            sources.setdefault(hit[0].source_text.strip().lower(), hit)       # one vote per distinct source line
        hits = list(sources.values())
        n = len(hits)
        if n < min_occurrences:
            continue
        need = max(min_occurrences, -(-2 * n // 3))                              # in at least 2/3 of them
        counts: Counter = Counter()
        for _, grams, _, _ in hits:
            counts.update(grams.keys())
        polish = [w for _, _, old, new in hits for w in old + new]
        want = {_stem(w) for w in hits[0][3] if not _pl_function(w)}
        choice = None
        for gram, in_fix in counts.items():
            if in_fix < need or covered(gram, hits):
                continue
            association = in_fix / len(finals_by_gram[gram])
            name_like = max(_sim(e, p) for e in gram.split() if _en_content(e) for p in polish) >= NAME_SIM
            if not name_like and association < MIN_ASSOCIATION:
                continue
            if consistency(gram, want) < CONSISTENCY:
                continue                       # elsewhere the user rendered this English term differently
            rank = (name_like, association, in_fix, -len(gram.split()))
            if choice is None or rank > choice[0]:
                choice = (rank, gram, in_fix)
        if choice is None:
            continue
        _, gram, in_fix = choice
        newest = max((h for h in hits if gram in h[1]), key=lambda h: str(getattr(h[0], "created_at", None) or ""))
        suggestion = {
            "source_term": newest[1][gram],
            "old_translation": _pick_form(Counter(" ".join(old) for _, _, old, _ in hits)),
            "new_translation": " ".join(newest[3]),
            "occurrences": in_fix,
            "example_source_text": newest[0].source_text,
        }
        held = best.get(gram)
        if held is None or (in_fix, choice[0]) > (held[0]["occurrences"], held[1]):
            best[gram] = (suggestion, choice[0])                                 # one suggestion per English term
    return sorted((s for s, _ in best.values()), key=lambda s: -s["occurrences"])


def _fired_logs(project_id: int, db: Session) -> list:
    """(log, [source terms lower-cased]) of every logged translation of the project where a glossary term fired."""
    from models.models import TranslationLog, Page, Chapter
    logs = (
        db.query(TranslationLog)
        .join(Page, TranslationLog.page_id == Page.id)
        .join(Chapter, Page.chapter_id == Chapter.id)
        .filter(Chapter.project_id == project_id, TranslationLog.glossary_terms_used.isnot(None))
        .order_by(TranslationLog.created_at.desc())
        .all()
    )
    out = []
    for log in logs:
        try:
            terms = json.loads(log.glossary_terms_used)
        except (TypeError, ValueError):
            continue
        out.append((log, {(t.get("source_term") or "").lower() for t in terms if isinstance(t, dict)}))
    return out


def term_usage_counts(project_id: int, db: Session) -> dict[str, dict]:
    """
    {source term lower-cased: {"used": n, "last_used": iso}} - "Used" column of the glossary (Memory page).
    n = translated bubbles where the term fired (one translation pass of a bubble counts once: its zero-shot and
    memory-injected rows are the same request pair). Read from TranslationLog.glossary_terms_used, nothing is written.
    """
    seen: dict[str, set] = {}
    last: dict[str, str] = {}
    for log, terms in _fired_logs(project_id, db):
        for t in terms:
            seen.setdefault(t, set()).add((log.run_id, log.page_id, log.bubble_id))
            if log.created_at and t not in last:          # newest first
                last[t] = log.created_at.isoformat()
    return {t: {"used": len(keys), "last_used": last.get(t)} for t, keys in seen.items()}


def _bubble_now(page) -> dict:
    """bubble id -> {"no": position on the page now, "translation": current text} (page JSON; {} when unreadable)."""
    from services.page_export import page_paths, load_page_json
    try:
        data = load_page_json(page_paths(page)["json"])
    except Exception:
        return {}
    return {b.get("bubble_id"): {"no": i + 1, "translation": b.get("translation") or ""}
            for i, b in enumerate(data.get("bubbles", []))}


def get_term_usage(term: "GlossaryTerm", project_id: int, db: Session) -> list[dict]:
    """
    Every logged bubble where this glossary term FIRED (was injected into the prompt) - "Show usage" on the Memory
    page. Per bubble: where it is (chapter, page file, its number on the page now), the source, the zero-shot and
    memory-injected outputs, and what the bubble holds NOW (page JSON - the user's final text, also an unchanged
    acceptance; the old "final_correction" from the correction memory is kept for comparison).
    """
    from models.models import Page

    wanted = term.source_term.lower()
    matching = [log for log, terms in _fired_logs(project_id, db) if wanted in terms]
    if not matching:
        return []

    grouped: dict = {}
    for log in matching:
        grouped.setdefault((log.run_id, log.bubble_id), {})[log.variant] = log

    source_texts = {
        (variants.get("zero_shot") or variants.get("memory_injected")).source_text
        for variants in grouped.values()
    }
    corrections = (
        db.query(Correction)
        .filter(Correction.project_id == project_id, Correction.source_text.in_(source_texts))
        .order_by(Correction.created_at.desc())
        .all()
    )
    final_by_source = {}
    for c in corrections:
        final_by_source.setdefault(c.source_text, c.final_translation)

    pages: dict[int, tuple] = {}
    result = []
    for variants in grouped.values():
        base = variants.get("zero_shot") or variants.get("memory_injected")
        if base.page_id not in pages:
            page = db.query(Page).filter(Page.id == base.page_id).first()
            pages[base.page_id] = (page, _bubble_now(page) if page else {})
        page, now = pages[base.page_id]
        bubble = now.get(base.bubble_id)
        result.append({
            "source_text": base.source_text,
            "page_id": base.page_id,
            "chapter": page.chapter.number if page and page.chapter else None,
            "file_name": page.file_name if page else None,
            "bubble_no": bubble["no"] if bubble else None,                  # None: deleted / merged since
            "current_translation": bubble["translation"] if bubble else None,
            "created_at": base.created_at.isoformat() if base.created_at else None,
            "zero_shot_output": variants["zero_shot"].output_text if "zero_shot" in variants else None,
            "memory_injected_output": variants["memory_injected"].output_text if "memory_injected" in variants else None,
            "final_correction": final_by_source.get(base.source_text),
        })
    return sorted(result, key=lambda r: r["created_at"] or "", reverse=True)


def suggestions_for_correction(correction: Correction, db: Session) -> list[dict]:
    """
    Glossary suggestions that the correction just saved takes part in (its source contains the term) and that
    have now been seen in >= 2 corrections - offered right in the editor after Save instead of waiting for the
    user to open Memory -> Glossary -> Scan (which is why auto-glossary seemed to "rarely trigger").
    Words the user marked "Not a term" in that box (project_prefs glossary_not_terms) are left out; Memory ->
    Glossary -> Scan still lists them, as it is asked for explicitly.
    """
    if correction is None or not correction.ai_translation:
        return []
    from models.models import Project
    from services import project_prefs
    project = db.query(Project).filter(Project.id == correction.project_id).first()
    skip = project_prefs.not_terms(project.workspace_path if project else None)
    source_upper = (correction.source_text or "").upper()
    return [s for s in suggest_glossary_terms(correction.project_id, db, min_occurrences=2)
            if s["source_term"].upper() in source_upper and s["source_term"].upper() not in skip]
