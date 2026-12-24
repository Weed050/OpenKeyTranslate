/**
 * @file frontend/js/editor-shared.js
 * @description State and small helpers shared by editor.js (the bubble editor), pagepicker.js (chapter / page list)
 * and import-dialog.js. Nothing here touches the DOM at import time.
 */

import { api } from "./api.js";
import { notify } from "./dialogs.js";
import { _, escHtml } from "./lang.js";

export const params = new URLSearchParams(window.location.search);
export const pageId = params.get("page");

export const state = {
    projectId: params.get("project"),
    pageId,
    bubbles: [],
    selectedIndex: null,
    unsavedId: null,          // bubble_id whose open textarea differs from its saved translation ("unsaved" marker)
    storeApproved: false,     // memory_store_approved: show the explicit "Approve to memory" button
    mergePicks: [],           // bubble ids Shift+clicked to be merged into the selected bubble
    letterPicks: [],          // Lettering: ids of SEVERAL texts edited together (empty = just the selected bubble)
    detectRotation: false,    // this page's "whole page is rotated" OCR choice (Re-OCR dialog)
    cleanups: [],             // this page's manual "Clean area" rectangles ({box}), newest last
    translating: new Set(),   // bubble ids with a translation request running ("Translating..." in the list + panel)
    showOriginal: false,      // the page image shows the raw original ("Original" button)
    zoomFactor: 1,
    baseScale: 1,
    naturalW: 0,
    naturalH: 0,
    jsonPath: null,
    pageFolder: null,
    flatPageList: [], // all pages in the project, sorted, for prev/next-page fallthrough
};

/** DOM references of the editor page; filled once by editor.js init() when the DOM exists. */
export const el = {};

/**
 * Text for innerHTML AND for attribute values. Until 15.12.2026 this was the textContent -> innerHTML trick, which
 * leaves quotes as they are: value="${escapeHtml(text)}" cut a text at its first " (the glossary suggestion
 * „TAJNY" PLAN showed - and was saved - as „TAJNY) and let such a text add attributes of its own.
 */
export function escapeHtml(text) {
    return escHtml(text);
}

/* ---- where a message goes ----
 * At the bottom of the page view, over nothing that is open or being worked on. Until 23.12.2026 it had a fixed place
 * at the top, under the first row of the toolbar - over the menus that open there and over the toolbar's second row
 * ("the message covering the menu I open keeps irritating me"). The place is looked for again whenever something opens
 * or closes while the message is shown.
 */
const KEEP_CLEAR = [".cleanup-menu", ".font-picker-pop", ".combo-list", ".project-menu", ".dash-menu-list", ".merge-bar",
    ".glossary-suggest", ".draw-hint", ".editor-tip", ".ocr-notice", ".inline-edit", ".health-banner", "#scrollToTopBtn",
    "details[open] > .toolbar-more-menu", "details[open] > .stage-filter-menu"].join(", ");
const KEEP_CLEAR_TOO = ".letter-area.selected, .letter-area.picked, .bubble-outline.selected";      // when there is room
const TOAST_GAP = 12;

const rectsOf = (selector) => [...document.querySelectorAll(selector)].filter((n) => n.getClientRects().length
    && getComputedStyle(n).visibility !== "hidden").map((n) => n.getBoundingClientRect());

function placeToast() {
    const toast = el.saveToast;
    if (!toast.classList.contains("show")) return;
    const shown = (node) => !!node?.getClientRects().length;
    const view = shown(el.imageViewport) ? el.imageViewport : document.querySelector(".main-content") || document.body;
    const v = view.getBoundingClientRect();
    const box = { left: Math.max(0, v.left), top: Math.max(0, v.top), right: Math.min(innerWidth, v.right), bottom: Math.min(innerHeight, v.bottom) };
    toast.style.maxWidth = `${Math.min(640, Math.max(260, box.right - box.left - 2 * TOAST_GAP))}px`;
    toast.style.left = toast.style.top = "0px";                         // its full width, not what is left beside its place
    const w = toast.offsetWidth, h = toast.offsetHeight;
    const across = [(box.left + box.right - w) / 2, box.left + TOAST_GAP, box.right - TOAST_GAP - w];
    const spots = [box.bottom - TOAST_GAP - h, box.top + TOAST_GAP].flatMap((y) => across.map((x) => ({ x, y })));
    const taken = (s, rects) => rects.reduce((sum, r) => sum + Math.max(0, Math.min(s.x + w, r.right) - Math.max(s.x, r.left))
        * Math.max(0, Math.min(s.y + h, r.bottom) - Math.max(s.y, r.top)), 0);
    const must = rectsOf(KEEP_CLEAR), nice = [...must, ...rectsOf(KEEP_CLEAR_TOO)];
    const best = spots.find((s) => !taken(s, nice)) || spots.find((s) => !taken(s, must))
        || spots.reduce((a, b) => (taken(b, must) < taken(a, must) ? b : a));
    toast.style.left = `${Math.round(best.x)}px`;
    toast.style.top = `${Math.round(best.y)}px`;
}

let watching = false;

/** Something opened, closed or changed its size while a message is shown: look for its place again. */
function watchToastPlace() {
    if (watching) return;
    watching = true;
    let due = 0;
    const again = () => { if (!due) due = requestAnimationFrame(() => { due = 0; placeToast(); }); };
    const added = new MutationObserver(again);
    for (const node of [document.body, document.querySelector(".image-pane")]) if (node) added.observe(node, { childList: true });
    document.addEventListener("toggle", again, true);                   // <details> menus
    window.addEventListener("resize", again);
}

/**
 * A short message at the bottom of the page view (placeToast). It stays at least as long as it takes to read
 * (a longer text stays longer than `ms`), does not go away while the mouse is over it, and has a close button -
 * small and for 2-3 s, messages like "the OCR read the same text" were gone before they were read.
 * `action` {label, run}: a button in the message (e.g. Undo) - or a list of them; `keep: true` = the message stays
 * after the click (run(button) may change the button, e.g. "Copied").
 * `hint`: the message says what to draw or click on the page, and it lies on that page - so the mouse goes through it
 * and the first press on the page takes it away.
 */
export function showToast(message, ms = 1800, action = null, { hint = false } = {}) {
    const toast = el.saveToast;
    const hide = () => { clearTimeout(showToast._t); toast.classList.remove("show"); };
    toast.classList.toggle("page-hint", hint);
    el.imageViewport?.removeEventListener("mousedown", showToast._begun, true);
    if (hint) el.imageViewport?.addEventListener("mousedown", showToast._begun = hide, { capture: true, once: true });
    const actions = Array.isArray(action) ? action.filter(Boolean) : action ? [action] : [];
    toast.textContent = "";
    const text = document.createElement("span");
    text.textContent = message;
    toast.append(text);
    for (const a of actions) {
        const btn = document.createElement("button");
        btn.className = "toast-action";
        btn.textContent = a.label;
        btn.addEventListener("click", () => { if (!a.keep) hide(); a.run(btn); }, { once: !a.keep });
        toast.append(btn);
    }
    action = actions.length ? actions[0] : null;
    const close = document.createElement("button");
    close.className = "toast-close";
    close.textContent = "×";
    close.title = _("Close");
    close.setAttribute("aria-label", _("Close the message"));
    close.addEventListener("click", hide, { once: true });
    toast.append(close);
    toast.classList.toggle("has-action", !!action);
    toast.classList.add("show");
    watchToastPlace();
    placeToast();
    const readTime = 1500 + String(message).length * 45;          // ~ reading speed; "Saved" stays short
    const duration = Math.max(ms, readTime, action ? 6000 : 0);
    let hideAt = 0;
    let left = 0;
    const schedule = (after) => {
        clearTimeout(showToast._t);
        hideAt = Date.now() + after;
        showToast._t = setTimeout(hide, after);
    };
    toast.onmouseenter = () => { left = hideAt - Date.now(); clearTimeout(showToast._t); };
    // the mouse passing over it no longer cuts a long message to 1.5 s (22.11.2026: it vanished before it was read)
    toast.onmouseleave = () => { if (toast.classList.contains("show")) schedule(Math.max(1500, left)); };
    schedule(duration);
}

/**
 * What went wrong with a translation, in the user's language. `info` = the backend's {kind, keys, models, retry_in}
 * (a failed retranslation: error.info from api.js; a page run: result.translation_error_info); without one, or for an
 * unknown kind, the backend's own (English) text `fallback`. Before 22.11.2026 a Gemini 503 "high demand" reached the
 * user only as "No key could translate - key_dlapn_new: server error.", with no hint that the server was at fault.
 */
export function translationErrorText(info, fallback = "") {
    const keys = (info?.keys || []).join(", ");
    const models = (info?.models || []).join(", ") || "?";
    switch (info?.kind) {
        case "server_busy":
            return _("The translation server of {model} is overloaded or not answering right now (key: {keys}). This is a problem on the provider's side, not your key - try again in a few minutes, or switch on a key with another model in Settings > Translation & API keys.", { model: models, keys })
                // keys with the same model the pool did not wait for again (services/providers/pool.py, since 28.11.2026)
                + (info.skipped?.length ? " " + _("Your other keys with the same model ({skipped}) were not tried - the server is slow for the model, so they would only have waited too.", { skipped: info.skipped.join(", ") }) : "");
        case "daily_quota":
            return _("The daily quota of every translation key is used up ({keys}). Free Gemini quotas come back at midnight Pacific time (09:00 in Poland in winter) - or switch on another key in Settings > Translation & API keys.", { keys });
        case "rate_limited":
            return _("Every translation key is at its limit right now ({keys}). A per-minute limit clears in about a minute - try again then, or add another key in Settings.", { keys });
        case "resting":
            return _("Every translation key is resting after a limit or an error - try again in about {s} s, or switch on another key in Settings.", { s: info.retry_in ?? 60 });
        case "unreachable":
            return _("No translation server could be reached ({keys}) - check the internet connection (or the local server).", { keys });
        case "no_credits":
            return _("No credits left on the translation keys ({keys}) - add credits on the provider's billing page, or switch on another key in Settings.", { keys });
        case "rejected":
            return _("The translation keys were rejected ({keys}) - check the key and the model name in Settings > Translation & API keys (Test shows what is wrong).", { keys });
        case "model_loop":
            return _("The model ({model}) got stuck repeating itself on this page and its server cut the answer off - trying again usually ends the same way. A bigger model or a cloud key helps (a key switched on below this one in Settings takes over by itself), or type the translation in yourself. Small local models do this sometimes (Help: Local model).", { model: models });
        case "no_keys":
            return _("There is no translation key yet - add one in Settings > Translation & API keys (a free Groq or Gemini key, or a local model). Pages are still read and cleaned; they get translated when opened after that.");
        case "cancelled":
            return _("Translation stopped.");
        default:
            return fallback;
    }
}

/** Copy a text: navigator.clipboard, or the old hidden-textarea way when the browser / app window refuses it. -> copied? */
async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        Object.assign(area.style, { position: "fixed", opacity: "0", left: "-9999px" });
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch { ok = false; }
        area.remove();
        return ok;
    }
}

/**
 * The message after an export: WHERE the files went (the whole folder path - people did not know where the export
 * went, tester 04.12.2026), with Copy path and Open folder / Show file.
 */
export function showExported(folder, files = [], { fileToShow = null, what = "", note = "" } = {}) {
    const names = files.map((f) => String(f).split(/[\\/]/).pop());
    what = what || (names.length === 1 ? names[0] : names.length ? names.join(", ") : "");
    const message = (what ? _("Exported {what} to: {folder}", { what, folder }) : _("Exported to: {folder}", { folder }))
        + (note ? ` (${note})` : "");
    showToast(message, 12000, [
        { label: _("Copy path"), keep: true, run: async (btn) => {
            const ok = await copyText(folder);
            btn.textContent = ok ? _("Copied") : _("Copy failed - select the path in the message");
        } },
        { label: fileToShow ? _("Show file") : _("Open folder"), run: () => api.system.openPath(fileToShow || folder).catch((e) => notify(e.message)) },
    ]);
}

export async function openOrAlert(path) {
    if (!path) return;
    try {
        await api.system.openPath(path);
    } catch (e) {
        notify(_("Couldn't open: {error}", { error: e.message }));
    }
}

/* ------------------------------ chapter helpers ------------------------------ */

export function groupByChapter(pages) {
    const map = new Map();
    pages.forEach((p) => {
        if (!map.has(p.chapter)) map.set(p.chapter, []);
        map.get(p.chapter).push(p);
    });
    // Natural sort ("Chapter_2" before "Chapter_10") instead of the Map's arrival order.
    return new Map([...map.entries()].sort((a, b) => compareChapterNames(a[0], b[0])));
}

// Mirrors utils/chapter_labels.py chapter_sort_key: Chapter_13 < Chapter_13.5 < Chapter_14 < "Epilog".
function chapterSortKey(name) {
    const m = /^Chapter_(\d+)(?:\.(\d+))?$/.exec(name);
    if (m) return [0, parseInt(m[1], 10), m[2] ? parseFloat(`0.${m[2]}`) : 0];
    return [1, 0, 0];
}

export function compareChapterNames(a, b) {
    const ka = chapterSortKey(a), kb = chapterSortKey(b);
    for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return a.localeCompare(b, undefined, { numeric: true });
}
