/**
 * @file frontend/js/i18n.js
 * @description Language of the interface texts (Settings > Appearance > Language). A CLASSIC script in the <head> of
 * every page, right after theme.js. Page MODULES take the text functions from js/lang.js (which waits for this file).
 *
 * Why this shape: the texts are written in English in the code, and a language file maps an English text to its
 * translation, so a new language needs no programmer (copy a file, have the values translated - e.g. by a chat - and
 * put it into <app root>/lang) and a text missing from a file simply stays English (a language can cover only some
 * pages, and texts from the backend - error messages - stay English).
 *
 * Files (services/lang_service.py merges them: GET /system/lang/{code}):
 *   frontend/lang/<code>.json     built in; en.json is the reference list of every text (made by
 *                                 backend/scripts/check_lang.py from the pages, never loaded as a language)
 *   <app root>/lang/<code>.json   the user's files: a new language, or fixes on top of a built-in one (their text wins)
 *   {"language": "Polski", "locale": "pl-PL", "strings": {"English text": "tłumaczenie", ...}}
 *   A text with a number is an object of plural forms: {"one": "{n} plik", "few": "{n} pliki", "many": "{n} plików"}
 *   (Intl.PluralRules categories of the locale); an empty value = not translated.
 *
 * In a page:
 *   - data-i18n on an element: its content is a text. Child elements become numbered tags in the key: one with only
 *     text = <0>its text</0> (the translation may change that text), one with elements inside = <0/> (kept as it is);
 *     whitespace runs count as one space. A translation that loses, repeats or changes a tag is not used.
 *   - data-i18n-attr="title aria-label placeholder": those attributes are texts too.
 *   - in code: const _ = oktI18n.t;  _('Saved {n} files', {n})   oktI18n.tn(count, '{n} file', '{n} files', {n})
 *     oktI18n.nodes('Text with <0>a term</0>', [element], params) -> [text, element, text] for building the DOM.
 *     Literal strings only (no template literals): check_lang.py finds the texts by these calls. A constant that is
 *     translated later is marked N_('…') (returns the text as it is; the code calls tr(value) of js/lang.js -
 *     or oktI18n.t(value) in a classic script - when it shows it).
 *   - the page's own script runs in oktI18n.ready.then(...) (modules: js/lang.js): the file is fetched first, so texts
 *     are translated as they are made. The page stays hidden while it loads (only when a language other than English
 *     is chosen; at most ~3 s, then English).
 * The choice is localStorage "okt-lang" (per browser origin, like the theme; the Backup takes it with the other
 * "okt-*" preferences) and applies to pages opened after the change.
 *
 * First start (04.12.2026, tester: "people will not find the language in Settings"): with no choice made yet
 * ("okt-lang" and "okt-lang-asked" both empty) the first page asks once - Polski / English, the system's language
 * first - before its texts are filled in (the page modules wait for `ready`, so nothing has to be reloaded).
 */
(function () {
    "use strict";
    const KEY = "okt-lang";
    const ASKED_KEY = "okt-lang-asked";            // "1" = the first-start question was answered (or Settings used)
    // languages offered by the first-start question (the built-in files; more can be added in Settings later)
    const FIRST_CHOICES = [
        { code: "pl", label: "Polski", hint: "Interfejs po polsku" },
        { code: "en", label: "English", hint: "Interface in English" },
    ];
    const SOURCE = { code: "en", language: "English", locale: "en-GB" };
    const CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
    const TIMEOUT_MS = 3000;
    const TAG_RE = /<(\d+)>([\s\S]*?)<\/\1>|<(\d+)\/>/g;

    function readPref() {
        try { return localStorage.getItem(KEY); } catch { return null; }
    }

    let code = readPref();
    if (!code || !CODE_RE.test(code)) code = SOURCE.code;
    let strings = {};
    let info = { ...SOURCE };

    // the same rule as api.js (a classic script cannot import it): pages under /app/ are served by the backend itself
    const servedByApp = location.protocol.startsWith("http") && location.pathname.startsWith("/app/");
    const apiBase = servedByApp ? location.origin : "http://127.0.0.1:8000";

    const root = document.documentElement;
    if (code !== SOURCE.code) {
        // hidden until the texts are in, so the English version does not flash first
        root.setAttribute("data-i18n-pending", "");
        const style = document.createElement("style");
        style.textContent = "html[data-i18n-pending] body { visibility: hidden; }";
        document.head.appendChild(style);
        setTimeout(() => root.removeAttribute("data-i18n-pending"), TIMEOUT_MS * 2 + 500);   // never stuck hidden
    }

    async function fetchJson(url) {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
        try {
            const resp = await fetch(url, { signal: ctl.signal, cache: "no-store" });
            if (!resp.ok) throw Object.assign(new Error(`HTTP ${resp.status}`), { status: resp.status });
            return await resp.json();
        } finally {
            clearTimeout(timer);
        }
    }

    function goodLocale(value) {
        try { return Intl.getCanonicalLocales(value)[0] || null; } catch { return null; }
    }

    async function loadStrings() {
        if (code === SOURCE.code) return;
        let data = null;
        try {
            data = await fetchJson(`${apiBase}/system/lang/${encodeURIComponent(code)}`);
        } catch (e) {
            // the backend says there is no such file (deleted by hand): forget the choice - English, and no dead entry
            // in Settings > Language
            if (e.status === 404) { try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } }
            // backend not answering: the built-in file next to the page (without the user's own fixes)
            try { data = await fetchJson(`lang/${code}.json`); }
            catch (e2) { console.warn(`[i18n] language "${code}" could not be loaded (${e.message}); English stays`); }
        }
        if (data && data.strings && typeof data.strings === "object") {
            strings = data.strings;
            info = { code, language: data.language || code, locale: goodLocale(data.locale) || goodLocale(code) || SOURCE.locale };
            (data.warnings || []).forEach((w) => console.warn(`[i18n] ${w}`));
        } else {
            code = SOURCE.code;
        }
    }

    function fill(text, params) {
        if (!params) return text;
        return text.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m));
    }

    function lookup(key) {
        const v = strings[key];
        return typeof v === "string" && v.trim() !== "" ? v : null;
    }

    /** The translation of an English text (the text itself when there is none), with {name} filled from params. */
    function t(key, params) {
        return fill(lookup(key) ?? key, params);
    }

    let pluralRules = null;
    function pluralCategory(n) {
        try {
            if (!pluralRules) pluralRules = new Intl.PluralRules(info.locale);
            return pluralRules.select(n);
        } catch { return "other"; }
    }

    /** A text with a number: the English forms are given here, the key of the language file is the plural one. */
    function tn(n, one, other, params) {
        const p = { n, ...params };
        const v = strings[other];
        let s = null;
        if (v && typeof v === "object") {
            const pick = v[pluralCategory(n)] || v.other || v.many;
            if (typeof pick === "string" && pick.trim() !== "") s = pick;
        } else if (typeof v === "string" && v.trim() !== "") {
            s = v;                                   // one form for every number
        }
        return fill(s ?? (n === 1 ? one : other), p);
    }

    /* ---------- texts with elements inside: "<0>…</0>" / "<0/>" ---------- */

    /** [{text} | {index, inner (null for <i/>)}] of a text, or null when a tag is repeated. */
    function parseTags(text) {
        const parts = [];
        const seen = new Set();
        let last = 0;
        TAG_RE.lastIndex = 0;
        let m;
        while ((m = TAG_RE.exec(text))) {
            if (m.index > last) parts.push({ text: text.slice(last, m.index) });
            const index = Number(m[1] ?? m[3]);
            if (seen.has(index)) return null;
            seen.add(index);
            parts.push({ index, inner: m[1] !== undefined ? m[2] : null });
            last = TAG_RE.lastIndex;
        }
        if (last < text.length) parts.push({ text: text.slice(last) });
        return parts;
    }

    /** Same tags (numbers and kind) in the translation as in the English text - otherwise the translation is broken. */
    function sameTags(a, b) {
        const sig = (parts) => parts.filter((p) => p.index !== undefined)
            .map((p) => `${p.index}${p.inner === null ? "/" : ""}`).sort().join(",");
        return sig(a) === sig(b);
    }

    function assemble(parts, els) {
        if (parts.some((p) => p.index !== undefined && !els[p.index])) return null;
        if (parts.filter((p) => p.index !== undefined).length !== els.length) return null;
        return parts.map((p) => {
            if (p.index === undefined) return p.text;
            const el = els[p.index];
            if (p.inner !== null && el.children.length === 0) el.textContent = p.inner;
            return el;
        });
    }

    /**
     * Nodes of a text with elements inside, e.g. nodes("See <0>chrF++</0> and <1/>.", [termSpan, nameB]): strings and
     * the given elements in the order of the translation. <0>text</0> replaces the element's text, <0/> keeps it.
     */
    function nodes(key, els, params) {
        const english = parseTags(fill(key, params));
        const tr = lookup(key);
        if (tr !== null) {
            const parts = parseTags(fill(tr, params));
            if (parts && english && sameTags(parts, english)) {
                const built = assemble(parts, els);
                if (built) return built;
            }
            console.warn(`[i18n] the translation of "${key}" has other tags than the English text - English used`);
        }
        const built = english && assemble(english, els);
        if (built) return built;
        console.warn(`[i18n] "${key}" does not fit its ${els.length} element(s)`);
        return [fill(key, params), ...els];
    }

    /* ---------- static HTML: data-i18n / data-i18n-attr ---------- */

    const norm = (s) => s.replace(/\s+/g, " ").trim();

    /** The key of an element's content - backend/scripts/check_lang.py builds exactly the same one. */
    function keyOf(el) {
        let s = "";
        let i = 0;
        for (const n of el.childNodes) {
            if (n.nodeType === Node.TEXT_NODE) s += n.data;
            else if (n.nodeType === Node.ELEMENT_NODE) {
                s += n.children.length ? `<${i}/>` : `<${i}>${n.textContent}</${i}>`;
                i++;
            }
        }
        return norm(s);
    }

    function translateElement(el) {
        const key = keyOf(el);
        const tr = key && lookup(key);
        if (!tr) return;
        const kids = Array.from(el.children);
        if (!kids.length) { el.textContent = tr; return; }
        const parts = parseTags(tr);
        const english = parseTags(key);
        const built = parts && english && sameTags(parts, english) && assemble(parts, kids);
        if (built) el.replaceChildren(...built);
        else console.warn(`[i18n] the translation of "${key}" has other tags than the English text - English used`);
    }

    function translateAttrs(el) {
        for (const name of (el.getAttribute("data-i18n-attr") || "").split(/\s+/)) {
            const value = name && el.getAttribute(name);
            const tr = value && lookup(norm(value));
            if (tr) el.setAttribute(name, tr);
        }
    }

    /** Translate the marked static texts under root (the whole page is done once, before ready resolves). */
    function translateDom(rootEl) {
        if (code === SOURCE.code) return;
        rootEl.querySelectorAll("[data-i18n]").forEach(translateElement);
        rootEl.querySelectorAll("[data-i18n-attr]").forEach(translateAttrs);
    }

    // the document is parsed ("interactive") - NOT DOMContentLoaded: that one waits for the deferred scripts and the
    // page modules, and those wait for `ready` (js/lang.js)
    const domReady = new Promise((res) => {
        if (document.readyState !== "loading") { res(); return; }
        const check = () => {
            if (document.readyState === "loading") return;
            document.removeEventListener("readystatechange", check);
            res();
        };
        document.addEventListener("readystatechange", check);
    });

    function mustAsk() {
        // launcher --smoke-test opens the projects page with ?first-lang=skip: a fresh profile (the build machine) must
        // load the list without anybody to answer, and nothing is stored for the real first start
        if (/[?&]first-lang=skip(&|$)/.test(location.search)) return false;
        try { return !localStorage.getItem(KEY) && !localStorage.getItem(ASKED_KEY); } catch { return false; }
    }

    /** The first-start question: a small dialog over the page (texts in both languages). Resolves with the code. */
    function askLanguage() {
        return domReady.then(() => new Promise((resolve) => {
            const sys = (navigator.languages || [navigator.language || ""]).map((l) => String(l).toLowerCase());
            const choices = [...FIRST_CHOICES].sort((a, b) => {
                const rank = (c) => { const i = sys.findIndex((l) => l === c.code || l.startsWith(`${c.code}-`)); return i < 0 ? 99 : i; };
                return rank(a) - rank(b);
            });
            const wrap = document.createElement("div");
            wrap.className = "lang-first";
            wrap.setAttribute("role", "dialog");
            wrap.setAttribute("aria-modal", "true");
            wrap.setAttribute("aria-labelledby", "langFirstTitle");
            wrap.innerHTML = `<div class="lang-first-box">
                    <img src="img/okt-logo.svg" alt="" class="lang-first-logo">
                    <h2 id="langFirstTitle">Język / Language</h2>
                    <p>Wybierz język programu · Choose the language of the app</p>
                    <div class="lang-first-choices"></div>
                    <p class="lang-first-note">Zmienisz go w Ustawienia &rsaquo; Wygląd · Change it in Settings &rsaquo; Appearance</p>
                </div>`;
            const row = wrap.querySelector(".lang-first-choices");
            for (const c of choices) {
                const b = document.createElement("button");
                b.type = "button";
                b.dataset.code = c.code;
                b.innerHTML = `<b></b><span></span>`;
                b.querySelector("b").textContent = c.label;
                b.querySelector("span").textContent = c.hint;
                b.addEventListener("click", () => {
                    try {
                        if (c.code === SOURCE.code) localStorage.removeItem(KEY); else localStorage.setItem(KEY, c.code);
                        localStorage.setItem(ASKED_KEY, "1");
                    } catch { /* storage blocked: asked again next time */ }
                    wrap.remove();
                    resolve(c.code);
                });
                row.appendChild(b);
            }
            const style = document.createElement("style");
            style.textContent = `
                .lang-first { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; padding: 16px;
                    background: rgba(10, 12, 16, .55); }
                .lang-first-box { width: min(440px, 100%); padding: 26px 26px 18px; text-align: center; color: var(--text-primary, #222);
                    background: var(--bg-panel, #fff); border: 1px solid var(--border-strong, #ccc); border-radius: 10px;
                    box-shadow: 0 18px 50px rgba(0,0,0,.35); font: 14px/1.45 system-ui, "Segoe UI", sans-serif; }
                .lang-first-logo { width: 44px; height: 44px; }
                .lang-first-box h2 { margin: 8px 0 4px; font-size: 20px; }
                .lang-first-box p { margin: 0 0 16px; color: var(--text-secondary, #555); }
                .lang-first-choices { display: flex; gap: 10px; }
                .lang-first-choices button { flex: 1; display: flex; flex-direction: column; gap: 2px; padding: 14px 10px; cursor: pointer;
                    color: inherit; background: var(--bg-panel-2, #f3f3f3); border: 1px solid var(--border-strong, #bbb); border-radius: 8px; font: inherit; }
                .lang-first-choices button:first-child { border-color: var(--accent, #4a6cf7); box-shadow: 0 0 0 1px var(--accent, #4a6cf7); }
                .lang-first-choices button:hover, .lang-first-choices button:focus-visible { background: var(--bg-hover, #e8e8e8); outline: none; }
                .lang-first-choices b { font-size: 17px; }
                .lang-first-choices span { font-size: 12px; color: var(--text-muted, #777); }
                .lang-first-box .lang-first-note { margin: 14px 0 0; font-size: 11.5px; color: var(--text-muted, #777); }`;
            wrap.appendChild(style);
            document.body.appendChild(wrap);
            row.querySelector("button")?.focus();
        }));
    }

    // a first start: the language is asked before the texts are loaded (the page waits for `ready` anyway)
    const chosen = mustAsk()
        ? askLanguage().then((c) => { code = c; }).catch((e) => console.warn("[i18n]", e))
        : Promise.resolve();

    const ready = Promise.all([chosen.then(loadStrings).catch((e) => console.warn("[i18n]", e)), domReady]).then(() => {
        root.lang = code;
        try { translateDom(document); } catch (e) { console.warn("[i18n]", e); }
        root.removeAttribute("data-i18n-pending");
    });

    window.oktI18n = {
        t, tn, nodes, translateDom, ready,
        get code() { return code; },
        get locale() { return info.locale; },
        get language() { return info.language; },
        PREF_KEY: KEY,
        SOURCE,
    };
})();
