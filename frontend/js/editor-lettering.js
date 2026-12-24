/**
 * @file frontend/js/editor-lettering.js
 * @description Lettering mode of the editor: placing the translated text on the page. The same page, list and
 * zoom as Translate mode; one button under the image (or the toggleMode shortcut) switches between them.
 *
 * - The clean page with every text over it as a picture of its own, drawn by the export's code - what you see is what an
 *   export writes. Dragging, resizing, turning, lining up, the magnet, several texts at once: js/editor-lettering-stage.js.
 * - The side panel sets size, font, alignment, rotation, colours... of the selected text or of ALL selected ones. A
 *   change is stored in each bubble's "layout" (PATCH .../layout); Ctrl+Z takes the last one back.
 * - The words are edited on the page: a double-click on a text (js/editor-inline.js) -> changeWords.
 * - Font, bold / italic, letters and outline can be made the PROJECT's style ("Use in whole project", stored in the
 *   project folder - services/project_prefs.py): every bubble without a style of its own uses it, also on pages
 *   processed later and in exports. (Before 2026-11-05 the style "carried over" in the browser only to bubbles the
 *   user opened, so the rest of the project kept the default font.)
 * - Letters are white by default on a dark text area (auto_color from GET /layout).
 * - Moving to another page in Lettering mode: a page whose bubbles are not all reviewed (edited / accepted marker)
 *   switches to Translate - reviewing comes first; in Translate mode nothing switches by itself.
 * editor.js wires its own functions in through initLettering().
 */

import { api, API_BASE } from "./api.js";
import { pageId, state, el, escapeHtml, showToast, showExported } from "./editor-shared.js";
import { askOk } from "./dialogs.js";
import { _, _n, _h, escHtml } from "./lang.js";
import { renderMergeBar } from "./editor-merge.js";
import { initStage, renderStage, clearStage, settleStage, previewLook, selectedIds, pickAll, dropPicks, lineUp, spaceOut,
         toPageMiddle, snapOn, setSnap, lineUpByFirst, setLineUpByFirst } from "./editor-lettering-stage.js";

const MODE_KEY = "okt-editor-mode";
const EXPORT_KEY = "okt-export-options";

/** Callbacks from editor.js: select(i), rerender(), refreshImage(), rightImage() (another page image only when the mode
 *  needs one), saveIfChanged(), saveWords(bubble, text), acceptOpen(), status(bubble), navigate(dir), shortcutLabel(actionId), renderReview(slot)
 *  (page review controls, js/editor-review.js). */
let hooks = {};

export function initLettering(editorHooks) {
    hooks = editorHooks;
    try { state.mode = localStorage.getItem(MODE_KEY) === "lettering" ? "lettering" : "translate"; } catch { state.mode = "translate"; }
    state.layout = {};
    initStage({
        select: hooks.select,
        rerender: hooks.rerender,
        change: changeLayouts,
        changeByLook,
        preview: async (items) => (await api.pages.previewLayout(pageId, items)).bubbles,
    });
}

export function isLettering() {
    return state.mode === "lettering";
}

/* ------------------------------------------------------------------ mode */

/**
 * Why Lettering can not be opened on this page right now, or null. ONE rule for the switch, the shortcut and a page
 * load: the page must be processed and every bubble that is not skipped must be reviewed (accepted or edited) -
 * Lettering places the final text, so an unreviewed bubble would be typeset with a draft (or with nothing).
 */
function letteringBlocker() {
    if (document.getElementById("editorLayout")?.classList.contains("hidden")) return { message: _("This page is not processed yet.") };
    const open = state.bubbles.filter((b) => !b.skip && !hooks.status(b));
    if (!open.length) return null;
    const untranslated = open.filter((b) => !(b.translation || "").trim()).length;
    const n = open.length;
    const current = state.selectedIndex === null ? null : state.bubbles[state.selectedIndex];
    const without = untranslated ? _("({n} without a translation)", { n: untranslated }) : "";
    return {
        message: (_n(n, "{n} bubble not reviewed yet {without} - accept or edit it first.",
                     "{n} bubbles not reviewed yet {without} - accept or edit them first.", { without })).replace(/\s+/g, " "),
        first: state.bubbles.indexOf(open[0]),
        // only the bubble that is open in the panel is left (the user read it and switches - like moving on with ->)
        onlyOpen: n === 1 && open[0] === current && !!(current.translation || "").trim(),
    };
}

export async function setMode(mode, { quiet = false } = {}) {
    if (mode === state.mode) return;
    // typed text first: it used to be checked BEFORE saving, so an edited last bubble blocked the switch
    if (!(await hooks.saveIfChanged())) return;
    if (mode === "lettering") {
        let blocked = letteringBlocker();
        if (blocked?.onlyOpen) {
            // the last bubble is open and unchanged: switching modes = moving on from it, as the arrow does
            const n = state.selectedIndex + 1;
            if (await hooks.acceptOpen()) {
                blocked = letteringBlocker();
                if (!blocked) {
                    showToast(_("Bubble {n} accepted - Lettering", { n }), 2200);
                    quiet = true;
                }
            }
        }
        if (blocked) {
            // stay in Translate (the view does not change); offer a jump to the first bubble that needs the review
            showToast(_("Lettering: {message}", { message: blocked.message }), 5000, blocked.first >= 0 && blocked.first !== undefined
                ? { label: _("Show it"), run: () => hooks.select(blocked.first) } : null);
            renderModeBar();
            return;
        }
    }
    await layoutSaved();
    state.mode = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* this page only */ }
    await enterCurrentMode();
    if (!quiet) showToast(mode === "lettering" ? _("Lettering: drag the texts on the page") : _("Translate: review and edit the text"), 2200);
}

export function toggleMode() {
    return setMode(isLettering() ? "translate" : "lettering");
}

/** Apply state.mode after a page load or a switch: preview image, text areas, panel, mode bar. */
export async function enterCurrentMode() {
    document.body.classList.toggle("lettering-mode", isLettering());
    renderModeBar();            // before the wait below: a page that opens is fitted to the space the bar leaves
    if (isLettering()) {
        if (state.previewBeforeLettering === undefined) state.previewBeforeLettering = !!state.preview;
        state.preview = !state.letteringTextHidden;     // Preview text off in Lettering = the clean page under the boxes
        state.mergePicks = [];                          // Shift+click picks texts here, not bubbles to merge
        renderMergeBar();
        await loadLayout();
    } else {
        if (state.previewBeforeLettering !== undefined) state.preview = state.previewBeforeLettering;
        state.previewBeforeLettering = undefined;
        state.layout = {};
        state.letterPicks = [];
        undoSteps.length = 0;
        clearStage();
    }
    document.getElementById("previewBtn")?.classList.toggle("primary", !!state.preview);
    hooks.rightImage();
    hooks.rerender();
}

/** Lettering mode on a page that is not fully reviewed: back to Translate (called after a page is loaded). */
export async function checkReviewedOnLoad() {
    if (!isLettering()) return enterCurrentMode();
    const blocked = letteringBlocker();
    if (blocked) {
        state.mode = "translate";
        try { localStorage.setItem(MODE_KEY, "translate"); } catch { /* ignore */ }
        await enterCurrentMode();
        showToast(_("Switched to Translate: {message}", { message: blocked.message }), 5000);
        return;
    }
    await enterCurrentMode();
}

/** The clean page changed (a clean tool, Skip...): the letters' automatic colour may follow it. */
export async function reloadLayout() {
    if (!isLettering()) return;
    await layoutSaved();
    await loadLayout();
    redraw();
}

async function loadLayout() {
    if (state.projectId && state.projectStyleFor !== state.projectId) {
        try {
            state.projectStyle = (await api.projects.prefs(state.projectId)).lettering_style || {};
            state.projectStyleFor = state.projectId;
        } catch { state.projectStyle = state.projectStyle || {}; }
    }
    try {
        const { bubbles } = await api.pages.layout(pageId);
        drawn = placementsById(bubbles);
        state.layout = { ...drawn };
        // false = a backend started before the texts were pictures of their own (the page image has them drawn in)
        state.letterLayers = bubbles.every((p) => "text_image" in p);
    } catch (e) {
        state.layout = {};
        if (state.bubbles.some((b) => !b.skip && (b.translation || "").trim())) showToast(_("Text areas: {error}", { error: e.message }), 4000);
    }
}

/* ------------------------------------------------------------------ mode bar under the image */

function exportOptions() {
    try {
        return { content: "translated", format: "png", quality: 92, ...JSON.parse(localStorage.getItem(EXPORT_KEY) || "{}") };
    } catch {
        return { content: "translated", format: "png", quality: 92 };
    }
}

function renderModeBar() {
    const bar = document.getElementById("modeBar");
    if (!bar) return;
    const opts = exportOptions();
    const what = { translated: _("with text"), clean: _("clean"), both: _("with text + clean") }[opts.content] || _("with text");
    const toggleKey = hooks.shortcutLabel("toggleMode");
    const exportKey = hooks.shortcutLabel("exportPage");
    const exportTip = _("Write this page into the project's exported folder ({what}, {format}) - the options are those of the last export on the project page.", { what, format: opts.format.toUpperCase() })
        + (exportKey ? ` (${exportKey})` : "") + " " + _("The arrow: another folder.");
    // the switch is used most: on the right, next to the side panel it changes; rarely used things on the left
    bar.innerHTML = `
        <span class="tool-split"><button type="button" id="exportPageBtn" title="${escHtml(exportTip)}">${_h("Export page")}</button><button type="button" id="exportPageMenuBtn" class="tool-split-arrow" title="${_h("Export this page into another folder")}" aria-haspopup="menu">&#9662;</button></span>
        <button type="button" class="link-btn" id="viewExportBtn" title="${_h("Open the last exported image of this page in a new tab")}">${_h("View export")}</button>
        <span class="review-slot" id="reviewSlot"></span>
        <span class="mode-bar-spacer"></span>
        ${toggleKey ? `<span class="text-muted mode-hint">${_h("{key} switches", { key: `<kbd>${escapeHtml(toggleKey)}</kbd>` })}</span>` : ""}
        <div class="segmented mode-switch" role="radiogroup" aria-label="${_h("Editor mode")}" title="${_h("Switch the editor mode")}${toggleKey ? ` (${escapeHtml(toggleKey)})` : ""}">
            <button type="button" data-mode="translate" class="${isLettering() ? "" : "selected"}" role="radio" aria-checked="${!isLettering()}">${_h("Translate")}</button>
            <button type="button" data-mode="lettering" class="${isLettering() ? "selected" : ""}" role="radio" aria-checked="${isLettering()}">${_h("Lettering")}</button>
        </div>`;
    bar.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    bar.querySelector("#exportPageBtn").addEventListener("click", () => exportPage());
    bar.querySelector("#exportPageMenuBtn").addEventListener("click", (e) => openExportMenu(e.currentTarget));
    bar.querySelector("#viewExportBtn").addEventListener("click", viewExport);
    hooks.renderReview?.(bar.querySelector("#reviewSlot"));
}

/** "View export": the page's last export in a new tab - or a message when there is none yet (it opened an empty
 *  tab with a JSON error before). The check is quick, so the new tab still counts as opened by the click. The tab
 *  gets the file's own address, not a blob: copy of it - the app window (backend/app_window.py) opens the app's own
 *  addresses in a second window, and the address can be reloaded after the next export. */
async function viewExport() {
    const url = `${API_BASE}/pages/${pageId}/exported`;
    try {
        const r = await fetch(url, { cache: "no-store" });
        if (r.status === 404) {
            showToast(_("This page has not been exported yet - Export page writes it (into the project's exported folder)"), 5000,
                { label: _("Export now"), run: exportPage });
            return;
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const w = window.open(`${url}?t=${Date.now()}`, "_blank");
        // in the app window (window.pywebview is there) the second window is opened by the program and window.open
        // returns null although nothing was blocked
        if (!w && !window.pywebview) showToast(_("The browser blocked the new tab - allow pop-ups for this page"), 5000);
    } catch (e) {
        showToast(_("View export: {error}", { error: e.message }), 5000);
    }
}

const EXPORT_FOLDER_KEY = "okt-export-page-folder";   // the last folder picked with the arrow next to Export page

/**
 * The arrow next to "Export page": the project's exported folder (as the button), the last folder picked here, or
 * another one (the system folder dialog). A picked folder gets <project>/<chapter>/ inside, as Export pages does.
 */
function openExportMenu(anchor) {
    document.getElementById("exportPageMenu")?.remove();
    let last = "";
    try { last = localStorage.getItem(EXPORT_FOLDER_KEY) || ""; } catch { /* private mode */ }
    const menu = document.createElement("div");
    menu.id = "exportPageMenu";
    menu.className = "cleanup-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `<div class="cleanup-menu-head">${_h("Export this page into")}</div>
        <button type="button" role="menuitem" data-where="project">${_h("Project folder")} &rsaquo; exported <span class="text-muted">${_h("(the button)")}</span></button>
        ${last ? `<button type="button" role="menuitem" data-where="last" title="${escHtml(last)}">${escapeHtml(last)} <span class="text-muted">&rsaquo; ${_h("project")} &rsaquo; ${_h("chapter")}</span></button>` : ""}
        <button type="button" role="menuitem" data-where="pick">${_h("Another folder...")}</button>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    Object.assign(menu.style, { left: `${r.left}px`, top: `${Math.max(4, r.top - menu.offsetHeight - 4)}px` });  // the bar is at the bottom
    const close = () => { menu.remove(); document.removeEventListener("mousedown", outside, true); };
    const outside = (e) => { if (!menu.contains(e.target) && e.target !== anchor) close(); };
    menu.querySelectorAll("button[data-where]").forEach((b) => b.addEventListener("click", async () => {
        close();
        if (b.dataset.where === "project") return exportPage();
        if (b.dataset.where === "last") return exportPage(last);
        let folder = "";
        try {
            folder = (await api.projects.selectFolder()).path || "";
        } catch (e) {
            showToast(_("Couldn't open the folder dialog: {error}", { error: e.message }), 5000);
            return;
        }
        if (!folder) return;                                    // dialog cancelled
        try { localStorage.setItem(EXPORT_FOLDER_KEY, folder); } catch { /* private mode */ }
        exportPage(folder);
    }));
    document.addEventListener("mousedown", outside, true);
}

/** folder: another folder than the project's exported one ("" = the project folder). */
export async function exportPage(folder = "") {
    if (!(await hooks.saveIfChanged())) return;
    await layoutSaved();
    const opts = { ...exportOptions(), path: folder || "" };
    try {
        const r = await api.pages.exportPage(pageId, opts);
        // where it went, with Copy path + Show file (selected in Explorer): the exported folder lives in the project
        // folder (AppData by default) - people did not know where to look (tester 04.12.2026)
        const files = r.files || [];
        if (files.length) showExported(files[0].replace(/[\\/][^\\/]*$/, ""), files, { fileToShow: files[0] });
        else showToast(_("Exported"), 4000);
        renderModeBar();
    } catch (e) {
        showToast(_("Export failed: {error}", { error: e.message }), 6000);
    }
}

/* ------------------------------------------------------------------ the texts on the page */

/** Every text and its frame over the page (called by editor.js renderBubbleOutlines instead of the OCR outlines). */
export function renderLetteringOverlay(scale) {
    renderStage(scale);
}

/* ------------------------------------------------------------------ changes */

const waiting = [];                 // changes on their way to the server, oldest first - shown on the page already
let drawn = {};                     // the server's last answer: every text as it is really drawn ({id: placement})
const undoSteps = [];               // [{items, words}] - what to send to take a change back, newest last
const UNDO_MOST = 50;
let queue = Promise.resolve();      // one change after another: the page JSON gets them in the order they were made

/** Resolves when every change made so far is saved (before an export, a mode switch, another page). */
export function layoutSaved() {
    return queue;
}

const placementsById = (list) => Object.fromEntries(list.map((p) => [p.bubble_id, p]));

/**
 * Change one or several texts: items = [{bubble_id, ...changes as in PATCH .../layout}]. The new values show at once
 * (showAtOnce), the server's answer replaces them. One text = one "layout" operation in the page's log, several (or a
 * change with a name of its own, `how`) = ONE "layout_bulk".
 *   shifts  {id: [dx, dy]} - the text only moves: its picture moves along without waiting
 *   say     a message with Undo, for a change of several texts
 */
function changeLayouts(items, { how = "several", shifts = null, say = "", undo = true, always = false } = {}) {
    if (!items.length) return queue;
    const job = { items, how, shifts, bulk: always || items.length > 1 };
    waiting.push(job);
    showAtOnce(job);
    redraw();
    queue = queue.then(() => send(job, { undo, say: items.length > 1 ? say : "" }));
    return queue;
}

/**
 * A change worked out from how the texts ids look now (lining up, "+", a moved text): make(layout) gives {items, shifts}.
 * Usually it is sent like any other. But when an earlier change of these texts is still on its way and only the server
 * can tell what comes out of it, it is worked out in its turn, from the answer - "Line up" clicked right after a slow
 * "Reset" used the old places and left a text beside the line. `shifts` (a drag) shows the move in the meantime.
 */
function changeByLook(ids, make, { shifts = null, ...options } = {}) {
    if (!waiting.some((job) => unclear(job, ids, options.how))) {
        const made = make(state.layout);
        return changeLayouts(made.items, { ...options, shifts: made.shifts });
    }
    const job = { items: shifts ? ids.map((id) => ({ bubble_id: id })) : [], how: options.how, shifts, later: true };
    waiting.push(job);
    showAtOnce(job);
    redraw();
    queue = queue.then(async () => {
        const made = make(drawn);
        Object.assign(job, { ...made, later: false, bulk: made.items.length > 1 });
        if (!made.items.length) {
            settle(job);
            redraw();
            return;
        }
        if (isLettering()) {
            state.layout = { ...drawn };
            waiting.forEach(showAtOnce);
            redraw();
        }
        await send(job, { undo: true, say: made.items.length > 1 ? options.say || "" : "" });
    });
    return queue;
}

/** Will this waiting change alter these texts in a way the page can not know yet? */
function unclear(job, ids, how) {
    if (job.later) return true;
    const mine = job.items.filter((i) => ids.includes(i.bubble_id));
    if (mine.some((i) => i.reset)) return true;
    if (how === "font_size") return !!mine.length && !job.shifts && mine.some((i) => !state.layout[i.bubble_id]?.manual_size);
    if (how === "angle") return mine.some((i) => i.angle === null);
    if (MOVES.test(how)) return !!mine.length && !job.shifts;
    return false;
}

const MOVES = /^(move|align_|space_|page_middle_|box_to_text)/;      // worked out from where the letters are

/** A change is done: no longer shown in advance. */
function settle(job) {
    waiting.splice(waiting.indexOf(job), 1);
    if (!waiting.length) settleStage();
}

function redraw() {
    if (!isLettering()) return;
    renderStage();
    renderLetteringPanel();
}

async function send(job, { undo, say }) {
    const step = { items: job.items.map((i) => lookOf(i.bubble_id)) };
    let failed = null;
    try {
        const only = job.items[0];
        const { bubble_id: id, ...changes } = only;
        const r = job.bulk ? await api.pages.setLayouts(pageId, job.items, job.how) : await api.pages.setLayout(pageId, id, changes);
        const layouts = job.bulk ? r.layouts : { [id]: r.layout };
        for (const [bid, layout] of Object.entries(layouts)) {
            const bubble = state.bubbles.find((b) => b.bubble_id === bid);
            if (!bubble) continue;
            if (Object.keys(layout).length) bubble.layout = layout;
            else delete bubble.layout;
        }
        if (r.bubbles) drawn = placementsById(r.bubbles);
        else if (r.placement) drawn = { ...drawn, [id]: r.placement };
        if (isLettering()) state.layout = { ...drawn };
        if (undo) {
            undoSteps.push(step);
            if (undoSteps.length > UNDO_MOST) undoSteps.shift();
        }
    } catch (e) {
        failed = e;
    }
    waiting.splice(waiting.indexOf(job), 1);
    if (failed) {
        showToast(_("Lettering: {message}", { message: failed.message }), 5000);
        if (isLettering()) await loadLayout();                          // what is really saved
    } else if (say) {
        showToast(say, 2500, { label: _("Undo"), run: undoLettering });
    }
    waiting.forEach(showAtOnce);
    if (!waiting.length) settleStage();
    if (!state.letterLayers && !failed) hooks.refreshImage();           // an older backend: the text is in the page image
    redraw();
}

/** The request that brings a bubble back to how it is stored now. */
function lookOf(id) {
    const layout = state.bubbles.find((b) => b.bubble_id === id)?.layout || {};
    return { bubble_id: id, reset: true, ...layout, ...("color" in layout ? { color_explicit: true } : {}) };
}

/** Ctrl+Z / the arrow in the panel: the last change of the lettering back (the changes made on this page view). */
export function undoLettering() {
    queue = queue.then(async () => {
        const step = undoSteps.pop();
        if (step?.words) {
            const bubble = state.bubbles.find((b) => b.bubble_id === step.words.id);
            if (!bubble || !(await hooks.saveWords(bubble, step.words.text))) { redraw(); return; }
        }
        const items = (step?.items || []).filter((i) => state.bubbles.some((b) => b.bubble_id === i.bubble_id));
        if (!items.length) { redraw(); return; }
        const job = { items, how: "undo", bulk: true };
        waiting.unshift(job);
        await send(job, { undo: false, say: "" });
        showToast(_("Lettering change undone"), 1500);
    });
    return queue;
}

/* ---- the words, edited on the page (a double-click on the text, js/editor-inline.js) */

const spaced = (text) => (text || "").replace(/\s+/g, " ").trim();

/** What the field starts with: the user's own lines, when there are some and they are cut between words - else the plain
 *  text (lines the app chose are not shown: saving them back would fix them for good). */
export function wordsToEdit(bubble) {
    const own = state.layout[bubble.bubble_id]?.manual_lines ? bubble.layout?.lines || [] : [];
    return own.length > 1 && spaced(own.join(" ")) === spaced(bubble.translation) ? own.join("\n") : bubble.translation || "";
}

/**
 * Save what was typed over a text: the words as a correction (the same request as Save in Translate: page, memory,
 * glossary suggestions), Enter = the user's own line breaks, stored in the layout as the "Lines" field does. In the
 * queue like every other change: a text dragged or resized a moment ago is saved first. -> promise of true = saved.
 */
export function changeWords(id, typed) {
    const lines = typed.split("\n").map(spaced).filter(Boolean);
    const words = lines.join(" ");
    const now = state.bubbles.find((b) => b.bubble_id === id);
    if (!now) return Promise.resolve(true);
    if (!words) {
        showToast(_("A text can not be empty here - Skip in Translate leaves a bubble without one"), 4500);
        return Promise.resolve(true);
    }
    const job = { items: [], how: "words", later: true };           // others that need its look wait for it
    waiting.push(job);
    redraw();
    let saved = true;
    queue = queue.then(async () => {
        const bubble = state.bubbles.find((b) => b.bubble_id === id);
        const before = bubble?.translation || "";
        const change = !!bubble && words !== spaced(before);
        const hadLines = !!state.layout[id]?.manual_lines;
        const look = lookOf(id);
        if (change) saved = await hooks.saveWords(bubble, words);
        const newLines = lines.length > 1 ? lines : null;
        if (bubble && saved && (newLines || (hadLines && !change))) {
            Object.assign(job, { items: [{ bubble_id: id, lines: newLines }], later: false, bulk: false });
            await send(job, { undo: false, say: "" });
        } else {
            settle(job);
            if (change && saved && isLettering()) {
                await loadLayout();                                 // the text as it is drawn now
                waiting.forEach(showAtOnce);
                if (!state.letterLayers) hooks.refreshImage();
            }
        }
        if (bubble && saved) {                                      // Ctrl+Z: the old words, then the old look
            undoSteps.push({ items: [look], ...(change ? { words: { id, text: before } } : {}) });
            if (undoSteps.length > UNDO_MOST) undoSteps.shift();
        }
        redraw();
    });
    return queue.then(() => saved);
}

/** The new values in state.layout before the server answers, so the panel and the frames follow without a jump. */
function showAtOnce(job) {
    for (const { bubble_id: id, reset, ...c } of job.items) {
        const p = state.layout[id];
        if (!p || reset) continue;
        const n = { ...p };
        if ("box" in c) { n.manual_box = !!c.box; if (c.box) n.box = c.box; }
        if ("font_size" in c) { n.manual_size = !!c.font_size; if (c.font_size) n.font_size = c.font_size; }
        if ("angle" in c) { n.manual_angle = c.angle !== null; if (c.angle !== null) n.angle = levelAngle(c.angle); }
        if ("lines" in c) { n.manual_lines = (c.lines || []).length > 1; if (c.lines) n.line_texts = c.lines; }
        if ("opacity" in c) n.opacity = c.opacity ?? 100;
        if ("color" in c) { n.auto_color = false; if (c.color) n.color = c.color; }
        if ("font" in c) n.font = c.font || null;
        for (const k of ["align", "valign", "stroke", "bold", "italic"]) if (k in c) n[k] = c[k];
        const by = job.shifts?.[id];
        if (by && job.later) n.box = p.box.map((v, i) => v + by[i % 2]);
        if (by && p.text_at) {
            const [dx, dy] = by;
            const [x, y, w, h] = p.text_at;
            n.text_at = [x + dx, y + dy, w, h];
            n.text_block = p.text_block.map((v, i) => v + by[i % 2]);
            n.shaped = false;
        }
        state.layout[id] = n;
    }
}

/** -180..180, as the server keeps it. */
function levelAngle(angle) {
    const a = ((angle % 360) + 360) % 360;
    return Math.round((a > 180 ? a - 360 : a) * 10) / 10;
}

const FONT_LEAST = 6, FONT_MOST = 300;                // as the server clamps it (services/bubble_edit.set_layout)
const fontPx = (v) => Math.max(FONT_LEAST, Math.min(FONT_MOST, Math.round(v)));

/** The same change for every selected text: a plain object, or a function of its placement. */
function changeSelected(changes, options = {}) {
    const ids = selectedIds();
    if (typeof changes !== "function") return changeLayouts(ids.map((id) => ({ bubble_id: id, ...changes })), options);
    return changeByLook(ids, (layout) => ({ items: ids.filter((id) => layout[id]).map((id) => ({ bubble_id: id, ...changes(layout[id]) })) }), options);
}

const resizeText = (by) => changeSelected((p) => ({ font_size: fontPx(p.font_size + by) }), { how: "font_size" });
const turnText = (by) => changeSelected((p) => ({ angle: levelAngle((p.angle || 0) + by) }), { how: "angle" });
const resetText = () => changeSelected({ reset: true }, { how: "reset", say: _("Texts back to automatic") });

/** Keyboard actions of Lettering mode (shortcuts fontBigger / fontSmaller / rotateLeft / rotateRight / resetLayout). */
export function letteringAction(action) {
    if (action === "fontBigger") resizeText(2);
    else if (action === "fontSmaller") resizeText(-2);
    else if (action === "rotateRight") turnText(5);
    else if (action === "rotateLeft") turnText(-5);
    else if (action === "resetLayout") resetText();
}

/** Fixed keys of Lettering mode (editor.js asks before its own shortcuts): Esc, Ctrl+A, Ctrl+Z. True = used here. */
export function letteringKey(event, typing) {
    if (!isLettering()) return false;
    if (event.key === "Escape") return dropPicks();
    if (typing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
    if (event.code === "KeyA") { pickAll(); return true; }
    if (event.code === "KeyZ") { undoLettering(); return true; }
    return false;
}

/* ------------------------------------------------------------------ style of the page / the whole project */

// font, B / I, outline and colour can be the PROJECT's style (a series uses one font); the area, size, alignment and
// angle belong to each bubble. A bubble's own choice wins over the project style (the server keeps only differences).
const STYLE_DEFAULTS = { font: null, bold: false, italic: false, stroke: "none", color: "black" };

/** The style of a bubble's placement (GET layout) - every key, defaults included. */
function styleOfPlacement(p) {
    // white only because THIS area is dark = not a choice to copy
    return { font: p.font || null, bold: !!p.bold, italic: !!p.italic, stroke: p.stroke || "none", color: p.auto_color ? "black" : p.color || "black" };
}

function describeStyle(st) {
    const outline = { thin: _("thin outline"), thick: _("thick outline") };
    const parts = [st.font || _("Settings font"), st.bold && _("bold"), st.italic && _("italic"),
                   st.color === "white" && _("white letters"), st.stroke && st.stroke !== "none" && (outline[st.stroke] || st.stroke)];
    return parts.filter(Boolean).join(", ");
}

const isDefaultStyle = (st) => Object.keys(STYLE_DEFAULTS).every((k) => (st[k] ?? STYLE_DEFAULTS[k]) === STYLE_DEFAULTS[k]);

/** "Use in whole project": this bubble's font / B / I / letters / outline for every bubble without its own style. */
async function styleToProject() {
    const p = state.layout[selected()?.bubble_id];
    if (!p) return;
    const st = styleOfPlacement(p);
    const what = describeStyle(st);
    if (!(await askOk(_("Project style: {style}", { style: what }) + "\n\n"
        + _("Used by every bubble of the project that has no style of its own - also on pages processed later and in exports. Bubbles with a style of their own keep it (Reset bubble = project style)."),
        { ok: _("Use in whole project") }))) return;
    await layoutSaved();
    try {
        const prefs = await api.projects.setPrefs(state.projectId, { lettering_style: isDefaultStyle(st) ? null : st });
        state.projectStyle = prefs.lettering_style || {};
        // this page's bubbles that only repeat the new project style: drop the copies, so they follow later changes
        const copies = state.bubbles.map((x) => {
            const own = x.layout || {};
            const same = Object.keys(STYLE_DEFAULTS).filter((k) => k in own && (own[k] || STYLE_DEFAULTS[k]) === (st[k] ?? STYLE_DEFAULTS[k]));
            return same.length ? { bubble_id: x.bubble_id, ...Object.fromEntries(same.map((k) => [k, st[k] ?? STYLE_DEFAULTS[k]])) } : null;
        }).filter(Boolean);
        undoSteps.length = 0;                       // they describe bubbles under the old project style
        if (copies.length) await changeLayouts(copies, { how: "project_style", always: true, undo: false });
        else await loadLayout();
        showToast(_("Project style: {style}", { style: what }), 3000);
    } catch (e) {
        showToast(_("Project style: {style}", { style: e.message }), 5000);
    }
    if (!state.letterLayers) hooks.refreshImage();
    redraw();
}

async function clearProjectStyle() {
    if (!(await askOk(_("Remove the project style? Bubbles without a style of their own go back to the Settings font and plain black letters."), { ok: _("Remove"), danger: true }))) return;
    await layoutSaved();
    try {
        state.projectStyle = (await api.projects.setPrefs(state.projectId, { lettering_style: null })).lettering_style || {};
        undoSteps.length = 0;
        await loadLayout();
        showToast(_("Project style removed"), 2500);
    } catch (e) {
        showToast(_("Project style: {style}", { style: e.message }), 5000);
    }
    if (!state.letterLayers) hooks.refreshImage();
    redraw();
}

/** This bubble's style on every other translated bubble of the page. */
function styleToPage() {
    const lead = selected();
    if (!lead || !state.layout[lead.bubble_id]) return;
    const st = styleOfPlacement(state.layout[lead.bubble_id]);
    const others = state.bubbles.filter((x) => x !== lead && !x.skip && state.layout[x.bubble_id]);
    changeLayouts(others.map((x) => ({ bubble_id: x.bubble_id, ...st })), {
        how: "page_style", always: true, say: _n(others.length, "Style used on {n} more bubble", "Style used on {n} more bubbles"),
    });
}

function selected() {
    return state.selectedIndex === null ? null : state.bubbles[state.selectedIndex];
}

/* ------------------------------------------------------------------ fonts */

const RECENT_FONTS_KEY = "okt-recent-fonts";
let fontList = null;                 // [{family, source, polish, styles}] from GET /fonts/, loaded once per page

async function loadFonts() {
    if (fontList) return fontList;
    try {
        fontList = (await api.fonts.list()).fonts;
    } catch {
        fontList = [];
    }
    return fontList;
}

function recentFonts() {
    try { return JSON.parse(localStorage.getItem(RECENT_FONTS_KEY) || "[]"); } catch { return []; }
}

function rememberFont(family) {
    if (!family) return;
    const list = [family, ...recentFonts().filter((f) => f !== family)].slice(0, 6);
    try { localStorage.setItem(RECENT_FONTS_KEY, JSON.stringify(list)); } catch { /* this page only */ }
}

/** Groups of the font list: [label, [{family, polish, source}]] - recently used, your fonts, system fonts. */
function fontGroups() {
    const fonts = fontList || [];
    const known = new Set(fonts.map((f) => f.family));
    const recent = recentFonts().filter((r) => known.has(r)).map((r) => fonts.find((f) => f.family === r));
    return [
        [_("Recently used"), recent],
        [_("Your fonts"), fonts.filter((f) => f.source === "user")],
        [_("System fonts with Polish letters"), fonts.filter((f) => f.source === "system" && f.polish)],
        [_("Other system fonts (no Polish letters)"), fonts.filter((f) => f.source === "system" && !f.polish)],
    ].filter(([, list]) => list.length);
}

/**
 * Font picker with a search box (a plain select with ~200 system fonts was a long scroll): click the button, type a
 * part of the name, arrows + Enter or a click picks. System fonts are shown in their own face (the browser has them);
 * fonts you added are in the app's folder only, so they show in the normal face. onPick(family | "" = Settings font).
 */
function openFontPicker(anchor, current, onPick) {
    document.getElementById("fontPicker")?.remove();
    const pop = document.createElement("div");
    pop.id = "fontPicker";
    pop.className = "font-picker-pop";
    pop.innerHTML = `<input type="search" class="font-picker-search" placeholder="${_h("Search fonts...")}" spellcheck="false" aria-label="${_h("Search fonts")}">
        <div class="font-picker-list" role="listbox"></div>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const height = Math.min(360, Math.max(below, r.top - 12));
    Object.assign(pop.style, { left: `${Math.max(8, Math.min(r.left, window.innerWidth - 300))}px`, width: `${Math.max(r.width, 280)}px`,
                               maxHeight: `${height}px` });
    if (below >= Math.min(360, r.top - 12)) pop.style.top = `${r.bottom + 4}px`;
    else pop.style.bottom = `${window.innerHeight - r.top + 4}px`;
    const input = pop.querySelector("input");
    const list = pop.querySelector(".font-picker-list");
    let active = 0;

    const options = () => [...list.querySelectorAll(".font-opt")];
    const mark = (i) => {
        const all = options();
        if (!all.length) return;
        active = (i + all.length) % all.length;
        all.forEach((o, k) => o.classList.toggle("active", k === active));
        all[active].scrollIntoView({ block: "nearest" });
    };
    const render = () => {
        const q = input.value.trim().toLowerCase();
        const opt = (f) => `<div class="font-opt${f.family === current ? " current" : ""}" role="option" data-family="${escapeHtml(f.family)}"
            ${f.source === "system" ? `style="font-family:'${escapeHtml(f.family.replace(/'/g, ""))}', sans-serif"` : ""}>${escapeHtml(f.family)}${f.polish ? "" : ` <span class="text-muted">${_h("(no Polish!)")}</span>`}</div>`;
        const defaultName = _("Default (Settings)");
        let html = q && !defaultName.toLowerCase().includes(q) ? "" : `<div class="font-opt${current ? "" : " current"}" role="option" data-family="">${escapeHtml(defaultName)}</div>`;
        const seen = new Set();
        for (const [label, fonts] of fontGroups()) {
            const hits = fonts.filter((f) => (!q || f.family.toLowerCase().includes(q)) && !(q && seen.has(f.family)));
            hits.forEach((f) => seen.add(f.family));
            if (hits.length) html += `<div class="font-group">${escapeHtml(label)}</div>${hits.map(opt).join("")}`;
        }
        list.innerHTML = html || `<div class="font-empty text-muted">${_h("No font with that name - add fonts in Settings > Text & fonts")}</div>`;
        mark(q ? 0 : Math.max(0, options().findIndex((o) => o.classList.contains("current"))));
    };
    const close = () => {
        pop.remove();
        document.removeEventListener("mousedown", outside, true);
    };
    const pick = (o) => { close(); if (o) onPick(o.dataset.family); };
    const outside = (e) => { if (!pop.contains(e.target) && e.target !== anchor) close(); };
    list.addEventListener("mousedown", (e) => { e.preventDefault(); pick(e.target.closest(".font-opt")); });
    input.addEventListener("input", render);
    input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); mark(active + 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); mark(active - 1); }
        else if (e.key === "Enter") { e.preventDefault(); pick(options()[active]); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); }
    });
    document.addEventListener("mousedown", outside, true);
    render();
    input.focus();
}

/* ------------------------------------------------------------------ side panel */

/*
 * The panel is built ONCE and then only filled with values (23.12.2026: "controls change their place when a value
 * changes - super annoying"; it used to be written anew after every change, with buttons and notes that came and
 * went). So: every control is always in its row - one that has nothing to do is dimmed, never removed; "Auto" sits in
 * a column of its own; the texts that change (fits / does not fit) have their space reserved. The same panel serves
 * one text and several: a value that differs between them shows as "mixed", + / - change each from its own value.
 */

const svg = (body) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const bar = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="currentColor" stroke="none"/>`;
const FRAME = '<rect x="3" y="2.2" width="14" height="15.6" rx="1.5" stroke-width="1.2" opacity=".55"/>';
const ICONS = {
    left: svg('<path d="M3 4.5h14M3 8.2h9M3 11.8h14M3 15.5h9"/>'),
    center: svg('<path d="M3 4.5h14M5.5 8.2h9M3 11.8h14M5.5 15.5h9"/>'),
    right: svg('<path d="M3 4.5h14M8 8.2h9M3 11.8h14M8 15.5h9"/>'),
    top: svg(`${FRAME}<path d="M6 5.4h8M7.5 8.4h5"/>`),
    middle: svg(`${FRAME}<path d="M6 8.5h8M7.5 11.5h5"/>`),
    bottom: svg(`${FRAME}<path d="M6 11.6h8M7.5 14.6h5"/>`),
    // several texts on one line: the line + two blocks standing at it
    lineLeft: svg(`<path d="M3 2.5v15"/>${bar(5.5, 4.5, 11, 4)}${bar(5.5, 11.5, 7, 4)}`),
    lineCenter: svg(`<path d="M10 2.5v15"/>${bar(4, 4.5, 12, 4)}${bar(6.5, 11.5, 7, 4)}`),
    lineRight: svg(`<path d="M17 2.5v15"/>${bar(3.5, 4.5, 11, 4)}${bar(7.5, 11.5, 7, 4)}`),
    lineTop: svg(`<path d="M2.5 3h15"/>${bar(4.5, 5.5, 4, 11)}${bar(11.5, 5.5, 4, 7)}`),
    lineMiddle: svg(`<path d="M2.5 10h15"/>${bar(4.5, 4, 4, 12)}${bar(11.5, 6.5, 4, 7)}`),
    lineBottom: svg(`<path d="M2.5 17h15"/>${bar(4.5, 3.5, 4, 11)}${bar(11.5, 7.5, 4, 7)}`),
    gapsDown: svg(`${bar(4, 2.2, 12, 3)}${bar(4, 8.5, 12, 3)}${bar(4, 14.8, 12, 3)}`),
    gapsAcross: svg(`${bar(2.2, 4, 3, 12)}${bar(8.5, 4, 3, 12)}${bar(14.8, 4, 3, 12)}`),
    // on the page's own middle line: the page, the line, a block on it
    pageAcross: svg(`${FRAME}<path d="M10 2.6v4M10 13.4v4" stroke-width="1.5"/>${bar(6, 7.6, 8, 4.8)}`),
    pageDown: svg(`${FRAME}<path d="M3.4 10h2.4M14.2 10h2.4" stroke-width="1.5"/>${bar(7.2, 6, 5.6, 8)}`),
    magnet: svg('<path d="M4.5 3.5v6.2a5.5 5.5 0 0 0 11 0V3.5h-3.6v6.2a1.9 1.9 0 0 1-3.8 0V3.5zM4.5 6.6h3.6M11.9 6.6h3.6" stroke-width="1.5" stroke-linejoin="round"/>'),
    undo: svg('<path d="M7.5 4 3.8 7.7l3.7 3.7M4.2 7.7h7.6a4.2 4.2 0 0 1 0 8.4H8" stroke-linejoin="round"/>'),
};

const iconButton = (attrs, icon, title) => `<button type="button" ${attrs} title="${title}" aria-label="${title}">${ICONS[icon]}</button>`;
const autoChip = (act, title) => `<button type="button" class="auto-chip" data-act="${act}" title="${title}">${_h("Auto")}</button>`;

/** The panel's parts; texts and values come from fillPanel. */
function panelHtml() {
    const seg = (field, options) => `<div class="segmented" data-field="${field}">${options.map(([value, label, title]) =>
        `<button type="button" data-value="${value}" title="${title || label}">${label}</button>`).join("")}</div>`;
    const icons = (field, options) => `<div class="segmented lp-icons" data-field="${field}">${options.map(([value, icon, title]) =>
        iconButton(`data-value="${value}"`, icon, title)).join("")}</div>`;
    const row = (label, control, auto = "") => `<div class="lettering-row"><span class="lp-label">${label}</span>${auto
        ? `${control}${auto}` : `<div class="lp-wide">${control}</div>`}</div>`;
    return `<div class="lettering-panel" data-kind="tools">
        <div class="lp-head">
            <span class="field-label" id="letterTitle"></span>
            ${iconButton('data-act="undo" class="lp-icon"', "undo", _h("Undo the last lettering change (Ctrl+Z)"))}
            <button type="button" class="help-chip" data-act="help" title="${_h("What can be done here? (Help)")}">?</button>
        </div>
        <p class="text-muted lp-hint" id="letterHint"></p>
        <div class="lp-stack">
            <div class="lp-one">
                <div class="lettering-row"><label class="lp-label" for="letterLines">${_h("Lines")}</label>
                    <div><button type="button" data-act="linesVertical" title="${_h("One letter per line, an empty line between words - for a tall narrow bubble or a sound effect written downwards")}">${_h("Vertical")}</button></div>
                    ${autoChip("linesAuto", _h("Line breaks chosen automatically - your own ones off"))}</div>
                <textarea id="letterLines" spellcheck="false" title="${_h("The text as it is drawn, line by line. Enter = your own line break (also inside a word: a sound effect one letter per line). Only the breaks can change here.")}"></textarea>
            </div>
            <div class="lp-many">
                ${row(_h("Line up"), `<div class="segmented lp-icons">${[
                    ["left", "lineLeft", _h("Left edges on one line")], ["center", "lineCenter", _h("Middles on one line, one under another")],
                    ["right", "lineRight", _h("Right edges on one line")], ["top", "lineTop", _h("Top edges on one line")],
                    ["middle", "lineMiddle", _h("Middles on one line, side by side")], ["bottom", "lineBottom", _h("Bottom edges on one line")],
                ].map(([edge, icon, title]) => iconButton(`data-line-up="${edge}"`, icon, title)).join("")}</div>`)}
                ${row(_h("to the text"), `<div class="segmented">
                    <button type="button" data-line-by="first" title="${_h("The text picked first stays where it is, the others come to its edge (it has a thicker frame on the page). Picked with a rectangle or Ctrl+A: the first one in the list.")}">${_h("picked first")}</button>
                    <button type="button" data-line-by="outer" title="${_h("The outermost text decides: the leftmost one for the left edge, the lowest one for the bottom...")}">${_h("outermost")}</button></div>`)}
                ${row(_h("Equal gaps"), `<div class="segmented lp-icons lp-two">${iconButton('data-gaps="y"', "gapsDown", _h("The same gap between texts one under another (3 or more; the outer two stay)"))}${
                    iconButton('data-gaps="x"', "gapsAcross", _h("The same gap between texts side by side (3 or more; the outer two stay)"))}</div>`)}
            </div>
        </div>
        <div class="lp-status"><span id="letterStatus"></span>
            <button type="button" data-act="boxToText" title="${_h("Make the box as big as the text needs at this font size (the middle stays; within the page)")}">${_h("Box to the text")}</button></div>
        ${row(_h("Position"), `<div class="lp-place"><div class="segmented lp-icons">${iconButton('data-page-middle="x"', "pageAcross", _h("To the middle of the page, left - right"))}${
            iconButton('data-page-middle="y"', "pageDown", _h("To the middle of the page, up - down"))}</div>
            <button type="button" data-act="magnet" class="lp-icon" title="${_h("Magnet: a dragged text catches the edges and the middle of the other texts and the middle of the page. Hold Ctrl while dragging to switch it off for a moment.")}" aria-label="${_h("Magnet")}">${ICONS.magnet}</button></div>`,
            autoChip("areaAuto", _h("Automatic text area: the inside of the bubble. Off = moved or resized by hand; a click brings the automatic one back.")))}
        ${row(_h("Font size"), `<div class="lp-step">
            <button type="button" data-act="smaller" title="${_h("Smaller (fixed size)")}">&minus;</button>
            <input type="number" id="letterSize" min="${FONT_LEAST}" max="${FONT_MOST}" title="${_h("Font size in px")}">
            <button type="button" data-act="bigger" title="${_h("Bigger (fixed size)")}">+</button></div>`, autoChip("sizeAuto", _h("Largest size that fits")))}
        ${row(_h("Font"), `<div class="lettering-font">
            <button type="button" id="letterFont" class="font-picker-btn" title="${_h("Font of this bubble - click and type to search (fonts: Settings > Text & fonts)")}"><span class="name"></span><span class="chev">&#9662;</span></button>
            <button type="button" data-act="bold" title="${_h("Bold (imitated when the font has no bold file)")}"><b>B</b></button>
            <button type="button" data-act="italic" title="${_h("Italic (imitated when the font has no italic file)")}"><i>I</i></button></div>`)}
        ${row(_h("Align"), `<div class="lp-pair">${icons("align", [["left", "left", _h("Left")], ["center", "center", _h("Center")], ["right", "right", _h("Right")]])}
            ${icons("valign", [["top", "top", _h("Top")], ["middle", "middle", _h("Middle")], ["bottom", "bottom", _h("Bottom")]])}</div>`)}
        ${row(_h("Rotation"), `<div class="lp-step lp-turn">
            <button type="button" data-act="rotLeft" title="-5°">&#8634;</button>
            <input type="number" id="letterAngle" min="-180" max="180" step="1" title="${_h("Degrees, clockwise")}">
            <button type="button" data-act="rotRight" title="+5°">&#8635;</button>
            <button type="button" data-act="rotZero" title="${_h("Level (0°)")}">0°</button></div>`,
            autoChip("angleAuto", _h("Level - or, when the original text is tilted, along the same slant")))}
        ${row(_h("Letters"), seg("color", [["black", _h("Black"), _h("Black letters (outline: white)")], ["white", _h("White"), _h("White letters (outline: black) - text on dark artwork")]]),
            autoChip("colorAuto", _h("White letters where the text area is dark, otherwise the project's colour (black)")))}
        ${row(_h("Outline"), seg("stroke", [["none", _h("None")], ["thin", _h("Thin"), _h("Thin outline in the other colour (white around black letters: seen over artwork, not in a white bubble)")],
            ["thick", _h("Thick"), _h("Thick outline in the other colour (white around black letters: seen over artwork, not in a white bubble)")]]))}
        ${row(_h("Opacity"), `<div class="lp-opacity"><input type="range" id="letterOpacity" min="5" max="100" step="5"
            title="${_h("How see-through the letters (and the outline) are: 100% = solid, lower = the picture shows through")}"><span id="letterOpacityVal" class="text-mono"></span></div>`)}
        <div class="lp-style">
            <button type="button" data-act="styleToPage" title="${_h("Font, bold / italic, letters and outline of this bubble on every bubble of this page (as their own style)")}">${_h("Use on whole page")}</button>
            <button type="button" data-act="styleToProject" title="${_h("Font, bold / italic, letters and outline of this bubble for EVERY bubble of the project without a style of its own - also pages processed later and exports")}">${_h("Use in whole project")}</button>
        </div>
        <p class="text-muted lettering-note" id="letterProjectStyle"><span></span>
            <button type="button" class="link-btn" data-act="clearProjectStyle" title="${_h("Back to the Settings font and plain black letters for bubbles without their own style")}">${_h("remove")}</button></p>
        <div class="detail-actions detail-bottom">
            <button type="button" data-act="fit" title="${_h("Text area = the inside of the bubble, centred both ways, largest size that fits (font, outline and angle stay)")}">${_h("Fit to bubble")}</button>
            <button type="button" data-act="reset" title="${_h("Everything of this bubble back to automatic")}">${_h("Reset bubble")}</button>
            ${navButtons()}
        </div>
    </div>`;
}

const squash = (t) => (t || "").replace(/\s+/g, "").toLowerCase();

/** The lines as drawn - unless the automatic wrap had to cut a word (hyphens added): then the plain text. */
function linesOf(bubble, p) {
    const drawn = (p.line_texts || []).join("\n");
    return squash(drawn) === squash(bubble.translation) ? drawn : (bubble.translation || "");
}

/** Bigger box for a text that does not fit: at least what it needs (+ a small margin), around the same middle. */
function boxToText(p) {
    const [x1, y1, x2, y2] = p.box;
    const [tw, th] = p.text_size;
    const w = Math.max(x2 - x1, tw + 8), h = Math.max(y2 - y1, th + 8);
    const W = state.naturalW || Infinity, H = state.naturalH || Infinity;
    const nx1 = Math.max(0, Math.min((x1 + x2) / 2 - w / 2, W - w));            // within the page: shifted rather than cut
    const ny1 = Math.max(0, Math.min((y1 + y2) / 2 - h / 2, H - h));
    return [nx1, ny1, nx1 + w, ny1 + h].map((v) => Math.round(v));
}

/** Handlers of the panel, once. Each asks what is selected when it runs. */
function wirePanel(root) {
    const act = {
        undo: undoLettering,
        help: () => window.oktHelp?.open("lettering"),
        linesAuto: () => changeSelected({ lines: null }),
        // every word letter by letter, words apart by an empty line (the field accepted that typed by hand already)
        linesVertical: () => {
            const words = (selected()?.translation || "").split(/\s+/).filter(Boolean);
            if (words.length) changeSelected({ lines: words.flatMap((w, i) => [...(i ? [""] : []), ...Array.from(w)]) });
        },
        boxToText: () => {
            const ids = selectedIds();
            return changeByLook(ids, (layout) => ({ items: ids.map((id) => layout[id]).filter((p) => p?.overflow && p.text_size)
                .map((p) => ({ bubble_id: p.bubble_id, box: boxToText(p) })) }), { how: "box_to_text" });
        },
        magnet: () => { setSnap(!snapOn()); renderLetteringPanel(); },
        areaAuto: () => changeSelected({ box: null }, { how: "area_auto" }),
        smaller: () => resizeText(-2),
        bigger: () => resizeText(2),
        sizeAuto: () => changeSelected({ font_size: null }, { how: "font_size" }),
        rotLeft: () => turnText(-5),
        rotRight: () => turnText(5),
        rotZero: () => changeSelected({ angle: 0 }, { how: "angle" }),
        angleAuto: () => changeSelected({ angle: null }, { how: "angle" }),
        colorAuto: () => changeSelected({ color: null }, { how: "color" }),
        bold: () => { const on = !selectedIds().every((id) => state.layout[id].bold); changeSelected({ bold: on }, { how: "bold" }); },
        italic: () => { const on = !selectedIds().every((id) => state.layout[id].italic); changeSelected({ italic: on }, { how: "italic" }); },
        styleToPage, styleToProject, clearProjectStyle,
        fit: () => changeSelected({ box: null, font_size: null, align: "center", valign: "middle" }, { how: "fit", say: _("Texts fitted to their bubbles") }),
        reset: resetText,
    };
    root.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn || btn.disabled) return;
        const { act: name, lineUp: edge, lineBy, gaps, pageMiddle, value } = btn.dataset;
        if (name) act[name]?.();
        else if (edge) lineUp(edge);
        else if (lineBy) { setLineUpByFirst(lineBy === "first"); renderLetteringPanel(); }
        else if (gaps) spaceOut(gaps);
        else if (pageMiddle) toPageMiddle(pageMiddle);
        else if (value) {
            const field = btn.parentElement.dataset.field;
            // black on an area that made the letters white automatically: stored on purpose (it is the default otherwise)
            changeSelected((p) => ({ [field]: value, ...(field === "color" && p.auto_color ? { color_explicit: true } : {}) }), { how: field });
        }
    });

    // typed fields: saved when the field is left or Enter is pressed. `typed` = do not write over it meanwhile
    const field = (id, save) => {
        const input = root.querySelector(id);
        input.addEventListener("input", () => { input.dataset.typed = "1"; });
        input.addEventListener("change", () => {
            delete input.dataset.typed;
            save(input);
            renderLetteringPanel();               // also puts back a value that was refused or left empty
        });
        if (input.type === "number") input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
        return input;
    };
    field("#letterSize", (input) => {
        const px = parseInt(input.value, 10);
        if (px) changeSelected({ font_size: fontPx(px) }, { how: "font_size" });
        else if (selectedIds().length === 1) changeSelected({ font_size: null });       // emptied = automatic
    });
    field("#letterAngle", (input) => {
        const deg = parseFloat(input.value);
        if (Number.isFinite(deg)) changeSelected({ angle: levelAngle(deg) }, { how: "angle" });
    });
    field("#letterLines", (input) => {
        const b = selected();
        const p = b && state.layout[b.bubble_id];
        if (!p || selectedIds().length > 1) return;
        if (squash(input.value) !== squash(b.translation)) {
            showToast(_("Only the line breaks can be changed here - to edit the words, double-click the text on the page"), 4500);
        } else if (input.value.trim() !== linesOf(b, p).trim()) {
            changeSelected({ lines: input.value.split("\n") });
        }
    });

    const opacity = root.querySelector("#letterOpacity");
    const opacityNow = () => ({ opacity: parseInt(opacity.value, 10) });
    opacity.addEventListener("input", () => {                       // the letters follow the slider, saved on release
        opacity.dataset.typed = "1";
        showOpacity(root, opacity.value);
        previewLook(selectedIds().map((id) => ({ bubble_id: id, ...opacityNow() })));
    });
    opacity.addEventListener("change", () => {
        delete opacity.dataset.typed;
        changeSelected(opacityNow(), { how: "opacity" });
    });
    opacity.addEventListener("pointerup", () => setTimeout(() => opacity.blur()));       // the arrow keys go on to the next bubble

    const fontBtn = root.querySelector("#letterFont");
    fontBtn.addEventListener("click", () => {
        const fonts = new Set(selectedIds().map((id) => state.layout[id].font || ""));
        openFontPicker(fontBtn, fonts.size === 1 ? [...fonts][0] : null, (family) => {
            rememberFont(family);
            changeSelected({ font: family || null }, { how: "font" });
        });
    });
    wireNav(root);
}

function showOpacity(root, value) {
    root.querySelector("#letterOpacityVal").textContent = value === null ? "–" : `${value}%`;
}

/** The values of the selected texts in the panel. Nothing is added or removed: no control changes its place. */
function fillPanel(root, ids) {
    const many = ids.length > 1;
    const places = ids.map((id) => state.layout[id]);
    const bubble = selected();
    const same = (get) => { const v = get(places[0]); return places.every((p) => get(p) === v) ? v : null; };       // null = mixed
    const $ = (sel) => root.querySelector(sel);
    const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    const enable = (name, on) => { $(`[data-act="${name}"]`).disabled = !on; };
    const chip = (name, on) => {                                     // pressed = automatic now, nothing left to click
        const node = $(`[data-act="${name}"]`);
        node.classList.toggle("on", on);
        node.disabled = on;
        node.setAttribute("aria-pressed", String(on));
    };
    const number = (node, value) => {
        node.placeholder = value === null ? _("mixed") : "";
        if (node.dataset.typed && document.activeElement === node) return;       // being typed in
        delete node.dataset.typed;
        const shown = value === null ? "" : String(value);
        if (node.value !== shown) node.value = shown;
    };

    root.classList.toggle("many", many);
    text($("#letterTitle"), many ? _n(ids.length, "{n} text selected", "{n} texts selected") : _("Bubble {n}", { n: state.selectedIndex + 1 }));
    const hint = many ? _("What you change here changes in all of them. Esc: back to one") : _("Double-click: edit the words. Shift+click: several texts");
    text($("#letterHint"), hint);
    $("#letterHint").title = hint;                      // cut off in a narrow panel
    enable("undo", undoSteps.length > 0 || waiting.length > 0);

    // the top part: the line breaks of one text / lining up of several, both in the same space
    $(".lp-one").inert = many;
    $(".lp-many").inert = !many;
    root.querySelectorAll("[data-gaps]").forEach((b) => { b.disabled = ids.length < 3; });
    root.querySelectorAll("[data-line-by]").forEach((b) => {
        const on = (b.dataset.lineBy === "first") === lineUpByFirst();
        b.classList.toggle("selected", on);
        b.setAttribute("aria-pressed", String(on));
    });
    const lines = $("#letterLines");
    if (!many && !(lines.dataset.typed && document.activeElement === lines)) {
        delete lines.dataset.typed;
        const now = linesOf(bubble, places[0]);
        if (lines.value !== now) lines.value = now;
    }
    if (!many) chip("linesAuto", !places[0].manual_lines);

    const tooBig = places.filter((p) => p.overflow);
    root.classList.toggle("too-big", tooBig.length > 0);
    text($("#letterStatus"), !tooBig.length ? (many ? _("Every text fits its area.") : _("The text fits its area."))
        : many ? _n(tooBig.length, "{n} text does not fit its area.", "{n} texts do not fit their areas.")
               : _("The text does not fit its area."));
    $('[data-act="boxToText"]').disabled = !tooBig.some((p) => p.text_size);

    const magnet = $('[data-act="magnet"]');
    magnet.classList.toggle("selected", snapOn());
    magnet.setAttribute("aria-pressed", String(snapOn()));

    chip("areaAuto", places.every((p) => !p.manual_box));
    chip("sizeAuto", places.every((p) => !p.manual_size));
    chip("angleAuto", places.every((p) => !p.manual_angle));
    chip("colorAuto", bubblesOf(ids).every((b) => !("color" in (b.layout || {}))));
    number($("#letterSize"), same((p) => p.font_size));
    number($("#letterAngle"), same((p) => Math.round(p.angle || 0)));
    enable("rotZero", places.some((p) => p.angle));

    const font = same((p) => p.font || "");
    const fontBtn = $("#letterFont");
    text(fontBtn.querySelector(".name"), font === null ? _("mixed") : font || _("Default (Settings)"));
    fontBtn.style.fontFamily = font ? `'${font.replace(/['"\\]/g, "")}', inherit` : "";
    for (const k of ["bold", "italic"]) {
        const on = places.every((p) => p[k]);
        $(`[data-act="${k}"]`).classList.toggle("selected", on);
        $(`[data-act="${k}"]`).setAttribute("aria-pressed", String(on));
    }
    const values = { align: same((p) => p.align), valign: same((p) => p.valign || "middle"), color: same((p) => p.color || "black"), stroke: same((p) => p.stroke || "none") };
    for (const [name, value] of Object.entries(values)) {
        root.querySelectorAll(`[data-field="${name}"] button`).forEach((b) => {
            b.classList.toggle("selected", b.dataset.value === value);
            b.setAttribute("aria-pressed", String(b.dataset.value === value));
        });
    }
    const opacity = $("#letterOpacity");
    if (!opacity.dataset.typed) {
        const value = same((p) => p.opacity ?? 100);
        opacity.value = value ?? Math.max(...places.map((p) => p.opacity ?? 100));
        showOpacity(root, value);
    }

    enable("styleToPage", !many && Object.keys(state.layout).length > 1);
    enable("styleToProject", !many);
    const style = state.projectStyle || {};
    $("#letterProjectStyle").classList.toggle("hidden", !Object.keys(style).length);
    text($("#letterProjectStyle span"), _("Project style: {style}", { style: describeStyle(style) }));
}

const bubblesOf = (ids) => state.bubbles.filter((b) => ids.includes(b.bubble_id));

export function renderLetteringPanel() {
    const panel = el.bubbleDetail;
    panel.classList.remove("hidden");
    const ids = selectedIds();
    if (ids.length) {
        let root = panel.querySelector('.lettering-panel[data-kind="tools"]');
        if (!root) {
            panel.innerHTML = panelHtml();
            root = panel.firstElementChild;
            wirePanel(root);
            loadFonts();                               // the picker's list, ready before it is opened
        }
        fillPanel(root, ids);
        return;
    }
    const b = selected();
    const why = !b ? _h("Pick a bubble in the list or a text box on the page.")
        : b.skip ? _h("This bubble is skipped - nothing is drawn.") : _h("No translation yet - nothing is drawn. Translate it first.");
    panel.innerHTML = `<div class="lettering-panel">${b ? `<div class="field-label">${_h("Bubble {n}", { n: state.selectedIndex + 1 })}</div>` : ""}
        <p class="text-muted detail-empty">${why}</p><div class="detail-actions detail-bottom">${navButtons()}</div></div>`;
    wireNav(panel);
}

function navButtons() {
    return `
        <div class="detail-nav-actions" style="margin-left:auto;">
            <button type="button" id="letterPrevBtn" title="${_h("Previous bubble")}">&#8592;</button>
            <button type="button" id="letterNextBtn" title="${_h("Next bubble")}">&#8594;</button>
        </div>`;
}

function wireNav(panel) {
    panel.querySelector("#letterPrevBtn")?.addEventListener("click", () => hooks.navigate(-1));
    panel.querySelector("#letterNextBtn")?.addEventListener("click", () => hooks.navigate(1));
}
