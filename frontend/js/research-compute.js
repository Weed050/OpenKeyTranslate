/* frontend/js/research-compute.js - from the user's standalone page "Replay przykładów" (unchanged, except the three
 * file-recognition messages: English texts through js/i18n.js, like the rest of research.html).
 * Used by research.html (window.Compute); also loads in Node for tests. */
/* compute.js
 * Liczenie wyników replay: chrF++ (jak sacrebleu 2.x, word_order=2), test Wilcoxona
 * (jak scipy.stats.wilcoxon, zero_method="zsplit", method="auto"), bootstrap CI i statystyki wariantów.
 * Ten sam plik działa w przeglądarce (window.Compute) i w Node (testy). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Compute = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VARIANT_ORDER = ['A0', 'A0b', 'A1', 'A2', 'A3'];
  const PAIRS = [['A0b', 'A0'], ['A1', 'A0'], ['A2', 'A0'], ['A2', 'A1'], ['A3', 'A0'], ['A3', 'A2']];
  const SIM_BINS = [[0.0, 0.3, '<0.30'], [0.3, 0.5, '0.30-0.50'], [0.5, 0.67, '0.50-0.67'], [0.67, 1.01, '>=0.67']];
  const SUBSET_KEYS = ['fuzzy', 'fuzzy_edited', 'all'].concat(SIM_BINS.map(b => 'nearest ' + b[2]));

  /* ---------------------------------------------------------------- chrF++ */

  // str.split() w Pythonie dzieli po tych znakach
  const WS_CODES = [9, 10, 11, 12, 13, 32, 0x1c, 0x1d, 0x1e, 0x1f, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
    0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000];
  const WS = new RegExp('[' + WS_CODES.map(c => String.fromCharCode(c)).join('') + ']+');
  const PUNCT = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'.split(''));
  const CHAR_ORDER = 6, WORD_ORDER = 2, BETA = 2;

  const words = s => s.split(WS).filter(w => w.length > 0);

  function bump(map, key) { map.set(key, (map.get(key) || 0) + 1); }

  function charNgrams(str) {
    const chars = Array.from(words(str).join(''));
    const out = [];
    for (let n = 1; n <= CHAR_ORDER; n++) {
      const m = new Map();
      for (let i = 0; i + n <= chars.length; i++) bump(m, chars.slice(i, i + n).join(''));
      out.push(m);
    }
    return out;
  }

  function wordTokens(sent) {
    const out = [];
    for (const w of words(sent)) {
      const cs = Array.from(w);
      if (cs.length === 1) out.push(w);
      else if (PUNCT.has(cs[cs.length - 1])) out.push(cs.slice(0, -1).join(''), cs[cs.length - 1]);
      else if (PUNCT.has(cs[0])) out.push(cs[0], cs.slice(1).join(''));
      else out.push(w);
    }
    return out;
  }

  function wordNgrams(tokens, n) {
    const m = new Map();
    for (let i = 0; i + n <= tokens.length; i++) bump(m, tokens.slice(i, i + n).join(' '));
    return m;
  }

  function allNgrams(str) {
    const maps = charNgrams(str);
    const toks = wordTokens(str);
    for (let n = 1; n <= WORD_ORDER; n++) maps.push(wordNgrams(toks, n));
    return maps;
  }

  function matchStats(h, r) {
    let match = 0, hyp = 0, ref = 0;
    for (const [g, c] of h) { hyp += c; const rc = r.get(g); if (rc) match += Math.min(c, rc); }
    for (const c of r.values()) ref += c;
    return [r.size > 0 ? hyp : 0, ref, match];
  }

  function fScore(stats) {
    const eps = 1e-16, factor = BETA * BETA, order = CHAR_ORDER + WORD_ORDER;
    let avgP = 0, avgR = 0, eff = 0;
    for (let i = 0; i < order; i++) {
      const nh = stats[3 * i], nr = stats[3 * i + 1], nm = stats[3 * i + 2];
      const p = nh > 0 ? nm / nh : eps, r = nr > 0 ? nm / nr : eps;
      if (nh > 0 && nr > 0) { avgP += p; avgR += r; eff++; }
    }
    if (eff === 0) return 0;
    avgP /= eff; avgR /= eff;
    if (avgP + avgR === 0) return 0;
    return 100 * ((1 + factor) * avgP * avgR) / (factor * avgP + avgR);
  }

  function chrfpp(hyp, ref) {
    const h = allNgrams(hyp), r = allNgrams(ref), st = [];
    for (let i = 0; i < h.length; i++) st.push(...matchStats(h[i], r[i]));
    return fScore(st);
  }

  /* ---------------------------------------------------------------- statystyka */

  // erfc z dokladnoscia ~1e-15 (szereg dla |x| < 3, ulamek lancuchowy powyzej)
  function erfc(x) {
    const ax = Math.abs(x);
    let v;
    if (ax < 3) {
      let term = ax, sum = ax;
      for (let n = 1; n < 400; n++) { term *= 2 * ax * ax / (2 * n + 1); sum += term; if (term < 1e-17 * sum) break; }
      v = 1 - 2 / Math.sqrt(Math.PI) * Math.exp(-ax * ax) * sum;
    } else {
      let f = 0;
      for (let k = 80; k >= 1; k--) f = (k / 2) / (ax + f);
      v = Math.exp(-ax * ax) / Math.sqrt(Math.PI) / (ax + f);
    }
    return x >= 0 ? v : 2 - v;
  }

  function rankAbs(abs) {
    const n = abs.length, idx = abs.map((_, i) => i).sort((a, b) => abs[a] - abs[b]);
    const ranks = new Array(n), groups = [];
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && abs[idx[j + 1]] === abs[idx[i]]) j++;
      const r = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) ranks[idx[k]] = r;
      groups.push(j - i + 1);
      i = j + 1;
    }
    return { ranks, groups };
  }

  // rozklad sumy rang dodatnich bez remisow: counts[s] = liczba podzbiorow {1..n} o sumie s
  function signedRankCounts(n) {
    const max = n * (n + 1) / 2, counts = new Float64Array(max + 1);
    counts[0] = 1;
    for (let k = 1; k <= n; k++) for (let s = max; s >= k; s--) counts[s] += counts[s - k];
    return counts;
  }

  // jak w skrypcie: mniej niz 6 roznic albo same zera -> brak p
  function wilcoxonZsplit(d) {
    const n = d.length;
    if (n < 6 || d.every(x => x === 0)) return null;
    const { ranks, groups } = rankAbs(d.map(Math.abs));
    let rp = 0, rz = 0, nz = 0;
    for (let i = 0; i < n; i++) {
      if (d[i] > 0) rp += ranks[i];
      else if (d[i] === 0) { rz += ranks[i]; nz++; }
    }
    rp += rz / 2;
    const hasTies = groups.some(g => g > 1);
    let method;
    if (n > 50) method = 'asymptotic';
    else if (!(hasTies || nz > 0)) method = 'exact';
    else if (n <= 13) method = 'permutation';
    else method = 'asymptotic';

    if (method === 'asymptotic') {
      const mn = n * (n + 1) * 0.25;
      const tie = groups.reduce((s, g) => s + g * g * g - g, 0);
      const se = Math.sqrt((n * (n + 1) * (2 * n + 1) - tie / 2) / 24);
      const z = (rp - mn) / se;
      return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
    }
    if (method === 'exact') {
      const counts = signedRankCounts(n), total = Math.pow(2, n);
      let le = 0, ge = 0;
      for (let s = 0; s < counts.length; s++) { if (s <= rp) le += counts[s]; if (s >= rp) ge += counts[s]; }
      return Math.min(1, 2 * Math.min(le, ge) / total);
    }
    // permutation: wszystkie 2^n zmiany znakow, jak scipy.stats.permutation_test
    const total = 1 << n, gamma = Math.abs(100 * 2.220446049250313e-16 * rp);
    let less = 0, greater = 0;
    for (let mask = 0; mask < total; mask++) {
      let stat = rz / 2;
      for (let i = 0; i < n; i++) {
        if (d[i] === 0) continue;
        const positive = (mask >> i) & 1 ? d[i] < 0 : d[i] > 0;
        if (positive) stat += ranks[i];
      }
      if (stat <= rp + gamma) less++;
      if (stat >= rp - gamma) greater++;
    }
    return Math.min(1, 2 * Math.min(less, greater) / total);
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function percentile(sorted, p) {
    const idx = (sorted.length - 1) * p / 100, lo = Math.floor(idx), hi = Math.ceil(idx);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  // bootstrap sredniej: 2000 prob, przedzial 2,5-97,5 (jak _bootstrap_ci w skrypcie; inny generator losowy)
  function bootstrapCI(diffs, rounds, seed) {
    rounds = rounds || 2000;
    const n = diffs.length;
    if (n < 2) return [NaN, NaN];
    const rng = mulberry32(seed === undefined ? 20261107 : seed), means = new Float64Array(rounds);
    for (let r = 0; r < rounds; r++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += diffs[Math.floor(rng() * n)];
      means[r] = s / n;
    }
    const sorted = Array.from(means).sort((a, b) => a - b);
    return [percentile(sorted, 2.5), percentile(sorted, 97.5)];
  }

  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

  /* ---------------------------------------------------------------- pliki */

  function parseJsonl(text) {
    const rows = [], errors = [];
    const lines = text.replace(/^﻿/, '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch (e) { errors.push({ line: i + 1, message: String(e.message || e) }); }
    }
    return { rows, errors };
  }

  function parseSummaryCsv(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    const head = lines.shift().split(',').map(s => s.trim());
    const col = n => head.indexOf(n);
    const num = s => (s === undefined || s === '' ? null : Number(s));
    const means = [], pairs = [];
    for (const line of lines) {
      const c = line.split(',');
      const kind = c[col('kind')];
      if (kind === 'mean') {
        means.push({ subset: c[col('subset')], variant: c[col('a')], metric: c[col('metric')], n: num(c[col('n')]), mean: num(c[col('mean')]) });
      } else if (kind === 'diff') {
        pairs.push({ subset: c[col('subset')], a: c[col('a')], b: c[col('b')], metric: c[col('metric')], n: num(c[col('n')]),
          mean: num(c[col('mean')]), ci95: [num(c[col('ci_low')]), num(c[col('ci_high')])], p_wilcoxon: num(c[col('p_wilcoxon')]) });
      }
    }
    return { means, pairs };
  }

  /* messages in the language of the interface (js/i18n.js) when it is there; in Node (tests) English with {x} filled */
  const _ = (typeof window !== 'undefined' && window.oktI18n) ? window.oktI18n.t
    : (s, p) => s.replace(/\{(\w+)\}/g, (m, k) => (p && k in p ? String(p[k]) : m));

  // rozpoznanie po zawartosci: nazwa pliku ma losowy prefiks, wiec nie jest wiarygodna
  function detectFile(text, name) {
    const t = text.replace(/^﻿/, '');
    const head = t.trimStart();
    if (/^subset\s*,\s*kind\s*,/.test(head)) return { kind: 'csv', data: parseSummaryCsv(t) };
    if (!head.startsWith('{')) return { kind: null, error: _('This does not look like JSON, JSONL or summary.csv.') };
    let obj = null;
    try { obj = JSON.parse(t); } catch (e) { /* JSONL */ }
    if (obj && !Array.isArray(obj)) {
      if (Array.isArray(obj.means) && Array.isArray(obj.pairs)) return { kind: 'summary', data: obj };
      if (obj.prompt_sha256 || (obj.project && obj.model && obj.variants)) return { kind: 'run_info', data: obj };
    }
    const { rows, errors } = parseJsonl(t);
    if (!rows.length) return { kind: null, error: errors.length ? _('Error in row {line}: {error}', { line: errors[0].line, error: errors[0].message }) : _('The file is empty.') };
    const first = rows[0];
    if ('bubble_id' in first && 'variant' in first) return { kind: 'bubbles', data: rows, errors };
    if ('page_id' in first && 'variant' in first && 'ok' in first) return { kind: 'requests', data: rows, errors };
    return { kind: null, error: _('Unrecognised fields in the first row of the file {file}.', { file: name }) };
  }

  /* ---------------------------------------------------------------- dymki */

  function buildItems(rows, opts) {
    const includePage = !!(opts && opts.includePage);
    const latest = new Map();
    for (const r of rows) latest.set(r.page_id + '|' + r.bubble_id + '|' + r.variant, r);
    const table = new Map();
    for (const r of latest.values()) {
      if (r.final == null || !String(r.final).trim()) continue;
      if (r.confirmed_via === 'page' && !includePage) continue;
      const k = r.page_id + '|' + r.bubble_id;
      let it = table.get(k);
      if (!it) {
        it = {
          key: k, pageId: r.page_id, bubbleId: r.bubble_id, chapter: String(r.chapter), file: r.file,
          short: !!r.short, nearest: r.nearest == null ? null : r.nearest, source: r.source || '', final: r.final,
          aiFirst: r.ai_first || '', edited: String(r.final).trim() !== String(r.ai_first || '').trim(), v: {}
        };
        table.set(k, it);
      }
      const out = r.output || '';
      it.v[r.variant] = { chrf: chrfpp(out, r.final), output: out, examples: r.examples || [] };
    }
    return Array.from(table.values());
  }

  function subsetPredicates() {
    const defs = {
      'fuzzy': it => !it.short,
      'fuzzy_edited': it => !it.short && it.edited,
      'all': () => true
    };
    for (const [lo, hi, name] of SIM_BINS) defs['nearest ' + name] = it => !it.short && it.nearest !== null && lo <= it.nearest && it.nearest < hi;
    return defs;
  }

  function rowTotals(rows) {
    const pages = new Set(), bubbles = new Set();
    let pageConfirmed = 0;
    for (const r of rows) {
      pages.add(r.page_id); bubbles.add(r.page_id + '|' + r.bubble_id);
      if (r.confirmed_via === 'page') pageConfirmed++;
    }
    return { rows: rows.length, pages: pages.size, bubbles: bubbles.size, pageConfirmedRows: pageConfirmed };
  }

  function buildStats(items, rows, opts) {
    const rounds = (opts && opts.rounds) || 2000;
    const variants = VARIANT_ORDER.filter(v => items.some(it => it.v[v]));
    const pairs = PAIRS.filter(p => variants.includes(p[0]) && variants.includes(p[1]));
    const preds = subsetPredicates(), subsets = {};
    for (const key of SUBSET_KEYS) {
      const sel = items.filter(preds[key]), means = {}, pr = {};
      for (const v of variants) {
        const vals = sel.filter(it => it.v[v]).map(it => it.v[v].chrf);
        if (vals.length) means[v] = { n: vals.length, mean: mean(vals) };
      }
      for (const [a, b] of pairs) {
        const d = sel.filter(it => it.v[a] && it.v[b]).map(it => it.v[a].chrf - it.v[b].chrf);
        if (!d.length) continue;
        const ci = bootstrapCI(d, rounds);
        pr[a + '|' + b] = {
          n: d.length, mean: mean(d), lo: ci[0], hi: ci[1], p: wilcoxonZsplit(d),
          better: d.filter(x => x > 1e-9).length, worse: d.filter(x => x < -1e-9).length, same: d.filter(x => Math.abs(x) <= 1e-9).length
        };
      }
      subsets[key] = { means, pairs: pr };
    }
    return { kind: 'bubbles', variants, totals: Object.assign(rowTotals(rows), { reviewed: items.length }), subsets };
  }

  function normalizeSummary(j) {
    const subsets = {}, variants = new Set();
    const get = s => subsets[s] || (subsets[s] = { means: {}, pairs: {} });
    for (const m of j.means || []) { get(m.subset).means[m.variant] = { n: m.n, mean: m.mean }; variants.add(m.variant); }
    for (const p of j.pairs || []) {
      const e = get(p.subset), k = p.a + '|' + p.b;
      const o = e.pairs[k] || (e.pairs[k] = {});
      const t = { n: p.n, mean: p.mean, lo: p.ci95 ? p.ci95[0] : null, hi: p.ci95 ? p.ci95[1] : null, p: p.p_wilcoxon == null ? null : p.p_wilcoxon };
      if (/^ter$/i.test(p.metric)) o.ter = t; else Object.assign(o, t);
    }
    return {
      kind: 'summary', scoredAt: j.scored_at || null, includePage: !!j.include_page_accepted,
      variants: VARIANT_ORDER.filter(v => variants.has(v)), subsets, requests: j.requests || null
    };
  }

  /* ---------------------------------------------------------------- zadania do API */

  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function requestStats(rows) {
    const ok = rows.filter(r => r.ok && !r.skipped), failed = rows.filter(r => r.ok === false), skipped = rows.filter(r => r.skipped);
    const perVariant = {};
    for (const v of VARIANT_ORDER) {
      const rs = ok.filter(r => r.variant === v);
      if (!rs.length) continue;
      perVariant[v] = {
        n: rs.length, payload: mean(rs.map(r => r.payload_chars || 0)), seconds: median(rs.map(r => r.seconds || 0)),
        items: mean(rs.map(r => r.items || 0)), examples: rs.reduce((s, r) => s + (r.examples || 0), 0)
      };
    }
    const day = r => String(r.at).slice(0, 10), perDay = new Map();
    for (const r of ok) { const d = perDay.get(day(r)) || { ok: 0, failed: 0 }; d.ok++; perDay.set(day(r), d); }
    for (const r of failed) { const d = perDay.get(day(r)) || { ok: 0, failed: 0 }; d.failed++; perDay.set(day(r), d); }
    const keys = {};
    for (const r of ok) if (r.key_label) keys[r.key_label] = (keys[r.key_label] || 0) + 1;
    const times = rows.map(r => r.at).filter(Boolean).sort();
    return {
      ok: ok.length, failed: failed.length, skipped: skipped.length, perVariant, keys,
      pages: new Set(ok.map(r => r.page_id)).size,
      days: Array.from(perDay.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, v]) => ({ date, ok: v.ok, failed: v.failed })),
      first: times[0] || null, last: times[times.length - 1] || null,
      failures: failed.map(r => ({ at: r.at, page_id: r.page_id, variant: r.variant, error: r.error || '' }))
    };
  }

  /* ---- projekty: nazwy folderów, ścieżki, grupowanie plików ---- */
  const COMBINING = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');

  /** Klucz projektu: "replay_nihonkoku_shoukan" i "Nihonkoku Shoukan" dają ten sam klucz. */
  function projectKey(name) {
    let s = String(name == null ? '' : name).normalize('NFKD').replace(COMBINING, '').toLowerCase().split(String.fromCharCode(0x142)).join('l');
    s = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^replay(_|$)/, '');
    return s || 'projekt';
  }

  /** "replay_nihonkoku_shoukan" -> "Nihonkoku Shoukan". */
  function prettyDir(dir) {
    const s = String(dir || '').replace(/^replay[_\- ]?/i, '').replace(/[_\-]+/g, ' ').trim();
    if (!s) return String(dir || 'Projekt');
    return s.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  /** Folder projektu dla ścieżki pliku: najbliższy przodek o nazwie replay*, w ostateczności folder nadrzędny. */
  function projectDirOf(path) {
    const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const dirs = parts.slice(0, -1);
    for (let i = dirs.length - 1; i >= 0; i--) if (/^replay/i.test(dirs[i])) return dirs[i];
    return dirs[dirs.length - 1];
  }

  function itemProject(it) {
    if (!it || (it.kind !== 'run_info' && it.kind !== 'summary') || !it.data) return null;
    const p = it.data.project;
    return typeof p === 'string' && p.trim() ? p.trim() : null;
  }

  /**
   * items: [{path, kind, data, ...}] (kind z detectFile). Zwraca {groups:[{key,name,items}], ambiguous:[items]}.
   * Pliki z folderów trafiają do projektu wg folderu (nazwa z run_info/summary ma pierwszeństwo),
   * luźne pliki wg pola project w run_info/summary z tej samej paczki, a bez niego do fallbackKey.
   */
  function groupByProject(items, fallbackKey) {
    const groups = new Map(), ambiguous = [], loose = [], byDir = new Map();
    const add = (key, name, it) => {
      let g = groups.get(key);
      if (!g) { g = { key, name: name || null, items: [] }; groups.set(key, g); }
      if (name && !g.name) g.name = name;
      g.items.push(it);
    };
    for (const it of items) {
      const dir = it.path ? projectDirOf(it.path) : null;
      if (!dir) { loose.push(it); continue; }
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir).push(it);
    }
    for (const [dir, its] of byDir) {
      const named = its.map(itemProject).find(Boolean) || null;
      const key = projectKey(named || dir);
      for (const it of its) add(key, named || prettyDir(dir), it);
    }
    if (loose.length) {
      const names = loose.map(itemProject).filter(Boolean);
      const keys = new Set(names.map(projectKey));
      if (keys.size <= 1) {
        const nm = names[0] || null;
        for (const it of loose) add(nm ? projectKey(nm) : fallbackKey, nm, it);
      } else {
        for (const it of loose) { const nm = itemProject(it); if (nm) add(projectKey(nm), nm, it); else ambiguous.push(it); }
      }
    }
    return { groups: Array.from(groups.values()), ambiguous };
  }

  /**
   * Przechodzi po obiektach FileSystemEntry (upuszczone foldery). Zwraca [{file, path}];
   * pliki upuszczone luzem mają path = null. Pomija node_modules, .git itp.
   */
  async function walkEntries(entries, o) {
    const limit = (o && o.limit) || 20000, maxDepth = (o && o.maxDepth) || 6;
    const skipDirs = /^(node_modules|\.git|__pycache__|\.venv|venv)$/i;
    const out = [];
    let seen = 0;
    async function readAll(reader) {
      const all = [];
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch || !batch.length) break;
        for (const b of batch) all.push(b);
      }
      return all;
    }
    async function visit(en, depth, parent) {
      if (seen++ > limit) return;
      const path = (parent ? parent + '/' : '') + en.name;
      if (en.isFile) {
        const file = await new Promise((res, rej) => en.file(res, rej));
        out.push({ file, path: depth === 0 ? null : path });
      } else if (en.isDirectory && depth < maxDepth && !skipDirs.test(en.name)) {
        const kids = await readAll(en.createReader());
        for (const k of kids) await visit(k, depth + 1, path);
      }
    }
    for (const en of entries) await visit(en, 0, '');
    return out;
  }

  return {
    VARIANT_ORDER, PAIRS, SIM_BINS, SUBSET_KEYS,
    chrfpp, erfc, wilcoxonZsplit, bootstrapCI, mean, median,
    parseJsonl, parseSummaryCsv, detectFile, buildItems, subsetPredicates, rowTotals, buildStats, normalizeSummary, requestStats,
    projectKey, prettyDir, projectDirOf, groupByProject, walkEntries
  };
});

