/**
 * @file frontend/js/ocr-status.js
 * @description What the app still needs before every feature works - shown in a notice in the bottom-left corner,
 * started by js/nav.js on every page (GET /system/setup):
 *   - the OCR model: the first start downloads its files (backend services/model_setup.py: bytes, model i of n,
 *     speed, time left; Pause / Resume - what is downloaded stays on disk), then loads it (services/ocr_pipeline);
 *     an error says what to do (no internet / firewall, full disk, server) with "Try again";
 *   - the correction-memory model (when the memory is switched on): the same download, shown only while it downloads,
 *     is paused or failed - its load takes seconds and needs nothing from the user;
 *   - the translation keys: none usable = buttons marked `data-needs-keys` (Retranslate page / bubble) explain
 *     where to add one instead of failing.
 * Locks: every button marked `data-needs-ocr` (editor: Run OCR, Re-OCR, Add bubble, Re-OCR bubble, Set area &
 * re-OCR) does nothing but point at the notice until the OCR is ready. <html data-ocr="loading|paused|ready|error">
 * and <html data-keys="none|ok"> let CSS dim them. 22.11.2026 (OCR load); 23.11.2026 download progress, Pause,
 * memory model, keys (before: "first start: downloading, 1:20 so far" with no progress and no way to stop it).
 */

import { api } from "./api.js";
import { _, _h, locale } from "./lang.js";
import { choose } from "./dialogs.js";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
let setup = null;                  // the last GET /system/setup answer
let watching = false;
let hidden = false;                // "Hide" on an error: not shown again on this page
let shownBusy = false;             // the notice showed something not ready (so "ready" is worth a short "done")

/** "ready" | "loading" | "paused" | "error" | "idle" | "unknown" (no answer yet). */
export const ocrState = () => setup?.ocr?.state || "unknown";
/** false = no usable translation key (translation switched on) - null while unknown. */
export const keysReady = () => (setup ? !(setup.translation?.on && setup.translation.usable_keys === 0) : null);
/** The last GET /system/setup (or null) - js/getting-started.js shows the same. */
export const lastSetup = () => setup;

const fmt = (s) => {
    const n = Math.max(0, Math.round(s));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};
const mb = (bytes) => (bytes / 1048576).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function card() {
    let el = document.getElementById("ocrNotice");
    if (!el) {
        el = document.createElement("div");
        el.id = "ocrNotice";
        el.className = "ocr-notice models";
        el.setAttribute("role", "status");
        document.body.appendChild(el);
    }
    return el;
}

const ERROR_HINT = {
    offline: () => _("No connection to the model server (huggingface.co). Internet off, or a firewall / proxy / school network blocking it? What was downloaded stays - Try again continues from there."),
    disk: () => _("Not enough free space on the disk. Free some space (Settings > Storage & uninstall shows what the app keeps) and try again."),
    server: () => _("The model server answered with an error - usually temporary. Try again in a few minutes."),
};

/** One row: {sig, html, update(el)} for the OCR or the memory model, or null when there is nothing to say. */
function row(key, title, s, files) {
    const f = files || {};
    const downloading = f.state === "downloading";
    if (downloading && f.stage === "listing") {
        return { sig: `${key}:listing`, html: `<span class="ocr-spinner" aria-hidden="true"></span><div>
            <b>${esc(title.download)}</b><div class="ocr-notice-sub">${_h("Checking which files are needed…")}</div>
            <div class="ocr-progress indeterminate"><span style="width:30%"></span></div></div>` };
    }
    if (downloading || f.state === "paused") {
        const paused = f.state === "paused";
        const share = f.total ? Math.min(1, f.done / f.total) : 0;
        const detail = () => {
            const parts = [_("{done} of {total} MB", { done: mb(f.done || 0), total: mb(f.total || 0) })];
            if (!paused && f.speed) parts.push(_("{speed} MB/s", { speed: mb(f.speed) }));
            if (!paused && f.seconds_left != null) parts.push(_("about {time} left", { time: fmt(f.seconds_left) }));
            return parts.join(" · ");
        };
        const step = f.steps > 1 ? `${_("part {i} of {n}", { i: f.step, n: f.steps })} · ` : "";
        return {
            sig: `${key}:${paused ? "paused" : "dl"}`,
            html: `${paused ? `<span class="ocr-notice-icon paused" aria-hidden="true">II</span>` : `<span class="ocr-spinner" aria-hidden="true"></span>`}<div>
                <b>${paused ? esc(title.paused) : esc(title.download)}</b>
                <div class="ocr-notice-sub"><span data-part="step">${esc(step)}</span> <span data-part="detail">${esc(detail())}</span></div>
                <div class="ocr-progress"><span data-part="bar" style="width:${Math.round(share * 100)}%"></span></div>
                <div class="ocr-notice-sub">${paused
                    ? _h("What is downloaded stays on disk - Resume continues from there, also after a restart.")
                    : _h("Once only. The app can be used meanwhile.")}</div>
                <div class="ocr-notice-actions">${paused
                    ? `<button type="button" class="primary" data-act="resume" data-key="${key}">${_h("Resume")}</button>`
                    : `<button type="button" data-act="pause" data-key="${key}">${_h("Pause")}</button>`}</div></div>`,
            update(el) {
                el.querySelector('[data-part="detail"]').textContent = detail();
                el.querySelector('[data-part="step"]').textContent = step;
                el.querySelector('[data-part="bar"]').style.width = `${Math.round(share * 100)}%`;
            },
        };
    }
    if (s.state === "error" || f.state === "error") {
        const hint = (ERROR_HINT[f.error_kind] || (() => title.errorHint))();
        return { sig: `${key}:error`, error: true, html: `<span class="ocr-notice-icon err" aria-hidden="true">!</span><div>
            <b>${esc(title.error)}</b><div class="ocr-notice-sub">${esc(hint)}</div>
            <div class="ocr-notice-err">${esc(s.error || f.error)}</div>
            <div class="ocr-notice-actions"><button type="button" data-act="retry" data-key="${key}" class="primary">${_h("Try again")}</button>
            <button type="button" data-act="hide">${_h("Hide")}</button></div></div>` };
    }
    if (key === "ocr" && s.state === "loading") {
        const elapsed = s.elapsed || 0;
        const expected = s.expected || null;
        const left = expected ? expected - elapsed : null;
        const share = expected ? Math.min(0.97, elapsed / expected) : null;
        const text = () => (left !== null && left > 1
            ? _("About {time} left - the app can be used meanwhile, only reading pages waits.", { time: fmt(expected - (s.elapsed || 0)) })
            : _("Almost done ({time}) - the app can be used meanwhile, only reading pages waits.", { time: fmt(s.elapsed || 0) }));
        return { sig: "ocr:loading", html: `<span class="ocr-spinner" aria-hidden="true"></span><div>
            <b>${_h("Loading the OCR model")}</b><div class="ocr-notice-sub" data-part="detail">${esc(text())}</div>
            <div class="ocr-progress${share === null ? " indeterminate" : ""}"><span data-part="bar" style="width:${share === null ? 30 : Math.round(share * 100)}%"></span></div></div>`,
            update(el) {
                el.querySelector('[data-part="detail"]').textContent = text();
                if (share !== null) el.querySelector('[data-part="bar"]').style.width = `${Math.round(share * 100)}%`;
            } };
    }
    return null;
}

function rows() {
    const out = [];
    const o = setup?.ocr || {};
    const ocr = row("ocr", {
        download: _("First start: downloading the OCR model"), paused: _("Download of the OCR model paused"),
        error: o.files?.state === "error" || o.download ? _("The OCR model could not be downloaded") : _("The OCR model failed to load"),
        errorHint: _("Everything else works: open projects, edit, typeset. Settings > OCR engine has the self-test and the options."),
    }, o, o.files);
    if (ocr) out.push(ocr);
    const m = setup?.memory || {};
    if (m.on && ["downloading", "paused", "error"].includes(m.files?.state)) {
        const mem = row("memory", {
            download: _("Downloading the correction-memory model"), paused: _("Download of the memory model paused"),
            error: _("The memory model could not be downloaded"),
            errorHint: _("Translation works without it, only without hints from your corrections."),
        }, { state: m.files.state === "error" ? "error" : m.state, error: m.error }, m.files);
        if (mem) out.push(mem);
    }
    return out;
}

/*
 * "Make smaller" (tester 04.12.2026: the notice covered Settings in the sidebar for the whole first download): the
 * notice shrinks to a small pill with the progress ("OCR model 43%"), kept so on every page of this session
 * (sessionStorage); a click on the pill shows it whole again. An error always shows the whole notice.
 */
const MIN_KEY = "okt-ocr-notice-min";
let minimized = (() => { try { return sessionStorage.getItem(MIN_KEY) === "1"; } catch { return false; } })();

function setMinimized(on) {
    minimized = on;
    try { on ? sessionStorage.setItem(MIN_KEY, "1") : sessionStorage.removeItem(MIN_KEY); } catch { /* private mode */ }
    const el = document.getElementById("ocrNotice");
    if (el) el.innerHTML = "";                  // rebuilt in the other form
    draw();
}

/** One short line for the pill: what is going on, with a number when there is one. */
function pillText() {
    const o = setup?.ocr || {};
    const m = setup?.memory || {};
    const share = (f) => (f?.total ? Math.round(100 * Math.min(1, f.done / f.total)) : null);
    if (o.files?.state === "paused" || m.files?.state === "paused") return _("Download paused");
    if (o.files?.state === "downloading") {
        const p = share(o.files);
        return p === null ? _("OCR model: download") : _("OCR model {p}%", { p });
    }
    if (m.on && m.files?.state === "downloading") {
        const p = share(m.files);
        return p === null ? _("Memory model: download") : _("Memory model {p}%", { p });
    }
    if (o.state === "loading") return _("OCR loading {time}", { time: fmt(o.elapsed || 0) });
    return _("Models");
}

function draw() {
    const o = setup?.ocr || {};
    document.documentElement.dataset.ocr = o.state || "loading";
    document.documentElement.dataset.keys = keysReady() === false ? "none" : "ok";
    const list = hidden ? [] : rows();
    const el = document.getElementById("ocrNotice");
    if (!list.length) {
        if (!el) return;
        if (o.state === "ready" && shownBusy) {         // short "done" only after something was shown on this page
            el.className = "ocr-notice done";
            el.innerHTML = `<span class="ocr-notice-icon" aria-hidden="true">&#10003;</span><div><b>${_h("OCR ready")}</b>
                <div class="ocr-notice-sub">${_h("Reading pages works now.")}</div></div>`;
            shownBusy = false;
            setTimeout(() => el.remove(), 2500);
        } else if (!el.classList.contains("done")) el.remove();
        return;
    }
    shownBusy = true;
    const box = card();
    const error = list.some((r) => r.error);
    if (minimized && !error) {
        box.className = "ocr-notice mini";
        let pill = box.querySelector(":scope > .ocr-mini");
        if (!pill) {
            box.innerHTML = `<button type="button" class="ocr-mini" data-act="expand" title="${_h("Show the details (download, Pause)")}">
                <span class="ocr-spinner" aria-hidden="true"></span><span data-part="pill"></span><span class="ocr-mini-up" aria-hidden="true">&#9652;</span></button>`;
            pill = box.querySelector(".ocr-mini");
        }
        pill.querySelector('[data-part="pill"]').textContent = pillText();
        return;
    }
    box.className = `ocr-notice models${error ? " error" : ""}`;
    let rowsBox = box.querySelector(":scope > .ocr-notice-rows");
    if (!rowsBox) {
        box.innerHTML = `<button type="button" class="ocr-notice-min" data-act="minimize" title="${_h("Make it smaller - the download goes on")}" aria-label="${_h("Make it smaller")}">&ndash;</button>
            <div class="ocr-notice-rows"></div>`;
        rowsBox = box.querySelector(".ocr-notice-rows");
    }
    const current = [...rowsBox.children];
    const same = current.length === list.length && current.every((c, i) => c.dataset.sig === list[i].sig);
    if (same) {
        list.forEach((r, i) => r.update?.(current[i]));
        return;
    }
    rowsBox.innerHTML = "";
    list.forEach((r) => {
        const part = document.createElement("div");
        part.className = "ocr-notice-row";
        part.dataset.sig = r.sig;
        part.innerHTML = r.html;
        rowsBox.appendChild(part);
    });
}

async function act(e) {
    const btn = e.target.closest?.("#ocrNotice [data-act]");
    if (!btn) return;
    const { act: what, key } = btn.dataset;
    if (what === "minimize" || what === "expand") { setMinimized(what === "minimize"); return; }
    btn.disabled = true;
    try {
        if (what === "hide") { hidden = true; document.getElementById("ocrNotice")?.remove(); return; }
        if (what === "pause") await api.system.modelPause(key);
        else if (what === "resume" || (what === "retry" && key === "memory")) await api.system.modelResume(key);
        else if (what === "retry") await api.system.ocrRetry();
    } catch { /* the next poll shows the state */ }
    await refresh();
    poll();
}
document.addEventListener("click", act);

async function refresh() {
    try {
        setup = await api.system.setup();
    } catch {
        setup = null;                                    // backend down: js/api.js shows its own bar
        document.getElementById("ocrNotice")?.remove();
        return false;
    }
    draw();
    return true;
}

const busy = () => {
    const o = setup?.ocr || {};
    const m = setup?.memory || {};
    return o.state === "loading" || o.files?.state === "downloading" || (m.on && (m.files?.state === "downloading" || m.state === "loading"));
};

async function poll() {
    if (watching) return;
    watching = true;
    try {
        for (;;) {
            if (!(await refresh())) return;
            if (!busy()) return;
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

// keys added in Settings in another window / tab: look again when this one gets the focus back
window.addEventListener("focus", () => { if (!watching) refresh(); });

// A button that needs the OCR, clicked before it is ready: no action, the notice explains (and blinks).
document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-needs-ocr]");
    if (!btn || ocrState() === "ready" || ocrState() === "unknown") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    hidden = false;
    if (minimized) setMinimized(false);                     // the user needs the details now
    else draw();
    const el = document.getElementById("ocrNotice");
    el?.classList.remove("nudge");
    void el?.offsetWidth;                                   // restart the animation
    el?.classList.add("nudge");
    btn.title = ocrState() === "error" ? _("The OCR model is not loaded - see the notice in the corner")
        : ocrState() === "paused" ? _("The download of the OCR model is paused - Resume in the corner")
            : _("The OCR model is still loading - a moment");
}, true);

/** No usable translation key: say where to add one (a button marked data-needs-keys, or the editor itself). */
export async function explainNoKeys() {
    const { choice } = await choose({
        title: _("No translation key yet"),
        html: `<p>${_h("Translation needs a key of an AI service - free from Groq or Google AI Studio (about 2 minutes, no payment card) - or a model running on this computer (Ollama / LM Studio).")}</p>
               <p>${_h("Until then pages are still read (OCR) and cleaned, and you can edit and typeset; they get translated when opened after a key is added.")}</p>`,
        buttons: [{ id: "close", label: _("Not now") }, { id: "go", label: _("Add a key"), primary: true }],
    });
    if (choice === "go") window.location.href = "settings.html#translation";
}

document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-needs-keys]");
    if (!btn || keysReady() !== false) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    explainNoKeys();
}, true);
