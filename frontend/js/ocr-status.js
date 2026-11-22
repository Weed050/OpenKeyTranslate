/**
 * @file frontend/js/ocr-status.js
 * @description The OCR model loads in the background after the app starts (backend: services/ocr_pipeline.PageOCR,
 * GET /system/ocr) - the app is usable meanwhile. Until it is ready:
 *   - a notice in the bottom-left corner: what loads, a progress bar and the time left (counted from how long the
 *     last loads took), "first start: downloading" without a countdown, or the error with "Try again";
 *   - every button marked `data-needs-ocr` (editor: Run OCR, Re-OCR, Add bubble, Re-OCR bubble, Set area & re-OCR)
 *     does nothing but point at the notice (a click would only wait - or fail after a failed load).
 * <html data-ocr="loading|ready|error"> lets CSS dim those buttons. Started by js/nav.js on every page. 22.11.2026
 * (before, the backend answered only after the OCR had loaded, and not at all when a first start had no internet).
 */

import { api } from "./api.js";
import { _, _h } from "./lang.js";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
let status = null;                 // the last GET /system/ocr answer
let watching = false;

/** "ready" | "loading" | "error" | "idle" | "unknown" (no answer yet). */
export const ocrState = () => status?.state || "unknown";

const fmt = (s) => {
    const n = Math.max(0, Math.round(s));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};

function card() {
    let el = document.getElementById("ocrNotice");
    if (!el) {
        el = document.createElement("div");
        el.id = "ocrNotice";
        el.className = "ocr-notice";
        el.setAttribute("role", "status");
        document.body.appendChild(el);
    }
    return el;
}

function draw() {
    const s = status || {};
    document.documentElement.dataset.ocr = s.state || "loading";
    if (s.state === "ready") {
        const el = document.getElementById("ocrNotice");
        if (!el) return;                                   // it was ready before this page opened: nothing to say
        el.className = "ocr-notice done";
        el.innerHTML = `<span class="ocr-notice-icon" aria-hidden="true">&#10003;</span><div><b>${_h("OCR ready")}</b>
            <div class="ocr-notice-sub">${_h("Reading pages works now.")}</div></div>`;
        setTimeout(() => el.remove(), 2500);
        return;
    }
    const el = card();
    if (s.state === "error") {
        el.className = "ocr-notice error";
        el.innerHTML = `<span class="ocr-notice-icon" aria-hidden="true">!</span><div>
            <b>${s.download ? _h("The OCR model could not be downloaded") : _h("The OCR model failed to load")}</b>
            <div class="ocr-notice-sub">${s.download
                ? _h("It is downloaded once, on the first start - no internet (or a firewall / proxy)? Everything else works: open projects, edit, typeset.")
                : _h("Everything else works. Settings > OCR engine has the self-test and the options.")}</div>
            <div class="ocr-notice-err">${esc(s.error)}</div>
            <div class="ocr-notice-actions"><button type="button" data-act="retry" class="primary">${_h("Try again")}</button>
            <button type="button" data-act="hide">${_h("Hide")}</button></div></div>`;
        el.querySelector('[data-act="retry"]').onclick = async () => {
            try { status = await api.system.ocrRetry(); } catch { /* the next poll says */ }
            draw();
            poll();
        };
        el.querySelector('[data-act="hide"]').onclick = () => el.remove();
        return;
    }
    // loading
    const elapsed = s.elapsed || 0;
    const expected = !s.download && s.expected ? s.expected : null;
    const left = expected ? expected - elapsed : null;
    const share = expected ? Math.min(0.97, elapsed / expected) : null;
    el.className = "ocr-notice loading";
    el.innerHTML = `<span class="ocr-spinner" aria-hidden="true"></span><div>
        <b>${s.download ? _h("First start: downloading the OCR model") : _h("Loading the OCR model")}</b>
        <div class="ocr-notice-sub">${s.download
            ? _h("Once only, needs internet - usually 1-3 min. {time} so far.", { time: fmt(elapsed) })
            : left !== null && left > 1
                ? _h("About {time} left - the app can be used meanwhile, only reading pages waits.", { time: fmt(left) })
                : _h("Almost done ({time}) - the app can be used meanwhile, only reading pages waits.", { time: fmt(elapsed) })}</div>
        <div class="ocr-progress${share === null ? " indeterminate" : ""}"><span style="width:${share === null ? 30 : Math.round(share * 100)}%"></span></div></div>`;
}

async function poll() {
    if (watching) return;
    watching = true;
    try {
        for (;;) {
            try {
                status = await api.system.ocrStatus();
            } catch {
                status = null;                               // backend down: js/api.js shows its own bar
                document.getElementById("ocrNotice")?.remove();
                return;
            }
            draw();
            if (status.state === "ready" || status.state === "error") return;
            await new Promise((r) => setTimeout(r, 1000));
        }
    } finally {
        watching = false;
    }
}

/** Start following the load (no-op when it is followed already). Every page calls it through js/nav.js. */
export function watchOcrLoad() {
    poll();
}

// A button that needs the OCR, clicked before it is ready: no action, the notice explains (and blinks).
document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-needs-ocr]");
    if (!btn || ocrState() === "ready" || ocrState() === "unknown") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = document.getElementById("ocrNotice") || (draw(), document.getElementById("ocrNotice"));
    el?.classList.remove("nudge");
    void el?.offsetWidth;                                   // restart the animation
    el?.classList.add("nudge");
    btn.title = ocrState() === "error" ? _("The OCR model is not loaded - see the notice in the corner")
                                        : _("The OCR model is still loading - a moment");
}, true);
