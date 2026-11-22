/**
 * @file frontend/js/editor-otherruns.js
 * @description A slim line under the page's own run bar (editor.html #otherRunsBar): OTHER pages of this project that
 * are still being translated / read in the background ("In the background: Chapter_8 / page_001.jpg - translation
 * 0:43", Go to page, Stop) and, once such a run ends while the user is here, how it ended.
 *
 * Why (22.11.2026): moving to another page during a slow translation left nothing on screen - the translation went on
 * in the backend, but the editor of the next page did not show it, and the result only appeared after going back
 * (and before the run bar, not even then). Pages change by a full page load, so the list comes from the backend
 * (GET /projects/{id}/runs, services/run_progress.py) - polled every 2 s while something runs, else once at load.
 */

import { api } from "./api.js";
import { pageId, state, escapeHtml, translationErrorText } from "./editor-shared.js";
import { formatElapsed } from "./editor-progress.js";
import { _, _h, tr } from "./lang.js";

const N_ = (text) => text;
const KINDS = {
    retranslate: N_("translation"),
    bubble: N_("translation of a bubble"),
    reocr: N_("Re-OCR"),
    process: N_("OCR + translation"),
};
const POLL_MS = 2000;
const NOTE_MS = 9000;

let known = new Map();        // page_id -> the last row seen running
let timer = null;
let notes = [];               // [{id, html, failed}] - how runs ended, shown below the running ones
let noteSeq = 0;

const bar = () => document.getElementById("otherRunsBar");
const pageUrl = (id) => `editor.html?project=${state.projectId}&page=${id}`;
const pageName = (r) => `${r.chapter} / ${r.file_name}`;

/** Start watching (once per page load); the list is asked at once, then every 2 s while it is not empty. */
export function watchOtherRuns() {
    if (!state.projectId || timer !== null) return;
    timer = 0;
    poll();
}

async function poll() {
    let rows = [];
    try {
        rows = (await api.projects.runs(state.projectId)).filter((r) => String(r.page_id) !== String(pageId));
    } catch {
        rows = null;                 // backend gone: the offline bar says so; keep what was shown
    }
    if (rows) {
        const now = new Map(rows.map((r) => [r.page_id, r]));
        for (const [id, r] of known) if (!now.has(id)) reportEnd(r);
        known = now;
        render();
    }
    timer = known.size ? setTimeout(poll, POLL_MS) : null;
}

/** A run of another page ended while this page is open: how it went (GET /status last_run of that page). */
async function reportEnd(r) {
    let last = null;
    try { last = (await api.pages.status(r.page_id)).last_run; } catch { /* reported as far as known */ }
    const name = `<a href="${pageUrl(r.page_id)}">${escapeHtml(pageName(r))}</a>`;
    const err = last?.error;
    let html, failed = false;
    if (err?.kind === "cancelled") html = _h("{page}: translation stopped.", { page: name });
    else if (err) {
        failed = true;
        html = _h("{page}: not translated - {reason}", { page: name, reason: escapeHtml(translationErrorText(err, err.message)) });
    } else html = _h("{page}: done.", { page: name });
    const note = { id: ++noteSeq, html, failed };
    notes.push(note);
    if (!failed) setTimeout(() => { notes = notes.filter((n) => n !== note); render(); }, NOTE_MS);
    render();
}

function render() {
    const el = bar();
    if (!el) return;
    if (!known.size && !notes.length) {
        el.hidden = true;
        el.innerHTML = "";
        return;
    }
    el.hidden = false;
    const running = [...known.values()].map((r) => `
        <div class="other-run">
            <span class="other-run-spin" aria-hidden="true"></span>
            <span class="other-run-text">${_h("In the background: {page} - {what} {time}", {
                page: `<a href="${pageUrl(r.page_id)}">${escapeHtml(pageName(r))}</a>`,
                what: escapeHtml(tr(KINDS[r.kind] || KINDS.retranslate)),
                time: `<span class="run-bar-time">${escapeHtml(formatElapsed(r.elapsed || 0))}</span>` })}</span>
            <a class="btn other-run-btn" href="${pageUrl(r.page_id)}">${_h("Go to page")}</a>
            <button type="button" class="other-run-btn" data-stop="${r.page_id}" title="${_h("Stop this translation - that page keeps the text it has")}">${_h("Stop")}</button>
        </div>`).join("");
    const ended = notes.map((n) => `
        <div class="other-run ${n.failed ? "failed" : "done"}">
            <span class="other-run-text">${n.html}</span>
            <button type="button" class="icon-btn other-run-close" data-note="${n.id}" aria-label="${_h("Close the message")}" title="${_h("Close")}">&times;</button>
        </div>`).join("");
    el.innerHTML = running + ended;
    if (!el.dataset.wired) {
        el.dataset.wired = "1";
        el.addEventListener("click", async (e) => {
            const stop = e.target.closest("[data-stop]");
            if (stop) {
                stop.disabled = true;
                stop.textContent = _("Stopping...");
                try { await api.pages.cancelRun(stop.dataset.stop); } catch { /* ended meanwhile */ }
                return;
            }
            const close = e.target.closest("[data-note]");
            if (close) {
                notes = notes.filter((n) => String(n.id) !== close.dataset.note);
                render();
            }
        });
    }
}
