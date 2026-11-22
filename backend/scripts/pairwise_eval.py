
# backend/scripts/pairwise_eval.py

"""
Thesis evaluation, part A, checked by people: a blind side-by-side comparison of two replay variants (default A0 = no
examples vs A2 = the 3 nearest earlier corrections) by readers who did not make the corrections.

Why: the replay (scripts/replay_examples.py) scores every output with chrF++ against the user's final text, and that
final text is mostly a light post-edit of the app's own draft (draft == final in about 3 of 4 bubbles). A variant that
words a line differently loses chrF++ even when it reads as well or better - a reference bias the metric cannot
remove. A reader comparing the two outputs directly needs no reference. How the protocol was chosen:
  - side by side, "which one is better" on a 5-step scale with "about the same" (relative ranking / s×RR in
    "Enhancing Human Evaluation in MT with Comparative Judgment", arXiv 2502.17797; pairwise preference with ties,
    Läubli et al. 2018): simpler for non-professional raters than an absolute score (DA, 0-100) and no error
    typology to learn (MQM, Freitag et al. 2021, needs professional translators); the optional reasons (meaning,
    natural Polish, language error, name, tone, does not fit the picture / who speaks, too long for the bubble) are
    a light, ESA-like answer to "why" (Kocmi et al. 2024) without marking spans;
  - the page around the bubble and the English bubbles before / after it: comics are read in context (Hinami et al.
    2021 had bilingual manga readers rate whole pages, and BLEU ranked the systems differently from them; Läubli et
    al. 2018/2020: context changes verdicts). The models never saw the page, the readers do: both variants were made
    under the same conditions, and the question is which text serves the comic's reader - who always has the picture.
    The page also lets a reader see what the user's earlier corrections (examples, A2) may carry over from it (who
    speaks, grammatical gender); the "picture" reason counts how often the page decided a pair;
  - blind: the sides are random per pair and the rater's file has no variant names (they are only in key.json);
  - quality checks one rater can be held to (as in WMT's crowd DA, Graham et al. 2017): ~10% of the pairs come back
    later with the sides swapped (self-consistency, position bias) and a few control pairs where one side is a
    deliberately damaged copy (a stretch of words swapped in from another bubble) - not preferring the intact side
    there means the pair was not read;
  - only bubbles where the two variants differ in WORDS (case / punctuation only = counted as "the same", not shown)
    and only the fuzzy lane (more than memory_short_phrase_max_words words - examples only ever go there);
  - what the reader sees: the words in which the two sides differ get a light mark, the same on both sides (no
    "old / new", no colour that means better). Most pairs share well over half of their words, and in capitals a
    changed ending (zrobił / zrobiła) is easy to miss and end up as "about the same" by oversight. The mark is the
    same for every pair and rater, so it cannot favour a variant, but it may raise the share of decided pairs:
    compare "about the same" shares only between packs shown the same way. A control's damaged stretch is marked
    like any difference (and so is the stretch it replaced on the intact side), so a reader still has to read it,
    and one who clicks without reading still fails it. A reader who finds the marks distracting can switch them off
    (header button "Podświetlenie"); the results mark answers given without them ("nomarks", answered_without_marks
    in the summary - no flag = marks shown, also in files from before the switch existed), so a reader who rated
    much without them can be told apart. The texts (all capitals in the comic) are shown in ordinary
    letters, names guessed, with a switch back to capitals; case is never judged, and the results mark answers
    given with the capitals shown ("caps", answered_in_capitals in the summary).
Sample size: 120 pairs with ~30% "about the same" leave ~85 decided pairs; a sign test on 85 finds a 65:35 preference
with ~80% power (alpha 0.05). Fewer pairs can only show a large difference - say so when reporting.

Three commands:
  build -> <app root>/research/pairwise_<name>/: rate_<name>.html = ONE self-contained file for the rater (opens
           offline in any browser, keeps the progress in that browser, "Pobierz wyniki" saves results_<code>_<pack>
           .json), key.json = which variant was on which side (ids only - do not give it to the rater). One pack per
           comic (or several comics in one); every rater of a pack gets the same file.
  refresh -> the current template around the pack of an already built file: the same pairs, sides and pack id, so
           key.json, the raters' progress in their browsers and results files already sent stay valid (a new `build
           --force` would draw a new pack id and new sides). For fixes of the rater's page after the file went out;
           the old file is kept as rate_<name>.html.bak and the time goes into key.json "refreshed".
  score -> key.json + every results*.json put into that folder: preference with a 95% interval and a sign test, the
           "about the same" share, per project, position bias, self-consistency, controls, time per pair, reasons,
           agreement between raters (Cohen's kappa) and how often chrF++ against the final text picks the side the
           readers picked (metric agreement) -> summary.json (numbers only)
Raters: each types a code at the start (P01, P02... - the person running the study gives it and alone keeps the list
of who is who, so the results hold no names). Files are grouped by that code: a second file of one code (downloaded
again after changes, or from another computer) is merged with the first, the newer answer of each pair kept - never
counted as a second rater. Use the same code for one person in every pack.

Data safety: the database is opened READ-ONLY; the replay folders and page files are only read. rate_<name>.html holds
the comic's TEXT and crops of its PAGES: give it only to the rater, never commit or publish it (a scanlation
especially; --no-images leaves the crops out). key.json and summary.json hold ids and numbers. The rater's file
template is scripts/pairwise_rater.html.

Usage (from backend/, with the app's venv; run replay_examples.py for each project first):
  python scripts/pairwise_eval.py build --project "Nihonkoku Shoukan" --name nihonkoku
  python scripts/pairwise_eval.py build --project ... --compare A0,A1 --pairs 80 --name nihonkoku_a0_vs_a1
  python scripts/pairwise_eval.py score --name nihonkoku     # --name may be left out when there is one pack
  python scripts/pairwise_eval.py refresh --name nihonkoku   # after a change of scripts/pairwise_rater.html
Test without the app's settings: OKT_DOCS_BUILD=1 with --db, --app-root and --workspace (and --out).
"""

import argparse
import base64
import json
import math
import os
import random
import re
import secrets
import sqlite3
import statistics
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timezone

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DIR = os.path.dirname(BACKEND_DIR)
sys.path.insert(0, BACKEND_DIR)

from utils.paths import is_inside   # noqa: E402  (plain os.path helpers, no app settings)

TEMPLATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pairwise_rater.html")
PACK_MARK = "/*__PACK__*/null"
DEFAULT_COMPARE = "A0,A2"
DEFAULT_PAIRS = 120
REPEAT_SHARE = 0.1          # pairs shown again later with the sides swapped
REPEAT_GAP = 15             # ... at least this many pairs later
CONTROLS = 4                # pairs with one deliberately damaged side
DAMAGE_SHARE = 0.4          # share of the words a control replaces
CROP_MAX = 600              # px, longer side of a page crop in the rater's file
CROP_QUALITY = 80
CONTEXT_CHARS = 160
REASONS = ("meaning", "natural", "language", "name", "tone", "picture", "length")     # the rater file's chips
PRACTICE_OK = {1: (-2, -1), 2: (0,), 3: (1, 2)}                           # the rater file's practice pairs
NAME_RE = re.compile(r"^[A-Za-z0-9][\w\-]{0,59}$")                        # pack name (folder + file names)


# ---------------------------------------------------------------- shared

def slug_of(name: str) -> str:
    """replay_examples.output_dir's folder name rule."""
    return "".join(ch if ch.isalnum() else "_" for ch in name).strip("_").lower()


def words_key(text: str) -> str:
    """Lower-case words without punctuation: two outputs equal here differ only in case / punctuation / spacing."""
    return " ".join(re.sub(r"[^\w\s]", " ", (text or "").lower()).split())


def _jsonl(path: str) -> list[dict]:
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def rater_key(code) -> str:
    """The rater file's idKey(): "P01", "p01 " and "P-01" are one person (no case, accents, spaces or punctuation)."""
    s = unicodedata.normalize("NFD", " ".join(str(code or "").split())[:40])
    s = "".join(ch for ch in s if not 0x300 <= ord(ch) <= 0x36F).replace("ł", "l").replace("Ł", "L")
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:40].lower()


def resolve_paths(args) -> tuple[str, str, str]:
    """(database, app root, projects workspace): the app's own unless all three are given (tests)."""
    db, app_root, workspace = getattr(args, "db", None), getattr(args, "app_root", None), getattr(args, "workspace", None)
    if not (db and app_root and workspace):
        from core.config import APP_ROOT_DIR, DATABASE_PATH, WORKSPACE_DIR
        db, app_root, workspace = db or DATABASE_PATH, app_root or APP_ROOT_DIR, workspace or WORKSPACE_DIR
    return db, app_root, workspace


def find_project(con, wanted: str) -> str:
    for r in con.execute("SELECT id, name FROM projects"):
        if str(r["id"]) == wanted or r["name"].lower() == wanted.lower():
            return r["name"]
    names = [r["name"] for r in con.execute("SELECT name FROM projects")]
    raise SystemExit(f"No project {wanted!r}. Projects: {', '.join(names)}")


def load_replay(folder: str):
    """{(page_id, bubble_id): {variant: latest row}} and {page_id: [bubble_id in reading order]}."""
    rows = _jsonl(os.path.join(folder, "bubbles.jsonl"))
    if not rows:
        raise SystemExit(f"No replay results in {folder} - run replay_examples.py first.")
    latest, order = {}, defaultdict(list)
    for r in rows:                                   # a re-run of a (page, variant) replaces the older rows
        latest.setdefault((r["page_id"], r["bubble_id"]), {})[r["variant"]] = r
        if r["bubble_id"] not in order[r["page_id"]]:
            order[r["page_id"]].append(r["bubble_id"])
    return latest, order


def text_of(rows: dict, variant: str):
    """A variant's output, or the user's final text for the pseudo-variant "final" (None = not there)."""
    if variant == "final":
        return next((r.get("final") for r in rows.values() if r.get("final")), None)
    row = rows.get(variant)
    return row.get("output") if row else None


def _any(rows: dict) -> dict:
    return next(iter(rows.values()))


# ---------------------------------------------------------------- build

def build_pool(project: str, latest: dict, a: str, b: str) -> tuple[list[dict], dict]:
    pool, counts = [], Counter()
    for (pid, bid), rows in latest.items():
        meta = _any(rows)
        if meta.get("short"):
            continue
        ta, tb = text_of(rows, a), text_of(rows, b)
        if not (ta or "").strip() or not (tb or "").strip():
            counts["missing"] += 1
            continue
        counts["compared"] += 1
        if words_key(ta) == words_key(tb):
            counts["same_words"] += 1
            continue
        final = words_key(text_of(rows, "final"))
        if final and a != "final" and b != "final":     # one side = the user's text: chrF++ 100 for it
            counts["differ_a_is_final"] += words_key(ta) == final
            counts["differ_b_is_final"] += words_key(tb) == final
        pool.append({"project": project, "page_id": pid, "bubble_id": bid, "chapter": meta.get("chapter"),
                     "file": meta.get("file"), "src": meta.get("source") or "", "a": ta, "b": tb, "rows": rows})
    counts["pool"] = len(pool)
    return pool, dict(counts)


def allocate(total: int, sizes: dict) -> dict:
    """Pairs per project in proportion to its pool (largest remainders), never more than the pool."""
    whole = sum(sizes.values())
    if whole <= total:
        return dict(sizes)
    raw = {p: total * n / whole for p, n in sizes.items()}
    out = {p: min(sizes[p], int(v)) for p, v in raw.items()}
    for p in sorted(raw, key=lambda p: raw[p] - int(raw[p]), reverse=True):
        if sum(out.values()) >= total:
            break
        if out[p] < sizes[p]:
            out[p] += 1
    return out


def context_of(order: dict, latest: dict, pid, bid) -> tuple[str, str]:
    ids = order.get(pid, [])
    i = ids.index(bid) if bid in ids else -1

    def src(j):
        if 0 <= j < len(ids) and (pid, ids[j]) in latest:
            s = (_any(latest[(pid, ids[j])]).get("source") or "").strip()
            return s if len(s) <= CONTEXT_CHARS else s[:CONTEXT_CHARS - 1] + "…"
        return ""
    return (src(i - 1), src(i + 1)) if i >= 0 else ("", "")


class PageImages:
    """The raw page and its JSON, one page at a time (a webtoon strip is tens of MB decoded)."""

    def __init__(self, workspace: str):
        self.workspace = workspace
        self.key = None
        self.image = None
        self.bubbles = []

    def _load(self, project: str, chapter: str, file: str):
        import cv2
        import numpy as np
        if self.key == (project, chapter, file):
            return
        self.key, self.image, self.bubbles = (project, chapter, file), None, []
        stem = os.path.splitext(file)[0]
        json_path = os.path.join(self.workspace, project, "processed", str(chapter), f"{stem}_ocr.json")
        raw_path = os.path.join(self.workspace, project, "raw", str(chapter), file)
        if os.path.exists(json_path):
            with open(json_path, encoding="utf-8") as f:
                self.bubbles = json.load(f).get("bubbles", [])
        if os.path.exists(raw_path):
            self.image = cv2.imdecode(np.fromfile(raw_path, np.uint8), cv2.IMREAD_COLOR)

    def crop(self, item: dict):
        """(data URI or None, why not). The bubble is found by id AND text - the page may have changed since the replay."""
        self._load(item["project"], item["chapter"], item["file"])
        if self.image is None:
            return None, "page image missing"
        want = words_key(item["src"])
        box = next((bb["box"] for bb in self.bubbles if bb.get("bubble_id") == item["bubble_id"]
                    and words_key(bb.get("text")) == want), None)
        if box is None:
            box = next((bb["box"] for bb in self.bubbles if words_key(bb.get("text")) == want), None)
        if box is None:
            return None, "bubble changed since the replay"
        return crop_data_uri(self.image, box), ""


def crop_data_uri(image, box) -> str:
    """The bubble with room around it, an orange frame on the bubble, JPEG as a data: URI."""
    import cv2
    H, W = image.shape[:2]
    xs, ys = [p[0] for p in box], [p[1] for p in box]
    x1, x2, y1, y2 = max(0, min(xs)), min(W, max(xs)), max(0, min(ys)), min(H, max(ys))
    margin = max(90.0, 0.9 * max(x2 - x1, y2 - y1))
    cx1, cy1 = int(max(0, x1 - margin)), int(max(0, y1 - margin))
    cx2, cy2 = int(min(W, x2 + margin)), int(min(H, y2 + margin))
    crop = image[cy1:cy2, cx1:cx2]
    scale = min(1.0, CROP_MAX / max(crop.shape[:2]))
    if scale < 1.0:
        crop = cv2.resize(crop, (max(1, round(crop.shape[1] * scale)), max(1, round(crop.shape[0] * scale))),
                          interpolation=cv2.INTER_AREA)
    else:
        crop = crop.copy()
    pad = 5
    cv2.rectangle(crop, (int((x1 - cx1) * scale) - pad, int((y1 - cy1) * scale) - pad),
                  (int((x2 - cx1) * scale) + pad, int((y2 - cy1) * scale) + pad), (0, 130, 255), 3, cv2.LINE_AA)
    ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, CROP_QUALITY])
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii") if ok else None


def damage(text: str, donor: str, rng: random.Random) -> str | None:
    """WMT-style degraded copy: a stretch of DAMAGE_SHARE of the words replaced by a stretch of another bubble's text."""
    words, other = text.split(), donor.split()
    n = max(2, round(len(words) * DAMAGE_SHARE))
    if len(words) < 4 or len(other) < n:
        return None
    start, take = rng.randrange(0, len(words) - n + 1), rng.randrange(0, len(other) - n + 1)
    out = " ".join(words[:start] + other[take:take + n] + words[start + n:])
    return out if words_key(out) != words_key(text) else None


def cmd_build(args) -> None:
    a, b = [v.strip() for v in args.compare.split(",")]
    if a == b:
        raise SystemExit("--compare needs two different variants, e.g. A0,A2")
    if not os.path.exists(TEMPLATE):
        raise SystemExit(f"Template missing: {TEMPLATE}")
    with open(TEMPLATE, encoding="utf-8") as f:
        template = f.read()
    if template.count(PACK_MARK) != 1:
        raise SystemExit(f"The template must hold {PACK_MARK} exactly once.")

    db, app_root, workspace = resolve_paths(args)
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    names = [find_project(con, p) for p in args.project]
    con.close()
    if args.replay and len(args.replay) != len(names):
        raise SystemExit("Give one --replay per --project (or none).")
    pack_name = args.name or ((slug_of(names[0]) + "_") if len(names) == 1 else "") + f"{a}_vs_{b}".lower()
    if not NAME_RE.match(pack_name):
        raise SystemExit(f"--name {pack_name!r}: letters, digits, _ and - only, up to 60 characters.")

    out = os.path.abspath(args.out or os.path.join(app_root, "research", f"pairwise_{pack_name}"))
    if is_inside(out, REPO_DIR):
        raise SystemExit(f"Refusing to write into the repository ({out}): the rater's file holds the comic's text.")
    if os.path.exists(os.path.join(out, "key.json")) and not args.force:
        raise SystemExit(f"{out} already has a pack (key.json) - a rater may be using it. Pick another --name, or "
                         f"--force to replace it (its results files would no longer match).")

    rng = random.Random(args.seed)
    pools, replays, projects = {}, {}, []
    for i, name in enumerate(names):
        folder = args.replay[i] if args.replay else os.path.join(app_root, "research", f"replay_{slug_of(name)}")
        latest, order = load_replay(folder)
        pool, counts = build_pool(name, latest, a, b)
        info = {}
        info_path = os.path.join(folder, "run_info.json")
        if os.path.exists(info_path):
            with open(info_path, encoding="utf-8") as f:
                info = json.load(f)
        pools[name], replays[name] = pool, (latest, order)
        projects.append({"name": name, "replay_folder": os.path.basename(os.path.normpath(folder)),
                         "model": info.get("model"), "replay_updated": info.get("updated"), **counts})

    alloc = allocate(args.pairs, {p: len(v) for p, v in pools.items()})
    chosen = []
    for name, pool in pools.items():
        picked = rng.sample(pool, alloc[name])
        chosen += picked
        next(p for p in projects if p["name"] == name)["sampled"] = len(picked)
    if not chosen:
        raise SystemExit(f"No bubble where {a} and {b} differ - nothing to compare.")

    # controls: intact vs damaged copy of variant a, from bubbles not otherwise shown
    controls = []
    shown = {id(p) for p in chosen}
    spare = [p for pool in pools.values() for p in pool if id(p) not in shown and len(p["a"].split()) >= 5]
    rng.shuffle(spare)
    for base in spare:
        if len(controls) >= args.controls:
            break
        donors = [p for p in pools[base["project"]] if p is not base]
        if not donors:
            continue
        bad = damage(base["a"], rng.choice(donors)["a"], rng)
        if bad:
            controls.append({**base, "kind": "control", "bad": bad})

    # order: pairs shuffled, controls anywhere after the first 5, repeats >= REPEAT_GAP pairs after their original
    entries = [{**p, "kind": "pair"} for p in chosen]
    rng.shuffle(entries)
    for c in controls:
        entries.insert(rng.randint(min(5, len(entries)), len(entries)), c)
    for e in entries:
        e["left_is_a"] = rng.random() < 0.5
    n_rep = round(len(chosen) * args.repeats)
    first_part = [e for e in entries[: max(1, int(len(entries) * 0.6))] if e["kind"] == "pair"]
    for src_entry in rng.sample(first_part, min(n_rep, len(first_part))):
        at = entries.index(src_entry)
        rep = {**src_entry, "kind": "repeat", "of": src_entry, "left_is_a": not src_entry["left_is_a"]}
        entries.insert(rng.randint(min(len(entries), at + REPEAT_GAP), len(entries)), rep)

    pack_id = f"{pack_name}-{secrets.token_hex(3)}"
    pages = PageImages(workspace)
    crops, why_missing = {}, Counter()
    if not args.no_images:                    # page by page, so each page image is decoded once
        for e in sorted({id(e): e for e in entries if e["kind"] != "repeat"}.values(),
                        key=lambda e: (e["project"], str(e["chapter"]), str(e["file"]))):
            uri, why = pages.crop(e)
            crops[(e["project"], e["page_id"], e["bubble_id"])] = uri
            if not uri:
                why_missing[why] += 1

    items, key_items = [], []
    for n, e in enumerate(entries, 1):
        e["id"] = f"q{n:03d}"
        before, after = context_of(replays[e["project"]][1], replays[e["project"]][0], e["page_id"], e["bubble_id"])
        if e["kind"] == "control":
            good_left = e["left_is_a"]
            left, right = (e["a"], e["bad"]) if good_left else (e["bad"], e["a"])
        else:
            left, right = (e["a"], e["b"]) if e["left_is_a"] else (e["b"], e["a"])
        item = {"id": e["id"], "src": e["src"], "before": before, "after": after, "left": left, "right": right}
        uri = crops.get((e["project"], e["page_id"], e["bubble_id"]))
        if uri:
            item["img"] = uri
        items.append(item)
        k = {"id": e["id"], "kind": e["kind"], "project": e["project"], "page_id": e["page_id"],
             "bubble_id": e["bubble_id"], "chapter": e["chapter"], "file": e["file"]}
        if e["kind"] == "control":
            k.update({"left": a if good_left else "damaged", "right": "damaged" if good_left else a,
                      "good": "left" if good_left else "right"})
        else:
            k.update({"left": a if e["left_is_a"] else b, "right": b if e["left_is_a"] else a})
        if e["kind"] == "repeat":
            k["of"] = e["of"]["id"]
        key_items.append(k)

    pack = {"format": "okt-pairwise-pack", "version": 1, "pack_id": pack_id,
            "title": args.title or "Ocena tłumaczeń komiksu", "items": items}
    # inside <script>: "<" only ever appears in strings, so < keeps "</script>" / "<!--" out of the HTML parser
    pack_json = json.dumps(pack, ensure_ascii=False).replace("<", "\\u003c")
    os.makedirs(out, exist_ok=True)
    html_path = os.path.join(out, f"rate_{pack_name}.html")
    with open(html_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(template.replace(PACK_MARK, pack_json))
    key = {"format": "okt-pairwise-key", "version": 1, "pack_id": pack_id, "name": pack_name,
           "made_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "compare": {"a": a, "b": b},
           "seed": args.seed, "pairs": len(chosen), "repeats": sum(1 for e in entries if e["kind"] == "repeat"),
           "controls": len(controls), "images": not args.no_images, "projects": projects,
           "note": "left = A, right = B in the rater's file; results choice < 0 = left better, > 0 = right better, "
                   "null = could not judge. Texts are not stored here (they are in the replay folders).",
           "items": key_items}
    with open(os.path.join(out, "key.json"), "w", encoding="utf-8") as f:
        json.dump(key, f, ensure_ascii=False, indent=1)

    size_mb = os.path.getsize(html_path) / (1024 * 1024)
    print(f"[PAIRWISE] {a} vs {b}: {len(chosen)} pairs + {key['repeats']} repeated + {len(controls)} controls "
          f"= {len(items)} to rate (~{max(5, round(len(items) * 20 / 60))} min)")
    for p in projects:
        print(f"  {p['name']}: fuzzy bubbles with both {p.get('compared', 0)}, same words {p.get('same_words', 0)} "
              f"(not shown), differ {p['pool']} (of them {a} = the final text {p.get('differ_a_is_final', 0)}, "
              f"{b} = the final text {p.get('differ_b_is_final', 0)}), sampled {p.get('sampled', 0)}")
    if not args.no_images:
        print(f"  page crops: {sum(1 for u in crops.values() if u)} of {len(crops)}"
              + (f" (without: {dict(why_missing)})" if why_missing else ""))
    print(f"  -> {html_path} ({size_mb:.1f} MB) - for the raters ONLY (comic text and page crops); the same file "
          f"for everyone, each types the code you give them (P01, P02...)")
    print(f"  -> {os.path.join(out, 'key.json')} - keep it; put the raters' results_*.json next to it, then "
          f"`score --name {pack_name}`")


# ---------------------------------------------------------------- refresh

# the pack inside a built file: the JSON has every "<" escaped (cmd_build), so the first </script> ends it
PACK_RE = re.compile(r'(<script id="pack" type="application/json">)(.*?)(</script>)', re.S)


def cmd_refresh(args) -> None:
    """The current template around the pack of a built rater's file - the pack itself (pairs, sides, pack id) is
    copied byte for byte, so nothing a rater or key.json refers to changes."""
    with open(TEMPLATE, encoding="utf-8") as f:
        template = f.read()
    t = PACK_RE.search(template)
    if template.count(PACK_MARK) != 1 or not t or t.group(2) != PACK_MARK:
        raise SystemExit(f"The template must hold <script id=\"pack\" ...>{PACK_MARK}</script> exactly once.")
    folder = pack_folder(args)
    key_path = os.path.join(folder, "key.json")
    if not os.path.exists(key_path):
        raise SystemExit(f"No key.json in {folder} - nothing to refresh (give --out / --name).")
    with open(key_path, encoding="utf-8") as f:
        key = json.load(f)
    html_path = os.path.join(folder, f"rate_{key['name']}.html")
    if not os.path.exists(html_path):
        raise SystemExit(f"No rater's file {html_path} - build the pack again.")
    with open(html_path, encoding="utf-8") as f:
        old = f.read()
    m = PACK_RE.search(old)
    try:
        pack = json.loads(m.group(2)) if m else None
    except ValueError:
        pack = None
    if not pack or pack.get("format") != "okt-pairwise-pack" or pack.get("pack_id") != key["pack_id"]:
        raise SystemExit(f"{html_path} does not hold pack {key['pack_id']} - not refreshed.")
    new = template.replace(PACK_MARK, m.group(2))
    if new == old:
        print(f"[PAIRWISE] {html_path} already has the current template - nothing to do.")
        return
    tmp = html_path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(new)
    os.replace(html_path, html_path + ".bak")
    os.replace(tmp, html_path)
    key.setdefault("refreshed", []).append(datetime.now(timezone.utc).isoformat(timespec="seconds"))
    with open(key_path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(key, f, ensure_ascii=False, indent=1)
    os.replace(key_path + ".tmp", key_path)
    print(f"[PAIRWISE] {html_path}: current template, pack {key['pack_id']} unchanged ({len(pack['items'])} items); "
          f"the old file -> {os.path.basename(html_path)}.bak. Raters keep their progress; send them the new file.")


# ---------------------------------------------------------------- score

def wilson(k: int, n: int, z: float = 1.96):
    if n == 0:
        return [None, None]
    p, d = k / n, 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(centre - half, 4), round(centre + half, 4)]


def sign_test(k: int, n: int):
    """Exact two-sided binomial test of k successes in n against 1/2."""
    if n == 0:
        return None
    low = sum(math.comb(n, i) for i in range(0, k + 1)) / 2 ** n
    high = sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n
    return round(min(1.0, 2 * min(low, high)), 5)


def bootstrap_mean(values: list, rounds: int = 4000, seed: int = 0):
    if len(values) < 2:
        return [None, None]
    rng, n = random.Random(seed), len(values)
    means = sorted(sum(values[rng.randrange(n)] for _ in range(n)) / n for _ in range(rounds))
    return [round(means[int(0.025 * rounds)], 4), round(means[int(0.975 * rounds) - 1], 4)]


def kappa(x: list, y: list):
    """Cohen's kappa on the 3-way verdicts (-1 / 0 / 1)."""
    n = len(x)
    if n == 0:
        return None
    observed = sum(1 for p, q in zip(x, y) if p == q) / n
    expected = sum((x.count(c) / n) * (y.count(c) / n) for c in (-1, 0, 1))
    return None if expected >= 1 else round((observed - expected) / (1 - expected), 4)


def _sign(v) -> int:
    return (v > 0) - (v < 0)


def preference_stats(prefs: list, unsure: int) -> dict:
    """prefs: -2..2 for b (> 0 = b preferred)."""
    n = len(prefs)
    a_w, same, b_w = sum(1 for p in prefs if p < 0), sum(1 for p in prefs if p == 0), sum(1 for p in prefs if p > 0)
    decided = a_w + b_w
    return {"judged": n, "unsure": unsure, "a_better": a_w, "same": same, "b_better": b_w,
            "a_clearly": prefs.count(-2), "b_clearly": prefs.count(2),
            "b_share_of_decided": round(b_w / decided, 4) if decided else None, "b_share_ci95": wilson(b_w, decided),
            "p_sign_test": sign_test(b_w, decided), "same_share": round(same / n, 4) if n else None,
            "mean_pref": round(sum(prefs) / n, 4) if n else None, "mean_pref_ci95": bootstrap_mean(prefs)}


def load_results(folder: str, extra: list, pack_id: str) -> list[tuple[str, dict]]:
    files = sorted(os.path.join(folder, f) for f in os.listdir(folder)
                   if f.lower().startswith("results") and f.lower().endswith(".json"))
    files += [os.path.abspath(p) for p in extra or []]
    out = []
    for path in dict.fromkeys(files):
        try:
            with open(path, encoding="utf-8-sig") as f:      # -sig: a file saved again in Notepad gets a BOM
                data = json.load(f)
        except (OSError, ValueError) as e:
            print(f"  skipped {os.path.basename(path)}: {e}")
            continue
        if data.get("format") != "okt-pairwise-results" or data.get("pack_id") != pack_id:
            print(f"  skipped {os.path.basename(path)}: not a results file of pack {pack_id}")
            continue
        out.append((path, data))
    return out


def merge_raters(results: list[tuple[str, dict]]) -> list[tuple[str, list[str], dict]]:
    """
    [(label, file names, merged results)] - one entry per rater code. Two files of one code are the same person (a
    re-download after changes, a second computer): the newer answer of each pair is kept. A file without a code
    stays on its own.
    """
    groups = {}
    for n, (path, data) in enumerate(results):
        groups.setdefault(rater_key(data.get("rater")) or f"#{n}", []).append((path, data))
    out, unnamed = [], 0
    for files in groups.values():
        files.sort(key=lambda f: f[1].get("saved_at") or "")
        answers = {}
        for _, data in files:
            for ans in data.get("answers", []):
                have = answers.get(ans.get("id"))
                if have is None or (ans.get("at") or "") >= (have.get("at") or ""):
                    answers[ans.get("id")] = ans
        label = " ".join(str(files[-1][1].get("rater") or "").split())
        if not label:
            unnamed += 1
            label = f"(no code {unnamed})"
        practice = next((d["practice"] for _, d in reversed(files) if d.get("practice")), [])
        out.append((label, [os.path.basename(p) for p, _ in files],
                    {"rater": label, "answers": list(answers.values()), "practice": practice}))
    return out


def metric_scores(key: dict, research_root: str) -> tuple[dict, str]:
    """
    ({(project, page_id, bubble_id): {"a": (chrF vs final, chrF vs draft), "b": (...)}}, why empty). The texts come
    from the replay folders named in key.json, looked up in research_root.
    """
    try:
        from sacrebleu.metrics import CHRF
    except ImportError:
        return {}, "sacrebleu not installed (setup/requirements_research.txt)"
    a, b = key["compare"]["a"], key["compare"]["b"]
    if "final" in (a, b):
        return {}, "one side is the final text itself"
    chrf = CHRF(word_order=2)
    wanted = {(k["project"], k["page_id"], k["bubble_id"]) for k in key["items"] if k["kind"] != "control"}
    out, missing = {}, []
    for p in key["projects"]:
        folder = os.path.join(research_root, p["replay_folder"])
        if not os.path.exists(os.path.join(folder, "bubbles.jsonl")):
            missing.append(p["replay_folder"])
            continue
        latest, _ = load_replay(folder)
        for (pid, bid), rows in latest.items():
            if (p["name"], pid, bid) not in wanted:
                continue
            meta = _any(rows)
            final, draft = (meta.get("final") or "").strip(), (meta.get("ai_first") or "").strip()
            ta, tb = text_of(rows, a), text_of(rows, b)
            if not final or ta is None or tb is None:
                continue
            score = lambda hyp, ref: chrf.sentence_score(hyp, [ref]).score if ref else None   # noqa: E731
            out[(p["name"], pid, bid)] = {"a": (score(ta, final), score(ta, draft)),
                                          "b": (score(tb, final), score(tb, draft)),
                                          "is_final": "a" if words_key(ta) == words_key(final)
                                          else "b" if words_key(tb) == words_key(final) else "neither"}
    return out, (f"replay folder(s) not found in {research_root}: {', '.join(missing)} (--research)" if missing else "")


def metric_agreement(judgments: list, scores: dict, which: int) -> dict:
    """Of the pairs the readers decided, how often chrF++ (0 = vs final, 1 = vs the app's draft) prefers the same side."""
    agree = disagree = ties = 0
    metric_b = human_b = 0
    diffs = []
    for item, pref in judgments:
        s = scores.get((item["project"], item["page_id"], item["bubble_id"]))
        if not s or s["a"][which] is None or s["b"][which] is None:
            continue
        d = s["b"][which] - s["a"][which]
        diffs.append(d)
        if pref == 0:
            continue
        if abs(d) < 1e-9:
            ties += 1
            continue
        human_b += pref > 0
        metric_b += d > 0
        if _sign(d) == _sign(pref):
            agree += 1
        else:
            disagree += 1
    n = agree + disagree
    return {"decided_pairs": n, "agree": agree, "accuracy": round(agree / n, 4) if n else None,
            "accuracy_ci95": wilson(agree, n), "metric_ties": ties,
            "metric_prefers_b_share": round(metric_b / n, 4) if n else None,
            "readers_prefer_b_share": round(human_b / n, 4) if n else None,
            "mean_diff_b_minus_a_all_rated": round(sum(diffs) / len(diffs), 3) if diffs else None, "rated_with_score": len(diffs)}


def analyse_rater(data: dict, items: dict, a: str, b: str) -> tuple[dict, list]:
    answers = {x["id"]: x for x in data.get("answers", []) if x.get("id") in items}

    def pref_b(item, choice):                  # rater's choice (> 0 = right better) -> preference for b
        return choice if item["right"] == b else -choice

    main, unsure, by_project = [], 0, defaultdict(list)
    unsure_by_project = Counter()
    position_left = position_decided = 0
    reasons = {a: Counter(), b: Counter()}
    controls = Counter()
    for iid, ans in answers.items():
        item, choice = items[iid], ans.get("choice")
        if item["kind"] == "control":
            if choice is None:
                controls["unsure"] += 1
            elif choice == 0:
                controls["same"] += 1
            elif (choice < 0) == (item["good"] == "left"):
                controls["passed"] += 1
            else:
                controls["failed"] += 1
            continue
        if choice is None:
            if item["kind"] == "pair":
                unsure += 1
                unsure_by_project[item["project"]] += 1
            continue
        if choice != 0:
            position_decided += 1
            position_left += choice < 0
        if item["kind"] != "pair":
            continue
        p = pref_b(item, choice)
        main.append((item, p))
        by_project[item["project"]].append(p)
        if p != 0:
            loser = a if p > 0 else b
            reasons[loser].update(t for t in ans.get("tags", []) if t in REASONS)

    rep = Counter()
    for iid, ans in answers.items():
        item = items[iid]
        if item["kind"] != "repeat" or ans.get("choice") is None:
            continue
        first = answers.get(item["of"])
        if not first or first.get("choice") is None:
            continue
        v1, v2 = pref_b(items[item["of"]], first["choice"]), pref_b(item, ans["choice"])
        rep["n"] += 1
        rep["same_verdict"] += _sign(v1) == _sign(v2)
        rep["opposite"] += _sign(v1) * _sign(v2) == -1
        rep["exact"] += v1 == v2

    times = [x.get("ms", 0) / 1000 for x in answers.values() if x.get("ms")]
    practice = data.get("practice") or []
    stats = {
        "complete": len(answers) == len(items), "answered": len(answers), "items": len(items),
        "main": preference_stats([p for _, p in main], unsure),
        "by_project": {proj: preference_stats(v, unsure_by_project[proj]) for proj, v in sorted(by_project.items())},
        "position": {"decided": position_decided, "left": position_left,
                     "left_share": round(position_left / position_decided, 4) if position_decided else None,
                     "p_sign_test": sign_test(position_left, position_decided)},
        "consistency": {**{k: rep[k] for k in ("n", "same_verdict", "opposite", "exact")},
                        "same_verdict_share": round(rep["same_verdict"] / rep["n"], 4) if rep["n"] else None},
        "controls": {k: controls[k] for k in ("passed", "same", "failed", "unsure")},
        "time": {"median_s": round(statistics.median(times), 1) if times else None,
                 "under_3s": sum(1 for t in times if t < 3), "total_min": round(sum(times) / 60, 1)},
        "reasons_against": {v: dict(c) for v, c in reasons.items()},
        "practice_matched": sum(1 for p in practice if p.get("choice") in PRACTICE_OK.get(p.get("n"), ())),
        "practice_done": len(practice),
        # answers last changed with the texts in capitals as written (the rater file's switch; default: ordinary letters)
        "answered_in_capitals": sum(1 for x in answers.values() if x.get("caps")),
        # ... and with the marks of the differing words switched off (default: on)
        "answered_without_marks": sum(1 for x in answers.values() if x.get("nomarks")),
    }
    return stats, main


def pack_folder(args) -> str:
    """--out, or research/pairwise_<--name>, or the only pack there is."""
    if args.out:
        return os.path.abspath(args.out)
    root = os.path.join(args.app_root or resolve_paths(args)[1], "research")
    if args.name:
        return os.path.join(root, f"pairwise_{args.name}")
    packs = sorted(e.name[len("pairwise_"):] for e in os.scandir(root) if e.is_dir() and e.name.startswith("pairwise_")
                   and os.path.exists(os.path.join(e.path, "key.json"))) if os.path.isdir(root) else []
    if len(packs) == 1:
        return os.path.join(root, f"pairwise_{packs[0]}")
    raise SystemExit(f"Packs in {root}: {', '.join(packs)} - pick one with --name." if packs
                     else f"No pack in {root} - run `build` first.")


def cmd_score(args) -> None:
    folder = pack_folder(args)
    key_path = os.path.join(folder, "key.json")
    if not os.path.exists(key_path):
        raise SystemExit(f"No key.json in {folder} - run `build` first (or give --out / --name).")
    with open(key_path, encoding="utf-8") as f:
        key = json.load(f)
    a, b = key["compare"]["a"], key["compare"]["b"]
    items = {k["id"]: k for k in key["items"]}
    results = load_results(folder, args.results, key["pack_id"])
    if not results:
        raise SystemExit(f"No results file of pack {key['pack_id']} in {folder} - put the rater's results_*.json there.")

    scores, no_scores = metric_scores(key, os.path.abspath(args.research) if args.research else os.path.dirname(folder))
    summary = {"format": "okt-pairwise-summary", "version": 1, "pack_id": key["pack_id"], "name": key.get("name"),
               "compare": key["compare"], "scored_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "note": "pref > 0 = the readers preferred b; b_share_of_decided = b better / (a better + b better), "
                       "Wilson 95% interval; mean_pref on -2..2 with a bootstrap interval; raters by the code they "
                       "typed (files of one code merged, the newer answer of each pair kept)",
               "pack": {"pairs": key["pairs"], "repeats": key["repeats"], "controls": key["controls"],
                        "projects": key["projects"]},
               "raters": [], "pooled": None, "agreement": [], "metric": None}
    every, verdicts = [], {}
    raters = merge_raters(results)
    for label, files, data in raters:
        stats, main = analyse_rater(data, items, a, b)
        summary["raters"].append({"rater": label, "files": len(files), **stats})
        every += main
        verdicts[label] = {item["id"]: _sign(p) for item, p in main}
        print(f"  {label}: {', '.join(files)}" + (" (merged, the newer answer of each pair kept)" if len(files) > 1 else ""))
    if len(raters) > 1:
        summary["pooled"] = preference_stats([p for _, p in every], sum(r["main"]["unsure"] for r in summary["raters"]))
        summary["pooled"]["note"] = "every rater's judgment counted once; judgments of one pair are not independent"
        labels = list(verdicts)
        for i in range(len(labels)):
            for j in range(i + 1, len(labels)):
                common = sorted(set(verdicts[labels[i]]) & set(verdicts[labels[j]]))
                x, y = [verdicts[labels[i]][c] for c in common], [verdicts[labels[j]][c] for c in common]
                summary["agreement"].append({"raters": [labels[i], labels[j]], "n": len(common),
                                             "raw": round(sum(p == q for p, q in zip(x, y)) / len(common), 4) if common else None,
                                             "kappa": kappa(x, y)})
    if scores:
        summary["metric"] = {"chrF++ vs final": metric_agreement(every, scores, 0),
                             "chrF++ vs app draft": metric_agreement(every, scores, 1)}
        if no_scores:
            summary["metric"]["partly_skipped"] = no_scores
        # the reference-bias question: one side IS the user's final text (mostly the app's draft accepted as it was)
        # -> chrF++ gives it 100 and the other side less; do the readers, who never see the final text, agree?
        groups = defaultdict(list)
        for item, p in every:
            s = scores.get((item["project"], item["page_id"], item["bubble_id"]))
            groups[s["is_final"] if s else "no final text"].append(p)
        summary["by_final_match"] = {f"{a} = final" if g == "a" else f"{b} = final" if g == "b" else g:
                                     preference_stats(v, 0) for g, v in sorted(groups.items())}
    else:
        summary["metric"] = {"skipped": no_scores or "no rated bubble has a final text"}

    with open(os.path.join(folder, "summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    show(summary, a, b)
    print(f"  -> {os.path.join(folder, 'summary.json')} (numbers only)")


def _pct(v):
    return "-" if v is None else f"{100 * v:.0f}%"


def show(s: dict, a: str, b: str) -> None:
    print(f"[PAIRWISE] {a} vs {b}, pack {s['pack_id']}")
    blocks = [(r["rater"], r) for r in s["raters"]]
    for label, r in blocks:
        m = r["main"]
        lo, hi = m["b_share_ci95"]
        print(f"  {label}: {r['answered']}/{r['items']} answered; pairs judged {m['judged']} (+{m['unsure']} can't judge): "
              f"{a} better {m['a_better']}, same {m['same']}, {b} better {m['b_better']}")
        print(f"      {b} preferred in {_pct(m['b_share_of_decided'])} of decided pairs "
              f"[{_pct(lo)}, {_pct(hi)}], sign test p={m['p_sign_test']}; mean -2..2 = {m['mean_pref']} {m['mean_pref_ci95']}")
        for proj, ps in r["by_project"].items():
            print(f"      {proj}: {a} {ps['a_better']} / same {ps['same']} / {b} {ps['b_better']}  ({b} {_pct(ps['b_share_of_decided'])})")
        c, pos, t = r["consistency"], r["position"], r["time"]
        print(f"      repeats: same verdict {c['same_verdict']}/{c['n']}, opposite {c['opposite']}; left chosen "
              f"{_pct(pos['left_share'])} of {pos['decided']} (p={pos['p_sign_test']}); controls {r['controls']}; "
              f"median {t['median_s']} s, under 3 s: {t['under_3s']}, total {t['total_min']} min")
        print(f"      reasons against: {r['reasons_against']}; practice matched {r['practice_matched']}/{r['practice_done']}; "
              f"answered in capitals {r['answered_in_capitals']}, without marks {r['answered_without_marks']}")
    if s["pooled"]:
        p = s["pooled"]
        print(f"  pooled: {b} preferred in {_pct(p['b_share_of_decided'])} of {p['a_better'] + p['b_better']} decided "
              f"judgments, same {_pct(p['same_share'])}")
    for g in s["agreement"]:
        print(f"  agreement {g['raters'][0]}-{g['raters'][1]}: n={g['n']} raw {_pct(g['raw'])} kappa {g['kappa']}")
    for group, g in (s.get("by_final_match") or {}).items():
        print(f"  pairs where {group}: {a} {g['a_better']} / same {g['same']} / {b} {g['b_better']}  "
              f"({b} {_pct(g['b_share_of_decided'])} of decided)")
    for name, m in (s["metric"] or {}).items():
        if isinstance(m, dict):
            print(f"  {name}: picks the readers' side in {_pct(m['accuracy'])} of {m['decided_pairs']} decided pairs "
                  f"{m['accuracy_ci95']}; prefers {b} in {_pct(m['metric_prefers_b_share'])} vs readers "
                  f"{_pct(m['readers_prefer_b_share'])}; mean {b}-{a} = {m['mean_diff_b_minus_a_all_rated']}")
        else:
            print(f"  metric: {m}")


# ---------------------------------------------------------------- main

def main() -> None:
    parser = argparse.ArgumentParser(description="Blind side-by-side human evaluation of two replay variants.")
    sub = parser.add_subparsers(dest="cmd", required=True)
    build = sub.add_parser("build", help="make the rater's file + key.json from replay results")
    build.add_argument("--project", action="append", required=True, help="project name or id (repeat for several)")
    build.add_argument("--replay", action="append", default=None,
                       help="replay folder per --project, same order (default <app root>/research/replay_<project>)")
    build.add_argument("--compare", default=DEFAULT_COMPARE,
                       help="two variants, e.g. A0,A2 (A0 / A1 / A2 / A3, or final = the user's text; A0b is A0 run "
                            "again - only the model's noise, not worth a reader's time)")
    build.add_argument("--pairs", type=int, default=DEFAULT_PAIRS, help=f"pairs to rate (default {DEFAULT_PAIRS})")
    build.add_argument("--repeats", type=float, default=REPEAT_SHARE, help="share of pairs shown again, sides swapped")
    build.add_argument("--controls", type=int, default=CONTROLS, help="pairs with one deliberately damaged side")
    build.add_argument("--seed", type=int, default=20261120)
    build.add_argument("--name", default=None,
                       help="pack name: folder pairwise_<name>, file rate_<name>.html (default <project>_a0_vs_a2 "
                            "for one project, a0_vs_a2 for several)")
    build.add_argument("--title", default=None, help="title shown to the rater")
    build.add_argument("--no-images", action="store_true", help="no page crops (text only)")
    build.add_argument("--force", action="store_true", help="replace an existing pack of that name")
    score = sub.add_parser("score", help="summarise the results files of a pack")
    score.add_argument("--name", default=None, help="pack name (default: the only pack in <app root>/research)")
    score.add_argument("--results", action="append", default=None, help="results file(s) outside the pack folder")
    score.add_argument("--research", default=None,
                       help="folder with the replay_* folders (default: the pack folder's parent = <app root>/research)")
    refresh = sub.add_parser("refresh", help="put the current template around an already built pack (same pairs, "
                                             "same pack id - the raters' progress stays)")
    refresh.add_argument("--name", default=None, help="pack name (default: the only pack in <app root>/research)")
    for p in (build, score, refresh):
        p.add_argument("--out", default=None, help="pack folder (default <app root>/research/pairwise_<name>)")
        p.add_argument("--db", default=None, help="database file (default: the app's)")
        p.add_argument("--app-root", default=None, help="app data folder (default: the app's)")
        p.add_argument("--workspace", default=None, help="projects folder (default: the app's)")
    args = parser.parse_args()
    {"build": cmd_build, "score": cmd_score, "refresh": cmd_refresh}[args.cmd](args)


if __name__ == "__main__":
    main()
