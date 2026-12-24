/**
 * @file frontend/js/settings.js
 * @description Settings page. Every section saves itself when a field is left (change event) - there is still a
 * Save button per section. A section with unsaved or invalid input stays "dirty" and leaving the page asks first
 * (an API key typed in but never saved was easy to lose).
 */
 
import { api, API_BASE, backendDownHint } from "./api.js";
import { renderSidebar, SIDEBAR_ORDER_KEY, sidebarOrder } from "./nav.js";
import { askOk, notify, choose, askPassword } from "./dialogs.js";
import { attachCombo } from "./combo.js";
import { ready, _, _n, _h, _el, tr, trDetail, locale } from "./lang.js";
import { ACTIONS, SCOPES, currentBindings, loadOverrides, saveOverrides, validateBinding, comboFromEvent,
         formatCombo, normalizeCombo } from "./shortcuts.js";
 
let appSettings = {};

// js/lang.js: the page starts once the language file is in (a DOMContentLoaded listener could miss the event)
ready.then(() => {
    renderSidebar(null);
    initAppearance();
    initLanguage();
    initShortcuts();
    initSettingsToc();
    loadSettings();
    wireAutosave();
});

/* ------------------------------ autosave + unsaved-changes guard ------------------------------ */

/*
 * Every backend section saves itself when a field is left (runSave). A save that does not go through keeps its section
 * in failedSections with the reason: "offline" = no answer from the backend (retried by itself every few seconds and
 * when the window gets focus) or "invalid" = a value the user has to fix. Such sections are listed in a bar at the
 * bottom of the page (a click on a name scrolls there) and marked in the section list on the right - before, the only
 * trace was the status line of a card you had already scrolled away from.
 * Leaving through a link of the app: unsaved sections are saved first; when that fails, the app's own dialog asks
 * (Show me / Leave without saving). F5, closing the tab or typing an address can only get the browser's own question
 * (a page is not allowed to replace it); when the answer there is "stay", the page scrolls to the first unsaved section.
 * Until the settings are LOADED nothing is saved: the fields still hold the page's placeholders, and a save would write
 * them (and an empty key list) over the real settings. The cards are locked and the page reloads once the backend answers.
 */
const dirtySections = new Set();
const failedSections = new Map();       // section -> "offline" | "invalid"
const saveTimers = {};
const savesInFlight = {};
let settingsLoaded = false;
let retryTimer = null;
let leavingOnPurpose = false;
const SECTION_STATUS = {
    translation: "translationStatus", memory: "memorySettingsStatus", ocr: "ocrOptionsStatus", engine: "ocrEngineStatus",
    typesetting: "typesettingStatus", ignore: "ignorePatternsStatus",
};
// fields whose change saves their section (key rows of the translation section are wired in keyRowElement)
const SECTION_FIELDS = {
    translation: ["translationOnCheckbox", "providerModelGroq", "providerModelGemini", "providerModelCompat",
                  "temperatureInput", "translationMaxTokensInput", "geminiThinkingInput", "geminiThinkingLevelSelect"],
    memory: ["memoryMinWordsInput", "memorySimilarityInput", "memoryTopKInput", "memoryShortPhraseInput",
             "memoryLexicalInput", "memoryAbRateInput", "memoryStoreApprovedCheckbox", "memoryAbCheckbox",
             "memoryOnCheckbox", "glossaryPosteditCheckbox", "glossarySuggestCheckbox", "matchCaseCheckbox"],
    ocr: ["ocrTextfixCheckbox", "ocrSkipNumericCheckbox", "ocrSkipSymbolsCheckbox", "inpaintInteriorCheckbox",
          "ocrRefineCheckbox", "ocrScanCheckbox", "ocrDetectRotationCheckbox", "inpaintModeSelect", "bubbleOrderSelect"],
    typesetting: ["typesettingFontInput", "typesettingUpperCheckbox", "typesettingShapeCheckbox"],
    engine: ["ocrDeviceSelect", "ocrDetModelSelect", "ocrThreadsInput", "ocrMkldnnCheckbox"],
    ignore: ["ignorePatternsInput"],
};

function sectionStatus(section, text) {
    const el = document.getElementById(SECTION_STATUS[section]);
    if (el) el.textContent = text;
}

function markDirty(section) {
    if (!dirtySections.has(section)) sectionStatus(section, _("Unsaved changes - saved when you leave the field."));
    dirtySections.add(section);
    updateUnsavedUi();
}

function markClean(section, message) {
    dirtySections.delete(section);
    failedSections.delete(section);
    if (message !== undefined) sectionStatus(section, message);
    updateUnsavedUi();
}

/** catch-block of a save: no answer at all (fetch threw a TypeError) = backend offline, retried; else the server's reason */
function saveFailed(section, e) {
    const offline = e instanceof TypeError;
    sectionStatus(section, offline
        ? _("Not saved: no answer from the backend (is it running?) - saved by itself as soon as it answers.")
        : _("Not saved: {error}", { error: e.message }));
    failedSections.set(section, offline ? "offline" : "invalid");
    if (offline) startRetrying();
    updateUnsavedUi();
    return false;
}

/**
 * Save one section (autosave, its Save button, the retry, leaving the page). One save per section at a time: a request
 * made while one is running runs once more after it, with the fields as they are then.
 */
function runSave(section, opts = {}) {
    if (!settingsLoaded) return Promise.resolve(false);
    const running = savesInFlight[section];
    if (running) {
        running.again = true;
        return running.done;
    }
    const me = { again: false };
    savesInFlight[section] = me;
    me.done = (async () => {
        let ok = false;
        try {
            do {
                me.again = false;
                failedSections.delete(section);
                ok = await SAVERS[section](opts);
                if (!ok && !failedSections.has(section)) failedSections.set(section, "invalid");   // a value check said no
            } while (me.again);
        } finally {
            delete savesInFlight[section];
            updateUnsavedUi();
        }
        return ok;
    })();
    return me.done;
}

function scheduleSave(section) {
    clearTimeout(saveTimers[section]);
    saveTimers[section] = setTimeout(() => runSave(section, { auto: true }), 200);
}

/** every section with input that is not stored yet, saved now; true when nothing is left unsaved */
async function saveAllPending() {
    const sections = [...new Set([...dirtySections, ...failedSections.keys()])];
    sections.forEach((s) => clearTimeout(saveTimers[s]));
    const results = await Promise.all(sections.map((s) => runSave(s, { auto: true })));
    return results.every(Boolean) && !dirtySections.size;
}

function startRetrying() {
    if (retryTimer) return;
    retryTimer = setInterval(retryOffline, 5000);
}

async function retryOffline() {
    const waiting = [...failedSections].filter(([, why]) => why === "offline").map(([s]) => s);
    if (!waiting.length) {
        clearInterval(retryTimer);
        retryTimer = null;
        return;
    }
    await Promise.all(waiting.map((s) => runSave(s, { auto: true })));
}

function wireField(section, el) {
    if (!el) return;
    el.addEventListener("input", () => markDirty(section));
    el.addEventListener("change", () => { markDirty(section); scheduleSave(section); });   // blur / tick / select
}

/** the card of a section (the one holding its status line) and that card's name in the section list */
function sectionCard(section) {
    return document.getElementById(SECTION_STATUS[section])?.closest(".card") || null;
}

function sectionName(section) {
    const card = sectionCard(section);
    const link = card && document.querySelector(`#settingsToc a[href="#${card.id}"]`);
    return link?.textContent || card?.querySelector("h2")?.textContent.trim() || section;
}

function unsavedInPageOrder() {
    const all = [...new Set([...failedSections.keys(), ...dirtySections])];
    const pos = (s) => [...document.querySelectorAll(".settings-cards > .card")].indexOf(sectionCard(s));
    return all.sort((a, b) => pos(a) - pos(b));
}

/** scroll to a section that is not saved (default: the first one) and make its card blink once */
function showUnsaved(section = unsavedInPageOrder()[0]) {
    const card = section && sectionCard(section);
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "start" });
    card.classList.remove("unsaved-flash");
    void card.offsetWidth;                                   // restart the animation
    card.classList.add("unsaved-flash");
}

const WHY_TEXT = {
    offline: _("no answer from the backend - retrying"),
    invalid: _("a value needs fixing - see the card"),
};

/** the bar at the bottom of the page + the markers in the section list */
function updateUnsavedUi() {
    document.querySelectorAll("#settingsToc a").forEach((a) => a.classList.remove("toc-dirty", "toc-failed"));
    for (const s of dirtySections) {
        const card = sectionCard(s);
        if (card) document.querySelector(`#settingsToc a[href="#${card.id}"]`)?.classList.add("toc-dirty");
    }
    for (const s of failedSections.keys()) {
        const card = sectionCard(s);
        if (card) document.querySelector(`#settingsToc a[href="#${card.id}"]`)?.classList.add("toc-failed");
    }

    let bar = document.getElementById("unsavedBar");
    if (!failedSections.size) {
        bar?.remove();
        return;
    }
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "unsavedBar";
        bar.className = "unsaved-bar";
        bar.setAttribute("role", "status");
        bar.addEventListener("click", async (e) => {
            const go = e.target.closest("[data-section]");
            if (go) showUnsaved(go.dataset.section);
            else if (e.target.closest("[data-save-now]")) await saveAllPending();
        });
        document.querySelector(".main-content")?.appendChild(bar);
    }
    const items = unsavedInPageOrder().filter((s) => failedSections.has(s)).map((s) =>
        `<button type="button" class="link-btn" data-section="${s}" title="${_h("Go to this section")}">${escapeHtml(sectionName(s))}</button>`
        + ` <span class="text-muted">(${escapeHtml(WHY_TEXT[failedSections.get(s)])})</span>`);
    bar.innerHTML = `<strong>${_h("Not saved:")}</strong> <span class="unsaved-list">${items.join(" &middot; ")}</span>
        <button type="button" data-save-now title="${_h("Try to save every section listed here now")}">${_h("Save now")}</button>`;
}

function wireAutosave() {
    for (const [section, ids] of Object.entries(SECTION_FIELDS)) {
        ids.forEach((id) => wireField(section, document.getElementById(id)));
    }
    window.addEventListener("focus", () => { if (retryTimer) retryOffline(); });

    // a link of the app (sidebar, logo, project): save first; only when that fails ask - in the app's own dialog
    document.addEventListener("click", async (e) => {
        if (!dirtySections.size && !failedSections.size) return;
        const a = e.target.closest("a[href]");
        if (!a || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || a.target === "_blank") return;
        const url = new URL(a.href, location.href);
        if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) return;
        e.preventDefault();
        if (await saveAllPending()) {
            leavingOnPurpose = true;
            location.href = url.href;
            return;
        }
        const rows = unsavedInPageOrder().map((s) =>
            `<li><b>${escapeHtml(sectionName(s))}</b> - ${failedSections.get(s) === "offline"
                ? _h("no answer from the backend (is it running?)") : _h("a value needs fixing")}</li>`);
        const { choice } = await choose({
            title: _("Some settings are not saved"),
            html: `<ul>${rows.join("")}</ul><p>${_h("Leaving now loses these changes.")}</p>`,
            buttons: [{ id: "leave", label: _("Leave without saving"), danger: true, left: true },
                      { id: "show", label: _("Show me"), primary: true }],
        });
        if (choice === "leave") {
            leavingOnPurpose = true;
            location.href = url.href;
        } else {
            showUnsaved();
        }
    }, true);

    // F5 / closing the tab / another address: only the browser's own question is possible. If the answer is "stay",
    // the page lives on and the timer runs - then show where the unsaved input is.
    window.addEventListener("beforeunload", (event) => {
        if (leavingOnPurpose || (!dirtySections.size && !failedSections.size)) return;
        event.preventDefault();
        event.returnValue = "";
        setTimeout(() => showUnsaved(), 400);
    });
}

/**
 * The settings could not be loaded (backend not running): lock the cards that are saved to the backend - their fields
 * hold placeholders, not your settings - and reload the page as soon as the backend answers. Appearance and keyboard
 * shortcuts live in the browser and stay usable.
 */
function settingsNotLoaded(message) {
    Object.keys(SECTION_STATUS).forEach((s) => {
        const card = sectionCard(s);
        if (card) { card.inert = true; card.classList.add("not-loaded"); }
    });
    if (!document.getElementById("settingsOffline")) {
        const note = document.createElement("div");
        note.id = "settingsOffline";
        note.className = "settings-offline";
        note.innerHTML = `<strong>${_h("Settings could not be loaded")}</strong> - ${escapeHtml(message)}. ${backendDownHint()}
            ${_h("The cards that are saved there are locked until it answers (nothing typed into them could be saved); this page reloads by itself then. Appearance and keyboard shortcuts work without it.")}`;
        document.querySelector(".settings-cards .page-header")?.after(note);
    }
    const poll = setInterval(async () => {
        try {
            await api.settings.get();
            clearInterval(poll);
            location.reload();
        } catch { /* still no answer */ }
    }, 4000);
}

function savedNow() {
    return _("Saved \u2713 {time}", { time: new Date().toLocaleTimeString(locale()) });
}

/* ------------------------------ appearance ------------------------------ */

/**
 * Appearance card: color scheme (System / Light / Dark), the palette of the light look, the palette of the dark look
 * and the surface tint - browser-local preferences of js/theme.js (not part of settings.json) that apply instantly.
 * The previews are drawn with the real tokens: an element with data-theme / data-palette gets that scheme's colors
 * (css/tokens.css), so a light preview can sit inside a dark page without any color being repeated here.
 */
function initAppearance() {
    const theme = window.oktTheme;
    const schemeGrid = document.getElementById("schemeGrid");
    const grids = { light: document.getElementById("paletteGridLight"), dark: document.getElementById("paletteGridDark") };
    const tintSwitch = document.getElementById("tintSwitch");
    if (!theme || !schemeGrid || !grids.light || !grids.dark || !tintSwitch) return;

    const paletteAttr = (id) => (id === "default" ? "" : ` data-palette="${id}"`);
    const mock = (scheme, palette) => `
        <span class="mock" data-theme="${scheme}"${paletteAttr(palette)}>
            <span class="mock-side"><i></i><i></i><i></i></span>
            <span class="mock-main">
                <i class="mock-pill"></i><i class="mock-line"></i><i class="mock-line short"></i>
                <span class="mock-input"><i class="mock-dot"></i></span>
            </span>
            <span class="mock-card"><i></i><i></i><i></i></span>
        </span>`;

    const SCHEMES = [
        { id: "system", label: _("System"), hint: _("Follows the light / dark setting of your OS") },
        { id: "light", label: _("Light"), hint: _("Always light") },
        { id: "dark", label: _("Dark"), hint: _("Always dark") },
    ];

    const TINTS = [
        { id: "off", label: _("Off"), hint: _("Neutral grey surfaces; only the accent color changes") },
        { id: "subtle", label: _("Subtle"), hint: _("A hint of the theme color in backgrounds and panels (default)") },
        { id: "strong", label: _("Strong"), hint: _("Backgrounds and panels clearly in the theme color") },
    ];
    // palette names and hints come from js/theme.js (marked N_ there)
    const paletteTitle = (p, look) => escapeHtml(look === "light"
        ? _("{name} (light theme): {hint}", { name: tr(p.label), hint: tr(p.hint) })
        : _("{name} (dark theme): {hint}", { name: tr(p.label), hint: tr(p.hint) }));

    function render() {
        const scheme = theme.get();
        const light = theme.getPalette("light");
        const dark = theme.getPalette("dark");
        const tint = theme.getTint();

        schemeGrid.innerHTML = SCHEMES.map((s) => `
            <button type="button" class="scheme-card${s.id === scheme ? " selected" : ""}" role="radio"
                    aria-checked="${s.id === scheme}" data-scheme="${s.id}" title="${escapeHtml(s.hint)}">
                <span class="scheme-preview${s.id === "system" ? " split" : ""}">
                    ${s.id === "system" ? mock("light", light) + mock("dark", dark) : mock(s.id, s.id === "light" ? light : dark)}
                </span>
                <span class="scheme-label">${escapeHtml(s.label)}</span>
            </button>`).join("");

        for (const [look, grid] of Object.entries(grids)) {
            const chosen = look === "light" ? light : dark;
            grid.innerHTML = theme.palettes.map((p) => `
                <button type="button" class="palette-tile${p.id === chosen ? " selected" : ""}" role="radio"
                        aria-checked="${p.id === chosen}" data-palette-id="${p.id}" data-look="${look}"
                        title="${paletteTitle(p, look)}">
                    <span class="palette-swatch" data-theme="${look}"${paletteAttr(p.id)}></span>
                    <span class="palette-label">${escapeHtml(tr(p.label))}</span>
                </button>`).join("");
        }

        tintSwitch.innerHTML = TINTS.map((t) => `
            <button type="button" class="${t.id === tint ? "selected" : ""}" role="radio" aria-checked="${t.id === tint}"
                    data-tint="${t.id}" title="${escapeHtml(t.hint)}">${escapeHtml(t.label)}</button>`).join("");
    }

    schemeGrid.addEventListener("click", (e) => {
        const card = e.target.closest("[data-scheme]");
        if (card) theme.set(card.dataset.scheme);
    });
    Object.values(grids).forEach((grid) => grid.addEventListener("click", (e) => {
        const tile = e.target.closest("[data-palette-id]");
        if (tile) theme.setPalette(tile.dataset.paletteId, tile.dataset.look);
    }));
    tintSwitch.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-tint]");
        if (btn) theme.setTint(btn.dataset.tint);
    });
    theme.onChange(render);   // sidebar toggle, OS switch, another tab
    render();
}

/* ------------------------------ language ------------------------------ */

/**
 * Appearance > Language: which language file the pages load (js/i18n.js reads the choice from localStorage
 * "okt-lang" when a page opens - this one too, so a change shows after a reload), the built-in and the user's own
 * files with how many texts they have (GET /system/lang), a new file made from the list of texts, and
 * "Add N missing texts" for a file of the user's that is older than the app's list.
 */
const LANG_PREF_KEY = "okt-lang";              // = PREF_KEY of js/i18n.js
const LANG_CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

function langPref() {
    try { return localStorage.getItem(LANG_PREF_KEY) || "en"; } catch { return "en"; }
}

function initLanguage() {
    const select = document.getElementById("langSelect");
    const list = document.getElementById("langList");
    const status = document.getElementById("langStatus");
    if (!select || !list) return;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    let data = null;

    function setPref(code) {
        try {
            if (code === "en") localStorage.removeItem(LANG_PREF_KEY);
            else localStorage.setItem(LANG_PREF_KEY, code);
            localStorage.setItem("okt-lang-asked", "1");        // js/i18n.js: the first-start question is answered
        } catch { /* storage blocked: nothing to keep */ }
    }

    function fillSelect() {
        let current = langPref();
        const langs = (data && data.languages) || [];
        const options = [{ code: "en", label: "English" }]
            .concat(langs.filter((l) => !l.error || l.translated).map((l) => ({ code: l.code, label: `${l.language} (${l.code})` })));
        if (data && !options.some((o) => o.code === current)) {
            // the chosen file is gone (deleted by hand): back to English instead of a dead entry in the list
            setPref("en");
            status.textContent = _("{file} is not there any more - the app is in English again.", { file: `${current}.json` });
            current = "en";
        } else if (!options.some((o) => o.code === current)) {
            options.push({ code: current, label: current });     // the list could not be read: keep the choice as it is
        }
        select.innerHTML = options.map((o) =>
            `<option value="${esc(o.code)}"${o.code === current ? " selected" : ""}>${esc(o.label)}</option>`).join("");
    }

    function fillList() {
        if (!data) return;
        const total = data.total;
        list.innerHTML = [`<li><span class="lang-name">English</span><span class="lang-meta">${_h("the app's own language - all texts")}</span></li>`]
            .concat(data.languages.map((l) => {
                const parts = [];
                if (l.builtin) parts.push(_h("built in, {n} of {total} texts", { n: l.translated, total }));
                if (l.user_file) {
                    const own = l.user_translated ?? 0;
                    const file = `${esc(l.code)}.json`;
                    parts.push(l.builtin ? _h("your file {file} on top ({n} of its texts)", { file, n: own })
                        : _h("your file {file}, {n} of {total} texts", { file, n: own, total }));
                }
                // lines the file does not have at all (a newer app has more texts) - not the empty values to translate
                const missing = l.user_file && !l.error ? (l.user_missing ?? 0) : 0;
                return `<li><span class="lang-name">${esc(l.language)} (${esc(l.code)})</span>
                    <span class="lang-meta">${parts.join(" · ")}</span>
                    ${l.user_file ? `<button type="button" data-lang-show="${esc(l.user_file)}" title="${esc(l.user_file)}">${_h("Show file")}</button>` : ""}
                    ${missing > 0 ? `<button type="button" data-lang-fill="${esc(l.code)}" title="${_h("This version of the app has texts your file has no line for yet (an update added them). Adds them to the file with empty values to translate; the file is kept as .bak first and nothing already in it changes.")}">${_n(missing, "Add {n} new text to the file", "Add {n} new texts to the file")}</button>` : ""}
                    ${l.user_file ? `<button type="button" class="danger" data-lang-delete="${esc(l.code)}" data-lang-name="${esc(l.language)}" title="${_h("Move your file {file} to the Recycle Bin (Restore there puts it back).", { file: `${esc(l.code)}.json` })}">${_h("Delete file")}</button>` : ""}
                    ${l.error ? `<span class="lang-error">${esc(l.error)}</span>` : ""}</li>`;
            })).join("");
    }

    async function load() {
        try {
            data = await api.system.languages();
        } catch (e) {
            data = null;
            list.innerHTML = `<li><span class="lang-error">${_h("The language files could not be listed: {error}", { error: esc(e.message) })}</span></li>`;
        }
        fillSelect();
        fillList();
    }

    select.addEventListener("change", () => {
        setPref(select.value);
        status.textContent = _("Saved - pages opened from now on use it (this one after a reload, F5).");
    });

    list.addEventListener("click", async (e) => {
        const show = e.target.closest("[data-lang-show]");
        const fill = e.target.closest("[data-lang-fill]");
        const del = e.target.closest("[data-lang-delete]");
        try {
            if (show) await api.system.openPath(show.dataset.langShow);
            if (del) {
                const code = del.dataset.langDelete;
                if (!(await askOk(_("Delete your language file {file} ({name})? It goes to the Recycle Bin - Restore there puts it back.",
                                    { file: `${code}.json`, name: del.dataset.langName }), { ok: _("Delete file"), danger: true }))) return;
                await api.system.languageDelete(code);
                status.textContent = _("{file} moved to the Recycle Bin.", { file: `${code}.json` });
                await load();                                   // a language in use without a file: back to English
            }
            if (fill) {
                const res = await api.system.languageFill(fill.dataset.langFill);
                const file = `${fill.dataset.langFill}.json`;
                status.textContent = res.added
                    ? _n(res.added, "Added {n} empty text to {file} - translate it there.", "Added {n} empty texts to {file} - translate them there.", { file })
                    : _("Nothing was missing.");
                await load();
            }
        } catch (err) {
            notify(_("Couldn't do that: {error}", { error: err.message }));
        }
    });

    document.getElementById("langCreateBtn")?.addEventListener("click", async () => {
        const name = document.getElementById("langNameInput").value.trim();
        const code = document.getElementById("langCodeInput").value.trim();
        if (!name) { notify(_("Give the language's name, as its speakers write it (e.g. Čeština).")); return; }
        if (!LANG_CODE_RE.test(code)) { notify(_("A language code is 2-3 small letters, optionally with a region: cs, de, pt-BR, zh-Hant.")); return; }
        try {
            const res = await api.system.languageCreate(code, name, null);
            status.textContent = _n(res.texts, "Created {file} with {n} text.", "Created {file} with {n} texts.", { file: `${code}.json` });
            await load();
            await api.system.openPath(res.path).catch(() => {});
        } catch (err) {
            notify(_("Couldn't create the file: {error}", { error: err.message }));
        }
    });

    document.getElementById("langFolderBtn")?.addEventListener("click", async () => {
        try {
            await api.system.languageFolder();
        } catch (err) {
            notify(_("Couldn't open: {error}", { error: err.message }));
        }
    });

    fillSelect();
    load();
}

/* ------------------------------ keyboard shortcuts ------------------------------ */

/**
 * Keyboard shortcuts card: every action of js/shortcuts.js with its key. "Change" listens for the next key press
 * (Esc = cancel, Backspace = no key); the combo is checked by validateBinding (collisions where both actions could
 * fire, browser keys, the while-typing rule) before it is stored. Browser-local, applies to pages opened afterwards.
 */
function initShortcuts() {
    const list = document.getElementById("shortcutList");
    const status = document.getElementById("shortcutStatus");
    if (!list) return;
    let capturing = null;          // action id waiting for a key press

    function render(errorFor = null, error = "") {
        const bindings = currentBindings();
        const overrides = loadOverrides();
        list.innerHTML = ACTIONS.map((a) => {
            const combo = bindings[a.id];
            const custom = Object.prototype.hasOwnProperty.call(overrides, a.id);
            return `
            <div class="shortcut-row${capturing === a.id ? " capturing" : ""}">
                <span class="shortcut-label">${escapeHtml(tr(a.label))}</span>
                <span class="shortcut-scope text-muted">${escapeHtml(tr(SCOPES[a.scope]))}${a.whileTyping
                    ? `<br><span class="shortcut-typing" title="${_h("Works even while the cursor is in a text field (e.g. the translation box) - that is why it needs Ctrl or Alt")}">${_h("also works in text fields")}</span>` : ""}</span>
                <span class="shortcut-key">${capturing === a.id ? _h("Press keys... (Esc cancels, Backspace = no key)") : combo ? `<kbd>${escapeHtml(formatCombo(combo))}</kbd>` : `<span class="text-muted">${_h("no key")}</span>`}${custom ? ` <span class="badge" title="${_h("Changed from the default")}">${_h("custom")}</span>` : ""}</span>
                <span class="shortcut-actions">
                    <button type="button" data-change="${a.id}">${capturing === a.id ? _h("Cancel") : _h("Change")}</button>
                    <button type="button" data-default="${a.id}" ${custom ? "" : "disabled"} title="${_h("Back to {key}", { key: escapeHtml(formatCombo(a.keys)) })}">${_h("Default")}</button>
                </span>
                ${errorFor === a.id ? `<span class="shortcut-error">${escapeHtml(error)}</span>` : ""}
            </div>`;
        }).join("");
    }

    function store(id, combo) {
        const overrides = loadOverrides();
        const action = ACTIONS.find((a) => a.id === id);
        if (normalizeCombo(combo) === normalizeCombo(action.keys)) delete overrides[id];
        else overrides[id] = combo;
        saveOverrides(overrides);
    }

    window.addEventListener("keydown", (e) => {
        if (!capturing) return;
        e.preventDefault();
        e.stopPropagation();
        const id = capturing;
        if (e.key === "Escape") { capturing = null; render(); return; }
        const combo = e.key === "Backspace" ? "" : comboFromEvent(e);
        if (combo === null) return;                                  // a modifier alone: wait for the key
        const check = validateBinding(id, combo);
        if (!check.ok) { render(id, check.error); return; }
        capturing = null;
        store(id, combo);
        render();
        status.textContent = `${savedNow()} - ${_("applies to pages opened from now on")}`;
    }, true);

    list.addEventListener("click", (e) => {
        const change = e.target.closest("[data-change]");
        const def = e.target.closest("[data-default]");
        if (change) {
            capturing = capturing === change.dataset.change ? null : change.dataset.change;
            render();
        } else if (def) {
            const id = def.dataset.default;
            const action = ACTIONS.find((a) => a.id === id);
            const check = validateBinding(id, action.keys, { ...currentBindings(), [id]: "" });
            if (!check.ok) { render(id, _("{error} - change that one first", { error: check.error })); return; }
            store(id, action.keys);
            render();
        }
    });
    document.getElementById("resetShortcutsBtn").addEventListener("click", async () => {
        if (!(await askOk(_("Put every keyboard shortcut back to its default?"), { ok: _("Reset all") }))) return;
        saveOverrides({});
        capturing = null;
        render();
        status.textContent = _("All shortcuts are back to their defaults");
    });

    // Export / Import: the shortcuts live in this browser (localStorage), so Backup cannot carry them
    document.getElementById("exportShortcutsBtn")?.addEventListener("click", () => {
        const data = { app: "OpenKeyTranslate", kind: "shortcuts", version: 1, exported_at: new Date().toISOString(),
                       shortcuts: loadOverrides() };
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        const a = Object.assign(document.createElement("a"), { href: url, download: "okt-shortcuts.json" });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const n = Object.keys(data.shortcuts).length;
        status.textContent = n
            ? _n(n, "Exported {n} changed shortcut - the others are defaults", "Exported {n} changed shortcuts - the others are defaults")
            : _("Exported - all shortcuts are defaults");
    });
    const fileInput = document.getElementById("importShortcutsFile");
    document.getElementById("importShortcutsBtn")?.addEventListener("click", () => fileInput?.click());
    fileInput?.addEventListener("change", async () => {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            const incoming = data && typeof data.shortcuts === "object" ? data.shortcuts : null;
            if (!incoming || data.kind !== "shortcuts") throw new Error(_("not a shortcuts file from Export"));
            // every key is checked against the whole imported set: a collision or a browser key falls back to the default
            const candidate = {};
            for (const [id, combo] of Object.entries(incoming)) {
                if (ACTIONS.some((a) => a.id === id) && typeof combo === "string") candidate[id] = combo;
            }
            const merged = currentBindings(candidate);
            const accepted = {};
            const rejected = [];
            for (const [id, combo] of Object.entries(candidate)) {
                const check = validateBinding(id, combo, { ...merged, [id]: "" });
                if (check.ok) accepted[id] = combo;
                else rejected.push(`${tr(ACTIONS.find((a) => a.id === id).label)}: ${check.error}`);
            }
            const count = Object.keys(accepted).length;
            if (!(await askOk(_n(count, "Replace your shortcuts with the {n} from \"{file}\"?", "Replace your shortcuts with the {n} from \"{file}\"?", { file: file.name })
                + (rejected.length ? `\n\n${_("Kept at default ({n}):", { n: rejected.length })}\n${rejected.join("\n")}` : ""), { ok: _("Replace") }))) return;
            saveOverrides(accepted);
            capturing = null;
            render();
            status.textContent = _n(count, "Imported {n} shortcut", "Imported {n} shortcuts")
                + (rejected.length ? _("; kept at default: {n}", { n: rejected.length }) : "");
        } catch (e) {
            status.textContent = _("Not imported: {error}", { error: e.message });
        }
    });
    render();
}

/* ------------------------------ section list (right side) ------------------------------ */

/**
 * The sticky list of settings sections on the right (css/settings.css): one link per card, from the card's heading,
 * so a new card shows up by itself. A click scrolls the card into view; while scrolling, the card at the top of the
 * view is highlighted. The scrolling element is <main class="main-content">, not the window.
 */
function initSettingsToc() {
    const toc = document.getElementById("settingsToc");
    const scroller = document.querySelector(".main-content");
    const cards = [...document.querySelectorAll(".settings-cards > .card")].filter((c) => c.querySelector("h2"));
    if (!toc || !scroller || !cards.length) return;

    const slug = (text) => text.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    toc.innerHTML = `<div class="settings-toc-title">${_h("On this page")}</div>`;
    // heading text without its "?" help button (.help-q) - the button's own text must not end up in the list
    const headingText = (h2) => {
        const copy = h2.cloneNode(true);
        copy.querySelectorAll(".help-q").forEach((b) => b.remove());
        return copy.textContent.trim();
    };
    const links = cards.map((card) => {
        const title = headingText(card.querySelector("h2"));
        card.id = card.id || `section-${slug(title)}`;
        const a = document.createElement("a");
        a.href = `#${card.id}`;
        // short label: <h2 data-toc="..."> or the heading without "(...)": "Text on the page (preview and export)"
        a.textContent = card.querySelector("h2").dataset.toc || title.replace(/\s*\(.*\)$/, "");
        a.title = title;
        a.addEventListener("click", (e) => {
            e.preventDefault();
            card.scrollIntoView({ behavior: "smooth", block: "start" });
            history.replaceState(null, "", a.href);
            setActive(a);
        });
        toc.appendChild(a);
        return a;
    });

    function setActive(link) {
        links.forEach((a) => a.classList.toggle("active", a === link));
    }

    let ticking = false;
    function update() {
        ticking = false;
        const top = scroller.getBoundingClientRect().top + 80;
        let current = 0;
        cards.forEach((card, i) => { if (card.getBoundingClientRect().top <= top) current = i; });
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) current = cards.length - 1;   // bottom reached
        setActive(links[current]);
    }
    scroller.addEventListener("scroll", () => {
        if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });

    // #section = go there when Settings is OPENED that way (a link); on F5 / Back nav.js puts back where you were
    const navType = performance.getEntriesByType?.("navigation")?.[0]?.type;
    const fromHash = cards.findIndex((c) => `#${c.id}` === location.hash);
    if (fromHash > 0 && !["reload", "back_forward"].includes(navType)) cards[fromHash].scrollIntoView({ block: "start" });
    update();
}
 
async function loadSettings() {
    try {
        appSettings = await api.settings.get();
        document.getElementById("currentWorkspacePath").textContent = appSettings.app_root_dir;
        document.getElementById("memoryMinWordsInput").value = appSettings.memory_min_words ?? 3;
        document.getElementById("memorySimilarityInput").value = appSettings.memory_similarity_threshold ?? 0.67;
        document.getElementById("memoryTopKInput").value = appSettings.memory_top_k ?? 3;
        document.getElementById("memoryShortPhraseInput").value = appSettings.memory_short_phrase_max_words ?? 2;
        document.getElementById("memoryLexicalInput").value = appSettings.memory_lexical_min ?? 25;
        document.getElementById("memoryAbRateInput").value = appSettings.memory_ab_sample_rate ?? 1.0;
        document.getElementById("memoryStoreApprovedCheckbox").checked = appSettings.memory_store_approved === true;
        document.getElementById("memoryOnCheckbox").checked = appSettings.memory_on !== false;
        updateMemoryOnDependents();
        document.getElementById("memoryAbCheckbox").checked = appSettings.memory_ab_test_logging === true;
        updateAbDependents();
        document.getElementById("glossaryPosteditCheckbox").checked = appSettings.glossary_postedit !== false;
        document.getElementById("glossarySuggestCheckbox").checked = appSettings.glossary_suggest_on_save !== false;
        document.getElementById("matchCaseCheckbox").checked = appSettings.translation_match_case !== false;
        document.getElementById("ignorePatternsInput").value = (appSettings.ocr_ignore_patterns || []).join("\n");
        document.getElementById("appVersionLabel").textContent = appSettings.app_version || _("unknown");
        document.getElementById("settingsPathLabel").textContent = appSettings.settings_path || _("unknown");
        renderIgnoreTools();
        fillTranslationForm();
        document.getElementById("ocrTextfixCheckbox").checked = appSettings.ocr_textfix !== false;
        document.getElementById("ocrSkipNumericCheckbox").checked = appSettings.ocr_skip_numeric !== false;
        document.getElementById("ocrSkipSymbolsCheckbox").checked = appSettings.ocr_skip_symbols !== false;
        document.getElementById("inpaintInteriorCheckbox").checked = appSettings.inpaint_use_interior !== false;
        document.getElementById("ocrRefineCheckbox").checked = appSettings.ocr_refine !== false;
        document.getElementById("ocrScanCheckbox").checked = appSettings.ocr_scan_missed_bubbles === true;
        document.getElementById("ocrDetectRotationCheckbox").checked = appSettings.ocr_detect_page_rotation === true;
        await initFonts(appSettings.typesetting_font || "");
        document.getElementById("typesettingUpperCheckbox").checked = appSettings.typesetting_uppercase !== false;
        document.getElementById("typesettingShapeCheckbox").checked = appSettings.typesetting_shape_fit !== false;
        document.getElementById("ocrDeviceSelect").value = appSettings.ocr_device || "auto";
        document.getElementById("ocrDetModelSelect").value = appSettings.ocr_det_model || "auto";
        document.getElementById("ocrThreadsInput").value = appSettings.ocr_cpu_threads || 0;
        document.getElementById("ocrMkldnnCheckbox").checked = appSettings.ocr_mkldnn === true;
        loadOcrRuntime();
        document.getElementById("inpaintModeSelect").value = appSettings.inpaint_mode || "glyph";
        document.getElementById("bubbleOrderSelect").value = appSettings.bubble_order || "ttb";
        settingsLoaded = true;
        Object.keys(SECTION_STATUS).forEach((section) => markClean(section));
    } catch (e) {
        document.getElementById("currentWorkspacePath").textContent = _("Error: {error}", { error: e.message });
        settingsLoaded = false;
        settingsNotLoaded(e instanceof TypeError ? _("no answer from the backend") : e.message);
    }
}
 
document.getElementById("copyWorkspaceBtn").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(appSettings.app_root_dir || "");
        flashStatus(_("Path copied."));
    } catch {
        flashStatus(_("Couldn't copy - copy it manually."));
    }
});
 
/* ------------------------------ explanations, A/B switch, About ------------------------------ */

/* "?" buttons next to settings open the matching Help topic (js/help.js); inside a <label> the click must not tick the box */
document.querySelectorAll(".help-q[data-help]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.oktHelp?.open(btn.dataset.help);
}));
/* links inside translated texts ("step by step" in the Quick start): delegated - the language file may rebuild the text */
document.addEventListener("click", (e) => {
    const link = e.target.closest?.("a[data-help]");
    if (!link) return;
    e.preventDefault();
    window.oktHelp?.open(link.dataset.help);
});

/**
 * A/B experiment switch: what only matters while it is on (sample rate, the note at the keys) is greyed out / hidden
 * when it is off - the values stay in the fields and in settings.json, so switching it on again brings back the
 * user's own values, not the defaults.
 */
function updateAbDependents() {
    const on = document.getElementById("memoryAbCheckbox").checked;
    document.querySelectorAll(".ab-dependent").forEach((row) => {
        row.classList.toggle("is-off", !on);
        row.querySelectorAll("input, select").forEach((input) => { input.disabled = !on; });
    });
    document.getElementById("keyAbNote")?.classList.toggle("is-off", !on);
}
document.getElementById("memoryAbCheckbox").addEventListener("change", updateAbDependents);

/* Settings file: the path only on request (it is next to the API keys - nothing secret in the path, but no need to show it) */
document.getElementById("showSettingsPathBtn")?.addEventListener("click", (e) => {
    const label = document.getElementById("settingsPathLabel");
    const shown = label.classList.toggle("hidden") === false;
    e.target.textContent = shown ? _("Hide path") : _("Show path");
});
document.getElementById("openSettingsFolderBtn")?.addEventListener("click", async () => {
    try {
        await api.system.openPath(appSettings.settings_path);
    } catch (e) {
        notify(_("Couldn't open: {error}", { error: e.message }));
    }
});

/* After editing a bubble's ORIGINAL text in the editor: ask / translate again / keep (same key as js/editor.js) */
const SOURCE_CHANGE_KEY = "okt-source-change";
const sourceChangeSelect = document.getElementById("sourceChangeSelect");
if (sourceChangeSelect) {
    try { sourceChangeSelect.value = localStorage.getItem(SOURCE_CHANGE_KEY) || "ask"; } catch { /* private mode */ }
    if (!sourceChangeSelect.value) sourceChangeSelect.value = "ask";
    sourceChangeSelect.addEventListener("change", () => {
        try { localStorage.setItem(SOURCE_CHANGE_KEY, sourceChangeSelect.value); } catch { /* private mode */ }
    });
}

/* Settings > About: an OpenKeyTranslate shortcut on the Windows desktop (POST /system/desktop-shortcut) */
document.getElementById("desktopShortcutBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
        await api.system.desktopShortcut();
        notify(_("The shortcut \"OpenKeyTranslate\" is on your desktop now."));
    } catch (err) {
        notify(_("Couldn't create the shortcut: {error}", { error: err.message }));
    } finally {
        btn.disabled = false;
    }
});

/* "Translate page" in the editor: ask what to translate, or the remembered answer (same key as js/editor.js) */
const RETRANSLATE_SCOPE_KEY = "okt-retranslate-scope";
const retranslateScopeSelect = document.getElementById("retranslateScopeSelect");
if (retranslateScopeSelect) {
    try { retranslateScopeSelect.value = localStorage.getItem(RETRANSLATE_SCOPE_KEY) || "ask"; } catch { /* private mode */ }
    if (!retranslateScopeSelect.value) retranslateScopeSelect.value = "ask";
    retranslateScopeSelect.addEventListener("change", () => {
        try { localStorage.setItem(RETRANSLATE_SCOPE_KEY, retranslateScopeSelect.value); } catch { /* private mode */ }
    });
}

/* Editor: OCR + cleaning of the next page in the background (js/editor.js prefetchNextPage, same key; on unless "0") */
const PREFETCH_KEY = "okt-prefetch-next";
const prefetchCheckbox = document.getElementById("prefetchSettingCheckbox");
if (prefetchCheckbox) {
    try { prefetchCheckbox.checked = localStorage.getItem(PREFETCH_KEY) !== "0"; } catch { prefetchCheckbox.checked = true; }
    prefetchCheckbox.addEventListener("change", () => {
        try { localStorage.setItem(PREFETCH_KEY, prefetchCheckbox.checked ? "1" : "0"); } catch { /* private mode */ }
    });
}

/* Appearance: order of the projects in the sidebar (js/nav.js, same key) - drawn again at once to show it */
const sidebarOrderSelect = document.getElementById("sidebarOrderSelect");
if (sidebarOrderSelect) {
    sidebarOrderSelect.value = sidebarOrder();
    sidebarOrderSelect.addEventListener("change", () => {
        try { localStorage.setItem(SIDEBAR_ORDER_KEY, sidebarOrderSelect.value); } catch { /* private mode */ }
        renderSidebar(null);
    });
}

/*
 * What's new: CHANGELOG.md of the program folder in a dialog (a few markdown rules are enough for that file).
 * One fold per version ("## [0.4.0] - date"): only the newest is open - all of them open at once was a wall of text.
 */
function renderChangelog(md, installed) {
    const sections = [];
    let intro = [];
    for (const line of md.split(/\r?\n/)) {
        const head = line.match(/^## (.*)$/);
        if (head) sections.push({ title: head[1], lines: [] });
        else if (sections.length) sections.at(-1).lines.push(line);
        else if (!/^# /.test(line)) intro.push(line);
    }
    const label = (title) => {
        const m = title.match(/^\[([^\]]+)\](.*)$/);
        if (!m) return escapeHtml(title);
        const [, version, rest] = m;
        if (/unreleased/i.test(version)) {
            return `${_h("Not released yet")} <span class="text-muted">- ${_h("changes after {version}", { version: escapeHtml(installed || _("the last version")) })}</span>`;
        }
        return `${_h("Version {version}", { version: escapeHtml(version) })}<span class="text-muted">${escapeHtml(rest)}</span>`
            + (version === installed ? ` <span class="changelog-you">${_h("your version")}</span>` : "");
    };
    intro = intro.join("\n").trim();
    return (intro ? `<div class="text-muted">${renderChangelogBody(intro)}</div>` : "")
        + sections.map((s, i) => `<details class="changelog-version" ${i === 0 ? "open" : ""}>
            <summary>${label(s.title)}</summary>${renderChangelogBody(s.lines.join("\n"))}</details>`).join("");
}

function renderChangelogBody(md) {
    const inline = (s) => escapeHtml(s)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
    const out = [];
    let list = false;
    let item = null;
    const flush = () => {
        if (item !== null) { out.push(`<li>${inline(item)}</li>`); item = null; }
    };
    for (const line of md.split(/\r?\n/)) {
        const bullet = line.match(/^- (.*)$/);
        if (bullet) {
            flush();
            if (!list) { out.push("<ul>"); list = true; }
            item = bullet[1];
            continue;
        }
        if (item !== null && /^\s+\S/.test(line)) { item += ` ${line.trim()}`; continue; }   // wrapped bullet text
        flush();
        if (list) { out.push("</ul>"); list = false; }
        const h = line.match(/^(#{1,3}) (.*)$/);
        if (h) out.push(h[1].length === 1 ? "" : `<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`);
        else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    flush();
    if (list) out.push("</ul>");
    return out.join("");
}

document.getElementById("changelogBtn")?.addEventListener("click", async () => {
    let data;
    try {
        data = await api.system.changelog();
    } catch (e) {
        notify(_("Couldn't load the changelog: {error}", { error: e.message }));
        return;
    }
    // the changelog itself is written in English (CHANGELOG.md of the program) - only the frame is translated
    await choose({
        title: _("What's new - you have version {version}", { version: data.version }),
        html: `<div class="changelog-body">${renderChangelog(data.text, data.version)}</div>`,
        buttons: [{ id: "close", label: _("Close"), primary: true }],
        width: "min(820px, 94vw)",
    });
});

/* OCR: ignored text - ready patterns (a click adds the line) and a tester that runs the lines on a sample text */
const IGNORE_PRESETS = [
    { label: _("Site addresses (.com, .net ...)"), pattern: "\\b[\\w-]+\\.(?:com|net|org|gg|io)\\b",     // = the default line
      example: "READ AT MANGASITE.COM" },
    { label: _("Links with www / http"), pattern: "(?:https?://|www\\.)\\S+", example: "www.example.org/manga" },
    // "READ ... ON / AT <site>" notices of scanlation groups - also when the OCR reads the dot as a comma
    // (EN-THUNDERSCANS,COM: the address pattern above needs the dot)
    { label: _("\"Read it on our site\" notices"), pattern: "\\bread\\b.{0,50}\\b(?:on|at)\\b\\W*(?:our\\s+(?:web)?site|[\\w-]+\\s?[.,]\\s?(?:com|net|org|gg|io)\\b)",
      example: "YOU CAN READ THE CHAPTER ON: EN-SITESCANS,COM" },
    { label: "Discord / Patreon / Ko-fi", pattern: "\\b(?:discord|patreon|ko-fi|kofi)\\b", example: "JOIN OUR DISCORD" },
    { label: _("Scanlation credits"), pattern: "\\b(?:scan(?:lat(?:ion|ed))?|translat(?:ed|ion|or)|clean(?:ed|er)|typeset(?:ter)?|proofread(?:er)?|raws?)\\s*(?:by|:)",
      example: "TRANSLATED BY: TEAM X" },
    { label: _("Only numbers (page numbers)"), pattern: "^\\W*\\d+\\W*$", example: "- 12 -" },
];

function ignoreLines() {
    return document.getElementById("ignorePatternsInput").value.split("\n").map((l) => l.trim()).filter(Boolean);
}

function renderIgnoreTools() {
    const box = document.getElementById("ignorePresets");
    if (!box) return;
    const lines = ignoreLines();
    // a ready pattern is a switch: + adds its line, a second click (✓) takes the line out again
    box.innerHTML = `<span class="text-muted" style="font-size:12px; align-self:center;">${_h("Ready patterns:")}</span>` + IGNORE_PRESETS.map((p, i) => {
        const on = lines.includes(p.pattern);
        const title = (on ? _("In the list - click to take it out again: {pattern} - e.g. drops \"{example}\"", p)
            : _("Click to add: {pattern} - e.g. drops \"{example}\"", p));
        return `<button type="button" data-preset="${i}" class="${on ? "is-on" : ""}" aria-pressed="${on}"
            title="${escapeHtml(title)}">${on ? "✓ " : "+ "}${escapeHtml(p.label)}</button>`;
    }).join("");
    testIgnore();
}

/** The tester runs the lines with the browser's regular expressions - the same for ordinary patterns as Python's re. */
function testIgnore() {
    const input = document.getElementById("ignoreTestInput");
    const out = document.getElementById("ignoreTestResult");
    if (!input || !out) return;
    const text = input.value.trim();
    const bad = [];
    const hit = ignoreLines().find((line) => {
        try {
            return text && new RegExp(line, "i").test(text);
        } catch {
            bad.push(line);
            return false;
        }
    });
    out.className = text ? (hit ? "hit" : "miss") : "text-muted";
    // the result in words: a bubble with this text would be dropped (and by which line) or translated as usual
    out.textContent = !text ? (bad.length ? _("Line not understood: {line}", { line: bad[0] }) : "")
        : hit ? _("A bubble with this text would be dropped (not translated) - because of the line {line}", { line: hit })
            : _("A bubble with this text would be translated - no line catches it");
    if (text && bad.length) out.textContent += ` ${_("(not understood: {line})", { line: bad[0] })}`;
}

document.getElementById("ignorePresets")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-preset]");
    if (!btn) return;
    const preset = IGNORE_PRESETS[Number(btn.dataset.preset)];
    const area = document.getElementById("ignorePatternsInput");
    const lines = ignoreLines();
    if (lines.includes(preset.pattern)) {
        area.value = lines.filter((l) => l !== preset.pattern).join("\n");     // second click: out again
    } else {
        area.value = [...lines, preset.pattern].join("\n");
    }
    document.getElementById("ignoreTestInput").value = preset.example;      // the tester shows the effect either way
    renderIgnoreTools();
    area.dispatchEvent(new Event("change"));        // autosave, as if the line had been typed
});
document.getElementById("ignoreTestInput")?.addEventListener("input", testIgnore);
document.getElementById("ignorePatternsInput")?.addEventListener("input", renderIgnoreTools);

document.getElementById("changeWorkspaceBtn").addEventListener("click", async () => {
    const data = await api.projects.selectFolder();
    if (!data.path) return;
 
    // three answers - with confirm() "Cancel" meant "switch, but do not move", not "cancel"
    const { choice } = await choose({
        title: _("Move your data to the new folder?"),
        html: `<p>${_h("New workspace folder: {path}", { path: `<code>${escapeHtml(data.path)}</code>` })}</p>
            <p>${_h("{move}: projects and the database go there with you. {switch}: the app starts with whatever is in that folder (empty for a new one); your current data stays where it is.",
                { move: `<b>${_h("Move the data")}</b>`, switch: `<b>${_h("Only switch")}</b>` })}</p>`,
        buttons: [{ id: "switch", label: _("Only switch") }, { id: "move", label: _("Move the data"), primary: true }],
    });
    if (!choice) return;
    const payload = { ...appSettings, app_root_dir: data.path, migrate_data: choice === "move" };
 
    try {
        const result = await api.settings.update(payload);
        flashStatus(workspaceResult(result));
        loadSettings();
    } catch (e) {
        flashStatus(_("Failed: {error}", { error: e.message }));
    }
});

document.getElementById("resetWorkspaceBtn").addEventListener("click", async () => {
    if (!(await askOk(_("Reset to the default AppData location? All project data will be moved there."), { ok: _("Move to the default") }))) return;

    try {
        const result = await api.settings.resetToDefault();
        flashStatus(workspaceResult(result));
        loadSettings();
    } catch (e) {
        flashStatus(_("Failed: {error}", { error: e.message }));
    }
});
 
/** What changing the data folder did (routers/settings.py update_settings: code). */
function workspaceResult(r) {
    switch (r.code) {
        case "too_large":
            return _("Nothing was changed: the data takes {size} MB, too much to move from here. To move it by hand: choose the new folder with Only switch, close the program, copy everything from {path} there, start the program.", { size: r.size_mb, path: r.path });
        case "moved":
            return _("The data was moved. Restart the program - it then works with the new folder.");
        case "copied":
            return _("The data was copied. Restart the program - it then works with the new folder; what is left in the old one can be deleted by hand after that: {path}", { path: r.path });
        case "saved":
            return _("Saved. Restart the program - it then works with the new folder.");
        default:
            return r.message;
    }
}

function flashStatus(message) {
    document.getElementById("settingsStatus").textContent = message;
}
 
document.getElementById("saveMemorySettingsBtn").addEventListener("click", () => runSave("memory"));

async function saveMemorySettings() {
    const status = { set textContent(t) { sectionStatus("memory", t); } };
    const words = parseInt(document.getElementById("memoryMinWordsInput").value, 10);
    const threshold = parseFloat(document.getElementById("memorySimilarityInput").value);
    const topK = parseInt(document.getElementById("memoryTopKInput").value, 10);
    const shortMax = parseInt(document.getElementById("memoryShortPhraseInput").value, 10);
    if (!Number.isFinite(words) || words < 0) { status.textContent = _("Not saved: min words must be >= 0."); return false; }
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) { status.textContent = _("Not saved: threshold must be 0.0-1.0."); return false; }
    if (!Number.isFinite(topK) || topK < 1) { status.textContent = _("Not saved: Top-K must be >= 1."); return false; }
    if (!Number.isFinite(shortMax) || shortMax < 0) { status.textContent = _("Not saved: short phrase limit must be >= 0."); return false; }
    const lexical = parseInt(document.getElementById("memoryLexicalInput").value, 10);
    const abRate = parseFloat(document.getElementById("memoryAbRateInput").value);
    if (!Number.isFinite(lexical) || lexical < 0 || lexical > 100) { status.textContent = _("Not saved: word overlap must be 0-100."); return false; }
    if (!Number.isFinite(abRate) || abRate < 0 || abRate > 1) { status.textContent = _("Not saved: A/B sample rate must be 0.0-1.0."); return false; }
    try {
        await api.settings.updateMemory({
            memory_min_words: words,
            memory_similarity_threshold: threshold,
            memory_top_k: topK,
            memory_short_phrase_max_words: shortMax,
            memory_lexical_min: lexical,
            memory_ab_sample_rate: abRate,
            memory_store_approved: document.getElementById("memoryStoreApprovedCheckbox").checked,
            memory_on: document.getElementById("memoryOnCheckbox").checked,
            memory_ab_test_logging: document.getElementById("memoryAbCheckbox").checked,
            glossary_postedit: document.getElementById("glossaryPosteditCheckbox").checked,
            glossary_suggest_on_save: document.getElementById("glossarySuggestCheckbox").checked,
            translation_match_case: document.getElementById("matchCaseCheckbox").checked,
        });
        // the page's own words instead of the backend's message (messages of the backend stay English)
        markClean("memory", `${savedNow()} - ${_("memory settings saved and applied.")}`);
        return true;
    } catch (e) {
        return saveFailed("memory", e);
    }
}

document.getElementById("saveIgnorePatternsBtn").addEventListener("click", () => runSave("ignore"));

async function saveIgnorePatterns() {
    const patterns = document.getElementById("ignorePatternsInput").value
        .split("\n").map((line) => line.trim()).filter(Boolean);
    try {
        await api.settings.updateIgnorePatterns({ patterns });
        markClean("ignore", `${savedNow()} - ${_n(patterns.length,
            "{n} pattern. Applies to pages processed from now on (Re-OCR for existing pages).",
            "{n} patterns. Applies to pages processed from now on (Re-OCR for existing pages).")}`);
        return true;
    } catch (e) {
        return saveFailed("ignore", e);
    }
}
 
 
document.getElementById("openLogFolderBtn").addEventListener("click", async () => {
    if (!appSettings.log_file_path) return;
    try {
        await api.system.openPath(appSettings.log_file_path);
    } catch (e) {
        notify(_("Couldn't open log file: {error}", { error: e.message }));
    }
});

document.getElementById("openDbFolderBtn").addEventListener("click", async () => {
    if (!appSettings.database_path) return;
    try {
        await api.system.openPath(appSettings.database_path);
    } catch (e) {
        notify(_("Couldn't open database file: {error}", { error: e.message }));
    }
});
 
 
document.getElementById("viewLogBtn").addEventListener("click", async (e) => {
    const block = document.getElementById("logViewerBlock");
    const shown = block.classList.toggle("hidden") === false;
    e.currentTarget.textContent = shown ? _("Hide log") : _("View recent");   // the button says what a click does now
    if (shown) await refreshLogViewer();
});
document.getElementById("logErrorsOnlyCheckbox").addEventListener("change", refreshLogViewer);
 
/** Log lines newest first, by entry: a line starting with a date opens an entry, the lines after it belong to it. */
function newestFirst(lines) {
    const entries = [];
    for (const line of lines) {
        if (/^\d{4}-\d{2}-\d{2} /.test(line) || !entries.length) entries.push([line]);
        else entries.at(-1).push(line);
    }
    return entries.reverse().flat();
}

async function refreshLogViewer() {
    const errorsOnly = document.getElementById("logErrorsOnlyCheckbox").checked;
    const content = document.getElementById("logViewerContent");
    content.textContent = _("Loading...");
    try {
        const result = await api.system.tailLog(200, errorsOnly);
        // newest first: what just happened is what you look for (a multi-line entry - a traceback - keeps its own order)
        content.textContent = result.lines.length ? newestFirst(result.lines).join("\n") : _("(no matching log lines)");
        content.scrollTop = 0;
    } catch (e) {
        content.textContent = _("Couldn't load log: {error}", { error: e.message });
    }
}
 
const SPELLCHECK_STORAGE_KEY = "okt-spellcheck-enabled";
const spellcheckCheckbox = document.getElementById("spellcheckSettingCheckbox");
if (spellcheckCheckbox) {
    spellcheckCheckbox.checked = localStorage.getItem(SPELLCHECK_STORAGE_KEY) === "1";
    spellcheckCheckbox.addEventListener("change", () => {
        localStorage.setItem(SPELLCHECK_STORAGE_KEY, spellcheckCheckbox.checked ? "1" : "0");
    });
}

/* ----------------------------- translation (BYOK) ----------------------------- */

/*
 * ONE pool of keys (backend: services/providers - KeyPool): rows in order of use, providers may be mixed, each row
 * switched on / off. A row: {provider, label, api_key, model, base_url, enabled, from_provider, from_label}.
 * api_key is the masked string the server returned (= "keep the stored secret") or what the user typed; from_provider /
 * from_label say where that stored secret lives. The server keeps a stored secret only while the row stays with the
 * same provider and (OpenAI-compatible) the same server address - so moving a row there clears its key field here.
 */
const PROVIDER_ORDER = ["groq", "gemini", "openai_compat"];
const PROVIDER_MODEL_INPUT = { groq: "providerModelGroq", gemini: "providerModelGemini", openai_compat: "providerModelCompat" };
const GITHUB_ISSUES = "https://github.com/Weed050/OpenKeyTranslate/issues";
const isMasked = (value) => String(value || "").startsWith("•");

let keyRows = [];
let providerInfo = {};
const fetchedModels = {};            // key id -> model ids from the server (Models button)

function providerLabel(name) {
    return providerInfo[name]?.label || name;
}

function defaultModel(provider) {
    return document.getElementById(PROVIDER_MODEL_INPUT[provider])?.value.trim() || "";
}

/**
 * Model field of a key row: the placeholder is the effective model itself ("gemini-2.5-flash", grey italic = the
 * provider default used while the field is empty). It used to read "default: gemini-2.5-flas" - cut off, so one
 * could not tell flash from flash-lite.
 */
function setModelHint(input, provider) {
    const model = defaultModel(provider);
    input.placeholder = model || _("model");
    input.title = model
        ? _("Model for this key only. Empty = the {provider} default model set below (now {model}). Click to pick from the list, or type any name.", { provider: providerLabel(provider), model })
        : _("Model for this key only. Empty = the {provider} default model set below. Click to pick from the list, or type any name.", { provider: providerLabel(provider) });
}

function keyId(row) {
    return `${row.provider}/${row.label.trim() || "default"}`;
}

/** Why a row cannot be used ("" = fine) - the same rules as services/providers.unusable_reason. */
function rowProblem(row) {
    // saved, but encrypted for another Windows account / computer (backend: core/secret_store.py) - until replaced
    if (row.unreadable && isMasked(row.api_key)) return _("the saved key cannot be read on this Windows account (settings from another computer or user, or Windows reinstalled) - paste it again");
    if (!(row.model.trim() || defaultModel(row.provider))) return _("no model");
    if (row.provider === "openai_compat") return row.base_url.trim() ? "" : _("no server address");
    // "no API key", not "no key": the shortcut list says "no key" too, and one English text = one translation
    // (Polish: "bez klawisza" there, "brak klucza API" here)
    return row.api_key.trim() ? "" : _("no API key");
}

/** The "Not usable yet: ..." line of a key row, kept up to date while the fields are typed in. */
function showRowProblem(row) {
    const warn = row._problem;
    if (!warn) return;
    const problem = rowProblem(row);
    warn.classList.toggle("hidden", !problem);
    warn.textContent = !problem ? "" : row.enabled ? _("Not usable yet: {problem}.", { problem })
        : _("Switched off - and {problem}.", { problem });
}

function fillTranslationForm() {
    providerInfo = appSettings.known_providers || {};
    const providers = appSettings.providers || {};
    for (const name of PROVIDER_ORDER) {
        const input = document.getElementById(PROVIDER_MODEL_INPUT[name]);
        if (input) input.value = providers[name]?.model || "";
    }
    attachDefaultModelCombo("groq");
    attachDefaultModelCombo("gemini");
    const presets = document.getElementById("compatPresets");
    presets.innerHTML = "";
    (providerInfo.openai_compat?.presets || []).forEach((p) => {
        const o = document.createElement("option");
        o.value = p.base_url; o.label = p.name;
        presets.appendChild(o);
    });
    keyRows = (appSettings.key_pool || [])
        // the empty "default" slot of a provider nobody uses (fresh settings) is not worth a row
        .filter((k) => !(k.label === "default" && !k.api_key && !k.enabled && k.provider !== "openai_compat"))
        .map((k) => ({
            provider: k.provider, label: k.label, api_key: k.api_key || "", model: k.model || "", base_url: k.base_url || "",
            enabled: k.enabled !== false, from_provider: k.provider, from_label: k.label, unreadable: k.unreadable === true,
        }));
    // the keys are encrypted for this Windows account (backend: core/secret_store.py) - say so under the list
    document.getElementById("keyStorageNote")?.classList.toggle("hidden", appSettings.key_storage !== "dpapi");
    document.getElementById("translationOnCheckbox").checked = appSettings.translation_on !== false;
    document.getElementById("temperatureInput").value = appSettings.translation_temperature ?? 0.4;
    document.getElementById("translationMaxTokensInput").value = appSettings.translation_max_tokens ?? 4096;
    document.getElementById("geminiThinkingInput").value = appSettings.gemini_thinking_budget ?? 0;
    document.getElementById("geminiThinkingLevelSelect").value = appSettings.gemini_thinking_level ?? "minimal";
    renderKeyRows();
    loadKeyUsage();
}

/**
 * Suggestions of a key's Model field: what the server listed for this key (Models button) first, then the app's
 * known models of the provider; the provider default and models other keys use are noted.
 */
function modelOptions(row) {
    const fetched = fetchedModels[keyId(row)] || [];
    const known = providerInfo[row.provider]?.models || [];
    const def = defaultModel(row.provider);
    const used = new Set(keyRows.filter((r) => r !== row && r.provider === row.provider).map((r) => r.model.trim()).filter(Boolean));
    return [...new Set([...fetched, ...known])].map((value) => ({
        value,
        note: value === def ? _("default") : used.has(value) ? _("used by another key") : "",
    }));
}

/** The provider default model fields (Groq, Gemini) get the same suggestion list as a key's Model field. */
function attachDefaultModelCombo(provider) {
    const input = document.getElementById(PROVIDER_MODEL_INPUT[provider]);
    if (!input || input.dataset.combo) return;
    input.dataset.combo = "1";
    input.removeAttribute("list");
    attachCombo(input, () => [...new Set([...Object.entries(fetchedModels)
        .filter(([id]) => id.startsWith(`${provider}/`)).flatMap(([, m]) => m), ...(providerInfo[provider]?.models || [])])]);
}

function keyChanged() {
    markDirty("translation");
    scheduleSave("translation");
}

function renderKeyRows() {
    const list = document.getElementById("keyList");
    list.innerHTML = "";
    if (!keyRows.length) {
        list.innerHTML = `<p class="text-muted">${_h("No keys yet - {button} below.", { button: `<b>${_h("+ Add key")}</b>` })}</p>`;
        return;
    }
    keyRows.forEach((row, i) => list.appendChild(keyRowElement(row, i)));
}

function keyRowElement(row, i) {
    const wrap = document.createElement("div");
    wrap.className = "key-row" + (row.enabled ? "" : " off");
    row._el = wrap;

    const main = document.createElement("div");
    main.className = "key-main";

    const on = document.createElement("input");
    on.type = "checkbox"; on.checked = row.enabled; on.className = "key-on";
    on.title = _("Use this key for translation (off = kept, but skipped)");
    on.addEventListener("change", () => { row.enabled = on.checked; wrap.classList.toggle("off", !on.checked); keyChanged(); });

    const order = document.createElement("span");
    order.className = "key-order";
    const up = document.createElement("button");
    up.type = "button"; up.textContent = "▲"; up.title = _("Use earlier"); up.disabled = i === 0;
    const down = document.createElement("button");
    down.type = "button"; down.textContent = "▼"; down.title = _("Use later"); down.disabled = i === keyRows.length - 1;
    const move = (delta) => {
        const j = i + delta;
        [keyRows[i], keyRows[j]] = [keyRows[j], keyRows[i]];
        renderKeyRows();
        keyChanged();
    };
    up.addEventListener("click", () => move(-1));
    down.addEventListener("click", () => move(1));
    order.append(up, down);

    const label = document.createElement("input");
    label.type = "text"; label.value = row.label; label.placeholder = _("name"); label.className = "key-label";
    label.title = _("Name of the key - shown in the translation history (which key answered)");
    label.addEventListener("input", () => { row.label = label.value; });

    const provider = document.createElement("select");
    provider.className = "key-provider";
    PROVIDER_ORDER.forEach((name) => provider.add(new Option(providerLabel(name) + (providerInfo[name]?.beta ? ` ${_("(beta)")}` : ""), name)));
    provider.value = row.provider;
    provider.addEventListener("change", () => {
        row.provider = provider.value;
        if (isMasked(row.api_key) && row.from_provider !== row.provider) {
            row.api_key = "";                 // the server would not move a stored key to another provider anyway
            row._moved = true;
        }
        renderKeyRows();
        keyChanged();
    });

    const modelBox = document.createElement("span");
    modelBox.className = "key-model-box";
    const model = document.createElement("input");
    model.type = "text"; model.value = row.model; model.spellcheck = false; model.className = "key-model";
    setModelHint(model, row.provider);
    model.addEventListener("input", () => { row.model = model.value; });
    // js/combo.js, not a <datalist>: a datalist showed only the model already in the field (22.11.2026)
    attachCombo(model, () => modelOptions(row), { emptyText: _("No list yet - press Models, or type a name") });
    const modelsBtn = document.createElement("button");
    modelsBtn.type = "button"; modelsBtn.textContent = _("Models"); modelsBtn.className = "key-small";
    modelsBtn.title = _("Ask the server which models this key can use (fills the Model list)");
    modelsBtn.addEventListener("click", () => fetchKeyModels(row));
    modelBox.append(model, modelsBtn);

    const key = document.createElement("input");
    key.type = "text"; key.value = row.api_key; key.spellcheck = false; key.autocomplete = "off";
    key.className = "text-mono key-secret";
    key.placeholder = row._moved ? _("paste the key again (moved)")
        : row.provider === "openai_compat" ? _("API key (empty for Ollama / LM Studio)") : _("paste API key");
    key.addEventListener("input", () => { row.api_key = key.value; row._moved = false; });
    row._keyInput = key;

    const test = document.createElement("button");
    test.type = "button"; test.textContent = _("Test"); test.className = "key-small";
    test.title = _("One tiny translation through this key only (also when it is switched off)");
    test.addEventListener("click", () => testOneKey(row));

    const del = document.createElement("button");
    del.type = "button"; del.className = "danger key-small"; del.textContent = _("Remove");
    del.addEventListener("click", async () => {
        if (row.api_key && !(await askOk(_("Remove the key \"{name}\"?\n\nIts secret is deleted from the settings.", { name: row.label }),
            { ok: _("Remove"), danger: true }))) return;
        keyRows.splice(i, 1);
        renderKeyRows();
        keyChanged();
    });

    [label, model, key].forEach((el) => wireField("translation", el));
    main.append(on, order, label, provider, modelBox, key, test, del);
    wrap.appendChild(main);

    if (row.provider === "openai_compat") {
        const extra = document.createElement("div");
        extra.className = "key-extra";
        const base = document.createElement("input");
        base.type = "text"; base.value = row.base_url; base.spellcheck = false; base.className = "text-mono key-base";
        base.setAttribute("list", "compatPresets");
        base.placeholder = _("server address, e.g. https://openrouter.ai/api/v1 or http://localhost:11434/v1");
        base.title = _("Base URL of the OpenAI-compatible API (ends with /v1). Pick a preset or type it. Changing it for a saved key means pasting the key again - a key is never sent to a new address silently.");
        base.addEventListener("input", () => { row.base_url = base.value; });
        base.addEventListener("change", () => {
            if (isMasked(row.api_key)) {
                row.api_key = ""; row._moved = true;
                key.value = ""; key.placeholder = _("paste the key again (new address)");
            }
        });
        wireField("translation", base);
        const note = document.createElement("span");
        note.className = "key-beta text-muted";
        const tag = Object.assign(document.createElement("span"), { className: "key-beta-tag", textContent: "beta" });
        const report = Object.assign(document.createElement("a"), { href: GITHUB_ISSUES, target: "_blank", rel: "noopener" });
        note.append(..._el("Server address <0>beta</0> - not tested with every server; if one misbehaves, <1>report it on GitHub</1>.", [tag, report]));
        extra.append(note, base);
        wrap.appendChild(extra);
    }

    const warn = document.createElement("div");
    warn.className = "key-problem";
    wrap.appendChild(warn);
    row._problem = warn;
    showRowProblem(row);
    // a pasted key / model / address clears the line at once (it stayed until the next render - 04.12.2026)
    wrap.addEventListener("input", () => showRowProblem(row));
    on.addEventListener("change", () => showRowProblem(row));

    const usage = document.createElement("div");
    usage.className = "key-usage hidden";
    wrap.appendChild(usage);
    row._usage = usage;
    showKeyUsage(row);

    const result = document.createElement("div");
    result.className = "key-result hidden";
    result.setAttribute("role", "status");
    wrap.appendChild(result);
    row._result = result;
    if (row._lastResult) showKeyResult(result, row._lastResult);
    return wrap;
}

for (const name of PROVIDER_ORDER) {
    document.getElementById(PROVIDER_MODEL_INPUT[name])?.addEventListener("input", () => {
        // the "default: <model>" hints follow the provider default models without re-rendering (keeps focus)
        keyRows.forEach((row) => {
            const input = row._el?.querySelector(".key-model");
            if (input && row.provider === name) setModelHint(input, name);
        });
    });
}

document.getElementById("addKeyBtn")?.addEventListener("click", () => {
    const provider = keyRows.length ? keyRows[keyRows.length - 1].provider : "groq";
    const used = new Set(keyRows.filter((r) => r.provider === provider).map((r) => r.label));
    let n = keyRows.length + 1;
    while (used.has(`key${n}`)) n += 1;
    keyRows.push({ provider, label: `key${n}`, api_key: "", model: "", base_url: "", enabled: true, from_provider: null, from_label: null });
    renderKeyRows();
    markDirty("translation");
    keyRows[keyRows.length - 1]._keyInput?.focus();
});

document.getElementById("saveTranslationBtn")?.addEventListener("click", () => runSave("translation"));

async function saveTranslation() {
    const status = (t) => sectionStatus("translation", t);
    const temperature = parseFloat(document.getElementById("temperatureInput").value);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) { status(_("Not saved: temperature must be 0.0-2.0.")); return false; }
    const thinking = parseInt(document.getElementById("geminiThinkingInput").value, 10);
    if (!Number.isFinite(thinking) || thinking < -1) { status(_("Not saved: thinking budget must be -1 or more.")); return false; }
    const maxTokens = parseInt(document.getElementById("translationMaxTokensInput").value, 10);
    if (!Number.isFinite(maxTokens) || maxTokens < 256 || maxTokens > 65536) { status(_("Not saved: max output tokens must be 256-65536.")); return false; }
    const waiting = keyRows.find((r) => r.enabled && r.provider !== "openai_compat" && !r.api_key.trim());
    if (waiting) {
        status(_("Not saved yet: paste the key into \"{name}\" (or switch it off / remove it). Leaving the page will ask first.", { name: waiting.label }));
        return false;
    }
    for (const name of PROVIDER_ORDER) {
        const labels = keyRows.filter((r) => r.provider === name).map((r) => r.label.trim() || "default");
        const dup = labels.find((l, i) => labels.indexOf(l) !== i);
        if (dup) { status(_("Not saved: two {provider} keys are named \"{name}\" - names must differ.", { provider: providerLabel(name), name: dup })); return false; }
    }

    const sent = keyRows.slice();
    try {
        const result = await api.settings.updateTranslation({
            translation_on: document.getElementById("translationOnCheckbox").checked,
            translation_temperature: temperature,
            translation_max_tokens: maxTokens,
            gemini_thinking_budget: thinking,
            gemini_thinking_level: document.getElementById("geminiThinkingLevelSelect").value,
            provider_models: Object.fromEntries(PROVIDER_ORDER.map((n) => [n, defaultModel(n)])),
            pool: sent.map((r) => ({
                provider: r.provider, label: r.label.trim() || "default", api_key: r.api_key.trim(), model: r.model.trim(),
                base_url: r.provider === "openai_compat" ? r.base_url.trim() : "", enabled: r.enabled,
                from_provider: r.from_provider, from_label: r.from_label,
            })),
        });
        // the stored state now, in the same order: masked keys, and every row's secret lives under its current name
        (result.key_pool || []).forEach((stored, i) => {
            const row = sent[i];
            if (!row) return;
            row.label = stored.label;
            row.from_provider = stored.provider;
            row.from_label = stored.label;
            row.unreadable = stored.unreadable === true;
            if (!isMasked(row.api_key) || !row.api_key.trim()) {
                row.api_key = stored.api_key;
                if (row._keyInput && document.activeElement !== row._keyInput) row._keyInput.value = stored.api_key;
            }
        });
        const notes = (result.note_details || []).map((n) => trDetail(n)).join(" ");          // per key
        markClean("translation", `${savedNow()} - ${_("translation settings saved and applied.")}${notes ? ` ${notes}` : ""}`);
        if (!document.activeElement || !document.getElementById("keyList").contains(document.activeElement)) renderKeyRows();
        loadKeyUsage();          // a changed model has its own counts (the line showed the old model's until a reload)
        document.getElementById("healthBanner")?.remove();
        renderSidebar(null);       // health banner: a "no API key" warning disappears right away
        return true;
    } catch (e) {
        return saveFailed("translation", e);
    }
}

/** Save first when the section has unsaved input: tests and model lists use the STORED key. */
async function savedForServer() {
    if (!dirtySections.has("translation") && !failedSections.has("translation")) return true;
    clearTimeout(saveTimers.translation);
    return runSave("translation");
}

const RESULT_KIND = {
    RateLimited: [_("Rate limit"), _("The key works, but its limit is used up for now - wait a minute, or add another key below it.")],
    KeyRejected: [_("Rejected"), _("Check the key (copy it again), the model name (Models lists what this key can use) and the server address.")],
    OutOfCredits: [_("No credits left"), _("The key itself is fine, but the prepaid balance of its account is used up - add credits on the provider's billing page.")],
    Unreachable: [_("No connection"), _("The server did not answer.")],
    Transient: [_("Server error"), _("The provider has a problem right now - try again in a moment.")],
    ModelLooped: [_("The model got stuck"), _("It kept repeating itself until the server cut it off - common for small local models. A bigger model or a cloud key works better.")],
    unusable: [_("Not ready"), ""],
    error: [_("Error"), ""],
};

function showKeyResult(box, r) {
    box.classList.remove("hidden", "ok", "err", "busy", "info");
    if (r.busy) {
        box.classList.add("busy");
        box.textContent = r.busy;
        return;
    }
    if (r.info) {
        box.classList.add("info");
        box.innerHTML = r.info;
        return;
    }
    box.classList.add(r.ok ? "ok" : "err");
    if (r.ok) {
        // a key test (services/providers.test_key) sends model + ms: said in the page's own words; the pool test
        // brings its message made here
        const message = r.kind === "ok" && r.model && r.ms != null
            ? _("{model} answered in {s} s", { model: r.model, s: (r.ms / 1000).toFixed(1) }) : r.message;
        box.innerHTML = `<b>✓ ${_h("Works")}</b> - ${escapeHtml(message)}`
            + (r.sample ? `<div class="key-sample">"${escapeHtml(r.source || "Hello! Where are you going?")}" &rarr; "${escapeHtml(r.sample)}"</div>` : "");
        return;
    }
    const [title, hint] = RESULT_KIND[r.kind] || RESULT_KIND.error;
    // r.detail: a fixed message of the backend, translated here; without it r.message is the provider's own answer
    box.innerHTML = `<b>✗ ${escapeHtml(title)}</b> - ${escapeHtml(trDetail(r.detail, r.message))}` + (hint ? `<div class="key-hint">${escapeHtml(hint)}</div>` : "");
}

async function testOneKey(row) {
    const box = row._result;
    if (!(await savedForServer())) {
        showKeyResult(box, { ok: false, kind: "unusable", message: _("Save the key first (see the message under the section).") });
        return;
    }
    const id = keyId(row);
    row._lastResult = { busy: _("Testing {name} ({provider}, {model})…", {
        name: row.label, provider: providerLabel(row.provider), model: row.model.trim() || defaultModel(row.provider) || _("no model") }) };
    showKeyResult(box, row._lastResult);
    try {
        row._lastResult = await api.settings.testKey(id);
    } catch (e) {
        row._lastResult = { ok: false, kind: "error", message: e.message };
    }
    showKeyResult(row._result, row._lastResult);
    loadKeyUsage();                     // the test was a request too
}

/*
 * Usage line under a key: requests this app made with it today, the day's limit when a server named it (Groq with
 * every answer, Gemini in its "quota used up" answer) or the count reached when the quota ran out (estimate), and a
 * bar of what is used. Requests made with the same key elsewhere are not seen - backend services/providers/key_usage.py.
 */
let keyUsage = {};

async function loadKeyUsage() {
    try {
        keyUsage = (await api.settings.keyUsage()).keys || {};
    } catch {
        keyUsage = {};
    }
    keyRows.forEach(showKeyUsage);
}

function showKeyUsage(row) {
    const box = row._usage;
    if (!box) return;
    const u = keyUsage[keyId(row)];
    if (!u || (!u.today && !u.limit_day && !u.last_limit && !(u.other_models || []).length)) {
        box.classList.add("hidden");
        return;
    }
    const resetNote = row.provider === "gemini" ? _("Google's day ends at midnight Pacific time (09:00 in Poland, 08:00 in summer)") : _("the day is counted in UTC");
    // the number in bold inside a translated text (the text escaped, then its first "<number>" wrapped)
    const bold = (text, n) => escapeHtml(text).replace(String(n), `<b>${n}</b>`);
    const parts = [bold(_n(u.today, "{n} request today", "{n} requests today"), u.today)];
    let share = null;
    if (u.exhausted_today) {
        parts.push(`<span class="key-usage-out">${_h("daily quota used up")}</span>`);
        share = 1;
    } else if (u.limit_day) {
        const left = u.left ?? Math.max(0, u.limit_day - u.today);
        parts.push(u.limit_source === "server"
            ? _h("limit {n}/day (said by the server)", { n: u.limit_day })
            : _h("limit {n}/day (estimate: where it ran out last time)", { n: u.limit_day }));
        parts.push(bold(_("~{n} left", { n: left }), left));
        share = Math.min(1, Math.max(0, 1 - left / u.limit_day));
    } else {
        parts.push(`<span class="text-muted">${_h("limit not known yet - it is learned when the server says the quota is used up")}</span>`);
    }
    if (u.limit_minute) parts.push(_h("{used}/{limit} in the last minute", { used: u.last_minute, limit: u.limit_minute }));
    box.innerHTML = `<span class="key-usage-text">${parts.join(" &middot; ")}</span>`
        + (share === null ? "" : `<span class="key-usage-bar"><i style="width:${Math.round(share * 100)}%" class="${share >= 0.9 ? "high" : ""}"></i></span>`)
        + usageTipHtml(u, resetNote);
    box.tabIndex = 0;                     // the details open on hover and on keyboard focus (css .key-usage-tip)
    box.removeAttribute("title");
    box.classList.remove("hidden");
}

/** "21 lis" / "Nov 21" for a quota day "2026-11-21" (noon: no time zone moves it to the day before). */
function shortDay(day) {
    const d = new Date(`${day}T12:00:00`);
    return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
}

/**
 * The details of a key's usage line, shown on hover / focus: model, what is counted, the last limit, a small chart of
 * the requests per day (a dashed line at the day's limit) and the models the key was used with before - after a
 * model change the line starts from 0 (Gemini limits are per model) and the earlier requests looked lost.
 * Was a plain browser tooltip (title) until 22.11.2026.
 */
function usageTipHtml(u, resetNote) {
    const days = Object.entries(u.week || {}).sort(([a], [b]) => a.localeCompare(b)).slice(-8);
    const top = Math.max(1, u.limit_day || 0, ...days.map(([, n]) => n));
    // the day's limit: a dashed mark at its height in every column - together one line across the chart
    const limitMark = u.limit_day ? `<b class="usage-limit" style="bottom:${Math.round(100 * u.limit_day / top)}%"></b>` : "";
    const bars = days.map(([d, n]) => {
        const today = d === u.day;
        return `<div class="usage-day${today ? " today" : ""}" title="${escapeHtml(d)}: ${n}">
            <span class="usage-n">${n}</span>
            <span class="usage-col"><i style="height:${Math.round(100 * n / top)}%" class="${u.limit_day && n >= u.limit_day ? "full" : ""}"></i>${limitMark}</span>
            <span class="usage-d">${today ? _h("today") : escapeHtml(shortDay(d))}</span></div>`;
    }).join("");
    const last = u.last_limit && u.last_limit.at
        ? `<p>${_h("Last limit reached: {time} ({kind})", {
            time: escapeHtml(new Date(u.last_limit.at * 1000).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })),
            kind: escapeHtml((u.last_limit.daily ? _("per day") : _("per minute")) + (u.last_limit.metric ? `, ${u.last_limit.metric}` : "")) })}</p>` : "";
    const others = (u.other_models || []).map((o) => `<li>${_h("{model}: {n} on {day}", {
        model: `<b>${escapeHtml(o.model || "?")}</b>`, n: o.count, day: escapeHtml(shortDay(o.day)) })}</li>`).join("");
    return `<div class="key-usage-tip" role="tooltip">
        <div class="usage-tip-head"><b>${escapeHtml(u.model || "?")}</b><span>${_h("requests per day")}</span></div>
        ${days.length ? `<div class="usage-chart">${bars}</div>` : `<p class="text-muted">${_h("No requests with this model yet.")}</p>`}
        ${last}
        ${others ? `<div class="usage-others">${_h("Earlier with other models (counted separately - the limits are per model):")}<ul>${others}</ul></div>` : ""}
        <p class="usage-note">${_h("Counted by this app only - requests made with this key elsewhere are not seen; {reset}.", { reset: escapeHtml(resetNote) })}</p>
    </div>`;
}

async function fetchKeyModels(row) {
    const box = row._result;
    if (!(await savedForServer())) {
        showKeyResult(box, { ok: false, kind: "unusable", message: _("Save the key first.") });
        return;
    }
    const id = keyId(row);
    row._lastResult = { busy: _("Asking {provider} which models this key can use…", { provider: providerLabel(row.provider) }) };
    showKeyResult(box, row._lastResult);
    let res;
    try {
        res = await api.settings.keyModels(id);
    } catch (e) {
        res = { error: e.message };
    }
    if (res.error) {
        row._lastResult = { ok: false, kind: "error", message: res.error };
    } else {
        fetchedModels[id] = res.models;
        const current = row.model.trim() || defaultModel(row.provider);
        const missing = current && res.models.length && !res.models.includes(current);
        row._lastResult = { info: `<b>${escapeHtml(_n(res.models.length, "{n} model available", "{n} models available"))}</b> - `
            + _h("click the Model field to pick one (or type to filter).")
            + (missing ? ` <span class="key-warn">${_h("The model now set (\"{model}\") is not in this list.", { model: escapeHtml(current) })}</span>` : "") };
        renderKeyRows();
    }
    showKeyResult(row._result, row._lastResult);
}

document.getElementById("testTranslationBtn")?.addEventListener("click", async () => {
    const box = document.getElementById("poolTestResult");
    const btn = document.getElementById("testTranslationBtn");
    btn.disabled = true;
    try {
        if (!(await savedForServer())) {
            showKeyResult(box, { ok: false, kind: "unusable", message: _("Save the keys first.") });
            return;
        }
        showKeyResult(box, { busy: _("Translating one line through the pool…") });
        const result = await api.settings.testTranslation();
        showKeyResult(box, result.ok
            ? { ok: true, sample: result.sample, message: _("key \"{name}\" ({model}) answered in {s} s",
                { name: result.key, model: result.model, s: (result.ms / 1000).toFixed(1) }) }
            : { ok: false, kind: "error", message: result.message, detail: result.detail });
    } catch (e) {
        showKeyResult(box, { ok: false, kind: "error", message: e.message });
    } finally {
        btn.disabled = false;
    }
});

document.getElementById("saveOcrOptionsBtn")?.addEventListener("click", () => runSave("ocr"));

async function saveOcrOptions() {
    try {
        await api.settings.updateOcrOptions({
            ocr_textfix: document.getElementById("ocrTextfixCheckbox").checked,
            ocr_skip_numeric: document.getElementById("ocrSkipNumericCheckbox").checked,
            ocr_skip_symbols: document.getElementById("ocrSkipSymbolsCheckbox").checked,
            inpaint_use_interior: document.getElementById("inpaintInteriorCheckbox").checked,
            ocr_refine: document.getElementById("ocrRefineCheckbox").checked,
            ocr_scan_missed_bubbles: document.getElementById("ocrScanCheckbox").checked,
            ocr_detect_page_rotation: document.getElementById("ocrDetectRotationCheckbox").checked,
            inpaint_mode: document.getElementById("inpaintModeSelect").value,
            bubble_order: document.getElementById("bubbleOrderSelect").value,
        });
        markClean("ocr", `${savedNow()} - ${_("applies to pages processed from now on (use Re-OCR for already processed pages).")}`);
        return true;
    } catch (e) {
        return saveFailed("ocr", e);
    }
}


/* ----------------------- backup / move to another computer ----------------------- */

const backupStatus = () => document.getElementById("backupStatus");

/*
 * An export / import of all data runs in the backend (services/backup_service.py) and goes on when this page is left
 * or reloaded; attachBackupJob picks it up again when Settings opens. Pause / Resume / Cancel act on it while
 * job.can_stop is true: the whole export, and an import until it starts putting the data in place.
 */

/** What the backend's step names (job.step) are called here. */
const BACKUP_STEPS = {
    "starting": _("starting"),
    "database snapshot": _("copying the database"),
    "scanning files": _("listing the files"),
    "encrypting the API keys": _("encrypting the API keys"),
    "writing archive": _("writing the zip"),
    "unpacking": _("unpacking the zip"),
    "checking the database": _("checking the database"),
    "installing": _("putting the data in place (a moment, this part cannot be cancelled)"),
    "reconciling": _("comparing the database with the folders"),
};

let backupJob = null;            // the job shown now, as last seen

function renderBackupJob(job) {
    // an answer that took longer than the next one (poll + button) must not bring an old state back
    if (backupJob && backupJob.id === job.id && backupJob.cancelling && !job.cancelling) return;
    backupJob = job;
    const running = job.state === "running";
    const isExport = job.kind === "export";
    const pct = job.total_bytes ? Math.min(100, Math.floor((100 * job.done_bytes) / job.total_bytes)) : 0;
    const bar = document.getElementById("backupProgress");
    bar.classList.toggle("hidden", !running);
    bar.value = pct;
    document.getElementById("backupControls").classList.toggle("hidden", !running || !job.can_stop || job.cancelling);
    document.getElementById("backupPauseBtn").textContent = job.paused ? _("Resume") : _("Pause");
    document.getElementById("backupCancelBtn").textContent = isExport ? _("Cancel the export") : _("Cancel the import");
    if (!running) return;
    const step = BACKUP_STEPS[job.step] || job.step;
    if (job.cancelling) backupStatus().textContent = _("Cancelling...");
    else if (job.paused) {
        backupStatus().textContent = isExport
            ? _("Export paused at {pct}%. Resume goes on from here - keep the program open. Changes made to pages in the meantime may be missing in the zip.", { pct })
            : _("Import paused at {pct}%. Nothing on this computer has been changed yet. Resume goes on from here - keep the program open.", { pct });
    } else {
        backupStatus().textContent = (isExport ? _("Exporting: {step}", { step }) : _("Importing: {step}", { step }))
            + (job.total_bytes ? ` - ${pct}% (${formatBytes(job.done_bytes)} / ${formatBytes(job.total_bytes)})` : "");
    }
}

/** Follow a job until it ends, then say how it ended. */
async function followBackupJob(jobId) {
    setBackupButtons(true);
    try {
        for (;;) {
            const job = await api.system.job(jobId);
            renderBackupJob(job);
            if (job.state !== "running") {
                finishBackupJob(job);
                return;
            }
            await new Promise((r) => setTimeout(r, 500));
        }
    } finally {
        backupJob = null;
        document.getElementById("backupProgress").classList.add("hidden");
        document.getElementById("backupControls").classList.add("hidden");
        setBackupButtons(false);
    }
}

async function controlBackupJob(action) {
    if (!backupJob) return;
    try {
        renderBackupJob(await api.system.jobControl(backupJob.id, action));
    } catch { /* it ended or passed the last stop meanwhile - the next poll shows that */ }
}
document.getElementById("backupPauseBtn")?.addEventListener("click", () => controlBackupJob(backupJob?.paused ? "resume" : "pause"));
document.getElementById("backupCancelBtn")?.addEventListener("click", () => controlBackupJob("cancel"));

/** One line per thing an import did besides the projects: the codes of backup_service.NOTES in the page's words. */
function backupNote({ code, n, names }) {
    const list = (names || []).join(", ");
    switch (code) {
        case "fonts": return _n(n, "{n} font file added to the program's fonts", "{n} font files added to the program's fonts");
        case "lang": return _n(n, "{n} language file added", "{n} language files added");
        case "research_added": return _("study results restored: {names}", { names: list });
        case "research_beside": return _("study results already on this computer were kept; the imported copies are next to them: {names}", { names: list });
        case "keys_unreadable": return _("API keys the other computer could not read - paste them again: {names}", { names: list });
        case "keys_dropped": return _("API keys left out, because they were encrypted inside the backup - paste them again: {names}", { names: list });
        case "keys_locked": return _("the API keys of the backup were not imported (no password given) - the keys of this computer were kept");
        case "keys_absent": return _("the backup has no API keys - the keys of this computer were kept");
        case "env": return _("the .env file was restored - it works after the program is restarted");
        case "prefs_unreadable": return _("the browser preferences in the backup could not be read - left out");
        default: return code;
    }
}

function exportResult(r) {
    const lines = [`\u2713 ${_n(r.projects, "Exported {n} project", "Exported {n} projects")} (${_n(r.files, "{n} file", "{n} files")}, ${formatBytes(r.size)}): ${r.path}`];
    if (r.keys !== null) lines.push(`- ${_n(r.keys, "{n} API key, protected with the password", "{n} API keys, protected with the password")}`);
    if (r.unreadable_keys.length) lines.push(`- ${_("API keys not in the zip, because this Windows account cannot read them - paste them on the other computer: {names}", { names: r.unreadable_keys.join(", ") })}`);
    return lines.join("\n");
}

function importResult(r) {
    const restored = restoreBrowserPrefs(r.browser_prefs);
    const lines = [`\u2713 ${_n(r.projects, "Imported {n} project.", "Imported {n} projects.")}`
        + (r.aside ? ` ${_("The previous data was moved to {path}.", { path: r.aside })}` : "")];
    lines.push(...r.note_details.map((note) => `- ${backupNote(note)}`));
    if (restored) {
        lines.push(`- ${_n(restored, "{n} browser preference restored (shortcuts, appearance, editor switches)",
            "{n} browser preferences restored (shortcuts, appearance, editor switches)")}`);
    }
    lines.push(r.note_details.some((note) => note.code === "env")
        ? _("Close the program and start it again.") : _("Reload the page (F5) to see the imported settings."));
    return lines.join("\n");
}

// Not "okt-...": such keys travel in the backup (browserPrefs), and this one is about this computer's program only.
const BACKUP_SHOWN_KEY = "oktBackupJobShown";

function finishBackupJob(job) {
    try { localStorage.setItem(BACKUP_SHOWN_KEY, job.id); } catch { /* shown again after a reload, no harm */ }
    const isExport = job.kind === "export";
    let text;
    if (job.state === "done") text = isExport ? exportResult(job.result) : importResult(job.result);
    else if (job.state === "cancelled") {
        text = isExport ? _("Export cancelled - no zip was written.") : _("Import cancelled - nothing was changed.");
    } else {
        const error = trDetail(job.error, job.message);
        text = `\u2717 ${isExport ? _("Export failed: {error}", { error }) : _("Import failed: {error}", { error })}`
            + (isExport ? "" : `\n${_("(Nothing was lost - the previous data is back in place.)")}`);
    }
    backupStatus().textContent = text;
}

/**
 * Settings opened (or reloaded) while an export / import goes on: follow it; one that ended while the page was away:
 * say how (once) - an import also hands the browser preferences over with its result.
 */
async function attachBackupJob() {
    let job = null;
    let shown = null;
    try {
        ({ job } = await api.system.latestJob());
        shown = localStorage.getItem(BACKUP_SHOWN_KEY);
    } catch { /* no answer, or storage blocked */ }
    if (!job || (job.state !== "running" && job.id === shown)) return;
    try {
        await followBackupJob(job.id);
    } catch (e) {
        backupStatus().textContent = `\u2717 ${e.message}`;
    }
}
attachBackupJob();

/*
 * This browser's own preferences (localStorage "okt-*": shortcuts, appearance, editor switches, History columns...).
 * The backend cannot read them, so the export sends them along and the import hands them back to be written here.
 * Positions on a page (sessionStorage) are not preferences and stay out.
 */
function browserPrefs() {
    const prefs = {};
    try {
        for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i);
            if (key && key.startsWith("okt-")) prefs[key] = localStorage.getItem(key);
        }
    } catch { /* private mode: nothing to send */ }
    return prefs;
}

function restoreBrowserPrefs(prefs) {
    let n = 0;
    for (const [key, value] of Object.entries(prefs || {})) {
        if (!key.startsWith("okt-") || typeof value !== "string") continue;
        try { localStorage.setItem(key, value); n += 1; } catch { /* quota / private mode */ }
    }
    return n;
}

function setBackupButtons(disabled) {
    document.getElementById("exportAllBtn").disabled = disabled;
    document.getElementById("importAllBtn").disabled = disabled;
}

/** Shortest password for the API keys of a backup - the same as core/secret_store.MIN_PASSWORD. */
const BACKUP_PASSWORD_MIN = 8;

document.getElementById("exportAllBtn")?.addEventListener("click", async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const withKeys = document.getElementById("backupSecretsCheckbox").checked;
    try {
        const { path } = await api.system.pickSaveFile(`OpenKeyTranslate-backup-${stamp}.zip`);
        if (!path) return;
        // the keys go into the zip only encrypted with a password of the user's (backend: core/secret_store.seal)
        let password = null;
        if (withKeys) {
            password = await askPassword({
                title: _("Password for the API keys in the backup"),
                html: `<p>${_h("The API keys (and the .env file) are put into the zip encrypted with this password. Importing the zip on the other computer asks for it.")}</p>
                    <p class="text-muted">${_h("Without the password the keys cannot be taken out of the backup - the rest of the backup imports without it. Keep the password somewhere else than the zip.")}</p>`,
                ok: _("Encrypt the keys and export"), repeat: true, min: BACKUP_PASSWORD_MIN,
            });
            if (password === null) return;
        }
        setBackupButtons(true);
        backupStatus().textContent = _("Starting...");
        const { job_id } = await api.system.exportAll({
            path,
            include_secrets: withKeys,
            secrets_password: password,
            include_models: document.getElementById("backupModelsCheckbox").checked,
            include_logs: document.getElementById("backupLogsCheckbox").checked,
            include_research: document.getElementById("backupResearchCheckbox")?.checked ?? false,
            browser_prefs: document.getElementById("backupBrowserCheckbox")?.checked ? browserPrefs() : null,
        });
        await followBackupJob(job_id);
    } catch (e) {
        backupStatus().textContent = `\u2717 ${e.message}`;
    } finally {
        setBackupButtons(false);
    }
});

document.getElementById("importAllBtn")?.addEventListener("click", async () => {
    try {
        const { path } = await api.system.pickOpenFile();
        if (!path) return;
        const info = await api.system.inspectBackup(path);
        const m = info.manifest;
        const projects = (m.projects || []).map((p) => `  - ${_("{name}: chapters {chapters}, pages {pages}, corrections {corrections}, glossary terms {terms}",
            { name: p.name, chapters: p.chapters, pages: p.pages, corrections: p.corrections, terms: p.glossary_terms })}`).join("\n");
        const yes = _("included");
        const no = _("no");
        const sealed = m.sealed_secrets;          // API keys encrypted with a password (since 15.12.2026)
        const summary = _("Backup from {time} (app {version}, {platform}).", {
                time: new Date(m.created_at).toLocaleString(locale()), version: m.app_version, platform: m.source_platform }) + "\n"
            + _n(m.file_count, "{size} MB, {n} file.", "{size} MB, {n} files.", { size: (m.total_bytes / 1048576).toFixed(0) }) + " "
            + _("API keys: {keys}; models: {models}; study results: {research}; shortcuts + browser preferences: {prefs}.", {
                keys: m.has_secrets ? yes : sealed ? _("included, protected with a password") : _("not included"),
                models: m.has_models ? yes : no, research: m.has_research ? yes : no, prefs: m.has_browser_prefs ? yes : no })
            + `\n\n${_("Projects:")}\n${projects || `  ${_("(none)")}`}`;
        if (info.busy_pages) {
            backupStatus().textContent = `\u2717 ${_n(info.busy_pages, "{n} page is being processed - wait, then import.", "{n} pages are being processed - wait, then import.")}`;
            return;
        }

        let mode = "fresh";
        if (info.target_has_data) {
            if (!(await askOk(`${summary}\n\n${_("This installation ALREADY has projects. Importing REPLACES them.\nThe current database and workspace are moved aside (not deleted) into a pre_import_backup_... folder next to the workspace.\n\nReplace the current data?")}`,
                { ok: _("Replace the current data"), danger: true }))) return;
            mode = "replace";
        } else if (!(await askOk(`${summary}\n\n${_("Import into this (empty) installation?")}`, { ok: _("Import") }))) return;

        // sealed keys: the password is checked here (the dialog stays open on a wrong one); skipping keeps the keys
        // of this computer. Closing the dialog cancels the import - nothing has been changed yet.
        let secretsPassword = "";
        if (sealed) {
            const answer = await askPassword({
                title: _("Password for the API keys in this backup"),
                html: `<p>${escapeHtml(_n(sealed.keys || 0, "The backup has {n} API key, encrypted with the password chosen when it was exported.",
                    "The backup has {n} API keys, encrypted with the password chosen when it was exported."))}</p>
                    <p class="text-muted">${_h("Import without the keys: the keys saved on this computer stay as they are.")}</p>`,
                ok: _("Unlock the keys and import"), skip: _("Import without the keys"),
                check: async (password) => ((await api.system.unlockBackup(path, password)).ok ? "" : _("Wrong password - try again.")),
            });
            if (answer === null) return;
            secretsPassword = answer;
        }

        setBackupButtons(true);
        const { job_id } = await api.system.importBackup({ path, mode, secrets_password: secretsPassword || null });
        await followBackupJob(job_id);
    } catch (e) {
        backupStatus().textContent = `\u2717 ${e.message}`;
    } finally {
        setBackupButtons(false);
    }
});


document.getElementById("saveTypesettingBtn")?.addEventListener("click", () => runSave("typesetting"));

/* ------------------------------ fonts (Settings > Text & fonts) ------------------------------ */

const fontEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let fontFolder = "";

/** Default-font select (families; Polish-capable first) + the user's font files. `current`: the saved setting. */
async function initFonts(current, refresh = false) {
    const select = document.getElementById("typesettingFontInput");
    const keep = current ?? select.value;
    try {
        const [{ fonts, folder }, { files }] = await Promise.all([api.fonts.list(refresh), api.fonts.user()]);
        fontFolder = folder;
        const noPolish = ` ${_h("(no Polish letters)")}`;
        const opt = (f) => `<option value="${fontEsc(f.family)}">${fontEsc(f.family)}${f.polish ? "" : noPolish}</option>`;
        const mine = fonts.filter((f) => f.source === "user");
        const sys = fonts.filter((f) => f.source === "system");
        select.innerHTML = `<option value="">${_h("Automatic (Arial / DejaVu / Liberation)")}</option>`
            + (mine.length ? `<optgroup label="${_h("Your fonts")}">${mine.map(opt).join("")}</optgroup>` : "")
            + `<optgroup label="${_h("System fonts")}">${sys.map(opt).join("")}</optgroup>`;
        if (keep && ![...select.options].some((o) => o.value === keep)) {
            select.insertAdjacentHTML("beforeend", `<option value="${fontEsc(keep)}">${_h("File: {name}", { name: fontEsc(keep) })}</option>`);
        }
        select.value = keep;
        renderUserFonts(files);
    } catch (e) {
        document.getElementById("userFontList").innerHTML = `<span class="text-muted">${_h("Fonts unavailable: {error}", { error: fontEsc(e.message) })}</span>`;
        if (keep) {
            select.insertAdjacentHTML("beforeend", `<option value="${fontEsc(keep)}">${fontEsc(keep)}</option>`);
            select.value = keep;
        }
    }
}

const FONTS_SHOWN = 5;          // rows of "Your fonts" shown before "Show all N fonts"
let fontsExpanded = false;

function renderUserFonts(files) {
    const list = document.getElementById("userFontList");
    if (!files.length) {
        list.innerHTML = `<span class="text-muted">${_h("None yet - the system fonts are used.")}</span>`;
        return;
    }
    // a long list is folded: the first FONTS_SHOWN rows, the rest behind "Show all" (their samples load when shown)
    const folded = files.length > FONTS_SHOWN + 1 && !fontsExpanded;
    list.innerHTML = files.map((f, i) => `
        <div class="user-font${folded && i >= FONTS_SHOWN ? " hidden" : ""}">
            <span class="font-sample" style="font-family:'${fontEsc(f.family).replace(/'/g, "")}'">Zażółć gęślą</span>
            <span class="font-meta">${fontEsc(f.family)} <span class="text-muted">${fontEsc(f.style)} &middot; ${fontEsc(f.file)}</span>
                ${f.polish ? "" : `<span class="font-warn" title="${_h("The font has no glyphs for some Polish letters")}">${_h("no Polish")}</span>`}</span>
            <button class="copy-btn danger" data-font-file="${fontEsc(f.file)}">${_h("Remove")}</button>
        </div>`).join("")
        + (files.length > FONTS_SHOWN + 1 ? `<button type="button" class="link-btn fonts-more" id="fontsMoreBtn">${folded
            ? escapeHtml(_n(files.length, "Show all {n} fonts", "Show all {n} fonts")) : _h("Show fewer")}</button>` : "");
    const loadSample = (f, i) => {                // the sample line in the font itself (it is not installed in the system)
        const face = new FontFace(`okt-user-font-${i}`, `url(${API_BASE}/fonts/user/${encodeURIComponent(f.file)}/data)`);
        face.load().then((loaded) => {
            document.fonts.add(loaded);
            const sample = list.querySelectorAll(".font-sample")[i];
            if (sample) sample.style.fontFamily = `okt-user-font-${i}`;
        }).catch(() => { /* keep the fallback font */ });
    };
    files.forEach((f, i) => { if (!folded || i < FONTS_SHOWN) loadSample(f, i); });
    document.getElementById("fontsMoreBtn")?.addEventListener("click", () => {
        fontsExpanded = !fontsExpanded;
        renderUserFonts(files);
    });
    list.querySelectorAll("[data-font-file]").forEach((btn) => btn.addEventListener("click", async () => {
        if (!(await askOk(_("Remove the font file {file} from the app's font folder?\n\nBubbles that use this font fall back to the default font.", { file: btn.dataset.fontFile }),
            { ok: _("Remove"), danger: true }))) return;
        try {
            await api.fonts.remove(btn.dataset.fontFile);
            await initFonts(null, true);
        } catch (e) {
            notify(_("Couldn't remove: {error}", { error: e.message }));
        }
    }));
}

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

document.getElementById("addFontBtn")?.addEventListener("click", () => document.getElementById("fontFileInput").click());
document.getElementById("fontFileInput")?.addEventListener("change", async (e) => {
    const status = document.getElementById("fontStatus");
    const added = [];
    for (const file of e.target.files) {
        try {
            const info = await api.fonts.upload(file.name, await fileToBase64(file));
            added.push(`${info.family} ${info.style}${info.polish ? "" : ` ${_("(no Polish letters!)")}`}`);
        } catch (err) {
            added.push(`${file.name}: ${err.message}`);
        }
    }
    e.target.value = "";
    status.textContent = added.join("; ");
    await initFonts(null, true);
});
document.getElementById("openFontFolderBtn")?.addEventListener("click", async () => {
    try {
        await api.system.openPath(fontFolder);
    } catch (e) {
        notify(_("Couldn't open: {error}", { error: e.message }));
    }
});
document.getElementById("refreshFontsBtn")?.addEventListener("click", () => initFonts(null, true));

async function saveTypesetting() {
    try {
        await api.settings.updateOcrOptions({
            typesetting_font: document.getElementById("typesettingFontInput").value.trim(),
            typesetting_uppercase: document.getElementById("typesettingUpperCheckbox").checked,
            typesetting_shape_fit: document.getElementById("typesettingShapeCheckbox").checked,
        });
        markClean("typesetting", `${savedNow()} - ${_("the next preview / export uses it.")}`);
        return true;
    } catch (e) {
        return saveFailed("typesetting", e);
    }
}

/* ----------------------- OCR engine (core/ocr_runtime.py) ----------------------- */

document.getElementById("saveOcrEngineBtn")?.addEventListener("click", () => runSave("engine"));

async function saveOcrEngine() {
    try {
        await api.settings.updateOcrEngine({
            ocr_device: document.getElementById("ocrDeviceSelect").value,
            ocr_det_model: document.getElementById("ocrDetModelSelect").value,
            ocr_cpu_threads: document.getElementById("ocrThreadsInput").value.trim() || 0,
            ocr_mkldnn: document.getElementById("ocrMkldnnCheckbox").checked,
        });
        markClean("engine", `${savedNow()} - ${_("restart the backend to load the OCR with these settings.")}`);
        return true;
    } catch (e) {
        return saveFailed("engine", e);
    }
}

const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** What the running OCR uses + the last self-test report. */
async function loadOcrRuntime() {
    const now = document.getElementById("ocrRuntimeNow");
    const box = document.getElementById("ocrSelftestReport");
    let info;
    try {
        info = await api.system.ocrRuntime();
    } catch (e) {
        now.textContent = _("Couldn't ask the backend: {error}", { error: e.message });
        return;
    }
    const rt = info.runtime;
    now.innerHTML = rt
        ? _h("Now: {device} ({reason}), detection {model}, oneDNN {onednn}, threads {threads} - {paddle}", {
            device: `<b>${escapeHtml(rt.device.toUpperCase())}</b>`, reason: escapeHtml(tr(rt.reason)),
            model: `<b>${escapeHtml(rt.det_model)}</b>`, onednn: rt.mkldnn ? _h("on") : _h("off"),
            threads: rt.threads || _h("automatic"), paddle: escapeHtml(info.paddle) })
        : _h("The OCR is not loaded in this run yet - {paddle}", { paddle: escapeHtml(info.paddle) });
    const r = info.selftest;
    if (!r) return;
    const mark = (s) => (s.ok ? _h("OK") : s.crash ? _h("CRASH") : _h("FAILED"));
    const advice = (a) => escapeHtml(selftestAdvice(a));
    box.innerHTML = `${escapeHtml(r.time || "")} - ${escapeHtml(r.cpu || "")}, RAM ${r.ram_total_gb ?? "?"} GB<br>`
        + (r.steps || []).map((s) => `${escapeHtml(SELFTEST_STEPS[s.step] || s.step)}: <b>${mark(s)}</b> (${s.seconds}s${s.peak_mb ? `, ${s.peak_mb} MB` : ""})`).join(" &middot; ")
        + ((r.advice || []).length ? `<ul style="margin:6px 0 0 18px; padding:0;">${r.advice.map((a) => `<li>${advice(a)}</li>`).join("")}</ul>` : "");
}

/** The self-test's steps (backend/scripts/ocr_selftest.py STEPS) - the report names them in English. */
const SELFTEST_STEPS = {
    "opencv": "OpenCV + numpy",
    "paddle": _("Paddle tensor maths (CPU)"),
    "torch_paddle": _("torch + Paddle in one process"),
    "ocr_mobile": _("OCR model, mobile detection, small image"),
    "ocr_server": _("OCR model, server detection, small image"),
    "ocr_page": _("OCR on a page-sized image, the model the app uses"),
};

/**
 * The self-test's advice (backend/scripts/ocr_selftest.py _advice - English, also in reports written before) in the
 * language of the page: the known texts word for word, the RAM one by its numbers; anything else stays as written.
 */
const SELFTEST_ADVICE = {
    "Both opencv-python and opencv-contrib-python are installed - they overwrite the same cv2 module (whichever was installed last wins, an update can silently swap it). Stop the backend, then keep ONE: pip uninstall -y opencv-python opencv-contrib-python && pip install opencv-contrib-python==4.10.0.84":
        _("Both opencv-python and opencv-contrib-python are installed - they overwrite the same cv2 module (whichever was installed last wins, an update can silently swap it). Close the program, then keep ONE: {cmd}", { cmd: "pip uninstall -y opencv-python opencv-contrib-python && pip install opencv-contrib-python==4.10.0.84" }),
    "Both paddlepaddle and paddlepaddle-gpu are installed - uninstall both and install the one for this machine.":
        _("Both paddlepaddle and paddlepaddle-gpu are installed - uninstall both and install the one for this machine."),
    "Every step passed. If the app still crashes, run with --image on the page that crashed.":
        _("Every step passed. If the program still crashes, run the test again with {opt} and the page it crashed on.", { opt: "--image" }),
    "OpenCV / numpy itself fails: reinstall them (one opencv package, numpy from setup/requirements_cpu_only.txt).":
        _("OpenCV / numpy itself fails: reinstall them (one opencv package, numpy from {file}).", { file: "setup/requirements_cpu_only.txt" }),
    "Paddle fails before any OCR model: this Paddle build does not run on this CPU / Python. Install the pinned version from setup/requirements_cpu_only.txt (the one tested with this project).":
        _("Paddle fails before any OCR model: this Paddle build does not run on this CPU / Python. Install the pinned version from {file} (the one tested with this project).", { file: "setup/requirements_cpu_only.txt" }),
    "torch and Paddle crash in ONE process (two OpenMP runtimes). Set ocr_device to \"cpu\" in Settings > OCR engine (it sets KMP_DUPLICATE_LIB_OK) or install the CPU builds from setup/requirements_cpu_only.txt.":
        _("torch and Paddle crash in ONE process (two OpenMP runtimes). Set the device to CPU in Settings > OCR engine or install the CPU builds from {file}.", { file: "setup/requirements_cpu_only.txt" }),
    "The mobile detection model works and the server one does not: Settings > OCR engine > Detection model: mobile.":
        _("The mobile detection model works and the server one does not: Settings > OCR engine > Detection model: mobile."),
    "This run tested the CPU path only, but paddlepaddle-gpu is installed. With Settings > OCR engine > Device = Automatic (or GPU) the app runs the OCR on the graphics card, so this CPU crash does not affect it. Do NOT install the CPU Paddle from setup/requirements_cpu_only.txt on this machine - it would replace the GPU build. To check the GPU path: Device = Automatic, then run the self-test again without --cpu.":
        _("This run tested the CPU path only, but paddlepaddle-gpu is installed. With Settings > OCR engine > Device = Automatic (or GPU) the program runs the OCR on the graphics card, so this CPU crash does not affect it. Do NOT install the CPU Paddle from {file} on this machine - it would replace the GPU build. To check the GPU path: Device = Automatic, then run the self-test again without {opt}.", { file: "setup/requirements_cpu_only.txt", opt: "--cpu" }),
    "The OCR model crashes while basic Paddle works. Try the pinned Paddle version from setup/requirements_cpu_only.txt, fewer threads (--threads 1) and oneDNN off.":
        _("The OCR model crashes while basic Paddle works. Try the pinned Paddle version from {file}, fewer threads ({opt}) and oneDNN off.", { file: "setup/requirements_cpu_only.txt", opt: "--threads 1" }),
};

function selftestAdvice(text) {
    if (SELFTEST_ADVICE[text]) return SELFTEST_ADVICE[text];
    const ram = /^The OCR used (\d+) MB of ([\d.]+) GB RAM/.exec(text || "");
    if (ram) return _("The OCR used {mb} MB of {gb} GB RAM - close browser tabs / other programs, use the mobile model.", { mb: ram[1], gb: ram[2] });
    return text;
}

/*
 * Settings > Correction memory: is the local embedding model really working? The health banner's "Check if it works
 * now" link opens Settings at #memory, which runs the test at once. The test loads the model if needed, so a load
 * that failed at start (e.g. no network for a moment) is retried; a pass removes the banner's now outdated row.
 */
const EMBEDDER_STATES = { idle: _("not loaded yet (loads at the first translation)"), loading: _("loading…"), ready: _("ready"), error: _("failed to load"),
                          off: _("not loaded (memory switched off, or its download paused)") };

/** Memory switched off: the tuning below does nothing - dimmed, and the test button with it. */
function updateMemoryOnDependents() {
    const on = document.getElementById("memoryOnCheckbox").checked;
    document.getElementById("memory").classList.toggle("memory-off", !on);
}

// switching the memory OFF says what is lost first (a click on the box; the autosave below saves the answer)
document.getElementById("memoryOnCheckbox").addEventListener("click", async (e) => {
    const box = e.currentTarget;
    if (box.checked) return;                                   // switched on: nothing to confirm
    e.preventDefault();                                        // stays on until the answer
    const ok = await askOk(_("Switch the correction memory off?\n\n- the AI gets no examples from your earlier corrections (glossary terms still apply),\n- corrections saved while it is off are not remembered - switching it on later does not bring them back,\n- the memory model is not downloaded or loaded (saves ~90 MB of disk and about 0.5 GB of RAM).\n\nWhat the memory already has stays."), { ok: _("Switch off") });
    if (!ok) return;
    box.checked = false;
    box.dispatchEvent(new Event("change"));
});
document.getElementById("memoryOnCheckbox").addEventListener("change", () => {
    updateMemoryOnDependents();
    setTimeout(loadEmbedderState, 1500);                       // switched on: its load / download has started
});

function describeEmbedder(s) {
    const where = s.source === "disk" ? _("from disk") : s.source === "internet" ? _("downloaded") : "";
    const how = where && s.seconds != null ? _("{where} in {s} s", { where, s: s.seconds }) : where;
    return _h("Memory model {model}: {state}", { model: `<b>${escapeHtml(s.model)}</b>`, state: escapeHtml(EMBEDDER_STATES[s.state] || s.state) })
        + (s.state === "ready" && how ? ` (${escapeHtml(how)})` : "");
}

async function loadEmbedderState() {
    const el = document.getElementById("embedderState");
    try {
        el.innerHTML = describeEmbedder(await api.system.embedder());
    } catch (e) {
        el.textContent = _("Memory model: couldn't ask the backend ({error})", { error: e.message });
    }
}

async function testEmbedder() {
    const btn = document.getElementById("embedderTestBtn");
    const box = document.getElementById("embedderTestResult");
    btn.disabled = true;
    showKeyResult(box, { busy: _("Testing the memory model (the first load can take up to half a minute)…") });
    try {
        const r = await api.system.embedderTest();
        box.classList.remove("busy");
        box.classList.add(r.ok ? "ok" : "err");
        if (r.ok) {
            box.innerHTML = `<b>✓ ${_h("Works")}</b> - ${_h("memory hints and saving corrections are available.")}`
                + `<div class="key-hint">${_h("Similar lines {similar} vs unrelated {unrelated} (cosine), {dim}-dim vectors, test {s} s.",
                    { similar: r.similar, unrelated: r.unrelated, dim: r.dim, s: r.test_seconds })}</div>`;
            document.querySelector('#healthBanner [data-code="embedder_failed"]')?.remove();
            const banner = document.getElementById("healthBanner");
            if (banner && !banner.children.length) banner.remove();
        } else {
            const step = { load: _("Model doesn't load"), embed: _("Model loaded, but can't embed text"), compare: _("Model gives wrong results") }[r.step] || _("Failed");
            // "compare" = the title says it all; the other steps end with the library's own error
            box.innerHTML = `<b>✗ ${escapeHtml(step)}</b>${r.step === "compare" ? "" : ` - ${escapeHtml(r.message)}`}`
                + `<div class="key-hint">${r.step === "load"
                    ? _h("Without the model on disk it has to be downloaded once (huggingface.co) - check the internet / VPN / firewall and press Test again.")
                    : _h("Delete the model cache in Storage & uninstall and restart the backend.")}</div>`;
        }
    } catch (e) {
        showKeyResult(box, { ok: false, kind: "error", message: e.message });
    } finally {
        btn.disabled = false;
        loadEmbedderState();
    }
}

/* ----------------------------- optional AI redraw model (Settings > Add-ons) ----------------------------- */

/*
 * Install downloads big-LaMa once (backend services/lama_service.py checks its MD5) - only then the editor's clean
 * tools list "Redraw (AI)". While it downloads: a progress bar, polled every second, and Cancel; leaving the page
 * does not stop it. Remove = the same delete as in Storage & uninstall. Sizes in binary MB, like Windows Explorer and
 * the Storage list (the button once said 196 MB and the page text 205 MB for the same file).
 */
let lamaPoll = null;
let lamaFailedPolls = 0;

function renderLama(s) {
    const install = document.getElementById("lamaInstallBtn");
    const cancel = document.getElementById("lamaCancelBtn");
    const remove = document.getElementById("lamaRemoveBtn");
    const bar = document.getElementById("lamaProgress");
    const info = document.getElementById("lamaState");
    if (!install || !info) return;
    const mb = (b) => `${Math.round(b / (1024 * 1024))} MB`;
    install.classList.toggle("hidden", !!s.installed || !!s.downloading);
    cancel.classList.toggle("hidden", !s.downloading);
    remove.classList.toggle("hidden", !s.installed);
    bar.classList.toggle("hidden", !s.downloading);
    install.disabled = false;
    cancel.disabled = !!s.cancelling;
    if (s.installed) {
        info.textContent = _("✓ Installed - in the editor: the arrow next to Clean area > Redraw (AI).");
    } else if (s.downloading) {
        const pct = s.total ? Math.floor((100 * s.done) / s.total) : 0;
        bar.value = pct;
        info.textContent = s.cancelling ? _("Cancelling…")
            : s.done ? _("Downloading {done} of {total} ({pct}%) - you can keep working meanwhile.", { done: mb(s.done), total: mb(s.total), pct })
            : _("Connecting to github.com… ({s} s - gives up after 30 s without data)", { s: Math.round(s.seconds || 0) });
    } else {
        install.textContent = s.error ? _("Try again") : _("Install ({size})", { size: mb(s.bytes || 205669692) });
        info.textContent = s.error ? _("✗ Download failed: {error}", { error: s.error }) : _("Not installed.");
    }
    clearTimeout(lamaPoll);
    if (s.downloading) lamaPoll = setTimeout(loadLama, 1000);
}

async function loadLama() {
    try {
        renderLama(await api.system.lama());
        lamaFailedPolls = 0;
    } catch (e) {
        const info = document.getElementById("lamaState");
        if (info) info.textContent = _("State unknown - is the app still running? ({error})", { error: e.message });
        if (++lamaFailedPolls < 30) lamaPoll = setTimeout(loadLama, 2000);   // a backend restart: pick the state up again
    }
}

document.getElementById("lamaInstallBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("lamaInstallBtn");
    btn.disabled = true;
    try {
        renderLama(await api.system.lamaInstall());
    } catch (e) {
        btn.disabled = false;
        document.getElementById("lamaState").textContent = `✗ ${e.message}`;
    }
});
document.getElementById("lamaCancelBtn")?.addEventListener("click", async () => {
    try {
        renderLama(await api.system.lamaCancel());
    } catch (e) {
        document.getElementById("lamaState").textContent = `✗ ${e.message}`;
    }
});
document.getElementById("lamaRemoveBtn")?.addEventListener("click", async () => {
    if (!(await askOk(_("Remove the Redraw (AI) model (196 MB)?\n\nAreas already redrawn on pages stay as they are until the page image is rebuilt; then they are cleaned like Clean area. Install brings it back."),
        { ok: _("Remove"), danger: true }))) return;
    try {
        const res = await api.system.storageDelete("models_lama");
        await loadLama();
        document.getElementById("lamaState").textContent = `${freedText(res)} ${_("Not installed now.")}`;
    } catch (e) {
        document.getElementById("lamaState").textContent = _("Not removed: {error}", { error: e.message });
    }
    if (document.getElementById("storageList").children.length) loadStorage();
});
loadLama();

document.getElementById("embedderTestBtn")?.addEventListener("click", testEmbedder);
loadEmbedderState();
if (location.hash === "#memory") testEmbedder();

// section -> save function; always called through runSave (autosave, Save buttons, retry, leaving the page).
// A save function returns true when stored; on a failed request it returns saveFailed(section, e).
const SAVERS = {
    translation: saveTranslation, memory: saveMemorySettings, ocr: saveOcrOptions, engine: saveOcrEngine,
    typesetting: saveTypesetting, ignore: saveIgnorePatterns,
};

/* ----------------------------- storage & uninstall ----------------------------- */

/*
 * Settings > Storage & uninstall (backend: services/storage_service.py). Counting the folders takes a few seconds (the
 * program folder holds the Python environment), so it runs on "Check sizes" or when the page is opened at #storage -
 * not on every visit of Settings. Only caches / logs / spare copies have a Delete button; the work is shown, never deleted.
 */
const STORAGE_GROUPS = [
    ["work", _("Your work"), _("never deleted from the app")],
    ["cache", _("Caches, logs and spare copies"), _("safe to delete - they come back by themselves")],
    ["program", _("The program"), ""],
];

/** What a deletion freed (services/storage_service.py delete_item: freed, kept). */
function freedText(r) {
    return _("Freed {size}.", { size: formatBytes(r.freed) })
        + (r.kept ? ` ${_n(r.kept, "{n} file in use was kept - delete again after restarting the program.",
            "{n} files in use were kept - delete again after restarting the program.")}` : "");
}

function formatBytes(n) {
    if (!n) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

async function loadStorage() {
    const status = document.getElementById("storageStatus");
    const btn = document.getElementById("storageScanBtn");
    btn.disabled = true;
    status.textContent = _("Counting… (the program folder can take a few seconds)");
    try {
        const report = await api.system.storage();
        renderStorage(report);
        const total = report.items.reduce((sum, i) => sum + (i.bytes || 0), 0);
        const approx = report.items.some((i) => i.approx);       // a count stopped by the time limit: "at least"
        status.textContent = _("{size} in all - checked {time}", {
            size: `${approx ? "≥ " : ""}${formatBytes(total)}`, time: new Date().toLocaleTimeString(locale()) });
        document.getElementById("storageAllTotal").textContent = `- ${approx ? "≥ " : ""}${formatBytes(total)}`;
    } catch (e) {
        status.textContent = _("Couldn't check: {error}", { error: e.message });
    } finally {
        btn.disabled = false;
    }
}

/* folded groups of the list (a click on the group title), remembered in this browser - the list got long.
   "__all" = the whole list folded (the "Folders and sizes" line above the groups). */
const STORAGE_FOLD_KEY = "okt-storage-folded";
const STORAGE_FOLD_ALL = "__all";

function foldedStorageGroups() {
    try { return new Set(JSON.parse(localStorage.getItem(STORAGE_FOLD_KEY) || "[]")); } catch { return new Set(); }
}

function rememberStorageFold(group, open) {
    const now = foldedStorageGroups();
    if (open) now.delete(group); else now.add(group);
    try { localStorage.setItem(STORAGE_FOLD_KEY, JSON.stringify([...now])); } catch { /* private mode */ }
}

document.getElementById("storageAll")?.addEventListener("toggle", (e) => rememberStorageFold(STORAGE_FOLD_ALL, e.target.open));

function renderStorage(report) {
    const list = document.getElementById("storageList");
    list.innerHTML = "";
    const folded = foldedStorageGroups();
    const all = document.getElementById("storageAll");
    all.classList.remove("hidden");
    all.open = !folded.has(STORAGE_FOLD_ALL);
    for (const [group, title, sub] of STORAGE_GROUPS) {
        const items = report.items.filter((i) => i.group === group);
        if (!items.length) continue;
        const bytes = items.reduce((sum, i) => sum + (i.bytes || 0), 0);
        const fold = document.createElement("details");
        fold.className = "storage-fold";
        fold.open = !folded.has(group);
        fold.innerHTML = `<summary class="storage-group">${escapeHtml(title)}${sub ? ` <span class="text-muted">- ${escapeHtml(sub)}</span>` : ""}
            <span class="storage-group-size">${items.some((i) => i.approx) ? "≥ " : ""}${formatBytes(bytes)}</span></summary>`;
        items.forEach((item) => fold.appendChild(storageRow(item)));
        fold.addEventListener("toggle", () => rememberStorageFold(group, fold.open));
        list.appendChild(fold);
    }
    const folders = document.getElementById("uninstallFolders");
    folders.innerHTML = "";
    for (const f of report.uninstall_folders || []) {
        const line = document.createElement("div");
        line.className = "uninstall-folder";
        line.innerHTML = `<span>${escapeHtml(tr(f.title))}</span><code class="text-mono">${escapeHtml(f.path)}</code>`;
        const open = document.createElement("button");
        open.className = "copy-btn"; open.textContent = _("Open");
        open.addEventListener("click", () => openStoragePath(f.path));
        line.appendChild(open);
        folders.appendChild(line);
    }
}

function storageRow(item) {
    const row = document.createElement("div");
    row.className = `storage-row group-${item.group}` + (item.exists ? "" : " missing");
    // the item texts are fixed English texts of services/storage_service.py - in the language files too (check_lang.py
    // collects them from there), so tr() finds them
    const size = item.exists
        ? `${item.approx ? "≥ " : ""}${formatBytes(item.bytes)}<small>${escapeHtml(_n(item.files, "{n} file", "{n} files"))}</small>`
        : `<small>${escapeHtml(item.missing ? tr(item.missing) : _("nothing here"))}</small>`;
    const notes = [item.extra_bytes ? `${formatBytes(item.extra_bytes)} ${escapeHtml(tr(item.extra_label))}` : "",
                   item.shared ? escapeHtml(tr(item.shared_note)) : "", escapeHtml(tr(item.note)),
                   item.deletable ? "" : escapeHtml(tr(item.keep))].filter(Boolean);
    row.innerHTML = `
        <div class="storage-main">
            <div class="storage-title">${escapeHtml(tr(item.title))}</div>
            <div class="text-muted storage-what">${escapeHtml(tr(item.what))}</div>
            <code class="storage-path text-mono">${escapeHtml(item.folder)}${item.count > 1 ? ` <span class="text-muted">${escapeHtml(_n(item.count, "({n} item)", "({n} items)"))}</span>` : ""}</code>
            ${notes.map((n) => `<div class="storage-note">${n}</div>`).join("")}
        </div>
        <div class="storage-size">${size}</div>
        <div class="storage-actions"></div>`;
    const actions = row.querySelector(".storage-actions");
    if (item.exists) {
        const open = document.createElement("button");
        open.className = "copy-btn"; open.textContent = _("Open");
        open.title = _("Show in the file explorer");
        open.addEventListener("click", () => openStoragePath(item.folder));
        actions.appendChild(open);
    }
    if (item.deletable && item.exists && item.bytes > 0) {
        const del = document.createElement("button");
        del.className = "danger"; del.textContent = _("Delete…");
        del.addEventListener("click", async () => {
            const text = _("Delete \"{name}\" ({size})?", { name: tr(item.title), size: formatBytes(item.bytes) }) + `\n\n${tr(item.what)}`
                + (item.shared ? `\n\n${tr(item.shared_note)}` : "") + (item.note ? `\n\n${tr(item.note)}` : "");
            if (!(await askOk(text, { ok: _("Delete"), danger: true }))) return;
            del.disabled = true;
            try {
                const res = await api.system.storageDelete(item.id);
                document.getElementById("storageStatus").textContent = `${tr(item.title)}: ${freedText(res)}`;
            } catch (e) {
                document.getElementById("storageStatus").textContent = _("Not deleted: {error}", { error: e.message });
            }
            const message = document.getElementById("storageStatus").textContent;
            if (item.id === "models_lama") loadLama();      // Settings > Add-ons shows "Install" again
            await loadStorage();
            document.getElementById("storageStatus").textContent = message;
        });
        actions.appendChild(del);
    }
    return row;
}

async function openStoragePath(path) {
    try {
        await api.system.openPath(path);
    } catch (e) {
        notify(_("Couldn't open: {error}", { error: e.message }));
    }
}

document.getElementById("storageScanBtn")?.addEventListener("click", loadStorage);
if (location.hash === "#storage") loadStorage();
// a link to #storage inside the page (Add-ons, Redraw note) counts the sizes too, as opening Settings at #storage does
window.addEventListener("hashchange", () => {
    if (location.hash === "#storage" && !document.getElementById("storageList").children.length) loadStorage();
});
document.getElementById("uninstallBox")?.addEventListener("toggle", (e) => {
    if (e.target.open && !document.getElementById("storageList").children.length) loadStorage();
});
// "Start the uninstall": the backend opens backend/uninstall.py in its own console, waiting for this app to close
// (POST /system/uninstall/start, --wait-pid). The list and the confirmation are there - nothing moves from here.
document.getElementById("uninstallStartBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;                 // null after the first await
    const ok = await askOk(_("Start the uninstall?\n\nA new window opens and waits. Then close OpenKeyTranslate: the window lists everything the app keeps on this computer, and nothing is moved before you confirm there (to the Recycle Bin). Your projects and the database are not marked. Closing that window instead cancels the uninstall."),
        { ok: _("Open the uninstall window"), danger: true });
    if (!ok) return;
    btn.disabled = true;
    try {
        await api.system.uninstallStart((locale() || "en").slice(0, 2));
        notify(_("The uninstall window is open (it may be behind this one). Now close OpenKeyTranslate - the list appears there."));
    } catch (err) {
        notify(_("The uninstall window could not be opened: {error}", { error: err.message }));
    } finally {
        btn.disabled = false;
    }
});

/* OCR debug view in the editor (js/editor-ocrdebug.js) - a browser-local preference like the spellcheck switch */
const OCR_DEBUG_KEY = "okt-ocr-debug";
const ocrDebugCheckbox = document.getElementById("ocrDebugSettingCheckbox");
if (ocrDebugCheckbox) {
    ocrDebugCheckbox.checked = localStorage.getItem(OCR_DEBUG_KEY) === "1";
    ocrDebugCheckbox.addEventListener("change", () => {
        localStorage.setItem(OCR_DEBUG_KEY, ocrDebugCheckbox.checked ? "1" : "0");
    });
}

/* Merge dialog: "Translate the merged bubble again" ticked by default or not (js/editor-merge.js, same key; off unless set) */
const MERGE_RETRANSLATE_KEY = "okt-merge-retranslate";
const mergeRetranslateCheckbox = document.getElementById("mergeRetranslateSettingCheckbox");
if (mergeRetranslateCheckbox) {
    try { mergeRetranslateCheckbox.checked = localStorage.getItem(MERGE_RETRANSLATE_KEY) === "1"; } catch { /* private mode */ }
    mergeRetranslateCheckbox.addEventListener("change", () => {
        try { localStorage.setItem(MERGE_RETRANSLATE_KEY, mergeRetranslateCheckbox.checked ? "1" : "0"); } catch { /* private mode */ }
    });
}
