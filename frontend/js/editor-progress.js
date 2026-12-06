/**
 * @file frontend/js/editor-progress.js
 * @description What a page run (Run OCR + translation, Re-OCR, a page processed in the background) is doing right now:
 * the steps with the current one marked, a bar, the elapsed time and a line about what it waits for (a key resting
 * after its limit, the OCR busy with another page). Read from GET /pages/{id}/status -> progress
 * (backend services/run_progress.py) every 0.7 s while the run goes on.
 *
 * Why: the editor used to show "Processing - this can take a while" for 10-60 s with nothing moving, and a slow first
 * page (OCR on a processor, a free key waiting a minute after its limit) looked like a hang.
 */

import { api } from "./api.js";
import { escapeHtml } from "./editor-shared.js";
import { _, _h, _n } from "./lang.js";

const STEP_LABELS = {
    load: _("Opening the image"),
    ocr: _("Reading the text (OCR)"),
    translate: _("Translating"),
    clean: _("Erasing the original letters"),
    save: _("Saving the page"),
};
/** What each step does, one line under its name (tester 04.12.2026: "it does not say what each step does") */
const STEP_WHAT = {
    load: _("Loads the page image from the project folder."),
    ocr: _("Finds the lines of text on the page, reads the English letters and groups the lines into bubbles - on this computer. Tall pages are read in parts."),
    translate: _("Only the text of the bubbles goes to the AI service of your key, with your earlier corrections and glossary terms as hints. The image never leaves this computer."),
    clean: _("Removes the original letters from the image, so the Polish text can be typeset in their place."),
    save: _("Writes the result into the project folder - the page opens after that."),
};
/** Short form for a button label (Re-OCR) */
const STEP_SHORT = { load: _("opening"), ocr: _("reading"), translate: _("translating"), clean: _("erasing"), save: _("saving") };
/** Share of a typical run each step takes - only for the bar, the list says what really happens */
const WEIGHT = { load: 2, ocr: 55, translate: 28, clean: 12, save: 3 };
/** Steps without a counter of their own creep along this time scale (seconds) and never reach their end */
const CREEP_S = { load: 1, ocr: 12, translate: 8, clean: 4, save: 1 };

/**
 * The line under the current step in the user's language: the backend sends detail_code + detail_args next to its
 * English `detail` (services/run_progress.py; the key pool's codes in services/providers/pool.py). Unknown code = the
 * English text.
 */
function detailText(p) {
    const a = p.detail_args || {};
    switch (p.detail_code) {
        case "key_wait": return _("waiting for the answer - key \"{key}\", {model}", a) + waited(p);
        case "key_wait_after": return _("waiting for the answer - key \"{key}\", {model} (after {after} could not)", a) + waited(p);
        case "key_retry": return _("key \"{key}\" ({model}): no answer - trying again in {s} s", a);
        case "key_busy_retry": return _("key \"{key}\" ({model}): the server is overloaded (503) - trying again in {s} s", a);
        case "bubbles": return _n(a.n || 0, "{n} bubble", "{n} bubbles");
        case "nothing_new": return _("nothing new to translate");
        case "ocr_wait": return _("waiting for the OCR to finish another page");
        case "ocr_loading": return _("waiting for the OCR model to load (the corner notice shows how long)") + waited(p);
        case "refine": return _("checking the bubbles: pieces to join, lines to read again");
        case "memory_lookup": return _("looking for similar lines in your corrections and glossary");
        default: return p.detail || "";
    }
}

/**
 * How long this key has been waited for, against the most its client waits (detail_args.limit - Gemini: 120 s; the
 * pool's note, services/providers/pool.py): " - 0:43 of max. 2:00". Nothing in the first seconds or without a limit.
 */
function waited(p) {
    const limit = (p.detail_args || {}).limit;
    if (!limit || (p.detail_elapsed || 0) < 3) return "";
    return _(" - {time} of max. {limit}", { time: formatElapsed(p.detail_elapsed), limit: formatElapsed(limit) });
}

/** Whether "Skip translation" / "Stop" makes sense now: the run is translating and was not asked to stop yet. */
export function canStopTranslation(p) {
    return !!p && p.step === "translate" && !p.cancel;
}

export function formatElapsed(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 0..1 inside the current step: its counter when it has one, else a slow creep that stops short of the end. */
function stepFraction(p) {
    if (p.total) return Math.max(0, Math.min(1, p.done / p.total));
    return 0.85 * (1 - Math.exp(-(p.step_elapsed || 0) / (CREEP_S[p.step] || 5)));
}

/** 0..100 for the whole run. */
export function overallPercent(p) {
    const steps = p.steps || Object.keys(WEIGHT);
    const total = steps.reduce((sum, s) => sum + (WEIGHT[s] || 5), 0);
    let before = 0;
    for (const s of steps) {
        if (s === p.step) break;
        before += WEIGHT[s] || 5;
    }
    return Math.min(99, Math.round(100 * (before + (WEIGHT[p.step] || 5) * stepFraction(p)) / total));
}

/** The step list + bar for the "Run OCR + translation" screen. */
export function progressHtml(p) {
    const steps = p.steps || Object.keys(STEP_LABELS);
    const at = steps.indexOf(p.step);
    const counter = p.total && p.step === "ocr" && p.total > 1 ? ` <span class="run-count">${Math.round(100 * p.done / p.total)}%</span>` : "";
    const rows = steps.map((s, i) => {
        const cls = i < at ? "done" : i === at ? "now" : "";
        const line = p.cancel && s === "translate" ? _("stopping - the page continues without the translation") : detailText(p);
        const detail = i === at && line ? `<div class="run-detail">${escapeHtml(line)}</div>` : "";
        const time = i === at && (p.step_elapsed || 0) >= 3 ? `<span class="run-time">${formatElapsed(p.step_elapsed)}</span>` : "";
        const what = STEP_WHAT[s] ? `<div class="run-what">${escapeHtml(STEP_WHAT[s])}</div>` : "";
        return `<li class="${cls}"><span class="run-dot" aria-hidden="true"></span><span class="run-label">${escapeHtml(STEP_LABELS[s] || s)}${i === at ? counter : ""}${what}${detail}</span>${time}</li>`;
    }).join("");
    // the translation is no longer part of a page run (since 04.12.2026): say where it happens
    const later = p.kind !== "reocr" && !steps.includes("translate")
        ? `<p class="run-later text-muted">${_h("The translation starts when the page opens - you can clean and edit the page meanwhile (the bar above the page shows it, with Stop).")}</p>` : "";
    return `
        <div class="run-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${overallPercent(p)}">
            <span style="width:${overallPercent(p)}%"></span>
        </div>
        <ol class="run-steps">${rows}</ol>${later}
        <div class="run-foot text-muted">${p.kind === "reocr" ? _h("Re-OCR for {time}", { time: formatElapsed(p.elapsed) }) : _h("Running for {time}", { time: formatElapsed(p.elapsed) })}
            ${canStopTranslation(p) ? `<button type="button" class="run-skip" data-run-skip title="${_h("Stop waiting for the translation: the page opens with the text read by the OCR, Retranslate translates it later")}">${_h("Skip translation")}</button>` : ""}</div>`;
}

/** "reading 45%" / "translating" - for a button that shows the run (Re-OCR). */
export function shortLabel(p) {
    const what = STEP_SHORT[p.step] || p.step;
    return p.step === "ocr" && p.total > 1 ? `${what} ${Math.round(100 * p.done / p.total)}%` : what;
}

/** The current step's line in the user's language (a button's tooltip). */
export function progressDetail(p) {
    return p ? detailText(p) : "";
}

/**
 * Polls the page's status while a run goes on and calls onProgress(progress) with every new snapshot (null once the
 * backend has no run of this page any more). Returns stop(). Errors of a single poll are ignored - the run itself
 * reports its own result.
 */
export function watchRun(pageId, onProgress, intervalMs = 700) {
    let stopped = false;
    let timer = null;
    const tick = async () => {
        if (stopped) return;
        try {
            const { progress } = await api.pages.status(pageId);
            if (!stopped) onProgress(progress || null);
        } catch { /* backend busy or restarting - the next poll tries again */ }
        if (!stopped) timer = setTimeout(tick, intervalMs);
    };
    timer = setTimeout(tick, 250);
    return () => { stopped = true; clearTimeout(timer); };
}
