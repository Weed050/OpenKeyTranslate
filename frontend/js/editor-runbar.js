/**
 * @file frontend/js/editor-runbar.js
 * @description The bar above the page about a TRANSLATION of this page (editor.html #pageRunBar):
 *   - while one runs (Retranslate, the first translation of a prefetched page, Re-OCR, one bubble): what it waits for
 *     ("waiting for the answer - key X, gemini-3.8-flash - 0:43 of max. 2:00"), for how long, whether the page can be
 *     edited meanwhile, and Stop (POST /pages/{id}/run/cancel);
 *   - after it failed: why, with Retranslate - and that STAYS until the user closes it (x) or the page is translated;
 *   - a short note (stopped by the user) that goes away by itself.
 *
 * Why (22.11.2026): with Gemini 3.8 Flash answering 504 only after 2 minutes the editor showed "Translating..." with a
 * message that did not move (no time), the failure came as a message that vanished after 9 s while the user was busy
 * erasing, and a page reloaded (F5) meanwhile showed "no AI translation" while the backend still waited. The bar is
 * built once per state and only its texts change on every poll - a button rebuilt every 0.7 s loses the click.
 */

import { api } from "./api.js";
import { pageId } from "./editor-shared.js";
import { progressDetail, canStopTranslation, formatElapsed, shortLabel } from "./editor-progress.js";
import { _, tr } from "./lang.js";

const N_ = (text) => text;               // marks a text for check_lang; translated with tr() where it is shown

const TITLES = {
    retranslate: N_("Translating this page"),
    pending: N_("Translating this page with the latest corrections"),
    bubble: N_("Translating the bubble"),
    reocr: N_("Re-OCR"),
    process: N_("Processing the page"),
};
/** What the user may do meanwhile (the backend merges a retranslation into the page as it is then; a Re-OCR claims it) */
const HINTS = {
    retranslate: N_("You can go on working on the page - bubbles you change meanwhile keep your version."),
    pending: N_("You can go on working on the page - bubbles you change meanwhile keep your version."),
    bubble: N_("You can go on working on the page."),
    reocr: N_("Changes to this page wait until it ends - the page is read again."),
    process: N_("Changes to this page wait until it ends - the page is read again."),
};

let state = null;            // "run" | "failed" | "note" | null
let onAction = null;
let noteTimer = null;

const bar = () => document.getElementById("pageRunBar");

function build(kind, { action = null, close = false, stop = false } = {}) {
    const el = bar();
    if (!el) return null;
    clearTimeout(noteTimer);
    el.className = `page-run-bar ${kind}`;
    el.hidden = false;
    el.innerHTML = "";
    const icon = document.createElement("span");
    icon.className = "run-bar-icon";
    icon.setAttribute("aria-hidden", "true");
    if (kind === "failed") icon.textContent = "!";
    const text = document.createElement("span");
    text.className = "run-bar-text";
    el.append(icon, text);
    if (stop) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "run-bar-btn";
        b.dataset.act = "stop";
        b.textContent = _("Stop");
        b.title = _("Stop waiting for the translation - the page stays as it is, Retranslate translates it later");
        el.append(b);
    }
    if (action) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "run-bar-btn primary";
        b.dataset.act = "action";
        b.textContent = action.label;
        el.append(b);
    }
    if (close) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "icon-btn run-bar-close";
        b.dataset.act = "close";
        b.textContent = "×";
        b.title = _("Close");
        b.setAttribute("aria-label", _("Close the message"));
        el.append(b);
    }
    if (!el.dataset.wired) {
        el.dataset.wired = "1";
        el.addEventListener("click", async (e) => {
            const btn = e.target.closest("[data-act]");
            if (!btn) return;
            if (btn.dataset.act === "close") hideRunBar();
            else if (btn.dataset.act === "action") { const run = onAction; hideRunBar(); run?.(); }
            else if (btn.dataset.act === "stop") {
                btn.disabled = true;
                btn.textContent = _("Stopping...");
                let stopped = true;
                try { stopped = (await api.pages.cancelRun(pageId))?.cancelled !== false; } catch { /* ended meanwhile */ }
                if (!stopped && btn.isConnected) {      // the backend had not started it yet: the button stays usable
                    btn.disabled = false;
                    btn.textContent = _("Stop");
                }
            }
        });
    }
    return text;
}

/**
 * A run of this page going on: p = the progress snapshot (GET /pages/{id}/status), label = a key of TITLES (default:
 * the run's own kind). Called with every poll - builds the bar once, then only changes its texts.
 */
export function showRunBar(p, label = p?.kind) {
    if (!p) return;
    const el = bar();
    if (!el) return;
    let text = el.querySelector(".run-bar-text");
    if (state !== "run" || el.dataset.label !== label) {
        text = build("running", { stop: true });
        if (!text) return;
        state = "run";
        el.dataset.label = label;
        text.innerHTML = '<b class="run-bar-title"></b> <span class="run-bar-time"></span><span class="run-bar-detail"></span><span class="run-bar-hint"></span>';
        text.querySelector(".run-bar-title").textContent = tr(TITLES[label] || TITLES.retranslate);
        text.querySelector(".run-bar-hint").textContent = tr(HINTS[label] || "");
    }
    const what = p.cancel ? _("stopping...")
        : p.step === "translate" ? progressDetail(p)
        : _("step: {step}", { step: shortLabel(p) });
    text.querySelector(".run-bar-time").textContent = formatElapsed(p.elapsed);
    text.querySelector(".run-bar-detail").textContent = what ? ` - ${what}` : "";
    const stop = el.querySelector('[data-act="stop"]');
    if (stop) stop.hidden = !canStopTranslation(p) && !stop.disabled;
}

/** A failed translation: stays until closed (x), replaced by the next run, or the page is translated. */
export function showFailureBar(message, action = null) {
    const text = build("failed", { action, close: true });
    if (!text) return;
    state = "failed";
    onAction = action?.run || null;
    bar().dataset.label = "";
    text.textContent = message;
}

/** A short note (the user stopped the translation) - goes away after `ms` (not while the mouse is on it), or with x. */
export function showNoteBar(message, ms = 8000, action = null) {
    const text = build("note", { action, close: true });
    if (!text) return;
    state = "note";
    onAction = action?.run || null;
    const el = bar();
    el.dataset.label = "";
    text.textContent = message;
    noteTimer = setTimeout(hideRunBar, ms);
    el.onmouseenter = () => clearTimeout(noteTimer);
    el.onmouseleave = () => { if (state === "note") noteTimer = setTimeout(hideRunBar, 3000); };
}

export function hideRunBar() {
    clearTimeout(noteTimer);
    const el = bar();
    if (el) { el.hidden = true; el.innerHTML = ""; el.dataset.label = ""; }
    state = null;
    onAction = null;
}

/** "run" | "failed" | "note" | null */
export function runBarState() {
    return state;
}
