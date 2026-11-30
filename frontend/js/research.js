/* frontend/js/research.js - UI of the "Study results" page (research.html), from the user's standalone page
 * "Replay przykładów". App changes: no built-in data, the runs are read from <app root>/research through the API
 * (loadFromApp); dropping files / folders still works (e.g. a copy from another computer).
 * Texts: English in the code, translated by js/i18n.js (_() / _n() / _el(); Polish in frontend/lang/pl.json - after
 * changing a text run backend/scripts/check_lang.py). The code runs after oktI18n.ready, because the dictionaries
 * below are translated when they are made. Numbers and dates follow the locale of the chosen language. */
(function () {
'use strict';
const I = window.oktI18n;
I.ready.then(main);

function main() {
const C = window.Compute;
const NS = 'http://www.w3.org/2000/svg';
const $ = (s, r) => (r || document).querySelector(s);
const _ = I.t, _n = I.tn, _el = I.nodes;
const LOC = I.locale;

/* ------------------------------------------------------------ pomocnicze */
function h(tag, attrs) {
  const e = document.createElement(tag);
  if (attrs) for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (typeof v === 'boolean' && k.slice(0, 5) === 'aria-') { e.setAttribute(k, v ? 'true' : 'false'); continue; }
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (let i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function add(e, kid) {
  if (kid == null || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(k => add(e, k)); return; }
  e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
}
function sv(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (let i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
const MINUS = '−';
const nfInt = new Intl.NumberFormat(LOC);
const nf1 = new Intl.NumberFormat(LOC, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf3 = new Intl.NumberFormat(LOC, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const nf2 = new Intl.NumberFormat(LOC, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fix = s => s.replace(/^[-−]/, MINUS);
const num = x => x != null && isFinite(x);
const f1 = x => { if (!num(x)) return '—'; const r = Math.round(x * 10) / 10; return r === 0 ? nf1.format(0) : fix(nf1.format(r)); };
const f2 = x => { if (!num(x)) return '—'; const r = Math.round(x * 100) / 100; return r === 0 ? nf2.format(0) : fix(nf2.format(r)); };
const fs1 = x => (num(x) && Math.round(x * 10) > 0 ? '+' : '') + f1(x);
const fp = p => (p == null ? '—' : p < 0.001 ? '< ' + nf3.format(0.001) : nf3.format(p));
const fi = n => nfInt.format(n);
const dtDate = new Intl.DateTimeFormat(LOC, { day: 'numeric', month: 'long', year: 'numeric' });
const dtFull = new Intl.DateTimeFormat(LOC, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fDate = s => (s ? dtDate.format(new Date(s)) : '—');
const fKB = n => (n < 1024 ? n + ' B' : n < 1048576 ? nf1.format(n / 1024) + ' KB' : nf1.format(n / 1048576) + ' MB');
const pts = v => _('{v} pts', { v });
const span2 = (a, b) => _('{lo} to {hi}', { lo: a, hi: b });
const tick = () => new Promise(r => setTimeout(r, 25));
const live = msg => { $('#live').textContent = msg; };

/* ------------------------------------------------------------ słowniki */
const VARS = {
  A0:  { name: _('no examples'),            color: 'var(--s-a0)' },
  A0b: { name: _('no examples, repeated'),  color: 'var(--s-a0b)' },
  A1:  { name: _('3 random examples'),      color: 'var(--s-a1)' },
  A2:  { name: _('3 nearest examples'),     color: 'var(--s-a2)' },
  A3:  { name: _('3 biggest corrections'),  color: 'var(--s-a3)' }
};
const PAIR_INFO = {
  'A0b|A0': { title: 'A0b − A0', sub: _('noise: the same prompt a second time'), color: 'var(--s-a0b)' },
  'A1|A0':  { title: 'A1 − A0',  sub: _('random examples vs none'),             color: 'var(--s-a1)' },
  'A2|A0':  { title: 'A2 − A0',  sub: _('nearest examples vs none'),            color: 'var(--s-a2)' },
  'A2|A1':  { title: 'A2 − A1',  sub: _('nearest vs random'),                   color: 'var(--s-a2)' },
  'A3|A0':  { title: 'A3 − A0',  sub: _('biggest corrections vs none'),         color: 'var(--s-a3)' },
  'A3|A2':  { title: 'A3 − A2',  sub: _('biggest vs nearest'),                  color: 'var(--s-a3)' }
};
const DIFF_ORDER = ['A1|A0', 'A2|A0', 'A2|A1', 'A3|A0', 'A3|A2', 'A0b|A0'];
const SUBSET_CHIPS = [['fuzzy', _('Fuzzy')], ['fuzzy_edited', _('Fuzzy edited')], ['all', _('All bubbles')]];
const BIN_LABEL = { '<0.30': _('below {x}', { x: f2(0.3) }), '0.30-0.50': f2(0.3) + '–' + f2(0.5), '0.50-0.67': f2(0.5) + '–' + f2(0.67), '>=0.67': _('{x} and more', { x: f2(0.67) }) };
const BIN_KEYS = ['nearest <0.30', 'nearest 0.30-0.50', 'nearest 0.50-0.67', 'nearest >=0.67'];
const FILE_SLOTS = [
  ['summary', 'summary.json', _('results of the score script (numbers only)')],
  ['runinfo', 'run_info.json', _('run parameters')],
  ['requests', 'requests.jsonl', _('requests sent to the API')],
  ['bubbles', 'bubbles.jsonl', _('bubble texts and variant results')],
  ['csv', 'summary.csv', _('the same as summary.json (optional)')]
];
const FILE_TERM = { summary: 'file:summary', runinfo: 'file:runinfo', requests: 'file:requests', bubbles: 'file:bubbles', csv: 'file:csv', run_info: 'file:runinfo' };

/* ------------------------------------------------------------ pojęcia: podpowiedzi i słowniczek
   t: nazwa, d: opis, r: jak czytać, s: krótki opis do podpowiedzi na wykresach, g: grupa w słowniczku */
const TERMS = {
  variants: { g: _('Study'), t: _('Variants'), d: _('Separate translations of the same pages that differ only in the examples attached to the bubbles: A0 and A0b without examples, A1 with random ones, A2 with the nearest ones, A3 with the biggest corrections.') },
  A0: { g: _('Variants'), t: _('A0 · no examples'), s: _('Reference point: the model without examples from the memory.'), d: _("The model gets only the page's bubbles and the glossary, without examples from the correction memory. This is the reference point: all differences on this page are counted against A0.") },
  A0b: { g: _('Variants'), t: _('A0b · no examples, repeated'), s: _("The same request as A0, sent a second time. Measures the model's noise."), d: _('Exactly the same request as A0, sent a second time. Even at temperature 0 some bubbles come out differently. A0b − A0 shows how big a difference appears by itself; a difference of another variant within this range proves nothing.') },
  A1: { g: _('Variants'), t: _('A1 · 3 random examples'), s: _('3 random earlier corrections with every fuzzy bubble.'), d: _('Every fuzzy bubble gets 3 random earlier corrections (fixed seed, so repeatable). A control: do examples help just by being there (style, spelling), even when their content does not fit the bubble?') },
  A2: { g: _('Variants'), t: _('A2 · 3 nearest examples'), s: _('The 3 most similar earlier corrections, without a similarity threshold.'), d: _('Every fuzzy bubble gets the 3 most similar earlier corrections, without a similarity threshold and without the word gate. This is how the memory would work if it always suggested something. Splitting the results by similarity replaces separate runs with different thresholds.') },
  A3: { g: _('Variants'), t: _('A3 · 3 biggest corrections'), s: _('3 earlier corrections in which you changed the most.'), d: _('Optional variant. Every fuzzy bubble gets the 3 earlier corrections in which you changed the most in the AI text (edit distance), regardless of similarity. Tests H3: is it better to show “style” than similar sentences?') },
  'pair:A0b|A0': { g: _('Comparisons'), t: _('A0b − A0 · model noise'), s: _('Two identical requests. Differences of this size mean nothing.'), d: _('The difference between two identical runs without examples. The average should be close to zero, and its interval shows how much spread the model gives by itself. In the chart of differences it is the grey band.') },
  'pair:A1|A0': { g: _('Comparisons'), t: 'A1 − A0', s: _('Random examples against no examples. Negative = worse.'), d: _('How much random examples change the result against no examples, on average per bubble. Negative = the results move away from your text.') },
  'pair:A2|A0': { g: _('Comparisons'), t: 'A2 − A0', s: _('Nearest examples against no examples. Test of H1.'), d: _('How much the nearest examples change the result against no examples, on average per bubble. The main test of hypothesis H1. Negative = the results move away from your text.') },
  'pair:A2|A1': { g: _('Comparisons'), t: 'A2 − A1', s: _('Nearest against random examples. Test of H2.'), d: _('Nearest against random examples. Positive = the similarity of the examples helps more than their mere presence (hypothesis H2).') },
  'pair:A3|A0': { g: _('Comparisons'), t: 'A3 − A0', s: _('Biggest corrections against no examples.'), d: _('How much examples with the biggest corrections change the result against no examples.') },
  'pair:A3|A2': { g: _('Comparisons'), t: 'A3 − A2', s: _('Biggest corrections against the nearest. Test of H3.'), d: _('Examples with the biggest corrections against the nearest ones. Positive = “style” helps more than similarity (hypothesis H3).') },
  chrf: { g: _('Measures'), t: 'chrF++ (0–100)', d: _("How closely the model's result resembles your final text. It compares pieces of 1 to 6 characters, and single words and word pairs. 100 = identical text. It measures similarity to your version, not correctness: a good sentence put differently also gets few points."), r: _('roughly, for short lines: 90–100 a trifle (e.g. a missing “!”), 75–90 one word different, 40–75 the same thought put differently, below 40 other words or another meaning.') },
  pkt: { g: _('Measures'), t: _('Difference in points (Δ, pts)'), d: _('chrF++ of the variant minus chrF++ of A0, computed for every bubble separately and averaged. Negative = the variant moves the result away from your text. −3 pts does not mean that every bubble is worse: usually most bubbles do not change, and a few change a lot (see “Bubble balance”).'), r: _("first compare with the model's noise (A0b − A0), then check whether the 95% interval leaves out zero.") },
  ci: { g: _('Statistics'), t: _('95% confidence interval'), d: _('The range in which the true average difference lies with high probability. Computed by bootstrap: 2000 times bubbles are drawn with replacement and the average is computed; the interval is the middle 95% of these averages. The more bubbles, the narrower it is.'), r: _('entirely below zero = the variant is worse; entirely above zero = better; includes zero = it cannot be said whether there is a difference. “−0.4 to 1.2” includes zero, so no difference is seen.') },
  p: { g: _('Statistics'), t: _('p (Wilcoxon test)'), d: _('How easily a difference at least this big would come out by chance if the variant did not change the results at all. The Wilcoxon test checks bubble by bubble whether the differences are more often positive or negative and how big they are relative to each other (ranks), so one extreme bubble will not swing it. “—” = too few bubbles (below 6) or only zeros.'), r: _('p < 0.01 strong evidence; 0.01–0.05 evidence (by convention “significant”); 0.05–0.10 weak hint; above 0.10 no evidence, which does not mean there is surely no difference.') },
  n: { g: _('Statistics'), t: _('n (number of bubbles)'), d: _('How many bubbles went into an average or a comparison. Pairs count only the bubbles that have a result in both variants, which is why n can differ (the first pages had no corrections yet, so they are not in A1 and A2).'), r: _('below about 15 bubbles the intervals are very wide and conclusions uncertain.') },
  ter: { g: _('Measures'), t: 'TER (Translation Edit Rate)', d: _('How many word-level edits (insertion, deletion, substitution, shift) it takes to turn the result into your text, as a percentage of the length of your text. Only the score script computes it, so it appears with the summary.json or summary.csv source.'), r: _('0 = identical; lower = better, the opposite of chrF++; a positive Δ TER = the variant is worse; it can exceed 100.') },
  noise: { g: _('Statistics'), t: _('Model noise'), d: _('The spread of results that appears when you send the same request a second time (A0b − A0). Gemini at temperature 0 is not fully repeatable: some bubbles come out differently, sometimes better, sometimes worse.'), r: _('a difference of a variant that fits in the grey noise band cannot be told apart from running it again.') },
  balance: { g: _('Statistics'), t: _('Bubble balance'), d: _('The number of bubbles in which the variant came out worse, the same or better than A0 (chrF++ bubble by bubble). “The same” is usually an identical text.'), r: _('when “worse” clearly outweighs “better”, a negative average is not due to a few exceptions.') },
  nearest: { g: _('Memory'), t: _('Nearest correction (similarity 0–1)'), d: _("Cosine similarity of the bubble's English original to the original of the most similar earlier correction, by the all-MiniLM-L6-v2 model (the same as in the app). 1 = the same sentence."), r: _("below 0.30 no similar correction; 0.30–0.50 loosely similar (a shared topic); 0.50–0.67 similar, but below the app's threshold; 0.67 and more the app would add the example if the sentences also share words.") },
  threshold: { g: _('Memory'), t: _('Threshold 0.67 and the word gate'), d: _('In the app an example goes into the request when the similarity is at least 0.67 (memory_similarity_threshold) and the sentences share at least 25% of their content words (memory_lexical_min). From a similarity of 0.90 the word gate does not apply. A2 in this study uses neither the threshold nor the gate.') },
  fuzzy: { g: _('Bubble groups'), t: _('Fuzzy bubbles'), d: _('Bubbles longer than 2 words. Only they get examples from the memory, so this is the main group for conclusions. Shorter ones (exclamations, sound effects) are matched by the app exactly by their text, not by similarity.') },
  fuzzy_edited: { g: _('Bubble groups'), t: _('Fuzzy edited'), d: _('Fuzzy bubbles in which you changed the first AI proposal. Here the model had something to fix, so examples have a real chance to help. A smaller group, so the intervals are wider.') },
  all: { g: _('Bubble groups'), t: _('All bubbles'), d: _('Fuzzy plus short bubbles (up to 2 words), which never get examples. Short ones can change only indirectly, through examples given to other bubbles of the same page.') },
  short: { g: _('Bubble groups'), t: _('Short bubble'), d: _('Up to 2 words (short_phrase_max_words). In the app it is matched exactly by its text, and in this study it gets no examples.') },
  page_confirmed: { g: _('Bubble groups'), t: _('Accepted together with the page'), d: _('Bubbles accepted with one click for the whole page, without reviewing each one. Left out by default, because their final text need not be your deliberate version.') },
  src_bubbles: { g: _('Files'), t: _('Source: bubbles.jsonl'), d: _('Numbers recomputed in this tab from the rows of bubbles.jsonl (or built in, computed the same way). Always up to date with the run.') },
  src_summary: { g: _('Files'), t: _('Source: summary.json'), d: _('Numbers saved by the score script when it was run. If the run went on afterwards, they are older than bubbles.jsonl. Only here is TER.') },
  jsonl: { g: _('Files'), t: 'JSONL (JSON Lines)', d: _('A text file in which every line is a separate, complete JSON object, e.g. one bubble or one request. The script appends a line after every result, so an interrupted run loses nothing and can be resumed, and the file can be read line by line without loading it whole.') },
  'file:bubbles': { g: _('Files'), t: 'bubbles.jsonl', d: _("One row per bubble and variant: the original, your final text, the model's result, the examples used (id and similarity) and the similarity of the nearest correction. It holds the full texts of the manga, so do not publish it.") },
  'file:requests': { g: _('Files'), t: 'requests.jsonl', d: _('One row per API request (page × variant): time, key, size, number of examples, error. Also the failed and skipped attempts.') },
  'file:runinfo': { g: _('Files'), t: 'run_info.json', d: _('Run parameters: model, temperature, seed, k, prompt fingerprint, app version, keys used. The script refuses to append to a folder where the run had other parameters.') },
  'file:summary': { g: _('Files'), t: 'summary.json', d: _('Result of the score script: average chrF++ and the differences of chrF++ and TER with intervals, in every bubble group. Numbers only, no texts.') },
  'file:csv': { g: _('Files'), t: 'summary.csv', d: _('The same numbers as summary.json, as a table for a spreadsheet.') },
  stale: { g: _('Files'), t: _('An “older” row'), d: _('The same bubble and variant saved again (e.g. after a request was repeated). Only the newest entry counts; the older ones stay in the file but do not go into the results.') },
  model: { g: _('Run parameters'), t: _('Model'), d: _('The model that translated in all variants. The script stops if the server answers with another model, so that models are not mixed in the comparison.') },
  temperature: { g: _('Run parameters'), t: _('Temperature'), d: _("Randomness of the model's answers. 0 = the model picks the most likely text, so the variants differ by their examples, not by chance. The app translates with its own setting (0.4 by default).") },
  seed: { g: _('Run parameters'), t: _('Seed'), d: _('The seed for drawing the examples in A1. The same seed gives the same random examples in every run.') },
  k: { g: _('Run parameters'), t: _('k (examples per bubble)'), d: _('How many examples one fuzzy bubble gets in A1, A2 and A3. The same as memory_top_k in the app.') },
  short_max: { g: _('Run parameters'), t: _('Short phrase (max. words)'), d: _('Bubbles with this many words or fewer are short and get no examples.') },
  glossary_terms: { g: _('Run parameters'), t: _('Glossary terms'), d: _('How many glossary terms of the project were available. The glossary goes into the request the same way in every variant.') },
  postedit: { g: _('Run parameters'), t: _('Terminology post-edit'), d: _('In the app a bubble without a required term gets a second request that puts the term in. Switched off in the study: the raw answer of the model is compared.') },
  prompt_sha: { g: _('Run parameters'), t: 'Prompt SHA-256', d: _('Fingerprint of the system prompt text. When it differs between runs, the results come from different prompts and should not be mixed.') },
  a3_size: { g: _('Run parameters'), t: _('Correction size (A3)'), d: _('How the “size” of a correction is measured in A3: the edit distance from the AI text to your version, only for edited entries.') },
  req_ok: { g: _('Requests'), t: _('Successful requests'), d: _('One request = one page in one variant (all bubbles of the page in one request, as in the app).') },
  req_skip: { g: _('Requests'), t: _('Skipped'), d: _('Pages for which there was no earlier correction yet: an A1 or A2 request would be identical to A0, so it was not sent, and the page does not go into the comparisons of that variant.') },
  req_fail: { g: _('Requests'), t: _('Failed attempts'), d: _('Requests that ended with an error, most often because the daily limit of the free keys was used up. The resumed run added a successful version later; failed attempts do not go into the results.') },
  payload: { g: _('Requests'), t: _('Request size (characters)'), d: _('The length of the data sent to the model for a page: bubbles, glossary and examples. Examples make it several times bigger.') },
  missing: { g: _('Requests'), t: _('Missing'), d: _('Bubbles for which the model returned no translation.') },
  examples: { g: _('Requests'), t: _('Examples'), d: _('How many examples from the memory were attached: to a bubble or in total to the whole page.') },
  key: { g: _('Requests'), t: _('Key'), d: _('The label of the API key the request was sent with. All keys use the same model.') },
  seconds: { g: _('Requests'), t: _('Response time'), d: _('How many seconds the last, successful attempt of the request took (without waiting for the limit).') }
};
const GLOSS_ORDER = [_('Study'), _('Variants'), _('Comparisons'), _('Measures'), _('Statistics'), _('Bubble groups'), _('Memory'), _('Files'), _('Run parameters'), _('Requests')];
const VARIANT_ROWS = [
  ['A0', _("only the page's bubbles and the glossary"), _('the reference point for all differences')],
  ['A0b', _('the same as A0, sent a second time'), _('noise: what difference appears by itself')],
  ['A1', _('3 random earlier corrections'), _('do examples help just by being there')],
  ['A2', _('the 3 nearest earlier corrections, no threshold'), _('H1: do similar examples help, and from what similarity')],
  ['A3', _('the 3 biggest earlier corrections'), _('H3: is “style” better than similarity')]
];
const SUBSET_TERM = k => (k.startsWith('nearest') ? 'nearest' : k);

/** Pojęcie z podpowiedzią: podkreślone kropkami, dostępne z klawiatury. */
function term(key, text) {
  return h('span', { class: 'term', 'data-term': key, tabindex: 0 }, text == null ? (TERMS[key] ? TERMS[key].t : key) : text);
}

/* ------------------------------------------------------------ stan */
function newProject(key, name, embedded) {
  return {
    key, name, embedded: !!embedded,
    summaryRaw: null, summaryOrigin: 'none', summaryName: 'summary.json', csvNorm: null, csvName: null,
    runInfo: {}, runOrigin: 'none', runName: 'run_info.json',
    reqRows: null, reqOrigin: 'none', reqName: 'requests.jsonl',
    bubbleRows: null, items: null, bubbleStats: null, bubbleOrigin: 'none', bubbleName: 'bubbles.jsonl', bubbleSize: 0,
    includePage: false, source: 'bubbles',
    ex: { sort: 'a2down', chapter: 'all', q: '', hideSame: true, shown: 20 },
    memo: {}, busy: false, raw: { tab: 'auto', v: {} }
  };
}
/* In the app there is no built-in data (the standalone page carried the numbers of 10.11): this empty placeholder
   stands until the research folder is read and is dropped as soon as a real run is loaded. */
function embeddedProject() {
  return newProject('folder_research', _('Research folder'), true);
}
function hasData(P) { return !!(P.bubbleRows || P.summaryRaw || P.csvNorm || P.reqRows || P.runOrigin !== 'none'); }
function dropPlaceholder() {
  for (let i = projects.length - 1; i >= 0; i--) if (projects.length > 1 && projects[i].embedded && !hasData(projects[i])) projects.splice(i, 1);
  if (!projects.includes(S)) S = projects[0];
}
/* G: ustawienia wspólne dla wszystkich projektów. projects: lista projektów. S: projekt, który jest teraz otwarty. */
const G = { subset: 'fuzzy', notes: [] };
const projects = [embeddedProject()];
let S = projects[0];

function summaryNormFor(P) {
  const M = P.memo;
  if (M.raw !== P.summaryRaw || M.csv !== P.csvNorm || M.origin !== P.summaryOrigin) {
    M.raw = P.summaryRaw; M.csv = P.csvNorm; M.origin = P.summaryOrigin;
    if (P.summaryRaw && (P.summaryOrigin === 'upload' || !P.csvNorm)) { M.sum = C.normalizeSummary(P.summaryRaw); M.sumSource = P.summaryName; }
    else if (P.csvNorm) { M.sum = P.csvNorm; M.sumSource = P.csvName; }
    else { M.sum = null; M.sumSource = null; }
  }
  return M.sum;
}
function summaryNorm() { return summaryNormFor(S); }
function summarySourceName() { summaryNorm(); return S.memo.sumSource || 'summary.json'; }
function reqStats() {
  if (!S.reqRows) return null;
  const M = S.memo;
  if (M.reqRows !== S.reqRows) { M.reqRows = S.reqRows; M.req = C.requestStats(S.reqRows); }
  return M.req;
}
/* Liczby projektu: z bubbles.jsonl (świeże) albo z summary.json/csv (zapisane przez skrypt). Gdy brakuje wybranego źródła, drugie. */
function statsFor(P) {
  const b = P.bubbleStats, s = summaryNormFor(P);
  return P.source === 'bubbles' ? (b || s) : (s || b);
}
function curStats() { return statsFor(S); }
function effSource(P) { const st = statsFor(P); return st ? (st.kind === 'bubbles' ? 'bubbles' : 'summary') : null; }
function srcLabel(P) {
  P = P || S;
  const st = statsFor(P);
  if (!st) return '';
  if (st.kind === 'bubbles') {
    const t = P.bubbleStats.totals;
    return P.bubbleOrigin === 'upload' ? _('Source: {file}, loaded and computed in this tab ({n} scored bubbles).', { file: P.bubbleName, n: fi(t.reviewed) })
      : _('Source: numbers computed from bubbles.jsonl ({n} scored bubbles from {pages} pages), built in without the texts.', { n: fi(t.reviewed), pages: fi(t.pages) });
  }
  return st.scoredAt ? _('Source: {file}, computed {date}.', { file: P.memo.sumSource, date: fDate(st.scoredAt) }) : _('Source: {file}.', { file: P.memo.sumSource });
}
function srcShort(P) { const st = statsFor(P); return !st ? '—' : st.kind === 'bubbles' ? 'bubbles.jsonl' : (P.memo.sumSource || 'summary.json'); }

/* ------------------------------------------------------------ tooltip */
const TIP = $('#tip');
function tipFill(t) {
  TIP.replaceChildren();
  TIP.append(h('div', { class: 'tt' }, t.color ? h('span', { class: 'lk', style: 'background:' + t.color }) : null, t.title));
  for (const r of t.rows || []) TIP.append(h('div', { class: 'tr' }, h('span', { text: r[0] }), h('b', { text: r[1] })));
  if (t.desc) TIP.append(h('p', { class: 'td', text: t.desc }));
  if (t.read) TIP.append(h('p', { class: 'rd' }, h('b', { text: (t.readLabel || _('How to read it')) + ': ' }), t.read));
}
function tipAt(x, y) {
  TIP.hidden = false;
  const r = TIP.getBoundingClientRect();
  let left = x + 14, top = y + 14;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > innerHeight - 8) top = y - r.height - 14;
  TIP.style.left = Math.max(8, left) + 'px';
  TIP.style.top = Math.max(8, top) + 'px';
}
function tipHide() { TIP.hidden = true; }
function attachTip(el, t) {
  el.addEventListener('pointermove', e => { tipFill(t); tipAt(e.clientX, e.clientY); });
  el.addEventListener('pointerleave', tipHide);
  el.addEventListener('focus', () => { tipFill(t); const r = el.getBoundingClientRect(); tipAt(r.left + Math.min(r.width, 160), r.top + r.height / 2); });
  el.addEventListener('blur', tipHide);
}

/* Podpowiedzi pojęć: jeden zestaw nasłuchów na cały dokument, dla każdego elementu z data-term. */
let termEl = null, termTimer = 0;
function termShow(el, x, y) {
  const T = TERMS[el.getAttribute('data-term')];
  if (!T) return;
  tipFill({ title: T.t, desc: T.d, read: T.r });
  if (x == null) { const r = el.getBoundingClientRect(); x = r.left + Math.min(r.width, 48); y = r.bottom - 8; }
  tipAt(x, y);
  termEl = el;
  el.setAttribute('aria-describedby', 'tip');
}
function termHide() { clearTimeout(termTimer); if (termEl) { termEl.removeAttribute('aria-describedby'); termEl = null; tipHide(); } }
const termOf = t => (t && t.closest ? t.closest('[data-term]') : null);
document.addEventListener('pointerover', e => {
  const el = termOf(e.target);
  if (!el || el === termEl || e.pointerType === 'touch') return;
  clearTimeout(termTimer);
  const x = e.clientX, y = e.clientY, slow = el.matches('button, .chip, tr.row *');
  termTimer = setTimeout(() => termShow(el, x, y), slow ? 450 : 120);
});
document.addEventListener('pointermove', e => { if (termEl && termEl.contains(e.target)) tipAt(e.clientX, e.clientY); });
document.addEventListener('pointerout', e => {
  const el = termOf(e.target);
  if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
  clearTimeout(termTimer);
  if (el === termEl) termHide();
});
document.addEventListener('focusin', e => {
  const el = termOf(e.target);
  let kb = true;
  try { kb = e.target.matches(':focus-visible'); } catch (err) { /* stara przeglądarka */ }
  if (el && kb) termShow(el);
});
document.addEventListener('focusout', e => { if (termEl && !termEl.contains(e.relatedTarget)) termHide(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') termHide(); });
/* dotyk: stuknięcie w pojęcie (nie w przycisk) pokazuje podpowiedź, stuknięcie gdzie indziej ją chowa */
document.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  const el = termOf(e.target);
  if (el && !el.matches('button, .chip') && el !== termEl) { termShow(el); return; }
  termHide();
});
window.addEventListener('scroll', termHide, { passive: true, capture: true });

/* ------------------------------------------------------------ ikony */
function icon(kind) {
  const a = { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' };
  if (kind === 'up') return sv('svg', a, sv('circle', { cx: 8, cy: 8, r: 7, fill: 'var(--accent)' }), sv('path', { d: 'M4.6 8.2 7 10.5 11.4 5.6', stroke: '#fff', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  if (kind === 'emb') return sv('svg', a, sv('circle', { cx: 8, cy: 8, r: 6.2, fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.5 }), sv('circle', { cx: 8, cy: 8, r: 2.4, fill: 'var(--ink-2)' }));
  if (kind === 'err') return sv('svg', a, sv('circle', { cx: 8, cy: 8, r: 7, fill: 'var(--worse)' }), sv('path', { d: 'M5.4 5.4 10.6 10.6 M10.6 5.4 5.4 10.6', stroke: '#fff', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }));
  if (kind === 'info') return sv('svg', Object.assign({}, a, { width: 18, height: 18, viewBox: '0 0 18 18' }), sv('circle', { cx: 9, cy: 9, r: 8, fill: 'var(--accent)' }), sv('rect', { x: 8.1, y: 7.6, width: 1.8, height: 5.6, rx: .9, fill: '#fff' }), sv('circle', { cx: 9, cy: 5.2, r: 1.1, fill: '#fff' }));
  return sv('svg', a, sv('path', { d: 'M3.5 8h9', stroke: 'var(--muted)', 'stroke-width': 1.6, 'stroke-linecap': 'round' }));
}

/* ------------------------------------------------------------ wykres wierszowy (SVG) */
function niceTicks(d0, d1, target) {
  const raw = (d1 - d0) / target, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw - 1e-12);
  const out = [];
  for (let v = Math.ceil(d0 / step - 1e-9) * step; v <= d1 + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return { ticks: out, step };
}
function tickText(v, step) { return step < 1 ? f1(v) : (Math.round(v) === 0 ? '0' : fix(nfInt.format(Math.round(v)))); }

function rowPlot(host, o) {
  host.replaceChildren();
  const W = Math.max(280, Math.floor(host.clientWidth || 560));
  const narrow = W < 560;
  const padL = narrow ? 6 : Math.round(Math.min(210, W * 0.34)), padR = 58, padT = o.band ? 30 : 6;
  const axisH = o.axisTitle ? 44 : 28, rowH = narrow ? 62 : 44, groupH = 32;
  const x = v => padL + (v - o.d0) / (o.d1 - o.d0) * (W - padL - padR);
  let y = padT;
  const lay = o.rows.map(r => { const hh = r.type === 'group' ? groupH : rowH, top = y; y += hh; return { r, top, hh }; });
  const H = y + axisH, plotB = y;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': o.aria });
  for (const t of o.ticks) {
    const gx = x(t);
    svg.append(sv('line', { class: 'grid', x1: gx, x2: gx, y1: padT, y2: plotB }));
    svg.append(sv('text', { class: 'axis-t', x: gx, y: plotB + 16, 'text-anchor': 'middle', text: o.tickFmt(t) }));
  }
  if (o.axisTitle) svg.append(sv('text', { class: 'axis-title', x: W - padR, y: plotB + 36, 'text-anchor': 'end', text: o.axisTitle }));
  if (o.band) {
    svg.append(sv('rect', { class: 'band', x: x(o.band.lo), y: padT - 2, width: Math.max(2, x(o.band.hi) - x(o.band.lo)), height: plotB - padT + 2 }));
    svg.append(sv('text', { class: 'band-t', x: Math.min(W - padR, Math.max(padL, x((o.band.lo + o.band.hi) / 2))), y: padT - 10, 'text-anchor': 'middle', text: o.band.label }));
  }
  if (o.zero) svg.append(sv('line', { class: 'zero', x1: x(0), x2: x(0), y1: padT, y2: plotB }));
  if (o.ref) {
    svg.append(sv('line', { class: 'refline', x1: x(o.ref.v), x2: x(o.ref.v), y1: padT, y2: plotB, stroke: o.ref.color }));
  }
  for (const L of lay) {
    const r = L.r;
    if (r.type === 'group') {
      svg.append(sv('text', { class: 'grp-t', x: narrow ? 6 : 6, y: L.top + groupH - 10, text: r.label }));
      if (r.badge) svg.append(sv('text', { class: 'grp-b', x: W - padR, y: L.top + groupH - 10, 'text-anchor': 'end', text: r.badge }));
      continue;
    }
    const cy = narrow ? L.top + 44 : L.top + rowH / 2;
    if (narrow) {
      svg.append(sv('text', { class: 'row-t', x: 6, y: L.top + 14, text: r.label }));
      svg.append(sv('text', { class: 'row-s', x: 6 + r.label.length * 8 + 8, y: L.top + 14, text: r.sub }));
    } else {
      svg.append(sv('text', { class: 'row-t', x: 6, y: cy - 2, text: r.label }));
      svg.append(sv('text', { class: 'row-s', x: 6, y: cy + 13, text: r.sub }));
    }
    svg.append(sv('line', { class: 'rowline', x1: x(o.d0), x2: x(o.d1), y1: cy, y2: cy }));
    const hasCI = num(r.lo) && num(r.hi);
    if (hasCI) svg.append(sv('line', { x1: x(r.lo), x2: x(r.hi), y1: cy, y2: cy, stroke: r.color, 'stroke-width': 2, 'stroke-linecap': 'round' }));
    svg.append(sv('circle', { cx: x(r.v), cy, r: 5.5, fill: r.color, stroke: 'var(--surface)', 'stroke-width': 2 }));
    const right = x(hasCI ? Math.max(r.hi, r.v) : r.v) + 11, left = x(hasCI ? Math.min(r.lo, r.v) : r.v) - 11;
    if (right + 40 <= W) svg.append(sv('text', { class: 'val-t', x: right, y: cy + 4.5, text: r.text }));
    else svg.append(sv('text', { class: 'val-t', x: left, y: cy + 4.5, 'text-anchor': 'end', text: r.text }));
    const hit = sv('rect', { class: 'hit', x: 0, y: L.top + 1, width: W, height: rowH - 2, rx: 6, tabindex: 0, 'aria-label': r.aria });
    attachTip(hit, r.tip);
    svg.append(hit);
  }
  host.append(svg);
}

function dom(vals, pad, minSpan) {
  let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
  return [lo - pad * (hi - lo), hi + pad * (hi - lo)];
}

/* ------------------------------------------------------------ sekcje */
function renderMeta() {
  const r = S.runInfo, box = $('#meta');
  box.replaceChildren();
  const chip = (k, v, key) => h('span', key ? { 'data-term': key, tabindex: 0 } : null, k + ' ', h('b', { text: v }));
  box.append(chip(_('Project'), S.name));
  if (r.model) box.append(chip(_('Model'), r.model, 'model'));
  if (r.temperature != null) box.append(chip(_('Temperature'), typeof r.temperature === 'number' ? nfInt.format(r.temperature) : String(r.temperature), 'temperature'));
  if (r.k != null) box.append(chip(_('Examples per bubble'), String(r.k), 'k'));
  if (r.seed != null) box.append(chip(_('Seed'), String(r.seed), 'seed'));
  if (r.app_version) box.append(chip(_('App'), r.app_version));
}

function slotInfo(key) {
  const bs = S.bubbleStats;
  switch (key) {
    case 'summary':
      if (S.summaryOrigin === 'upload') return ['upload', S.summaryName, _('{means} averages, {pairs} pairs', { means: fi(S.summaryRaw.means.length), pairs: fi(S.summaryRaw.pairs.length) })];
      if (S.summaryOrigin === 'embedded') return ['embedded', null, _('built in, computed {date}', { date: fDate(S.summaryRaw.scored_at) })];
      return ['none', null, _('none')];
    case 'runinfo':
      if (S.runOrigin === 'upload') return ['upload', S.runName, S.runInfo.project || ''];
      if (S.runOrigin === 'embedded') return ['embedded', null, _('built in, {date}', { date: fDate(S.runInfo.updated) })];
      return ['none', null, _('none')];
    case 'requests':
      if (S.reqOrigin === 'upload') return ['upload', S.reqName, _n(S.reqRows.length, '{n} row', '{n} rows', { n: fi(S.reqRows.length) })];
      if (S.reqOrigin === 'embedded') return ['embedded', null, _n(S.reqRows.length, 'built in, {n} row (no texts)', 'built in, {n} rows (no texts)', { n: fi(S.reqRows.length) })];
      return ['none', null, _('none')];
    case 'bubbles':
      if (S.bubbleOrigin === 'upload') return ['upload', S.bubbleName, _('{rows} rows, {bubbles} scored bubbles, {size}', { rows: fi(S.bubbleRows.length), bubbles: fi(bs.totals.reviewed), size: fKB(S.bubbleSize) })];
      if (S.bubbleOrigin === 'embedded') return ['embedded', null, _('only the numbers are built in ({bubbles} bubbles, {pages} pages). Load the file to see the texts', { bubbles: fi(bs.totals.reviewed), pages: fi(bs.totals.pages) })];
      return ['none', null, _('none')];
    case 'csv': return S.csvNorm ? ['upload', S.csvName, _('used when no summary.json was loaded')] : ['none', null, _('none')];
  }
}
function renderFiles() {
  const ul = $('#files');
  ul.replaceChildren();
  const nameB = h('b', { text: S.name });
  $('#files-cap').replaceChildren(...(projects.length > 1
    ? _el('Files of the project <0/> ({i} of {n})', [nameB], { i: projects.indexOf(S) + 1, n: projects.length })
    : _el('Files of the project <0/>', [nameB])));
  let uploaded = 0;
  for (const [key, canon, desc] of FILE_SLOTS) {
    const [st, up, detail] = slotInfo(key);
    if (st === 'upload') uploaded++;
    ul.append(h('li', { class: 'file', 'data-state': st },
      icon(st === 'upload' ? 'up' : st === 'embedded' ? 'emb' : 'none'),
      h('span', { class: 'nm' }, term(FILE_TERM[key], canon)),
      h('span', { class: 'ds' }, st === 'upload' ? [h('em', { text: _('loaded: {file}', { file: up }) }), ' · ' + detail] : [desc + ' · ', h('em', { text: detail })])));
  }
  const notes = $('#notes');
  notes.replaceChildren();
  for (const n of G.notes) notes.append(h('li', { class: n.err ? 'err' : '' }, n.text));
  $('#load-n').textContent = S.name + ' · ' + (uploaded ? _n(uploaded, '{n} file loaded', '{n} files loaded', { n: fi(uploaded) }) : _('no data'));
  const foot = $('#dz-foot');
  foot.replaceChildren();
  if (!S.embedded) foot.append(h('button', { class: 'btn quiet', type: 'button', onclick: resetCurrent }, _('Remove the project “{name}” from the view', { name: S.name })));
  if (S.bubbleRows && C.rowTotals(S.bubbleRows).pageConfirmedRows > 0) {
    foot.append(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.includePage, onchange: async e => { S.includePage = e.target.checked; $('#app').classList.add('busy'); await computeBubbles(S); renderAll(); } }),
      _el('Include bubbles <0>accepted together with the page</0>', [term('page_confirmed', '')])));
  }
  if (S.busy) foot.append(h('span', { text: _('Computing chrF++…') }));
}

function renderBanner() {
  const box = $('#banner');
  box.replaceChildren();
  const sum = summaryNorm(), bs = S.bubbleStats;
  if (!sum || !bs) return;
  const sn = sum.subsets.fuzzy && sum.subsets.fuzzy.means.A0 ? sum.subsets.fuzzy.means.A0.n : null;
  const bn = bs.subsets.fuzzy && bs.subsets.fuzzy.means.A0 ? bs.subsets.fuzzy.means.A0.n : null;
  if (!(sn && bn && sn !== bn)) return;
  const rs = reqStats(), lastReq = rs ? rs.last : null;
  const p1 = { file: summarySourceName(), date: sum.scoredAt ? fDate(sum.scoredAt) : '', a: fi(sn), b: fi(bn), pages: fi(bs.totals.pages) };
  const l1 = sum.scoredAt ? _('The file {file} of {date} describes {a} fuzzy bubbles, while bubbles.jsonl holds {b} of them ({pages} pages).', p1)
    : _('The file {file} describes {a} fuzzy bubbles, while bubbles.jsonl holds {b} of them ({pages} pages).', p1);
  const l2 = effSource(S) === 'bubbles' ? _('The numbers below are recomputed from bubbles.jsonl. To see the old summarised state, switch the source to {file}.', { file: summarySourceName() })
    : lastReq ? _('You are now looking at the older numbers of {file}. The last request of the run was on {date}. Switch the source to bubbles.jsonl to see the full result.', { file: summarySourceName(), date: fDate(lastReq) })
    : _('You are now looking at the older numbers of {file}. Switch the source to bubbles.jsonl to see the full result.', { file: summarySourceName() });
  box.append(h('div', { class: 'banner', role: 'note' }, icon('info'), h('div', null, h('p', { text: l1 }), h('p', { text: l2 }))));
}

function renderFilters() {
  const box = $('#filters');
  box.replaceChildren();
  const st = curStats();
  box.hidden = !st;
  if (!st) return;
  const g1 = h('div', { class: 'fg', role: 'group', 'aria-label': _('Which bubbles') }, h('span', { text: _('Bubbles') }));
  for (const [k, label] of SUBSET_CHIPS) g1.append(h('button', { class: 'chip', type: 'button', 'data-term': k, 'aria-pressed': G.subset === k, onclick: () => { G.subset = k; S.ex.shown = 20; renderData(); } }, label));
  const eff = effSource(S), hasB = !!S.bubbleStats, hasS = !!summaryNorm();
  let g2 = null;
  if (hasB && hasS) {
    g2 = h('div', { class: 'fg', role: 'group', 'aria-label': _('Source of the numbers') }, h('span', { text: _('Source of the numbers') }));
    g2.append(h('button', { class: 'chip', type: 'button', 'data-term': 'src_bubbles', 'aria-pressed': eff === 'bubbles', onclick: () => { S.source = 'bubbles'; renderData(); } }, 'bubbles.jsonl'));
    g2.append(h('button', { class: 'chip', type: 'button', 'data-term': 'src_summary', 'aria-pressed': eff === 'summary', onclick: () => { S.source = 'summary'; renderData(); } }, summarySourceName()));
  }
  const mw = S.runInfo.short_phrase_max_words == null ? 2 : S.runInfo.short_phrase_max_words;
  const desc = { fuzzy: _n(mw, 'Bubbles longer than {n} word. Only they get examples.', 'Bubbles longer than {n} words. Only they get examples.', { n: fi(mw) }),
    fuzzy_edited: _('Fuzzy bubbles in which you changed the AI text. Here examples have a chance to improve something.'),
    all: _('Also the short phrases, which never get examples.') };
  box.append(...[g1, g2, h('p', { class: 'subset-desc', text: desc[G.subset] })].filter(Boolean));   /* append(null) would print "null" */
}

function verdict(p, a, b) {
  if (!p || !num(p.lo) || !num(p.hi)) return null;
  if (p.hi < 0) return { cls: 'bad', icon: '▼', text: _('{a} worse than {b} (the whole interval below zero)', { a, b }) };
  if (p.lo > 0) return { cls: 'good', icon: '▲', text: _('{a} better than {b} (the whole interval above zero)', { a, b }) };
  return { cls: 'flat', icon: '●', text: _('no clear difference (the interval includes zero)') };
}
function renderKpis() {
  const box = $('#kpis'), st = curStats(), sub = st ? st.subsets[G.subset] : null;
  box.replaceChildren();
  if (!st) { box.append(h('div', { class: 'empty' }, h('strong', { text: _('No numbers for this project') }), _('Load bubbles.jsonl (the results are computed from it in this tab) or summary.json.'))); return; }
  if (!sub || !sub.means.A0) { box.append(h('div', { class: 'empty' }, h('strong', { text: _('No numbers for this scope') }), _('The chosen source has no results for this bubble group.'))); return; }
  const a0 = sub.means.A0;
  box.append(h('div', { class: 'kpi' }, h('div', { class: 'l' }, _el('No examples (<0>A0</0>)', [term('A0', '')])),
    h('div', { class: 'v' }, f1(a0.mean), h('small', null, term('chrf', 'chrF++'))),
    h('div', { class: 's' }, _el('Average per bubble · <0>n</0> = {n}', [term('n', '')], { n: fi(a0.n) })),
    h('div', { class: 's', text: _('Average closeness of the result without examples to your text (100 = identical).') })));
  const defs = [['A1|A0', _('Random examples'), 'A1', 'A0'], ['A2|A0', _('Nearest examples'), 'A2', 'A0'], ['A0b|A0', _('Model noise'), 'A0b', 'A0']];
  for (const [key, label, a, b] of defs) {
    const p = sub.pairs[key];
    if (!p) continue;
    const vd = verdict(p, a, b), info = PAIR_INFO[key];
    box.append(h('div', { class: 'kpi' }, h('div', { class: 'l' }, `${label} (`, term('pair:' + key, info.title), ')'),
      h('div', { class: 'v' }, fs1(p.mean), h('small', null, term('pkt', _('pts')))),
      h('div', { class: 's' }, _el('<0>95% interval</0>: {lo} to {hi}', [term('ci', '')], { lo: f1(p.lo), hi: f1(p.hi) })),
      h('div', { class: 's' }, term('p', 'p'), ` = ${fp(p.p)} · `, term('n', 'n'), ` = ${fi(p.n)}`),
      vd ? h('div', { class: 'vd ' + vd.cls }, h('span', { 'aria-hidden': 'true', text: vd.icon }), vd.text) : null));
  }
}

function pairTip(key, p, extra) {
  const info = PAIR_INFO[key];
  const rows = [[_('Average difference'), pts(fs1(p.mean))], [_('95% interval'), span2(f1(p.lo), f1(p.hi))], [_('p (Wilcoxon)'), fp(p.p)], [_('n bubbles'), fi(p.n)]];
  if (p.better != null) rows.push([_('Better / same / worse'), `${fi(p.better)} / ${fi(p.same)} / ${fi(p.worse)}`]);
  const T = TERMS['pair:' + key], vd = verdict(p, key.split('|')[0], key.split('|')[1]);
  return { title: info.title + (extra ? ' · ' + extra : ''), color: info.color, rows, desc: T ? T.s : null, read: vd ? vd.text : null, readLabel: _('Conclusion') };
}

function renderMeansPlot() {
  const st = curStats(), sub = (st && st.subsets[G.subset]), host = $('#plot-means');
  $('#src-means').textContent = srcLabel();
  if (!sub) { host.replaceChildren(h('div', { class: 'empty', text: _('No data for this scope.') })); return; }
  const vs = C.VARIANT_ORDER.filter(v => sub.means[v]);
  if (!vs.length) { host.replaceChildren(h('div', { class: 'empty', text: _('No averages for this scope.') })); return; }
  const vals = vs.map(v => sub.means[v].mean);
  const [lo, hi] = dom(vals, 0.6, 4);
  const d0 = Math.max(0, Math.floor(lo)), d1 = Math.min(100, Math.ceil(hi));
  const tk = niceTicks(d0, d1, 6);
  const rows = vs.map(v => {
    const m = sub.means[v], d = m.mean - sub.means.A0.mean;
    return { type: 'row', label: v, sub: `${VARS[v].name} · n = ${fi(m.n)}`, color: VARS[v].color, v: m.mean, text: f1(m.mean),
      aria: `${v}: ${f1(m.mean)} chrF++, n = ${m.n}`,
      tip: { title: `${v} · ${VARS[v].name}`, color: VARS[v].color, rows: [[_('Average chrF++'), f1(m.mean)], [_('n bubbles'), fi(m.n)]].concat(v === 'A0' ? [] : [[_('Difference from A0'), pts(fs1(d))]]), desc: TERMS[v] ? TERMS[v].s : null } };
  });
  rowPlot(host, { rows, d0, d1, ticks: tk.ticks, tickFmt: t => tickText(t, tk.step), aria: _('Average chrF++ of the variants'), axisTitle: _('chrF++ (0 to 100)'),
    ref: sub.means.A0 ? { v: sub.means.A0.mean, color: 'var(--s-a0)' } : null });
}

function renderDiffPlot() {
  const st = curStats(), sub = (st && st.subsets[G.subset]), host = $('#plot-diff');
  $('#src-diff').textContent = srcLabel() + (st && st.kind === 'bubbles' ? ' ' + _('Interval: bootstrap with 2000 samples. p: Wilcoxon test.') : '');
  if (!sub) { host.replaceChildren(h('div', { class: 'empty', text: _('No data for this scope.') })); return; }
  const keys = DIFF_ORDER.filter(k => sub.pairs[k] && num(sub.pairs[k].mean));
  if (!keys.length) { host.replaceChildren(h('div', { class: 'empty', text: _('No pairs to compare in this scope.') })); return; }
  const noise = sub.pairs['A0b|A0'];
  const ext = [0];
  for (const k of keys) { const p = sub.pairs[k]; ext.push(p.mean); if (num(p.lo)) ext.push(p.lo); if (num(p.hi)) ext.push(p.hi); }
  const M = Math.max.apply(null, ext.map(Math.abs)) * 1.08 + 0.4;
  const tk = niceTicks(-M, M, 6), lim = Math.ceil(M / tk.step) * tk.step;
  const ticks = niceTicks(-lim, lim, 6);
  const rows = keys.map(k => {
    const p = sub.pairs[k], info = PAIR_INFO[k];
    return { type: 'row', label: info.title, sub: `${info.sub} · n = ${fi(p.n)}`, color: info.color, v: p.mean, lo: p.lo, hi: p.hi, text: fs1(p.mean),
      aria: _('{pair}: {v} pts, interval {lo} to {hi}', { pair: info.title, v: fs1(p.mean), lo: f1(p.lo), hi: f1(p.hi) }), tip: pairTip(k, p) };
  });
  rowPlot(host, { rows, d0: -lim, d1: lim, ticks: ticks.ticks, tickFmt: t => (t > 0 ? '+' : '') + tickText(t, ticks.step), aria: _('chrF++ differences from A0 with confidence intervals'),
    zero: true, axisTitle: _('chrF++ difference (points), right = better'),
    band: noise && num(noise.lo) ? { lo: noise.lo, hi: noise.hi, label: _('noise range') } : null });
}

function renderBalance() {
  const st = curStats(), sub = (st && st.subsets[G.subset]), host = $('#balance');
  host.replaceChildren();
  $('#src-balance').textContent = srcLabel();
  const keys = ['A1|A0', 'A2|A0', 'A3|A0'].filter(k => sub && sub.pairs[k] && sub.pairs[k].better != null);
  if (!keys.length) {
    host.append(h('div', { class: 'empty' }, h('strong', { text: _('This source has no bubble-by-bubble results') }), _('Choose the bubbles.jsonl source to see the balance.')));
    return;
  }
  const legend = h('div', { class: 'legend' },
    h('span', null, h('i', { class: 'sw', style: 'background:var(--worse)' }), _('worse than A0')),
    h('span', null, h('i', { class: 'sw', style: 'background:var(--tie)' }), _('the same')),
    h('span', null, h('i', { class: 'sw', style: 'background:var(--better)' }), _('better than A0')));
  host.append(legend);
  for (const k of keys) {
    const p = sub.pairs[k], info = PAIR_INFO[k], tot = p.worse + p.same + p.better;
    const parts = [['worse', p.worse, _('worse'), 'var(--worse)'], ['tie', p.same, _('the same'), 'var(--tie)'], ['better', p.better, _('better'), 'var(--better)']];
    const bar = h('div', { class: 'seg', role: 'img', 'aria-label': _('{pair}: worse {worse}, the same {same}, better {better}', { pair: info.title, worse: p.worse, same: p.same, better: p.better }) });
    for (const [cls, n, name, col] of parts) {
      const share = tot ? n / tot * 100 : 0;
      const seg = h('div', { class: cls === 'tie' ? 'tie' : '', style: `flex:${n} 1 0; background:${col}`, tabindex: n ? 0 : null }, share >= 11 ? Math.round(share) + '%' : null);
      if (n) attachTip(seg, { title: `${info.title} · ${name}`, color: col, rows: [[_('Bubbles'), fi(n)], [_('Share'), f1(share) + '%'], [_('Out of'), fi(tot)]] });
      else seg.style.display = 'none';
      bar.append(seg);
    }
    host.append(h('div', { class: 'bal' }, h('div', { class: 'bal-t' }, term('pair:' + k, info.title), `: ${info.sub}`), bar,
      h('div', { class: 'bal-n', text: _('worse {worse} · the same {same} · better {better} (of {total})', { worse: fi(p.worse), same: fi(p.same), better: fi(p.better), total: fi(tot) }) })));
  }
}

function renderBinsPlot() {
  const st = curStats(), host = $('#plot-bins');
  $('#src-bins').textContent = srcLabel();
  if (!st) { host.replaceChildren(); $('#legend-bins').replaceChildren(); return; }
  const lg = $('#legend-bins');
  lg.replaceChildren(
    h('span', null, h('i', { class: 'lk', style: 'background:' + PAIR_INFO['A1|A0'].color }), _('A1 − A0 (random examples)')),
    h('span', null, h('i', { class: 'lk', style: 'background:' + PAIR_INFO['A2|A0'].color }), _('A2 − A0 (nearest examples)')));
  const keys = ['A1|A0', 'A2|A0'], rows = [], ext = [0];
  for (const bk of BIN_KEYS) {
    const sub = st.subsets[bk];
    if (!sub) continue;
    const present = keys.filter(k => sub.pairs[k] && num(sub.pairs[k].mean));
    if (!present.length) continue;
    const n = sub.pairs[present[0]].n, bin = BIN_LABEL[bk.slice(8)];
    rows.push({ type: 'group', label: _('Similarity {bin}', { bin }), badge: `n = ${fi(n)}${n < 15 ? ' · ' + _('small sample') : ''}` });
    for (const k of present) {
      const p = sub.pairs[k], info = PAIR_INFO[k];
      ext.push(p.mean); if (num(p.lo)) ext.push(p.lo); if (num(p.hi)) ext.push(p.hi);
      rows.push({ type: 'row', label: info.title, sub: k === 'A1|A0' ? _('random') : _('nearest'), color: info.color, v: p.mean, lo: p.lo, hi: p.hi, text: fs1(p.mean),
        aria: _('Similarity {bin}, {pair}: {v} pts', { bin, pair: info.title, v: fs1(p.mean) }), tip: pairTip(k, p, _('similarity {bin}', { bin })) });
    }
  }
  if (rows.length === 0) { host.replaceChildren(h('div', { class: 'empty', text: _('This source has no split by similarity.') })); return; }
  const M = Math.max.apply(null, ext.map(Math.abs)) * 1.08 + 0.5;
  const t0 = niceTicks(-M, M, 6), lim = Math.ceil(M / t0.step) * t0.step, tk = niceTicks(-lim, lim, 6);
  rowPlot(host, { rows, d0: -lim, d1: lim, ticks: tk.ticks, tickFmt: t => (t > 0 ? '+' : '') + tickText(t, tk.step), aria: _('chrF++ differences by similarity of the nearest correction'),
    zero: true, axisTitle: _('chrF++ difference from A0 (points)') });
}

/* ------------------------------------------------------------ przegląd dymków */
function dPair(it, a, b) { return it.v[a] && it.v[b] ? it.v[a].chrf - it.v[b].chrf : null; }
function bubNum(id) { const m = /(\d+)$/.exec(id || ''); return m ? +m[1] : 0; }
function chapLabel(c) { return String(c).replace(/^Chapter_(.*)$/i, (m, x) => _('Chapter {n}', { n: x })); }

function renderExplorer() {
  const host = $('#explorer');
  const prevBox = $('#ex-box'), keepTop = S.ex.keep && prevBox ? prevBox.scrollTop : 0;
  S.ex.keep = false;
  host.replaceChildren();
  $('#ex-n').textContent = '';
  if (!S.items) {
    host.append(h('div', { class: 'empty' }, h('strong', { text: _('Load bubbles.jsonl to browse the texts') }),
      _('Only the numbers are built in, without the manga texts. After loading the file you will see every bubble with the results of the variants. The file stays in this tab.')));
    return;
  }
  const pred = C.subsetPredicates()[G.subset];
  const chapters = Array.from(new Set(S.items.map(i => i.chapter))).sort((a, b) => (parseInt(a.replace(/\D/g, ''), 10) || 0) - (parseInt(b.replace(/\D/g, ''), 10) || 0));
  const sorts = [['a2down', _('Biggest drop A2 − A0')], ['a1down', _('Biggest drop A1 − A0')], ['a2up', _('Biggest gain A2 − A0')], ['page', _('Page order')]];
  const tools = h('div', { class: 'ex-tools' },
    h('select', { id: 'ex-sort', 'aria-label': _('Sorting'), onchange: e => { S.ex.sort = e.target.value; S.ex.shown = 20; renderExplorer(); } }, sorts.map(([v, l]) => h('option', { value: v, selected: S.ex.sort === v, text: l }))),
    h('select', { id: 'ex-chap', 'aria-label': _('Chapter'), onchange: e => { S.ex.chapter = e.target.value; S.ex.shown = 20; renderExplorer(); } },
      h('option', { value: 'all', selected: S.ex.chapter === 'all', text: _('All chapters') }), chapters.map(c => h('option', { value: c, selected: S.ex.chapter === c, text: chapLabel(c) }))),
    h('input', { type: 'search', id: 'ex-q', placeholder: _('Search the text'), 'aria-label': _('Search the text'), value: S.ex.q, oninput: e => { S.ex.q = e.target.value; S.ex.shown = 20; clearTimeout(S.ex.t); S.ex.t = setTimeout(() => { renderExplorer(); const el = $('#ex-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 180); } }),
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.ex.hideSame, onchange: e => { S.ex.hideSame = e.target.checked; S.ex.shown = 20; renderExplorer(); } }), _('Hide bubbles unchanged in A1 and A2')));
  host.append(tools);

  const q = S.ex.q.trim().toLowerCase();
  let list = S.items.filter(it => pred(it) && (S.ex.chapter === 'all' || it.chapter === S.ex.chapter));
  if (q) list = list.filter(it => (it.source + ' ' + it.final + ' ' + Object.values(it.v).map(v => v.output).join(' ')).toLowerCase().includes(q));
  if (S.ex.hideSame) list = list.filter(it => { const a = dPair(it, 'A1', 'A0'), b = dPair(it, 'A2', 'A0'); return (a !== null && Math.abs(a) > 1e-9) || (b !== null && Math.abs(b) > 1e-9); });
  const key = { a2down: it => dPair(it, 'A2', 'A0'), a1down: it => dPair(it, 'A1', 'A0'), a2up: it => { const d = dPair(it, 'A2', 'A0'); return d === null ? null : -d; } }[S.ex.sort];
  if (key) list.sort((x, y) => { const a = key(x), b = key(y); return (a === null ? 1e9 : a) - (b === null ? 1e9 : b); });
  else list.sort((x, y) => x.pageId - y.pageId || bubNum(x.bubbleId) - bubNum(y.bubbleId));

  $('#ex-n').textContent = _n(list.length, '{n} bubble', '{n} bubbles', { n: fi(list.length) });
  host.append(h('p', { class: 'cap', text: _n(list.length, '{n} bubble matches the filters. Showing {shown}; the list scrolls in the box below.', '{n} bubbles match the filters. Showing {shown}; the list scrolls in the box below.', { n: fi(list.length), shown: fi(Math.min(S.ex.shown, list.length)) }) }));
  const box = h('div', { class: 'scrollbox', id: 'ex-box', tabindex: 0, role: 'region', 'aria-label': _('List of bubbles') });
  const wrap = h('div', { class: 'bubs' });
  for (const it of list.slice(0, S.ex.shown)) wrap.append(bubbleCard(it));
  box.append(wrap);
  if (list.length > S.ex.shown) {
    const rest = list.length - S.ex.shown;
    box.append(h('div', { class: 'more' },
      h('button', { class: 'btn', type: 'button', onclick: () => { S.ex.keep = true; S.ex.shown += 20; renderExplorer(); } }, _('Show the next {n}', { n: Math.min(20, rest) })),
      rest > 20 ? h('button', { class: 'btn quiet', type: 'button', onclick: () => { S.ex.keep = true; S.ex.shown = list.length; renderExplorer(); } }, _('Show all ({n})', { n: fi(list.length) })) : null));
  }
  host.append(box);
  if (keepTop) box.scrollTop = keepTop;
}

function bubbleCard(it) {
  const card = h('article', { class: 'bub' });
  card.append(h('h4', null, h('span', { text: `${chapLabel(it.chapter)} · ${it.file} · ${it.bubbleId}` }),
    it.nearest != null ? h('span', null, term('nearest', _('nearest correction')), ' ' + f2(it.nearest)) : null,
    it.short ? h('span', { class: 'badge', 'data-term': 'short' }, _('short')) : null,
    it.edited ? h('span', { class: 'badge', 'data-term': 'fuzzy_edited' }, _('edited by you')) : null));
  const dl = h('dl', { style: 'margin:0' });
  dl.append(h('div', { class: 'brow', style: 'border-top:0' }, h('dt', { text: _('Original') }), h('dd', { text: it.source })));
  dl.append(h('div', { class: 'brow ref' }, h('dt', { text: _('Your final text') }), h('dd', { text: it.final })));
  const a0 = it.v.A0;
  for (const v of C.VARIANT_ORDER) {
    const o = it.v[v];
    if (!o) continue;
    const same = v !== 'A0' && a0 && o.output === a0.output;
    const ex = o.examples && o.examples.length ? _('examples: {n}, nearest {sim}', { n: o.examples.length, sim: f2(Math.max.apply(null, o.examples.map(e => e.sim))) }) : null;
    dl.append(h('div', { class: 'brow' },
      h('dt', null, h('i', { class: 'sw', style: 'background:' + VARS[v].color }), term(v, v), h('span', { class: 'sc', 'data-term': 'chrf', text: f1(o.chrf) })),
      h('dd', null, same ? h('span', { class: 'same', text: _('the same as A0') }) : o.output, ex && !same ? h('div', { class: 'same', text: ex }) : null)));
  }
  card.append(dl);
  return card;
}

/* ------------------------------------------------------------ żądania do API */
function hbars(host, rows, fmt) {
  host.replaceChildren();
  const max = Math.max.apply(null, rows.map(r => r.v)) || 1;
  for (const r of rows) {
    const el = h('div', { class: 'hb', tabindex: 0 }, h('span', { class: 'lab', text: r.label }),
      h('div', { class: 'track' }, h('div', { class: 'bar', style: `width:${Math.max(0.5, r.v / max * 100)}%; background:${r.color}` })), h('span', { class: 'val', text: fmt(r.v) }));
    attachTip(el, { title: r.label + ' · ' + r.name, color: r.color, rows: r.tip, desc: TERMS[r.label] ? TERMS[r.label].s : null });
    host.append(el);
  }
}
function renderRequests() {
  const rs = reqStats();
  $('#req-sec').hidden = !rs;
  if (!rs) return;
  $('#req-n').textContent = _('{ok} successful · {failed} failed', { ok: fi(rs.ok), failed: fi(rs.failed) });
  $('#req-lede').textContent = rs.first ? _('From {from} to {to}.', { from: fDate(rs.first), to: fDate(rs.last) }) + ' ' + (S.reqOrigin === 'upload' ? _('File {file}.', { file: S.reqName }) : _('Built-in numbers from requests.jsonl.')) : '';
  const kp = $('#req-kpis');
  kp.replaceChildren();
  const quota = rs.failures.filter(f => /daily quota/i.test(f.error)).length;
  const tiles = [[_('Successful requests'), fi(rs.ok), _('{pages} pages, one request per page and variant', { pages: fi(rs.pages) }), 'req_ok'], [_('Skipped'), fi(rs.skipped), _('the same payload as A0, so not sent'), 'req_skip'],
    [_('Failed attempts'), fi(rs.failed), quota ? _('{n} because of the daily limit of the keys', { n: fi(quota) }) : _('none was about the limit'), 'req_fail'], [_('Keys used'), fi(Object.keys(rs.keys).length), Object.keys(rs.keys).map(k => `${k}: ${fi(rs.keys[k])}`).join(' · '), 'key']];
  for (const [l, v, s, tk] of tiles) kp.append(h('div', { class: 'kpi small' }, h('div', { class: 'l' }, term(tk, l)), h('div', { class: 'v', text: v }), h('div', { class: 's', text: s })));
  const vs = C.VARIANT_ORDER.filter(v => rs.perVariant[v]);
  hbars($('#req-payload'), vs.map(v => ({ label: v, name: VARS[v].name, color: VARS[v].color, v: rs.perVariant[v].payload,
    tip: [[_('Average characters'), fi(Math.round(rs.perVariant[v].payload))], [_('Requests'), fi(rs.perVariant[v].n)], [_('Examples in total'), fi(rs.perVariant[v].examples)]] })), x => fi(Math.round(x)));
  hbars($('#req-seconds'), vs.map(v => ({ label: v, name: VARS[v].name, color: VARS[v].color, v: rs.perVariant[v].seconds,
    tip: [[_('Median'), f1(rs.perVariant[v].seconds) + ' s'], [_('Requests'), fi(rs.perVariant[v].n)]] })), x => f1(x) + ' s');
  const days = rs.days.filter(d => d.ok > 0), box = $('#req-days');
  box.replaceChildren();
  $('#req-days-cap').textContent = days.length ? _n(days.length, '{n} day with requests. Days in UTC.', '{n} days with requests. Days in UTC.', { n: fi(days.length) }) : _('No data.');
  if (days.length) {
    const max = Math.max.apply(null, days.map(d => d.ok)), top = days.findIndex(d => d.ok === max);
    const cols = h('div', { class: 'days' }), labs = h('div', { class: 'dlab' });
    const dtDay = new Intl.DateTimeFormat(LOC, { day: 'numeric', month: 'long' });
    days.forEach((d, i) => {
      const col = h('div', { class: 'day', tabindex: 0 }, i === top ? h('div', { class: 'dtop', text: fi(d.ok) }) : null, h('div', { class: 'dbar', style: `height:${d.ok / max * 100}%` }));
      attachTip(col, { title: dtDay.format(new Date(d.date + 'T12:00:00Z')), rows: [[_('Successful requests'), fi(d.ok)], [_('Failed attempts'), fi(d.failed)]] });
      cols.append(col);
      labs.append(h('span', { text: d.date.slice(8, 10) + '.' + d.date.slice(5, 7) }));
    });
    box.append(cols, labs);
  }
  const fb = $('#req-fail');
  fb.replaceChildren();
  $('#req-fail-cap').textContent = rs.failed ? (quota === rs.failed ? _('The daily limit of the keys ran out and the run waited for the reset.') : _('Attempts that ended with an error, with the reason saved in requests.jsonl.')) : _('No failed attempts.');
  if (rs.failed) {
    const tb = h('table', { class: 'tbl' }, h('thead', null, h('tr', null, [_('When'), _('Page'), _('Variant'), _('Reason')].map(t => h('th', { text: t })))), h('tbody'));
    for (const f of rs.failures) {
      const keys = /\(([^)]*)\)/.exec(f.error);
      const reason = /daily quota/i.test(f.error) ? _('daily limit of the keys') + (keys ? ' (' + keys[1] + ')' : '') : f.error.slice(0, 120);
      $('tbody', tb).append(h('tr', null, h('td', { text: dtFull.format(new Date(f.at)) }), h('td', { text: String(f.page_id) }), h('td', { text: f.variant }), h('td', { text: reason })));
    }
    fb.append(h('div', { class: 'scroll' }, tb));
  }
}

/* ------------------------------------------------------------ tabele i CSV */
function tableMeans(st) {
  const vs = st.variants, head = h('tr', null, h('th', { text: _('Bubble group') }), vs.map(v => h('th', { class: 'num' }, term(v, v))));
  const body = h('tbody');
  for (const k of C.SUBSET_KEYS) {
    const sub = st.subsets[k];
    if (!sub) continue;
    body.append(h('tr', null, h('td', null, term(SUBSET_TERM(k), subsetName(k))), vs.map(v => h('td', { class: 'num', text: sub.means[v] ? `${f1(sub.means[v].mean)} (${fi(sub.means[v].n)})` : '—' }))));
  }
  return h('table', { class: 'tbl' }, h('caption', { class: 'sr', text: _('Average chrF++ and number of bubbles by variant') }), h('thead', null, head), body);
}
function subsetName(k) {
  if (k === 'fuzzy') return _('Fuzzy'); if (k === 'fuzzy_edited') return _('Fuzzy edited'); if (k === 'all') return _('All bubbles');
  return _('Fuzzy, similarity {bin}', { bin: BIN_LABEL[k.slice(8)] });
}
function tablePairs(st) {
  const hasTer = Object.values(st.subsets).some(s => Object.values(s.pairs).some(p => p.ter));
  const heads = [[_('Pair')], ['n', 'n'], ['Δ chrF++', 'pkt'], [_('95% interval'), 'ci'], ['p', 'p']].concat(hasTer ? [['Δ TER', 'ter'], [_('95% interval (TER)'), 'ci'], ['p (TER)', 'p']] : []);
  const body = h('tbody');
  for (const k of C.SUBSET_KEYS) {
    const sub = st.subsets[k];
    if (!sub) continue;
    body.append(h('tr', { class: 'sub' }, h('td', { colspan: heads.length }, term(SUBSET_TERM(k), subsetName(k)))));
    for (const pk of C.PAIRS.map(p => p.join('|'))) {
      const p = sub.pairs[pk];
      if (!p) continue;
      const cells = [term('pair:' + pk, PAIR_INFO[pk].title), fi(p.n), fs1(p.mean), span2(f1(p.lo), f1(p.hi)), fp(p.p)];
      if (hasTer) cells.push(p.ter ? fs1(p.ter.mean) : '—', p.ter ? span2(f1(p.ter.lo), f1(p.ter.hi)) : '—', p.ter ? fp(p.ter.p) : '—');
      body.append(h('tr', null, cells.map((c, i) => h('td', { class: i ? 'num' : '' }, c))));
    }
  }
  return h('table', { class: 'tbl' }, h('caption', { class: 'sr', text: _('Paired differences between the variants') }),
    h('thead', null, h('tr', null, heads.map(([t, tk], i) => h('th', { class: i ? 'num' : '' }, tk ? term(tk, t) : t)))), body);
}
function csvText(st) {
  const out = [['subset', 'kind', 'a', 'b', 'metric', 'n', 'mean', 'ci_low', 'ci_high', 'p_wilcoxon']];
  const r3 = x => (num(x) ? Math.round(x * 1000) / 1000 : '');
  for (const k of C.SUBSET_KEYS) {
    const sub = st.subsets[k];
    if (!sub) continue;
    for (const v of st.variants) if (sub.means[v]) out.push([k, 'mean', v, '', 'chrF++', sub.means[v].n, r3(sub.means[v].mean), '', '', '']);
    for (const pk of C.PAIRS.map(p => p.join('|'))) {
      const p = sub.pairs[pk];
      if (!p) continue;
      const [a, b] = pk.split('|');
      out.push([k, 'diff', a, b, 'chrF++', p.n, r3(p.mean), r3(p.lo), r3(p.hi), p.p == null ? '' : Math.round(p.p * 10000) / 10000]);
      if (p.ter) out.push([k, 'diff', a, b, 'TER', p.ter.n, r3(p.ter.mean), r3(p.ter.lo), r3(p.ter.hi), p.ter.p == null ? '' : Math.round(p.ter.p * 10000) / 10000]);
    }
  }
  return out.map(r => r.join(',')).join('\n') + '\n';
}
function renderTables() {
  const st = curStats();
  $('#tables-sec').hidden = !st;
  if (!st) return;
  $('#tbl-means').replaceChildren(tableMeans(st));
  $('#tbl-pairs').replaceChildren(tablePairs(st));
}
async function copyCsv() {
  const st = curStats();
  if (!st) return;
  const text = csvText(st), msg = $('#copy-msg'), fb = $('#csv-fallback');
  fb.replaceChildren();
  try { await navigator.clipboard.writeText(text); msg.textContent = _('Copied to the clipboard.'); }
  catch (e) {
    msg.textContent = _('The browser blocked the clipboard. Select the text below and copy it by hand.');
    const ta = h('textarea', { readonly: true, rows: 8, style: 'width:100%;margin:8px 0 14px;font:12px var(--mono);background:var(--surface);color:var(--ink);border:1px solid var(--ring);border-radius:8px;padding:8px' });
    ta.value = text; fb.append(ta); ta.focus(); ta.select();
  }
}

function renderRunInfo() {
  const r = S.runInfo, dl = $('#runinfo');
  dl.replaceChildren();
  $('#runinfo-d').hidden = !Object.keys(r).length;
  const rows = [[_('Project'), r.project], [_('Model'), r.model, 'model'], [_('Temperature'), r.temperature, 'temperature'], [_('Seed of the random examples (A1)'), r.seed, 'seed'], [_('Examples per bubble (k)'), r.k, 'k'],
    [_('Short phrase (max. words)'), r.short_phrase_max_words, 'short_max'], [_('Glossary terms'), r.glossary_terms, 'glossary_terms'], [_('App version'), r.app_version], [_('Updated'), r.updated ? dtFull.format(new Date(r.updated)) : null],
    [_('Keys'), (r.keys || []).join(', '), 'key'], [_('Terminology post-edit'), r.postedit === false ? _('off') : r.postedit === true ? _('on') : null, 'postedit'],
    [_('Correction size (A3)'), r.a3_size, 'a3_size'], ['Prompt SHA-256', r.prompt_sha256, 'prompt_sha']];
  for (const [k, v, tk] of rows) if (v != null && v !== '') dl.append(h('dt', null, tk ? term(tk, k) : k), h('dd', { class: tk === 'prompt_sha' ? 'mono' : '', text: String(v) }));
  if (r.variants) { dl.append(h('dt', null, term('variants', _('Variants'))), h('dd', null, Object.keys(r.variants).map(k => h('div', null, term(k, k), `: ${r.variants[k]}`)))); }
}

/* ------------------------------------------------------------ surowe dane */
const RAW_TABS = [['bubbles', 'bubbles.jsonl'], ['requests', 'requests.jsonl'], ['run_info', 'run_info.json'], ['summary', 'summary.json']];
const RAW_PAGE = 40;
const span = (cls, t) => h('span', { class: cls, text: t });
const varIdx = v => { const i = C.VARIANT_ORDER.indexOf(v); return i < 0 ? 99 : i; };

function rawView(tab) {
  const R = S.raw;
  if (!R.v[tab]) R.v[tab] = { q: '', f: 'all', f2: 'all', sort: 'row', dir: 1, page: 0, open: new Set() };
  return R.v[tab];
}
function rawEffTab() {
  const t = S.raw.tab;
  if (t !== 'auto') return t;
  return S.bubbleRows ? 'bubbles' : S.reqRows ? 'requests' : Object.keys(S.runInfo).length ? 'run_info' : 'summary';
}

/* modele wierszy (z pamięcią podręczną na projekt) */
function bubbleModel() {
  const M = S.memo;
  if (M.bmRows !== S.bubbleRows || M.bmItems !== S.items) {
    M.bmRows = S.bubbleRows; M.bmItems = S.items;
    const last = new Map(), byKey = new Map();
    S.bubbleRows.forEach((r, i) => last.set(r.page_id + '|' + r.bubble_id + '|' + r.variant, i));
    for (const it of S.items || []) byKey.set(it.key, it);
    M.bm = S.bubbleRows.map((r, i) => {
      const stale = last.get(r.page_id + '|' + r.bubble_id + '|' + r.variant) !== i;
      const it = stale ? null : byKey.get(r.page_id + '|' + r.bubble_id), v = it && it.v[r.variant];
      return { i, r, stale, chrf: v ? v.chrf : null, hay: null };
    });
  }
  return M.bm;
}
function requestModel() {
  const M = S.memo;
  if (M.rmRows !== S.reqRows) {
    M.rmRows = S.reqRows;
    M.rm = S.reqRows.map((r, i) => ({ i, r, status: r.skipped ? 'skip' : r.ok === false ? 'fail' : 'ok', hay: null }));
  }
  return M.rm;
}
function rawModel(tab) {
  if (tab === 'bubbles') return S.bubbleRows ? bubbleModel() : null;
  if (tab === 'requests') return S.reqRows ? requestModel() : null;
  return null;
}

/* kolumny */
function variantCell(m) {
  const v = m.r.variant;
  return h('span', { class: 'vtag' }, h('i', { class: 'sw', style: 'background:' + (VARS[v] ? VARS[v].color : 'var(--muted)') }), v == null ? '—' : (TERMS[v] ? h('span', { 'data-term': v }, v) : v), m.stale ? h('span', { class: 'badge', 'data-term': 'stale', text: _('older') }) : null);
}
function statusCell(m) {
  const k = m.status;
  return h('span', { class: 'stt' }, icon(k === 'ok' ? 'up' : k === 'fail' ? 'err' : 'none'), k === 'ok' ? _('successful') : k === 'fail' ? _('error') : _('skipped'));
}
const BUB_COLS = [
  { k: 'row', t: _('Row'), num: true, get: m => m.i + 1 },
  { k: 'page', t: _('Page'), num: true, get: m => m.r.page_id },
  { k: 'bubble', t: _('Bubble'), get: m => m.r.bubble_id },
  { k: 'variant', t: _('Variant'), get: m => varIdx(m.r.variant), node: variantCell },
  { k: 'kind', t: _('Type'), term: 'fuzzy', get: m => (m.r.short ? 1 : 0), text: m => (m.r.short ? _('short') : 'fuzzy') },
  { k: 'source', t: _('Original'), txt: true, get: m => m.r.source || '' },
  { k: 'final', t: _('Your text'), txt: true, get: m => m.r.final || '' },
  { k: 'output', t: _('Result'), txt: true, get: m => m.r.output || '' },
  { k: 'chrf', t: 'chrF++', term: 'chrf', num: true, get: m => m.chrf, text: m => (m.chrf == null ? '—' : f1(m.chrf)) },
  { k: 'nearest', t: _('Nearest'), term: 'nearest', num: true, get: m => m.r.nearest, text: m => (m.r.nearest == null ? '—' : f2(m.r.nearest)) },
  { k: 'ex', t: _('Ex.'), term: 'examples', num: true, get: m => (Array.isArray(m.r.examples) ? m.r.examples.length : (m.r.examples || 0)) }
];
const REQ_COLS = [
  { k: 'row', t: _('Row'), num: true, get: m => m.i + 1 },
  { k: 'at', t: _('When'), get: m => m.r.at || '', text: m => (m.r.at ? dtFull.format(new Date(m.r.at)) : '—') },
  { k: 'page', t: _('Page'), num: true, get: m => m.r.page_id },
  { k: 'variant', t: _('Variant'), get: m => varIdx(m.r.variant), node: variantCell },
  { k: 'status', t: _('Status'), get: m => m.status, node: statusCell },
  { k: 'key', t: _('Key'), term: 'key', get: m => m.r.key_label || '' },
  { k: 'seconds', t: _('Time (s)'), term: 'seconds', num: true, get: m => m.r.seconds, text: m => (m.r.seconds == null ? '—' : f1(m.r.seconds)) },
  { k: 'items', t: _('Bubbles'), num: true, get: m => m.r.items },
  { k: 'payload', t: _('Characters'), term: 'payload', num: true, get: m => m.r.payload_chars },
  { k: 'examples', t: _('Examples'), term: 'examples', num: true, get: m => m.r.examples },
  { k: 'missing', t: _('Missing'), term: 'missing', num: true, get: m => m.r.missing },
  { k: 'error', t: _('Error'), txt: true, get: m => m.r.error || '' }
];
function cellContent(c, m) {
  if (c.node) return c.node(m);
  if (c.text) return c.text(m);
  const v = c.get(m);
  return v == null || v === '' ? '—' : String(v);
}
function rawHay(tab, m) {
  if (m.hay == null) {
    const r = m.r;
    m.hay = (tab === 'bubbles' ? [r.source, r.final, r.output, r.ai_first, r.bubble_id, r.file, r.chapter, r.variant] : [r.error, r.key_label, r.variant, r.page_id, r.at]).join('\n').toLowerCase();
  }
  return m.hay;
}
function rawRows(tab) {
  const model = rawModel(tab), V = rawView(tab), cols = tab === 'bubbles' ? BUB_COLS : REQ_COLS, q = V.q.trim().toLowerCase();
  let list = model;
  if (V.f !== 'all') list = list.filter(m => m.r.variant === V.f);
  if (V.f2 !== 'all') {
    list = list.filter(tab === 'bubbles' ? (V.f2 === 'short' ? m => !!m.r.short : V.f2 === 'fuzzy' ? m => !m.r.short : m => m.stale) : m => m.status === V.f2);
  }
  if (q) list = list.filter(m => rawHay(tab, m).includes(q));
  const col = cols.find(c => c.k === V.sort) || cols[0];
  return list.slice().sort((a, b) => {
    const x = col.get(a), y = col.get(b), nx = x == null || x === '', ny = y == null || y === '';
    if (nx || ny) return nx && ny ? a.i - b.i : nx ? 1 : -1;
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), LOC, { numeric: true });
    return d ? d * V.dir : a.i - b.i;
  });
}

/* JSON: wersja tekstowa (rekord) i drzewo (pliki .json) */
function jsonLeaf(v) { return v === null ? span('b', 'null') : typeof v === 'string' ? span('', JSON.stringify(v)) : typeof v === 'number' ? span('n', String(v)) : span('b', String(v)); }
function jsonInline(v, depth, out) {
  const sp = '  '.repeat(depth), t = s => out.push(document.createTextNode(s));
  if (v === null || typeof v !== 'object') { out.push(jsonLeaf(v)); return out; }
  const arr = Array.isArray(v), ks = arr ? v.map((x, i) => i) : Object.keys(v);
  if (!ks.length) { t(arr ? '[]' : '{}'); return out; }
  t(arr ? '[\n' : '{\n');
  ks.forEach((k, i) => {
    t(sp + '  ');
    if (!arr) { out.push(span('k', JSON.stringify(k))); t(': '); }
    jsonInline(v[k], depth + 1, out);
    t(i < ks.length - 1 ? ',\n' : '\n');
  });
  t(sp + (arr ? ']' : '}'));
  return out;
}
function jsonPre(v) {
  const pre = h('pre', { class: 'json', tabindex: 0 });
  for (const n of jsonInline(v, 0, [])) pre.append(n);
  return pre;
}
function jsonPreview(v) {
  if (Array.isArray(v)) return '';
  const ks = Object.keys(v), prim = ks.filter(k => v[k] === null || typeof v[k] !== 'object').slice(0, 3);
  const s = '{' + prim.map(k => k + ': ' + String(v[k])).concat(ks.length > prim.length ? ['…'] : []).join(', ') + '}';
  return s.length > 110 ? s.slice(0, 108) + '…}' : s;
}
function jsonTree(v, key, depth, parentArr) {
  const kEl = key == null ? [] : [span('k', parentArr ? '[' + key + ']' : JSON.stringify(key)), ': '];
  if (v === null || typeof v !== 'object') return h('div', { class: 'jl' }, kEl, jsonLeaf(v));
  const arr = Array.isArray(v), ks = arr ? v.map((x, i) => i) : Object.keys(v);
  if (!ks.length) return h('div', { class: 'jl' }, kEl, arr ? '[]' : '{}');
  const allPrim = ks.every(k => v[k] === null || typeof v[k] !== 'object');
  const open = depth === 0 || (!parentArr && allPrim && ks.length <= 6);
  const kids = h('div', { class: 'kids' });
  for (const k of ks) kids.append(jsonTree(v[k], k, depth + 1, arr));
  return h('details', { class: 'jt', open }, h('summary', null, kEl, arr ? `[${ks.length}] ` : `{${ks.length}} `, span('jp', jsonPreview(v))), kids);
}

function rawScroller(table) {
  const sc = h('div', { class: 'scroll tall', tabindex: 0, role: 'region', 'aria-label': _('Table of rows') }, table), wrap = h('div', { class: 'scrollwrap' }, sc);
  const upd = () => {
    if (!sc.isConnected) { ro.disconnect(); return; }
    wrap.style.setProperty('--vw', sc.clientWidth + 'px');
    wrap.classList.toggle('canscroll', sc.scrollWidth - sc.clientWidth - sc.scrollLeft > 4);
  };
  const ro = new ResizeObserver(upd);
  sc.addEventListener('scroll', upd, { passive: true });
  ro.observe(sc);
  requestAnimationFrame(upd);
  return wrap;
}
async function copyRaw(text, btn, pre) {
  const old = btn.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = _('Copied'); }
  catch (e) {
    btn.textContent = _('Select and copy (Ctrl+C)');
    if (pre) { const sel = getSelection(), r = document.createRange(); sel.removeAllRanges(); r.selectNodeContents(pre); sel.addRange(r); }
  }
  setTimeout(() => { btn.textContent = old; }, 2200);
}

/* widok */
function rawEmpty(tab) {
  const msg = {
    bubbles: [_('Load bubbles.jsonl to see the raw rows'), _('Only the numbers are built in, without the manga texts. After loading the file you will see every row with the original, your text and the result of every variant.')],
    requests: [_('This project has no {file}', { file: 'requests.jsonl' }), _('Load the file to see the list of API requests.')],
    run_info: [_('This project has no {file}', { file: 'run_info.json' }), _('Load the file to see the run parameters.')],
    summary: [_('This project has no {file}', { file: 'summary.json' }), _('Load the file to see the saved summary.')]
  }[tab];
  return h('div', { class: 'empty' }, h('strong', { text: msg[0] }), msg[1]);
}

function renderRaw() {
  const tabs = $('#raw-tabs'), eff = rawEffTab();
  tabs.replaceChildren();
  const counts = { bubbles: S.bubbleRows && S.bubbleRows.length, requests: S.reqRows && S.reqRows.length };
  for (const [k, label] of RAW_TABS) {
    const n = counts[k];
    tabs.append(h('button', { class: 'chip', type: 'button', 'data-term': FILE_TERM[k], 'aria-pressed': eff === k, onclick: () => { S.raw.tab = k; renderRaw(); } }, label + (k in counts ? (n ? ' · ' + fi(n) : ' · ' + _('none')) : '')));
  }
  $('#raw-n').textContent = [counts.bubbles ? `bubbles: ${fi(counts.bubbles)}` : '', counts.requests ? `requests: ${fi(counts.requests)}` : ''].filter(Boolean).join(' · ');
  renderRawTools(eff);
  renderRawBody();
}

function renderRawTools(tab) {
  const box = $('#raw-tools'), model = rawModel(tab);
  box.replaceChildren();
  box.hidden = !model;
  if (!model) return;
  const V = rawView(tab);
  const chip = (label, on, fn) => h('button', { class: 'chip', type: 'button', 'aria-pressed': on, onclick: fn }, label);
  const set = (key, val) => { V[key] = val; V.page = 0; renderRawTools(tab); renderRawBody(); };
  const variants = C.VARIANT_ORDER.filter(v => model.some(m => m.r.variant === v));
  const g1 = h('div', { class: 'fg', role: 'group', 'aria-label': _('Variant') }, h('span', { text: _('Variant') }), chip(_('All'), V.f === 'all', () => set('f', 'all')));
  for (const v of variants) g1.append(chip(v, V.f === v, () => set('f', v)));
  const g2Label = tab === 'bubbles' ? _('Type') : _('Status');
  const g2 = h('div', { class: 'fg', role: 'group', 'aria-label': g2Label }, h('span', { text: g2Label }));
  const opts = tab === 'bubbles'
    ? [['all', _('All')], ['fuzzy', _('Fuzzy')], ['short', _('Short')]].concat(model.some(m => m.stale) ? [['stale', _('Older entries')]] : [])
    : [['all', _('All')], ['ok', _('Successful')], ['skip', _('Skipped')], ['fail', _('Errors')]];
  for (const [k, label] of opts) {
    const n = tab === 'requests' && k !== 'all' ? model.filter(m => m.status === k).length : null;
    if (n === 0) continue;
    g2.append(chip(label + (n != null ? ' · ' + fi(n) : ''), V.f2 === k, () => set('f2', k)));
  }
  const q = h('input', { type: 'search', placeholder: tab === 'bubbles' ? _('Search the texts') : _('Search (error, key, page)'), 'aria-label': _('Search the rows'), value: V.q,
    oninput: e => { V.q = e.target.value; V.page = 0; clearTimeout(V.t); V.t = setTimeout(renderRawBody, 180); } });
  box.append(g1, g2, q, h('span', { id: 'raw-count', class: 'raw-count', role: 'status', 'aria-live': 'polite' }));
}

function renderRawBody() {
  const tab = rawEffTab(), box = $('#raw-body');
  const prevSc = box.querySelector('.scroll.tall'), prevPos = prevSc ? [prevSc.scrollTop, prevSc.scrollLeft] : null;
  box.replaceChildren();
  if (tab === 'run_info' || tab === 'summary') {
    const v = tab === 'run_info' ? (Object.keys(S.runInfo).length ? S.runInfo : null) : S.summaryRaw;
    if (!v) { box.append(rawEmpty(tab)); return; }
    const origin = tab === 'run_info' ? S.runOrigin : S.summaryOrigin, name = tab === 'run_info' ? S.runName : S.summaryName;
    const tree = h('div', { class: 'tree' }, jsonTree(v, null, 0, false));
    const copy = h('button', { class: 'btn', type: 'button', onclick: () => copyRaw(JSON.stringify(v, null, 2), copy, tree) }, _('Copy JSON'));
    box.append(
      h('p', { class: 'cap', text: origin === 'upload' ? _('File {file}. Click a branch to unfold it.', { file: name }) : _('Built-in copy of the file. Click a branch to unfold it.') }),
      h('div', { class: 'ex-tools' },
        h('button', { class: 'btn', type: 'button', onclick: () => tree.querySelectorAll('details').forEach(d => { d.open = true; }) }, _('Expand all')),
        h('button', { class: 'btn', type: 'button', onclick: () => tree.querySelectorAll('details').forEach((d, i) => { d.open = i === 0; }) }, _('Collapse all')), copy),
      tree);
    return;
  }
  const model = rawModel(tab);
  if (!model) { box.append(rawEmpty(tab)); return; }
  const V = rawView(tab), cols = tab === 'bubbles' ? BUB_COLS : REQ_COLS, list = rawRows(tab);
  const pages = Math.max(1, Math.ceil(list.length / RAW_PAGE));
  V.page = Math.min(V.page, pages - 1);
  const from = V.page * RAW_PAGE, slice = list.slice(from, from + RAW_PAGE);
  const cnt = $('#raw-count');
  if (cnt) cnt.textContent = list.length === model.length ? _n(model.length, '{n} row', '{n} rows', { n: fi(model.length) }) : _('{n} of {total} rows', { n: fi(list.length), total: fi(model.length) });
  const stale = tab === 'bubbles' ? model.filter(m => m.stale).length : 0;
  box.append(h('p', { class: 'cap', text: tab === 'bubbles'
    ? (stale ? _('File {file}. Rows marked “older” were replaced by a later entry of the same bubble and variant ({n} of them), so the charts leave them out. The chrF++ column shows the score against your text.', { file: S.bubbleName, n: fi(stale) })
      : _('File {file}. Rows marked “older” were replaced by a later entry of the same bubble and variant, so the charts leave them out. The chrF++ column shows the score against your text.', { file: S.bubbleName }))
    : (S.reqOrigin === 'upload' ? _('File {file}.', { file: S.reqName }) : _('Built-in, shortened copy (no texts). Load requests.jsonl to see every field.')) }));
  if (!list.length) { box.append(h('div', { class: 'empty' }, h('strong', { text: _('No rows for these filters') }), _('Change a filter or clear the search.'))); return; }

  const head = h('tr', null, h('th', { class: 'tg' }, h('span', { class: 'sr', text: _('Expand') })), cols.map(c => h('th', { class: c.num ? 'num' : '', 'aria-sort': V.sort === c.k ? (V.dir > 0 ? 'ascending' : 'descending') : null },
    h('button', { type: 'button', 'data-term': c.term || null, onclick: () => { if (V.sort === c.k) V.dir = -V.dir; else { V.sort = c.k; V.dir = 1; } V.page = 0; renderRawBody(); } }, c.t + (V.sort === c.k ? (V.dir > 0 ? ' ▲' : ' ▼') : '')))));
  const body = h('tbody');
  for (const m of slice) {
    const open = V.open.has(m.i);
    const toggle = () => { if (V.open.has(m.i)) V.open.delete(m.i); else V.open.add(m.i); V.keepScroll = true; renderRawBody(); const b = $(`#raw-body [data-row="${m.i}"] .tgb`); if (b) b.focus({ preventScroll: true }); };
    body.append(h('tr', { class: 'row' + (open ? ' open' : '') + (m.stale ? ' stale' : ''), 'data-row': m.i, onclick: toggle },
      h('td', { class: 'tg' }, h('button', { class: 'tgb', type: 'button', 'aria-expanded': open, 'aria-label': open ? _('Collapse the record of row {n}', { n: m.i + 1 }) : _('Expand the record of row {n}', { n: m.i + 1 }), text: open ? '▾' : '▸' })),
      cols.map(c => h('td', { class: (c.num ? 'num ' : '') + (c.txt ? 'txt' : '') }, cellContent(c, m)))));
    if (open) {
      const pre = jsonPre(m.r);
      const copy = h('button', { class: 'btn', type: 'button', onclick: () => copyRaw(JSON.stringify(m.r, null, 2), copy, pre) }, _('Copy JSON'));
      body.append(h('tr', { class: 'detail' }, h('td', { colspan: cols.length + 1 }, h('div', { class: 'dwrap' }, h('div', { class: 'jbar' }, span('jt-t', _('Row {n} of the file', { n: m.i + 1 })), copy), pre))));
    }
  }
  const go = p => () => { V.page = p; renderRawBody(); $('#raw-body').scrollIntoView({ block: 'nearest' }); };
  box.append(rawScroller(h('table', { class: 'tbl rtable' }, h('caption', { class: 'sr', text: _('Rows of {file}', { file: tab === 'bubbles' ? 'bubbles.jsonl' : 'requests.jsonl' }) }), h('thead', null, head), body)),
    h('div', { class: 'pager' }, h('span', { text: _('Rows {from}–{to} of {total}', { from: fi(from + 1), to: fi(from + slice.length), total: fi(list.length) }) }),
      h('span', { class: 'btns' },
        h('button', { class: 'btn', type: 'button', disabled: V.page === 0, onclick: go(0) }, _('« First')),
        h('button', { class: 'btn', type: 'button', disabled: V.page === 0, onclick: go(V.page - 1) }, _('‹ Previous')),
        h('span', { style: 'align-self:center;padding:0 6px', text: _('Page {page} of {pages}', { page: fi(V.page + 1), pages: fi(pages) }) }),
        h('button', { class: 'btn', type: 'button', disabled: V.page >= pages - 1, onclick: go(V.page + 1) }, _('Next ›')),
        h('button', { class: 'btn', type: 'button', disabled: V.page >= pages - 1, onclick: go(pages - 1) }, _('Last »')))));
  if (V.keepScroll && prevPos) { const sc = box.querySelector('.scroll.tall'); if (sc) { sc.scrollTop = prevPos[0]; sc.scrollLeft = prevPos[1]; } }
  V.keepScroll = false;
}

/* ------------------------------------------------------------ projekty: zakładki i porównanie */
function renderNav() {
  $('#jump').querySelectorAll('a').forEach(a => { const el = $(a.getAttribute('data-t')); a.hidden = !el || el.hidden; });
}
function renderTabs() {
  const box = $('#tabs');
  box.replaceChildren();
  box.hidden = projects.length < 2;
  if (projects.length < 2) return;
  box.append(h('span', { class: 'tabs-l', text: _('Project') }));
  for (const P of projects) box.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': P === S, onclick: () => { S = P; renderAll(); live(_('Project opened: {name}', { name: P.name })); } }, P.name));
}

function renderCompare() {
  const sec = $('#compare-sec'), rows = [];
  for (const P of projects) {
    const st = statsFor(P), sub = st && st.subsets[G.subset];
    if (sub && sub.means.A0) rows.push({ P, sub });
  }
  sec.hidden = rows.length < 2;
  if (rows.length < 2) return;
  $('#cmp-lede').textContent = _('Scope: {scope} (change it with the filter at the top). Each project is computed from its own source, so the numbers of bubbles may differ.', { scope: subsetName(G.subset).toLocaleLowerCase(LOC) });
  const keys = ['A1|A0', 'A2|A0'], prow = [], ext = [0];
  for (const { P, sub } of rows) {
    prow.push({ type: 'group', label: P.name, badge: `A0 ${f1(sub.means.A0.mean)} · n = ${fi(sub.means.A0.n)}` });
    for (const k of keys) {
      const p = sub.pairs[k], info = PAIR_INFO[k];
      if (!p || !num(p.mean)) continue;
      ext.push(p.mean); if (num(p.lo)) ext.push(p.lo); if (num(p.hi)) ext.push(p.hi);
      prow.push({ type: 'row', label: info.title, sub: k === 'A1|A0' ? _('random') : _('nearest'), color: info.color, v: p.mean, lo: p.lo, hi: p.hi, text: fs1(p.mean),
        aria: _('{project}, {pair}: {v} pts, interval {lo} to {hi}', { project: P.name, pair: info.title, v: fs1(p.mean), lo: f1(p.lo), hi: f1(p.hi) }), tip: pairTip(k, p, P.name) });
    }
  }
  const host = $('#plot-cmp');
  $('#legend-cmp').replaceChildren(
    h('span', null, h('i', { class: 'lk', style: 'background:' + PAIR_INFO['A1|A0'].color }), _('A1 − A0 (random examples)')),
    h('span', null, h('i', { class: 'lk', style: 'background:' + PAIR_INFO['A2|A0'].color }), _('A2 − A0 (nearest examples)')));
  if (ext.length < 2) host.replaceChildren(h('div', { class: 'empty', text: _('In the chosen scope the projects have no pairs to compare.') }));
  else {
    const M = Math.max.apply(null, ext.map(Math.abs)) * 1.08 + 0.5;
    const t0 = niceTicks(-M, M, 6), lim = Math.ceil(M / t0.step) * t0.step, tk = niceTicks(-lim, lim, 6);
    rowPlot(host, { rows: prow, d0: -lim, d1: lim, ticks: tk.ticks, tickFmt: t => (t > 0 ? '+' : '') + tickText(t, tk.step), aria: _('chrF++ differences from A0 in each project'),
      zero: true, axisTitle: _('chrF++ difference (pts), right = better') });
  }
  $('#src-cmp').textContent = _("The line is the 95% confidence interval. Differences smaller than the model's noise (A0b − A0) in the table below cannot be told apart from running the same prompt again.");
  const cell = p => (p && num(p.mean) ? `${fs1(p.mean)} (p = ${fp(p.p)})` : '—');
  const body = h('tbody');
  for (const { P, sub } of rows) {
    body.append(h('tr', null, h('td', { text: P.name }), h('td', { text: srcShort(P) }), h('td', { class: 'num', text: fi(sub.means.A0.n) }), h('td', { class: 'num', text: f1(sub.means.A0.mean) }),
      h('td', { class: 'num', text: cell(sub.pairs['A1|A0']) }), h('td', { class: 'num', text: cell(sub.pairs['A2|A0']) }), h('td', { class: 'num', text: cell(sub.pairs['A0b|A0']) })));
  }
  $('#tbl-cmp').replaceChildren(h('table', { class: 'tbl' }, h('caption', { class: 'sr', text: _('Project comparison') }),
    h('thead', null, h('tr', null, [[_('Project')], [_('Source')], ['n (A0)', 'n'], ['A0 chrF++', 'chrf'], ['A1 − A0', 'pair:A1|A0'], ['A2 − A0', 'pair:A2|A0'], [_('Noise A0b − A0'), 'noise']].map(([t, tk], i) => h('th', { class: i > 1 ? 'num' : '' }, tk ? term(tk, t) : t)))), body));
}

/* ------------------------------------------------------------ o badaniu, jak czytać, słowniczek */
function ranVariants() {
  const st = curStats(), set = new Set(st ? st.variants : []);
  if (S.runInfo && S.runInfo.variants) Object.keys(S.runInfo.variants).forEach(v => set.add(v));
  return set;
}
function renderVariantsTable() {
  const ran = ranVariants(), body = h('tbody');
  for (const [v, gets, why] of VARIANT_ROWS) {
    const on = ran.has(v);
    body.append(h('tr', { class: on ? '' : 'off' },
      h('td', null, h('span', { class: 'vtag' }, h('i', { class: 'sw', style: 'background:' + VARS[v].color }), term(v, v))),
      h('td', { text: gets }), h('td', null, why, on ? null : h('div', { class: 'note', style: 'margin-top:2px', text: _('Not part of this run.') }))));
  }
  $('#variants-tbl').replaceChildren(h('table', { class: 'tbl wtbl' },
    h('thead', null, h('tr', null, h('th', { text: _('Variant') }), h('th', { text: _('What the model gets') }), h('th', { text: _('What for') }))), body));
}

function renderGloss() {
  const box = $('#gloss');
  box.replaceChildren();
  for (const g of GLOSS_ORDER) {
    const keys = Object.keys(TERMS).filter(k => TERMS[k].g === g);
    if (!keys.length) continue;
    const dl = h('dl', { class: 'gloss' });
    for (const k of keys) {
      const T = TERMS[k];
      dl.append(h('dt', { text: T.t }), h('dd', null, T.d, T.r ? h('span', { class: 'rd' }, h('b', { text: _('How to read it') + ': ' }), T.r) : null));
    }
    box.append(h('h4', { class: 'gcat', text: g }), dl);
  }
}

/* The example lines are POLISH on purpose, whatever the language of the interface: the app translates into Polish,
   and chrF++ / TER are shown on what a Polish final text and its variants look like. */
const EX_REF = 'Nie pozwolę ci uciec!';
const EX_ROWS = [['Nie pozwolę ci uciec!', _('identical'), 0], ['Nie pozwolę ci uciec', _('no exclamation mark'), 25], ['Nie pozwolę ci uciekać!', _('one word in another form'), 25],
  ['Nie pozwolę, żebyś uciekł!', _('the same thought, built differently'), 75], ['Nie dam ci zwiać!', _('other words, still a good translation'), 50], ['Tak jest.', _('another meaning'), 100]];
const CHRF_BANDS = [['0–40', _('other words or another meaning'), 12], ['40–75', _('the same thought, built differently'), 30], ['75–90', _('one word different'), 52], ['90–100', _('a trifle, e.g. “!”'), 82]];
const SIM_BANDS = [['< ' + f2(0.3), _('no similar correction'), 12], [f2(0.3) + '–' + f2(0.5), _('a shared topic'), 30], [f2(0.5) + '–' + f2(0.67), _('similar, below the threshold'), 52], ['≥ ' + f2(0.67), _('the app suggests*'), 82]];

function bands(list) {
  return h('div', { class: 'bands' }, list.map(([range, label, pct]) => h('div', {
    style: `flex:1 1 0; background:color-mix(in srgb, var(--accent) ${pct}%, var(--surface)); color:${pct >= 60 ? 'var(--accent-ink)' : 'var(--ink)'}`
  }, h('b', { text: range }), label)));
}
function ciSvg(lo, hi, col) {
  const W = 120, H = 22;
  return sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' },
    sv('line', { x1: 60, x2: 60, y1: 1, y2: H - 1, stroke: 'var(--ink-2)', 'stroke-width': 1 }),
    sv('line', { x1: lo, x2: hi, y1: H / 2, y2: H / 2, stroke: col, 'stroke-width': 2.5, 'stroke-linecap': 'round' }),
    sv('circle', { cx: (lo + hi) / 2, cy: H / 2, r: 5, fill: col, stroke: 'var(--surface)', 'stroke-width': 2 }));
}
function ciRead(p, a, b) {
  if (!p || !num(p.lo) || !num(p.hi)) return _('too little data for an interval');
  if (p.hi < 0) return _('the whole interval is below zero, so {a} is worse than {b} by {lo} to {hi} pts', { a, b, lo: f1(-p.hi), hi: f1(-p.lo) });
  if (p.lo > 0) return _('the whole interval is above zero, so {a} is better than {b} by {lo} to {hi} pts', { a, b, lo: f1(p.lo), hi: f1(p.hi) });
  return _('the interval includes zero, so no difference is seen');
}
function pRead(p) { return p == null ? _('not computed') : p < 0.01 ? _('strong evidence') : p < 0.05 ? _('evidence') : p < 0.1 ? _('weak hint') : _('no evidence'); }
/* rozrzut różnic na dymek odtworzony z szerokości przedziału (bootstrap średniej ≈ ±1,96·sd/√n) */
function sdFromCI(p) { return p && num(p.lo) && num(p.hi) && p.n > 1 ? (p.hi - p.lo) * Math.sqrt(p.n) / (2 * 1.96) : null; }
const Z_POWER = 1.96 + 0.8416;   /* dwustronnie α = 0,05, moc 80% */
const nNeeded = (sd, d) => Math.ceil(Math.pow(Z_POWER * sd / d, 2));

function renderGuide() {
  const g = $('#guide');
  g.replaceChildren();
  const st = curStats(), fz = st && st.subsets.fuzzy, P = k => (fz && fz.pairs[k]) || null;
  const mine = (...kids) => h('div', { class: 'mine' }, h('b', { text: _('On your numbers (fuzzy bubbles):') + ' ' }), kids);
  const card = (title, ...kids) => h('div', { class: 'card' }, h('h4', { text: title }), kids);
  const p1 = P('A1|A0'), p2 = P('A2|A0'), p21 = P('A2|A1'), pn = P('A0b|A0'), a0 = fz && fz.means.A0;

  const exBody = h('tbody');
  for (const [hyp, what, ter] of EX_ROWS) exBody.append(h('tr', null, h('td', { style: 'white-space:normal' }, hyp, h('span', { class: 'ex-what', text: what })),
    h('td', { class: 'num', text: f1(C.chrfpp(hyp, EX_REF)) }), h('td', { class: 'num', text: String(ter) })));
  g.append(card(_('chrF++: how close to your text'),
    h('p', null, _('Scale 0–100. It compares pieces of 1 to 6 characters, and words and word pairs, of the result with your final text. 100 = identical text.')),
    bands(CHRF_BANDS),
    h('p', { class: 'note', style: 'margin-top:2px', text: _('Rough thresholds, for the short lines of bubbles.') }),
    h('p', null, _('Example: your text is “{text}”.', { text: EX_REF })),
    h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', { text: _('Model result and what changed') }), h('th', { class: 'num' }, term('chrf', 'chrF++')), h('th', { class: 'num' }, term('ter', 'TER')))), exBody)),
    h('p', null, _('chrF++ measures similarity to your version, not correctness: “{text}” is a good translation, yet it gets {score}. A single bubble says little; conclusions come from the average difference over hundreds of bubbles.', { text: 'Nie dam ci zwiać!', score: f1(C.chrfpp('Nie dam ci zwiać!', EX_REF)) })),
    a0 ? mine(_('A0 has {v} on average (n = {n}).', { v: f1(a0.mean), n: fi(a0.n) })) : null));

  const dTxt = (p, label) => (p ? (p.mean < 0
    ? _('{pair}: {v} pts, so the results are on average {abs} pts further from your text than without examples.', { pair: label, v: fs1(p.mean), abs: f1(Math.abs(p.mean)) })
    : _('{pair}: {v} pts, so the results are on average {abs} pts closer to your text than without examples.', { pair: label, v: fs1(p.mean), abs: f1(Math.abs(p.mean)) })) + ' ' : '');
  g.append(card(_('Difference (pts): how far a variant moves the result'),
    h('p', null, _('For every bubble: chrF++ of the variant minus chrF++ of A0, then the average over all bubbles. Negative = the variant moves the result away from your text, positive = closer to it.')),
    h('p', null, _('The average does not mean that every bubble changed: usually most come out identical, and a few change a lot. That is why “Bubble balance” is next to it.')),
    h('p', null, _el('A reference point from the literature: when whole translation systems were compared, a chrF difference of about 3 pts agreed with human judgement in 90% of system pairs (<0>Kocmi et al., 2024</0>). Here the average is taken over single bubbles, so it is only a rough guide.',
      [h('a', { href: 'https://arxiv.org/abs/2401.06760', target: '_blank', rel: 'noopener' })])),
    (p1 || p2) ? mine(dTxt(p2, 'A2 − A0') + dTxt(p1, 'A1 − A0')) : null));

  g.append(card(_('95% interval: is the difference certain'),
    h('p', null, _('The range in which the true average difference lies with high probability. Computed by bootstrap: 2000 times bubbles are drawn with replacement and the average is computed, and the interval is the middle 95% of these averages.')),
    h('div', { class: 'cimini' },
      ciSvg(14, 46, 'var(--worse)'), h('span', null, _el('<0>entirely below zero</0>: the variant is worse', [h('b')])),
      ciSvg(36, 90, 'var(--muted)'), h('span', null, _el('<0>includes zero</0>: it is not known whether there is a difference', [h('b')])),
      ciSvg(74, 106, 'var(--better)'), h('span', null, _el('<0>entirely above zero</0>: the variant is better', [h('b')]))),
    h('p', null, _('The vertical line is zero. The more bubbles, the narrower the interval. The tiles above the charts say it directly: ▼ worse, ● no clear difference, ▲ better.')),
    (pn || p1) ? mine(pn ? _('noise A0b − A0 has the interval {lo} to {hi}: {reading}.', { lo: f1(pn.lo), hi: f1(pn.hi), reading: ciRead(pn, 'A0b', 'A0') }) + ' ' : '',
      p1 ? _('A1 − A0: {lo} to {hi}, {reading}.', { lo: f1(p1.lo), hi: f1(p1.hi), reading: ciRead(p1, 'A1', 'A0') }) : '') : null));

  const pRows = [['< ' + f2(0.01), _('strong evidence')], [f2(0.01) + '–' + f2(0.05), _('evidence, by convention “significant”')], [f2(0.05) + '–' + f2(0.1), _('weak hint')], ['≥ ' + f2(0.1), _('no evidence (which does not mean there is no difference)')]];
  g.append(card(_('p: could it have been chance'),
    h('p', null, _('How easily a difference at least this big would come out by chance if the variant did not work at all. The Wilcoxon test looks bubble by bubble at the sign and size of the differences (ranks), so one extreme bubble will not swing it.')),
    h('table', { class: 'tbl' }, h('tbody', null, pRows.map(([a, b]) => h('tr', null, h('td', { class: 'num', style: 'width:92px', text: a }), h('td', { style: 'white-space:normal', text: b }))))),
    h('p', null, _('The interval and p measure different things (the average and the ranks), so they sometimes disagree, e.g. an interval just below zero with p = 0.08. There are dozens of comparisons on the page, so at the 0.05 threshold one or two may come out “significant” by chance. The pairs in the Fuzzy group matter most.')),
    (p2 || p21) ? mine(p2 ? _('A2 − A0: p = {p} ({reading}).', { p: fp(p2.p), reading: pRead(p2.p) }) + ' ' : '', p21 ? _('A2 − A1: p = {p} ({reading}).', { p: fp(p21.p), reading: pRead(p21.p) }) : '') : null));

  const sd = sdFromCI(p2), hb = st && st.subsets['nearest >=0.67'], nHi = hb && hb.pairs['A2|A0'] ? hb.pairs['A2|A0'].n : null;
  g.append(card(_('n: how many bubbles are behind a number'),
    h('p', null, _('The number of bubbles in an average or a comparison. Pairs count only the bubbles with a result in both variants, which is why n can differ. Below about 15 bubbles the intervals are very wide and p is often not computed (—).')),
    sd ? h('p', null, h('b', { text: _('How many bubbles are needed?') + ' ' }), _('The A2 − A0 differences spread by about {sd} pts per bubble. To detect an average change of 10 pts about {n10} bubbles are needed, for 5 pts about {n5}, for 3 pts about {n3} (two-sided, α = 0.05, power 80%).', { sd: f1(sd), n10: fi(nNeeded(sd, 10)), n5: fi(nNeeded(sd, 5)), n3: fi(nNeeded(sd, 3)) })) : null,
    sd && nHi ? mine(_('the group “{bin}” has n = {n}, so it would only detect an effect of about {effect} pts.', { bin: BIN_LABEL['>=0.67'], n: fi(nHi), effect: f1(Z_POWER * sd / Math.sqrt(nHi)) })) : null));

  const sum = summaryNorm(), terP = sum && sum.subsets.fuzzy && sum.subsets.fuzzy.pairs['A2|A0'] ? sum.subsets.fuzzy.pairs['A2|A0'].ter : null;
  g.append(card(_('TER: how many word edits'),
    h('p', null, _('How many insertions, deletions, substitutions and shifts of words it takes to turn the result into your text, as a percentage of the length of your text. 0 = identical, lower = better (the opposite of chrF++); it can exceed 100.')),
    h('p', null, _('A positive Δ TER = the variant is worse. In the table at chrF++: “uciekać” instead of “uciec” is 1 change in 4 words, so TER 25.')),
    h('p', null, _('Only the score script computes TER, so it shows after switching the source of the numbers to summary.json or summary.csv.')),
    terP ? mine(_('A2 − A0 in {file}: Δ TER = {v} ({lo} to {hi}).', { file: summarySourceName(), v: fs1(terP.mean), lo: f1(terP.lo), hi: f1(terP.hi) })) : null));

  const binN = BIN_KEYS.map(k => (st && st.subsets[k] && st.subsets[k].means.A0 ? st.subsets[k].means.A0.n : 0)), tot = binN.reduce((a, b) => a + b, 0);
  g.append(card(_('Similarity: how close the nearest correction is'),
    h('p', null, _("Cosine similarity of the bubble's English original to the original of the most similar earlier correction (the all-MiniLM-L6-v2 model, the same as in the app). 1 = the same sentence.")),
    bands(SIM_BANDS),
    h('p', { class: 'note', style: 'margin-top:2px' }, _el('* from 0.67 and only with shared words (<0>word gate</0>). A2 in the study has neither the threshold nor the gate.', [term('threshold', '')])),
    tot ? mine(BIN_KEYS.map((k, i) => `${BIN_LABEL[k.slice(8)]}: ${fi(binN[i])}`).join(' · ') + ' ' + _('({n} bubbles in total).', { n: fi(tot) })) : null));
}

/* ------------------------------------------------------------ co mówią liczby */
function vchip(cls, ic, text) { return h('div', { class: 'ro-v ' + cls }, h('span', { 'aria-hidden': 'true', text: ic }), text); }
function hypVerdict(p, H) {
  if (!p || !num(p.lo) || !num(p.hi)) return vchip('flat', '●', _('too little data'));
  if (p.lo > 0) return vchip('good', '✓', _('consistent with {h}', { h: H }));
  if (p.hi < 0) return vchip('bad', '✗', _('against {h}: the effect goes the other way', { h: H }));
  return vchip('flat', '●', _('no evidence for {h}', { h: H }));
}
function plainVerdict(p, isNoise) {
  if (!p || !num(p.lo) || !num(p.hi)) return vchip('flat', '●', _('too little data'));
  if (isNoise) return p.lo <= 0 && p.hi >= 0 ? vchip('flat', '●', _('normal: includes zero')) : vchip('bad', '!', _('the noise is not zero, check the run'));
  if (p.hi < 0) return vchip('bad', '▼', _('worse than without examples'));
  if (p.lo > 0) return vchip('good', '▲', _('better than without examples'));
  return vchip('flat', '●', _('no clear difference'));
}
function renderReadout() {
  const box = $('#readout');
  box.replaceChildren();
  const st = curStats();
  box.hidden = !st;
  if (!st) return;
  const sub = st.subsets[G.subset] || { means: {}, pairs: {} }, subName = subsetName(G.subset).toLocaleLowerCase(LOC), list = h('ul', { class: 'ro' });
  const row = (tag, title, text, v) => list.append(h('li', null, h('span', { class: 'ro-tag', text: tag }), h('div', null, h('div', { class: 'ro-t', text: title }), h('div', { class: 'ro-x' }, text)), v));
  const pairText = (k, p) => _el('<0/>: {v} pts, <1>interval</1> {lo} to {hi}, <2>p</2> = {p}, <3>n</3> = {n}.',
    [term('pair:' + k, PAIR_INFO[k].title), term('ci', ''), term('p', ''), term('n', '')], { v: fs1(p.mean), lo: f1(p.lo), hi: f1(p.hi), p: fp(p.p), n: fi(p.n) });

  const binN = BIN_KEYS.map(k => (st.subsets[k] && st.subsets[k].means.A0 ? st.subsets[k].means.A0.n : 0)), tot = binN.reduce((a, b) => a + b, 0);
  if (tot) {
    const hi = binN[3], share = hi / tot * 100;
    row('P1', _('How often the memory has something to suggest'),
      _el('{hi} of {total} fuzzy bubbles ({share}%) have an earlier correction with a <0>similarity</0> of 0.67 or higher. The app also requires shared words, so in practice it suggests at most this often.', [term('nearest', '')], { hi: fi(hi), total: fi(tot), share: f1(share) }),
      share < 10 ? vchip('good', '✓', _('consistent with the hypothesis (below 10%)')) : vchip('bad', '✗', _('not consistent with the hypothesis (10% or more)')));
  }
  if (sub.pairs['A2|A0']) row('P2', _('Do the 3 nearest examples help'), pairText('A2|A0', sub.pairs['A2|A0']), hypVerdict(sub.pairs['A2|A0'], 'H1'));
  const tr = BIN_KEYS.map(k => ({ label: BIN_LABEL[k.slice(8)], p: st.subsets[k] && st.subsets[k].pairs['A2|A0'] })).filter(x => x.p && num(x.p.mean));
  if (tr.length) {
    const big = tr.filter(x => x.p.n >= 15);
    let v;
    if (big.length < 2) v = vchip('flat', '●', _('too little data'));
    else {
      const up = big.every((x, i) => i === 0 || x.p.mean > big[i - 1].p.mean), gain = big.some(x => num(x.p.lo) && x.p.lo > 0);
      v = up ? (gain ? vchip('good', '✓', _('grows, consistent with H1')) : vchip('flat', '●', _('grows, but with no gain above zero'))) : vchip('bad', '✗', _('no growth with similarity'));
    }
    row('P2', _('Does the gain grow with similarity'), _el('A2 − A0 in the <0>similarity</0> groups: {list}. Always fuzzy bubbles.', [term('nearest', '')],
      { list: tr.map(x => `${x.label}: ${fs1(x.p.mean)}${x.p.n < 15 ? ' ' + _('(n = {n}, too few)', { n: fi(x.p.n) }) : ''}`).join(' · ') }), v);
  }
  if (sub.pairs['A2|A1']) row('P3', _('Are the nearest better than random ones'), pairText('A2|A1', sub.pairs['A2|A1']), hypVerdict(sub.pairs['A2|A1'], 'H2'));
  if (sub.pairs['A3|A2']) row('P3', _('Are the biggest corrections better than the nearest'), pairText('A3|A2', sub.pairs['A3|A2']), hypVerdict(sub.pairs['A3|A2'], 'H3'));
  if (sub.pairs['A1|A0']) row('', _('Control: do examples help just by being there'), pairText('A1|A0', sub.pairs['A1|A0']), plainVerdict(sub.pairs['A1|A0']));
  if (sub.pairs['A0b|A0']) row('', _('Model noise'), pairText('A0b|A0', sub.pairs['A0b|A0']).concat([' ' + _('Differences of the variants smaller than this spread mean nothing.')]), plainVerdict(sub.pairs['A0b|A0'], true));
  box.append(h('h3', null, _('What the numbers say'), h('small', { text: _('group: {group} · source: {source}', { group: subName, source: srcShort(S) }) })),
    h('p', { class: 'cap', style: 'margin:2px 0 0', text: _('The numbers of the tiles and charts applied to the questions P1–P3 of the “About the study” section. The text changes with the bubble filter and the source of the numbers; draw the conclusions for the thesis yourself.') }), list);
}

/* ------------------------------------------------------------ zwijanie sekcji (stan zapamiętany w tej przeglądarce) */
const FOLD_KEY = 'replay-przykladow:fold:';
function foldStored(id) { try { const v = localStorage.getItem(FOLD_KEY + id); return v === '1' ? true : v === '0' ? false : null; } catch (e) { return null; } }
function foldStore(id, open) { try { localStorage.setItem(FOLD_KEY + id, open ? '1' : '0'); } catch (e) { /* bez pamięci: nic nie szkodzi */ } }
function foldBtn(sec) { return sec.querySelector(':scope > .sec-head .fold-btn'); }
function setFold(sec, open, save) {
  sec.classList.toggle('closed', !open);
  const b = foldBtn(sec);
  if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (save) { foldStore(sec.dataset.fold, open); if (open && sec.id === 'compare-sec') renderCompare(); }
}
function revealTarget(el) {
  const sec = el.closest('section.fold');
  if (sec && sec.classList.contains('closed')) setFold(sec, true, true);
  if (el.tagName === 'DETAILS' && !el.open) el.open = true;
}
function initFolds() {
  document.querySelectorAll('section.fold').forEach(sec => {
    const saved = foldStored(sec.dataset.fold);
    setFold(sec, saved == null ? sec.dataset.default !== 'closed' : saved, false);
    const b = foldBtn(sec);
    if (b) b.addEventListener('click', () => setFold(sec, sec.classList.contains('closed'), true));
  });
  document.querySelectorAll('details[data-fold]').forEach(d => {
    const saved = foldStored(d.dataset.fold);
    if (saved != null) d.open = saved;
    d.addEventListener('toggle', () => foldStore(d.dataset.fold, d.open));
  });
  $('#fold-all').addEventListener('click', () => { document.querySelectorAll('section.fold').forEach(s => setFold(s, false, true)); live(_('All sections folded.')); });
  $('#unfold-all').addEventListener('click', () => { document.querySelectorAll('section.fold').forEach(s => setFold(s, true, true)); live(_('All sections unfolded.')); });
}

/* ------------------------------------------------------------ renderowanie */
function renderCharts() { renderMeansPlot(); renderDiffPlot(); renderBinsPlot(); renderCompare(); }
function renderData() {
  $('#charts').hidden = !curStats();
  renderFilters(); renderBanner(); renderReadout(); renderKpis(); renderMeansPlot(); renderDiffPlot(); renderBalance(); renderBinsPlot(); renderCompare(); renderExplorer(); renderTables();
  renderVariantsTable(); renderGuide();
}
function renderAll() {
  renderMeta(); renderTabs(); renderFiles(); renderData(); renderRequests(); renderRaw(); renderRunInfo(); renderNav();
  $('#app').classList.toggle('busy', S.busy);
}

/* ------------------------------------------------------------ wgrywanie */
const READABLE = /\.(jsonl?|csv)$/i, MAX_BYTES = 400 * 1024 * 1024;
const KIND_NAME = { summary: 'summary.json', csv: 'summary.csv', run_info: 'run_info.json', requests: 'requests.jsonl', bubbles: 'bubbles.jsonl' };

async function computeBubbles(P) {
  P.busy = true;
  if (P === S) renderFiles();
  await tick();
  P.items = C.buildItems(P.bubbleRows, { includePage: P.includePage });
  await tick();
  P.bubbleStats = C.buildStats(P.items, P.bubbleRows);
  P.bubbleOrigin = 'upload';
  P.busy = false;
}

/* cands: [{file, path}], path = ścieżka względem wybranego folderu albo null dla luźnych plików */
async function readCandidates(cands) {
  const parsed = [], notes = [];
  let skipped = 0;
  for (const c of cands) {
    const f = c.file;
    if (c.path && !READABLE.test(f.name)) { skipped++; continue; }
    if (f.size > MAX_BYTES) { notes.push({ err: true, text: _('{file}: the file is too big ({size}).', { file: f.name, size: fKB(f.size) }) }); continue; }
    try {
      const det = C.detectFile(await f.text(), f.name);
      if (!det.kind) { if (c.path) skipped++; else notes.push({ err: true, text: `${f.name}: ${det.error}` }); continue; }
      if (det.errors && det.errors.length) notes.push({ err: true, text: _('{file}: skipped {n} unreadable rows (the first: {line}).', { file: f.name, n: det.errors.length, line: det.errors[0].line }) });
      parsed.push({ name: f.name, path: c.path, size: f.size, modified: f.lastModified || 0, kind: det.kind, data: det.data });
    } catch (e) { notes.push({ err: true, text: _('{file}: could not read the file ({error}).', { file: f.name, error: e.message }) }); }
  }
  return { parsed, skipped, notes };
}

function applyItem(P, it) {
  if (it.kind === 'summary') { P.summaryRaw = it.data; P.summaryOrigin = 'upload'; P.summaryName = it.name; }
  else if (it.kind === 'csv') { P.csvNorm = C.normalizeSummary(it.data); P.csvName = it.name; }
  else if (it.kind === 'run_info') { P.runInfo = it.data; P.runOrigin = 'upload'; P.runName = it.name; if (it.data.project && !P.embedded) P.name = it.data.project; }
  else if (it.kind === 'requests') { P.reqRows = it.data; P.reqOrigin = 'upload'; P.reqName = it.name; delete P.raw.v.requests; }
  else if (it.kind === 'bubbles') { P.bubbleRows = it.data; P.bubbleName = it.name; P.bubbleSize = it.size; delete P.raw.v.bubbles; }
}

async function handleFiles(cands) {
  if (!cands.length) return;
  $('#app').classList.add('busy');
  G.notes = [{ text: _('Reading the files…') }];
  renderFiles();
  const rd = await readCandidates(cands);
  G.notes = rd.notes.slice();
  const { groups, ambiguous } = C.groupByProject(rd.parsed, S.key);
  if (ambiguous.length) G.notes.push({ err: true, text: _n(ambiguous.length, 'Skipped {n} file without a project name, because files of several projects are in the same batch. Load the project folders separately.', 'Skipped {n} files without a project name, because files of several projects are in the same batch. Load the project folders separately.', { n: fi(ambiguous.length) }) });
  const touched = [], loaded = [];
  groups.sort((a, b) => (a.name || '').localeCompare(b.name || '', LOC));
  for (const g of groups) {
    let P = projects.find(p => p.key === g.key), isNew = false;
    if (!P) { P = newProject(g.key, g.name || S.name, false); projects.push(P); isNew = true; }
    const items = g.items.slice().sort((a, b) => (a.modified || 0) - (b.modified || 0));
    const count = {};
    let bubblesChanged = false;
    for (const it of items) { count[it.kind] = (count[it.kind] || 0) + 1; applyItem(P, it); if (it.kind === 'bubbles') bubblesChanged = true; }
    for (const k of Object.keys(count)) if (count[k] > 1) G.notes.push({ text: _n(count[k], '{project}: found {n} {kind} file, used the newest one.', '{project}: found {n} {kind} files, used the newest one.', { project: P.name, n: fi(count[k]), kind: KIND_NAME[k] }) });
    if (bubblesChanged) { P.source = 'bubbles'; await computeBubbles(P); }
    touched.push(P);
    const files = Object.keys(count).map(k => KIND_NAME[k]).join(', ');
    loaded.push(isNew ? _('{project} (new project): loaded {files}.', { project: P.name, files }) : _('{project}: loaded {files}.', { project: P.name, files }));
  }
  for (const l of loaded) G.notes.push({ text: l });
  dropPlaceholder();
  if (rd.skipped) G.notes.push({ text: _n(rd.skipped, 'Skipped {n} file that is not replay data.', 'Skipped {n} files that are not replay data.', { n: fi(rd.skipped) }) });
  if (!groups.length && !rd.notes.length) G.notes.push({ err: true, text: _('No replay files in this selection (summary.json, run_info.json, requests.jsonl, bubbles.jsonl, summary.csv).') });
  if (touched.length && !touched.includes(S)) S = touched[0];
  renderAll();
  live(G.notes.map(n => n.text).join(' '));
}

function resetCurrent() {
  const i = projects.indexOf(S);
  if (S.embedded) { S = projects[i] = embeddedProject(); }
  else { projects.splice(i, 1); S = projects[Math.max(0, i - 1)]; }
  G.notes = [];
  renderAll();
  live(_('Project data restored: {name}.', { name: S.name }));
}

const dz = $('#dz'), pick = $('#pick'), pickdir = $('#pickdir');
pick.addEventListener('change', async () => { const c = Array.from(pick.files).map(f => ({ file: f, path: null })); pick.value = ''; await handleFiles(c); });
pickdir.addEventListener('change', async () => { const c = Array.from(pickdir.files).map(f => ({ file: f, path: f.webkitRelativePath || null })); pickdir.value = ''; await handleFiles(c); });
$('#pick-btn').addEventListener('click', () => pick.click());
$('#pickdir-btn').addEventListener('click', () => pickdir.click());
let dragDepth = 0;
window.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; dz.classList.add('over'); });
window.addEventListener('dragover', e => { e.preventDefault(); });
window.addEventListener('dragleave', e => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dz.classList.remove('over'); });
window.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; dz.classList.remove('over');
  const dt = e.dataTransfer;
  if (!dt) return;
  /* wpisy trzeba pobrać synchronicznie, zanim zdarzenie się skończy */
  const entries = [], plain = [];
  if (dt.items && dt.items.length) {
    for (const it of Array.from(dt.items)) {
      if (it.kind !== 'file') continue;
      const en = typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null;
      if (en) entries.push(en); else { const f = it.getAsFile(); if (f) plain.push({ file: f, path: null }); }
    }
  } else for (const f of Array.from(dt.files)) plain.push({ file: f, path: null });
  (async () => {
    let walked = [];
    try { walked = await C.walkEntries(entries); }
    catch (err) { G.notes = [{ err: true, text: _('Could not read the dropped folder: {error}. Use the “Choose a folder” button.', { error: err.message }) }]; renderFiles(); }
    const all = plain.concat(walked);
    if (!all.length) { G.notes = [{ err: true, text: _('No files in the dropped item. Try the “Choose a folder” button.') }]; renderFiles(); return; }
    handleFiles(all);
  })();
});
$('#copy-csv').addEventListener('click', copyCsv);
$('#jump').addEventListener('click', e => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  const el = $(a.getAttribute('data-t'));
  if (!el) return;
  revealTarget(el);
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
});

let lastW = 0, rt = 0;
new ResizeObserver(() => { const w = $('#app').clientWidth; if (w !== lastW) { lastW = w; clearTimeout(rt); rt = setTimeout(renderCharts, 80); } }).observe($('#app'));

/* ------------------------------------------------------------ folder research z aplikacji (GET /system/research)
   The app reads <app root>/research itself, so nothing has to be dropped: every replay_* folder becomes a project.
   The API bridge (window.oktResearchApi) is set by the module script of research.html, which runs after this one. */
function researchApi() {
  if (window.oktResearchApi) return Promise.resolve(window.oktResearchApi);
  return new Promise(res => window.addEventListener('okt-research-api', () => res(window.oktResearchApi), { once: true }));
}
async function loadFromApp() {
  const apiB = await researchApi();
  G.notes = [{ text: _('Reading the research folder…') }];
  renderFiles();
  let list;
  try { list = await apiB.runs(); }
  catch (e) { G.notes = [{ err: true, text: _('Could not read the research folder: {error}', { error: e.message }) }]; renderFiles(); return; }
  if (list.folder) $('#research-folder').textContent = list.folder;
  const runs = (list.runs || []).filter(r => r.kind === 'replay' && r.files.length);
  if (!runs.length) { G.notes = [{ text: _('The folder {folder} has no replay results yet (no replay_… sub-folders). Run the replay_examples.py script or drop files below.', { folder: list.folder || 'research' }) }]; renderFiles(); return; }
  const cands = [];
  try {
    for (const r of runs) for (const f of r.files) {
      const resp = await fetch(apiB.fileUrl(r.name, f.name), { cache: 'no-store' });
      if (!resp.ok) throw new Error(`${r.name}/${f.name}: HTTP ${resp.status}`);
      const file = new File([await resp.blob()], f.name, { lastModified: Math.round(f.mtime * 1000) });
      cands.push({ file, path: `research/${r.name}/${f.name}` });
    }
  } catch (e) { G.notes = [{ err: true, text: _('Could not load a file: {error}', { error: e.message }) }]; renderFiles(); return; }
  await handleFiles(cands);       /* a project already shown takes the fresh files (the script may have appended rows) */
}
$('#reload-btn').addEventListener('click', loadFromApp);

initFolds();
renderGloss();
renderAll();
loadFromApp();
}
})();
