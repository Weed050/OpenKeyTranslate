
# backend/scripts/hint_methods.py

"""
Thesis evaluation, part A follow-up: which way of choosing / showing hints from earlier corrections could carry the
change the user actually made? No API request, no model.

Why: the replay (scripts/replay_examples.py) showed that whole-line examples (A1 random, A2 nearest) LOWER chrF++
against the user's final text. chrF++ has a reference bias, and the replay tried only two ways of picking examples.
This script asks a question chrF++ cannot answer, and for more methods: when the user edited a bubble's AI draft,
did ANY earlier correction contain that same change - and would a given hint method have shown it to the model?
If the change is nowhere in the memory, no way of choosing or formatting examples can teach it.

Ground truth = the user's own edits of the app's draft (`ai_first` -> `final` in the replay's bubbles.jsonl) on the
replayed, reviewed, fuzzy bubbles (not short phrases, not accepted with the whole page). An edit is split into
word-level operations (difflib on lower-case words without Polish diacritics):
    replace D->I, insert ->I, delete D->, inflection (same 5-letter stem, other ending: zaden -> zadna)
A hint "carries" an operation when it shows the same change:
    strong = an earlier correction made the same operation (same D and I compared by 5-letter stems; inflections by
             whole words)
    weak   = the hint's Polish text contains the inserted words (I) - the model could copy them
Memory a bubble may use = the replay's rule: corrections created before the page's first translation, not from the
page itself, latest entry per source line.

Methods (each shows at most K=3 earlier corrections, or rules):
    A1 random 3          - the corrections the replay logged for variant A1
    A2 nearest 3         - the corrections the replay logged for variant A2 (MiniLM cosine, no threshold); A2's
                           examples already show the rejected AI text next to the user's fix
    app >=0.67 + gate    - A2's examples with similarity >= 0.67 and >= 25% shared content words (>= 0.9: no gate),
                           i.e. what the app's memory would inject today
    BM25 3               - lexical retrieval on English content stems + bigrams, greedy coverage (Agrawal et al. 2023)
    rare word / bigram   - only corrections sharing a rare content word (<= 5 lines in the project) or a word pair
    edit rule (draft)    - the change alone, triggered by the DRAFT: an earlier correction replaced / deleted D and D
                           occurs in this bubble's draft -> "earlier you changed D -> I" (could run after translating,
                           like the glossary post-edit)
    edit rule x2         - the same, only rules seen in >= 2 earlier corrections (= a glossary suggestion after the
                           second identical fix)
    oracle               - any earlier correction with the same operation: the upper bound for ALL methods
For the draft-triggered rules precision is exact: a rule is right when the final text has I and lost D.

Two more tables, from the replay outputs only:
    contamination - in bubbles where A2 (A1) differs from A0: the content words the variant added, how many appear in
                    the examples it was shown, how many of those are in the final text. A0b (second run without
                    examples) against A2's examples = chance overlap.
    closeness     - how often each variant writes exactly the app's draft / exactly the user's final text, apart for
                    bubbles the user left unchanged and bubbles the user edited. Answers "do examples get copied, or
                    do they make the model reword lines that were already accepted?"

Limits: words are matched by their first 5 letters (no lemmatizer); `ai_first` is the LAST AI draft the user saw
(Retranslate replaces it); the categories of what the edits were (names, gender, style...) are not computed here -
they were read by hand.

Data safety: the database is opened READ-ONLY, the replay folder is only read. Output (default
<app root>/research/hints_<project>/): summary.json = numbers only; with --examples also examples.txt = the bubbles
behind the numbers WITH THE TEXT OF THE COMIC (like the replay folder: never commit or publish it).

Usage (from backend/, with the app's venv; run `replay_examples.py run` for the project first):
  python scripts/hint_methods.py --project "Nihonkoku Shoukan"
  python scripts/hint_methods.py --project "Nihonkoku Shoukan" --project "Give My Regards to Black Jack" --examples
"""

import argparse
import json
import math
import os
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from difflib import SequenceMatcher

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

K = 3                 # examples per bubble, as in the replay
RARE_DF = 5           # a content word in at most this many source lines of the project is "rare"
APP_THRESHOLD = 0.67  # memory_service fuzzy threshold
APP_LEXICAL = 0.25    # ... and its shared-content-word gate
APP_STRONG = 0.9      # ... no gate above this similarity

EN_STOP = set("""
a about above after again against all am an and any are as at be because been before being below between both but by
can could did do does doing down during each few for from further had has have having he her here hers herself him
himself his how i if in into is it its itself just let me more most my myself no nor not now of off on once only or
other our ours ourselves out over own same she should so some such than that the their theirs them themselves then
there these they this those through to too under until up very was we were what when where which while who whom why
will with would you your yours yourself yourselves yes yeah okay ok oh ah ahh uh um huh hey hmm eh wow whoa ugh ha
heh well right really just gonna wanna gotta got get go going come one also even still yet thing things something
anything nothing everything someone anyone everyone way much many lot like know think see say said tell make made take
want need back here there now then too us shall may might must cannot can't won't don't didn't doesn't isn't aren't
wasn't weren't haven't hasn't hadn't couldn't shouldn't wouldn't i'm you're he's she's it's we're they're i've you've
we've they've i'll you'll he'll she'll we'll they'll i'd you'd he'd she'd we'd they'd that's what's there's here's
let's who's mr mrs ms sir
""".split())

PL_STOP = set("""
i a w we z ze na do od po o u za przy przez pod nad dla bez to ten ta te tego tej tym tych jest są był była było byli
być się nie tak już jeszcze tylko też że ale czy co jak gdy kiedy gdzie jego jej ich mu go mi mnie ci cię ciebie nam
nas wam was my wy on ona ono oni one ja ty pan pani sobie siebie jestem jesteś jesteśmy będzie będę może można no
och ach hej ej eh hm oj ojej cóż więc bo by aby żeby jakby jeśli jeżeli ten tam tu tutaj teraz wtedy bardzo
""".split())
_PL_PLAIN = str.maketrans("ąćęłńóśźż", "acelnoszz")
PL_STOP_PLAIN = {w.translate(_PL_PLAIN) for w in PL_STOP} | PL_STOP
EN_WORD = re.compile(r"[A-Za-zÀ-ÿĄĆĘŁŃÓŚŹŻąćęłńóśźż']+")
PL_WORD = re.compile(r"[A-Za-zÀ-ÿĄĆĘŁŃÓŚŹŻąćęłńóśźż0-9']+")


# ---------------------------------------------------------------- words

def parse_time(value) -> datetime | None:
    """ISO text with or without offset -> naive UTC (SQLite via SQLAlchemy stores naive UTC)."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt.tzinfo else dt


def en_tokens(text: str) -> list[str]:
    return [t.strip("'") for t in EN_WORD.findall((text or "").lower()) if t.strip("'")]


def en_stem(t: str) -> str:
    """Crude English stem - enough to match 'dragons' / 'dragon', 'flying' / 'fly'."""
    for suf in ("'s", "'ll", "'re", "'ve", "'m", "'d"):
        if t.endswith(suf):
            t = t[: -len(suf)]
    if len(t) > 5 and t.endswith("ies"):
        return t[:-3] + "y"
    if len(t) > 5 and t.endswith("ing"):
        return t[:-3]
    if len(t) > 4 and t.endswith("ed"):
        return t[:-2]
    if len(t) > 4 and t.endswith("es"):
        return t[:-2]
    if len(t) > 3 and t.endswith("s") and not t.endswith("ss"):
        return t[:-1]
    return t


def is_content(t: str) -> bool:
    return len(t) >= 3 and t not in EN_STOP and en_stem(t) not in EN_STOP


def content_stems(text: str) -> set[str]:
    return {en_stem(t) for t in en_tokens(text) if is_content(t)}


def bigrams(text: str) -> set[tuple]:
    toks = en_tokens(text)
    return {(en_stem(a), en_stem(b)) for a, b in zip(toks, toks[1:]) if is_content(a) or is_content(b)}


def toks(text: str) -> list[str]:
    """Polish words, lower case, without diacritics (o/ó, ą/ę alternate inside one word's inflection)."""
    return [t.strip("'").translate(_PL_PLAIN) for t in PL_WORD.findall((text or "").lower()) if t.strip("'")]


def stem(t: str) -> str:
    """First 5 letters: long enough to keep panstwo / panski apart, short enough for uzdrowie / uzdrowic."""
    return t[:5]


def pl_content(t: str) -> bool:
    return len(t) >= 4 and t not in PL_STOP_PLAIN


def stems_seq(ts: list[str]) -> list[str]:
    return [stem(t) for t in ts]


# ---------------------------------------------------------------- edit operations

def ops_of(draft: str, final: str) -> list[dict]:
    """Word-level operations draft -> final."""
    a, b = toks(draft), toks(final)
    out = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        d, ins = a[i1:i2], b[j1:j2]
        if d and ins and len(d) == len(ins) and all(stem(x) == stem(y) for x, y in zip(d, ins)):
            kind, key = "inflection", ("i", tuple(d), tuple(ins))
        else:
            kind = "replace" if d and ins else "insert" if ins else "delete"
            key = ("s", tuple(map(stem, d)), tuple(map(stem, ins)))
        out.append({"kind": kind, "d": d, "i": ins, "key": key, "content": any(pl_content(t) for t in d + ins)})
    return out


def bubble_kind(draft: str, final: str, ops: list[dict]) -> str:
    plain = lambda s: re.sub(r"[\W_]+", "", (s or "").lower())
    if (draft or "").strip() == (final or "").strip():
        return "unchanged"
    if plain(draft) == plain(final):
        return "punct/case"
    if not ops:
        return "diacritics"                  # differs only in ą/ę/ó... (stripped for tokens)
    if all(o["kind"] == "inflection" for o in ops):
        return "inflection"
    return "lexical"


def contains_seq(hay: list, needle: list) -> bool:
    n = len(needle)
    return bool(needle) and any(hay[i:i + n] == needle for i in range(len(hay) - n + 1))


def count_seq(hay: list, needle: list) -> int:
    n = len(needle)
    return sum(hay[i:i + n] == needle for i in range(len(hay) - n + 1)) if n else 0


def rule_trigger(rule_key, draft_toks: list[str]) -> bool:
    kind, d, _ = rule_key
    if not d:
        return False
    return contains_seq(draft_toks if kind == "i" else stems_seq(draft_toks), list(d))


def rule_right(rule_key, final_toks: list[str], draft_toks: list[str]) -> bool:
    """The final text has the inserted part and lost (one occurrence of) the deleted part."""
    kind, d, ins = rule_key
    if kind == "i":
        return contains_seq(final_toks, list(ins)) and count_seq(final_toks, list(d)) < count_seq(draft_toks, list(d))
    fs, ds = stems_seq(final_toks), stems_seq(draft_toks)
    has_i = (not ins) or contains_seq(fs, list(ins))
    return has_i and count_seq(fs, list(d)) < count_seq(ds, list(d))


# ---------------------------------------------------------------- retrieval

class BM25:
    def __init__(self, docs: list[list[str]], k1: float = 1.2, b: float = 0.75):
        self.docs, self.k1, self.b = docs, k1, b
        self.avg = sum(map(len, docs)) / max(1, len(docs))
        df = Counter(t for d in docs for t in set(d))
        n = len(docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}

    def score(self, q: list[str], i: int) -> float:
        d = self.docs[i]
        tf = Counter(d)
        s = 0.0
        for t in set(q):
            if t in tf:
                s += self.idf[t] * tf[t] * (self.k1 + 1) / (tf[t] + self.k1 * (1 - self.b + self.b * len(d) / self.avg))
        return s


def doc_terms(text: str) -> list[str]:
    return [en_stem(t) for t in en_tokens(text) if is_content(t)] + ["%s_%s" % bg for bg in bigrams(text)]


def pick_bm25(mem: list[dict], source: str) -> list[dict]:
    """Greedy: best BM25 first, each next example must cover a source term not covered yet."""
    if not mem:
        return []
    bm = BM25([c["terms"] for c in mem])
    q = doc_terms(source)
    chosen, covered = [], set()
    for s, i in sorted(((bm.score(q, i), i) for i in range(len(mem))), reverse=True):
        if s <= 0 or len(chosen) >= K:
            break
        new = set(mem[i]["terms"]) & set(q) - covered
        if new:
            chosen.append(mem[i])
            covered |= new
    return chosen


# ---------------------------------------------------------------- one project

METHODS = ["A1 random 3", "A2 nearest 3", "app >=0.67 + gate", "BM25 3", "rare word / bigram",
           "edit rule (draft)", "edit rule x2", "oracle (any earlier)"]


def load_replay(replay_dir: str) -> dict:
    """bubbles.jsonl -> {variant: {(page_id, bubble_id): latest row}} (a resumed run may repeat rows)."""
    path = os.path.join(replay_dir, "bubbles.jsonl")
    if not os.path.exists(path):
        raise SystemExit(f"No replay output: {path} (run scripts/replay_examples.py run for the project first)")
    latest = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                latest[(r["page_id"], r["bubble_id"], r["variant"])] = r
    var = defaultdict(dict)
    for (p, b, v), r in latest.items():
        var[v][(p, b)] = r
    return var


def counted(r: dict | None) -> bool:
    """The bubbles `score` uses for fuzzy: reviewed, not accepted with the whole page, not a short phrase."""
    return bool(r) and bool((r.get("final") or "").strip()) and r.get("confirmed_via") != "page" and not r.get("short")


def run_project(con, project: dict, var: dict) -> tuple[dict, list[str]]:
    corr = [dict(r) for r in con.execute(
        "SELECT id, source_text, ai_translation, final_translation, created_at, page_id, kind FROM corrections "
        "WHERE project_id = ? AND final_translation IS NOT NULL AND TRIM(final_translation) != ''", (project["id"],))]
    for c in corr:
        c["created"] = parse_time(c["created_at"])
        c["ops"] = ops_of(c["ai_translation"] or c["final_translation"], c["final_translation"]) \
            if (c["kind"] or "corrected") == "corrected" else []
        c["stems"] = content_stems(c["source_text"])
        c["bigrams"] = bigrams(c["source_text"])
        c["terms"] = doc_terms(c["source_text"])
        c["pl"] = toks(c["final_translation"]) + toks(c["ai_translation"] or "")
    by_id = {c["id"]: c for c in corr}

    first = {}
    for p in {k[0] for k in var["A0"]}:
        row = con.execute("SELECT MIN(created_at) AS t FROM translation_logs WHERE page_id = ?", (p,)).fetchone()
        first[p] = parse_time(row["t"])
    df = Counter(s for r in var["A0"].values() for s in content_stems(r["source"]))

    m = {k: Counter() for k in METHODS}
    kinds, op_kinds, rule_stats = Counter(), Counter(), Counter()
    contam = {v: Counter() for v in ("A1", "A2", "A0b")}
    examples = []

    for key, r in var["A0"].items():
        p, b = key
        if not counted(r):
            continue
        draft, final = r["ai_first"] or "", r["final"]
        ops = ops_of(draft, final)
        bk = bubble_kind(draft, final, ops)
        kinds[bk] += 1
        edited = bk != "unchanged"
        own = {o["key"] for o in ops}
        for o in ops:
            op_kinds[o["kind"] + ("" if o["content"] else " (function words)")] += 1
        f_toks, d_toks = toks(final), toks(draft)
        f_stems = set(stems_seq(f_toks))
        ins_stems = {stem(t) for o in ops for t in o["i"] if pl_content(t)}

        newest = {}
        for c in sorted((c for c in corr if c["created"] and first[p] and c["created"] < first[p] and c["page_id"] != p),
                        key=lambda c: c["created"]):
            newest[(c["source_text"] or "").strip().lower()] = c        # latest entry per source line
        mem = list(newest.values())

        # ---- example-type methods: lists of corrections
        picks = {"A1 random 3": [by_id[e["id"]] for e in (var["A1"].get(key) or {}).get("examples", []) if e["id"] in by_id]}
        a2ex = (var["A2"].get(key) or {}).get("examples", [])
        picks["A2 nearest 3"] = [by_id[e["id"]] for e in a2ex if e["id"] in by_id]
        stems_b = content_stems(r["source"])
        gate = []
        for e in a2ex:
            c = by_id.get(e["id"])
            if not c or e["sim"] < APP_THRESHOLD:
                continue
            union = stems_b | c["stems"]
            lex = len(stems_b & c["stems"]) / len(union) if union else 0
            if e["sim"] >= APP_STRONG or lex >= APP_LEXICAL:
                gate.append(c)
        picks["app >=0.67 + gate"] = gate
        picks["BM25 3"] = pick_bm25(mem, r["source"])
        bgs = bigrams(r["source"])
        picks["rare word / bigram"] = [c for c in mem if any(df[s] <= RARE_DF for s in stems_b & c["stems"])
                                       or (bgs & c["bigrams"])][:K]

        for name, cs in picks.items():
            s = m[name]
            s["n"] += 1
            s["edited"] += edited
            if cs:
                s["fires"] += 1
                s["fires_unedited"] += not edited
                shown = [t for c in cs for t in c["pl"] if pl_content(t)]
                s["shown_words"] += len(shown)
                s["shown_unrelated"] += sum(stem(t) not in f_stems for t in shown)
            if edited:
                strong = own & {o["key"] for c in cs for o in c["ops"]}
                weak = ins_stems & {stem(t) for c in cs for t in toks(c["final_translation"])}
                s["strong"] += bool(strong)
                s["weak"] += bool(weak)
                s["ops_total"] += len(own)
                s["ops_strong"] += len(strong)

        # ---- draft-triggered edit rules
        rule_count = Counter(o["key"] for c in mem for o in c["ops"] if o["kind"] != "insert")
        for name, min_n in (("edit rule (draft)", 1), ("edit rule x2", 2)):
            s = m[name]
            s["n"] += 1
            s["edited"] += edited
            fired = [k for k, n in rule_count.items() if n >= min_n and rule_trigger(k, d_toks)]
            right = [k for k in fired if rule_right(k, f_toks, d_toks)]
            if fired:
                s["fires"] += 1
                s["fires_unedited"] += not edited
                s["rules_fired"] += len(fired)
                s["rules_right"] += len(right)
                s["shown_words"] += sum(len(k[1]) + len(k[2]) for k in fired)
            if edited:
                s["strong"] += bool(right)
                s["weak"] += bool(right)
                s["ops_total"] += len(own)
                s["ops_strong"] += len(own & set(right))
            if name == "edit rule (draft)":
                for k in fired:
                    content = any(pl_content(t) for t in k[1] + k[2])
                    rule_stats[("right" if k in right else "wrong", "content" if content else "function")] += 1
                for k in fired[:3]:
                    examples.append(f"{'RIGHT' if k in right else 'WRONG'} rule {' '.join(k[1])} -> {' '.join(k[2])} "
                                    f"(x{rule_count[k]}) [{r['chapter']} {r['file']} {b}]\n  draft: {draft}\n  final: {final}\n")

        # ---- oracle
        s = m["oracle (any earlier)"]
        s["n"] += 1
        s["edited"] += edited
        if edited:
            allops = {o["key"] for c in mem for o in c["ops"]}
            s["strong"] += bool(own & allops)
            s["ops_total"] += len(own)
            s["ops_strong"] += len(own & allops)
            for k in own & allops:
                examples.append(f"ORACLE same change {' '.join(k[1])} -> {' '.join(k[2])} [{r['chapter']} {r['file']} {b}]\n"
                                f"  draft: {draft}\n  final: {final}\n")

        # ---- contamination: words a variant added vs A0, found in the examples it was shown
        a0 = toks(r["output"] or "")
        a0s = set(stems_seq(a0))
        for v, exs in (("A2", picks["A2 nearest 3"]), ("A1", picks["A1 random 3"]), ("A0b", picks["A2 nearest 3"])):
            vr = var[v].get(key)
            if not vr or not exs:
                continue
            out = toks(vr["output"] or "")
            c = contam[v]
            c["bubbles"] += 1
            if out == a0:
                continue
            c["changed"] += 1
            added = {stem(t) for t in out if pl_content(t) and stem(t) not in a0s}
            copied = added & {stem(t) for e in exs for t in e["pl"]}
            c["added"] += len(added)
            c["copied"] += len(copied)
            c["copied_in_final"] += len(copied & f_stems)
            c["copied_not_final"] += len(copied - f_stems)
            c["added_in_final"] += len(added & f_stems)
            c["bubbles_copied_wrong"] += bool(copied - f_stems)

    return {"project": project["name"], "bubble_kinds": dict(kinds), "op_kinds": dict(op_kinds),
            "methods": {k: dict(v) for k, v in m.items()},
            "rule_precision": {"/".join(k): v for k, v in rule_stats.items()},
            "contamination": {k: dict(v) for k, v in contam.items()},
            "closeness": closeness(var)}, examples


def closeness(var: dict) -> dict:
    """How often each variant writes exactly the app's draft / the user's final text (bubbles the user left unchanged
    vs edited). Whitespace and case are ignored, punctuation is not."""
    norm = lambda s: re.sub(r"\s+", " ", (s or "").strip().lower())
    stats = defaultdict(Counter)
    for key, a0 in var["A0"].items():
        if not counted(a0) or key not in var.get("A2", {}):
            continue
        group = "edited" if norm(a0["final"]) != norm(a0["ai_first"]) else "unedited"
        for v in ("A0", "A0b", "A1", "A2"):
            o = var.get(v, {}).get(key)
            if not o:
                continue
            g = stats[f"{group} {v}"]
            g["n"] += 1
            g["same_as_draft"] += norm(o["output"]) == norm(a0["ai_first"])
            g["same_as_final"] += norm(o["output"]) == norm(a0["final"])
    return {k: dict(v) for k, v in sorted(stats.items())}


# ---------------------------------------------------------------- output

def show(res: dict) -> None:
    print(f"\n=== {res['project']} ===")
    k = res["bubble_kinds"]
    n = max(1, sum(k.values()))
    print(f"fuzzy reviewed bubbles: {sum(k.values())}; "
          + ", ".join(f"{a} {v} ({100 * v / n:.1f}%)" for a, v in sorted(k.items(), key=lambda t: -t[1])))
    print("user's edit operations: " + ", ".join(f"{a} {v}" for a, v in sorted(res["op_kinds"].items(), key=lambda t: -t[1])))
    print(f"{'method':<22}{'fires':>8}{'on unedited':>13}{'edited covered (same change)':>30}{'weak':>7}"
          f"{'ops covered':>13}{'PL words shown/unrel.':>24}{'rule prec.':>12}")
    for name, s in res["methods"].items():
        n, e, f = s.get("n", 0), max(1, s.get("edited", 0)), s.get("fires", 0)
        prec = f"{s['rules_right']}/{s['rules_fired']}" if "rules_fired" in s else ""
        if name.startswith("oracle"):          # not a method that fires - only the ceiling
            print(f"{name:<22}{'-':>8}{'-':>13}{s.get('strong', 0):>14} / {s.get('edited', 0):<3} "
                  f"({100 * s.get('strong', 0) / e:4.1f}%){'-':>9}{s.get('ops_strong', 0):>7} / {s.get('ops_total', 0):<4}")
            continue
        sw = (f"{s.get('shown_words', 0) / f:.1f}/{s.get('shown_unrelated', 0) / f:.1f}"
              if f and "shown_unrelated" in s else "")
        print(f"{name:<22}{100 * f / max(1, n):7.1f}%{100 * s.get('fires_unedited', 0) / max(1, f):12.0f}%"
              f"{s.get('strong', 0):>14} / {s.get('edited', 0):<3} ({100 * s.get('strong', 0) / e:4.1f}%)"
              f"{s.get('weak', 0):>9}{s.get('ops_strong', 0):>7} / {s.get('ops_total', 0):<4}{sw:>18}{prec:>12}")
    print("draft rules by type (right/wrong):", res["rule_precision"])
    for v, c in res["contamination"].items():
        if c.get("changed"):
            print(f"contamination {v}: changed {c['changed']}/{c['bubbles']} bubbles; added words {c['added']}, "
                  f"of them in the examples {c['copied']} ({100 * c['copied'] / max(1, c['added']):.0f}%): "
                  f"in final {c['copied_in_final']}, NOT in final {c['copied_not_final']}; "
                  f"bubbles with a wrong copy {c['bubbles_copied_wrong']}")
    for k, g in res["closeness"].items():
        n = max(1, g["n"])
        print(f"closeness {k:<13} n={g['n']:<4} same as app draft {100 * g['same_as_draft'] / n:5.1f}%   "
              f"same as final {100 * g['same_as_final'] / n:5.1f}%")


def slug_of(name: str) -> str:
    return "".join(ch if ch.isalnum() else "_" for ch in name).strip("_").lower()


def find_project(con, wanted: str) -> dict:
    rows = [dict(r) for r in con.execute("SELECT id, name FROM projects ORDER BY id")]
    for r in rows:
        if str(r["id"]) == wanted or r["name"].lower() == wanted.lower():
            return r
    raise SystemExit(f"No project {wanted!r}. Projects: " + ", ".join(r["name"] for r in rows))


def main() -> None:
    parser = argparse.ArgumentParser(description="Which hint method could carry the user's own edits (no API).")
    parser.add_argument("--project", action="append", required=True, help="project name or id (repeat for several)")
    parser.add_argument("--replay", action="append", default=None,
                        help="replay folder per --project, same order (default <app root>/research/replay_<project>)")
    parser.add_argument("--out", default=None, help="output folder (default <app root>/research/hints_<project>)")
    parser.add_argument("--examples", action="store_true",
                        help="also write examples.txt with the comic's text (never commit / publish it)")
    parser.add_argument("--db", default=None, help="database file (default: the app's)")
    parser.add_argument("--app-root", default=None, help="app data folder (default: the app's)")
    args = parser.parse_args()
    if args.replay and len(args.replay) != len(args.project):
        raise SystemExit("Give one --replay per --project (or none).")

    if args.db and args.app_root:
        db_path, app_root = args.db, args.app_root
    else:
        from core.config import APP_ROOT_DIR, DATABASE_PATH
        db_path, app_root = args.db or DATABASE_PATH, args.app_root or APP_ROOT_DIR
    if not os.path.exists(db_path):
        raise SystemExit(f"Database not found: {db_path}")
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row

    several = len(args.project) > 1
    for i, wanted in enumerate(args.project):
        project = find_project(con, wanted)
        slug = slug_of(project["name"])
        replay_dir = args.replay[i] if args.replay else os.path.join(app_root, "research", f"replay_{slug}")
        res, examples = run_project(con, project, load_replay(replay_dir))
        res["replay_folder"] = os.path.basename(os.path.normpath(replay_dir))
        res["made_at"] = datetime.now().isoformat(timespec="seconds")
        show(res)
        out = (os.path.join(args.out, slug) if several else args.out) if args.out \
            else os.path.join(app_root, "research", f"hints_{slug}")
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "summary.json"), "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, indent=2)
        if args.examples:
            with open(os.path.join(out, "examples.txt"), "w", encoding="utf-8") as f:
                f.write("\n".join(examples))
        print(f"  -> {out} (summary.json - numbers only{'; examples.txt - WITH the comic text' if args.examples else ''})")
    con.close()


if __name__ == "__main__":
    main()
