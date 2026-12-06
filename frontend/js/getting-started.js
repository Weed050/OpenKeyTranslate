/**
 * @file frontend/js/getting-started.js
 * @description "Getting started" on the project list (index.html, called by js/dashboard.js after the projects are
 * loaded): the first start as a short list of steps, each one ticked off by what the app can SEE - not by clicks:
 *   1. language (optional)      - a language was chosen (localStorage okt-lang)
 *   2. models                   - the OCR model is downloaded and loaded (GET /system/setup; the corner notice of
 *                                 js/ocr-status.js shows the download itself: MB, speed, Pause / Resume)
 *   3. translation key          - at least one usable key in Settings > Translation & API keys (or a local model)
 *   4. project                  - a project exists
 *   5. first page               - a page of any project was read (OCR)
 *   6. review + export          - a page was exported
 * The first step not done is open, with what to do and a button to the place where it is done; the rest are one line.
 * "Skip the guide" hides it (localStorage okt-getting-started = "hidden"; the header then has a small "Getting started
 * 3/6" link to show it again); with every step done it says so once and can be closed for good ("done").
 * Nothing here is required: every step can be done in any order, the guide only points. Added 23.11.2026.
 */

import { api } from "./api.js";
import { _, _h } from "./lang.js";

const KEY = "okt-getting-started";          // "" = shown, "hidden" = skipped by the user, "done" = finished and closed
// how far the guide is ("3/6") - js/nav.js shows it in the sidebar on every page while the guide is on
export const COUNT_KEY = "okt-getting-started-count";
// a step's button was used (session): js/nav.js shows "Back to Getting started" on the page it led to - a user sent
// to Settings for the key did not know how to get back to the steps (tester 04.12.2026)
export const TRAIL_KEY = "okt-gs-trail";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const stored = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
const store = (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* private mode */ } };

let lastProjects = [];
let timer = null;

function modelsStep(setup) {
    const o = setup?.ocr || {};
    const f = o.files || {};
    if (o.state === "ready") return { done: true, note: _("The OCR model is ready.") };
    if (f.state === "downloading" && f.total) {
        return { note: _("Downloading the OCR model: {p}% - the notice in the bottom-left corner has Pause.", { p: Math.round(100 * f.done / f.total) }) };
    }
    if (f.state === "paused") return { note: _("The download is paused - Resume in the notice in the bottom-left corner.") };
    if (o.state === "error") return { note: _("The OCR model could not be loaded - the notice in the bottom-left corner says why and has Try again."), problem: true };
    return { note: _("The OCR model is loading in the background (the first start downloads it once, ~30 MB).") };
}

function steps(setup) {
    const projects = lastProjects;
    const keys = setup?.translation || {};
    const first = projects[0];
    const anyRead = projects.some((p) => (p.progress?.processed || 0) > 0);
    const anyExported = projects.some((p) => (p.progress?.stages?.exported || 0) > 0 || (p.progress?.exported_draft || 0) > 0);
    let lang = "";
    try { lang = localStorage.getItem("okt-lang") || localStorage.getItem("okt-lang-asked") || ""; } catch { /* private mode */ }
    const models = modelsStep(setup);
    return [
        {
            id: "lang", done: !!lang, optional: true,
            title: _("Language of the app"),
            text: _("English or Polski (Polish) - Settings > Appearance > Language. Optional: the app works the same in both."),
            action: { label: _("Open Appearance"), href: "settings.html#appearance" },
        },
        {
            id: "models", done: !!models.done, problem: models.problem,
            title: _("Models for reading pages"),
            text: models.note + " " + _("Everything else can be used meanwhile."),
            action: null,
        },
        {
            id: "keys", done: keys.on === false || (keys.usable_keys || 0) > 0,
            title: _("A key for translation"),
            text: _("A free key from Groq (console.groq.com/keys), or for Gemini search the web for \"Google AI Studio API key\" (needs the Google account of an adult): sign in, create the key, paste it in Settings > Translation & API keys, press Test. A strong computer can use its own model instead (Ollama / LM Studio). Without a key pages are still read and cleaned."),
            action: { label: _("Add a key"), href: "settings.html#translation" }, help: "settings",
        },
        {
            id: "project", done: projects.length > 0,
            title: _("Your first project"),
            text: _("One folder per series, one sub-folder per chapter with the page images (001.jpg, 002.jpg…). Pick the series folder in the form below."),
            action: { label: _("New project"), href: "#newProject" },
        },
        {
            id: "page", done: anyRead,
            title: _("Read and translate the first page"),
            text: _("Open the project, open the first page and press Run OCR + translation. The next pages are prepared in the background while you work."),
            action: first ? { label: _("Open \"{name}\"", { name: first.name }), href: `editor.html?project=${first.id}` } : null,
            help: "pages",
        },
        {
            id: "export", done: anyExported,
            title: _("Review, typeset, export"),
            text: _("Go through the bubbles (fix and Save - the memory learns from it), switch to Lettering for the text in the bubbles, then Export page. Help (key ?) has step-by-step fixes in \"How to fix…\"."),
            action: null, help: "lettering",
        },
    ];
}

function headerLink(list, doneCount) {
    let link = document.getElementById("gettingStartedLink");
    const hiddenByUser = stored() === "hidden";
    if (!hiddenByUser || doneCount === list.length) { link?.remove(); return; }
    if (!link) {
        link = document.createElement("button");
        link.type = "button";
        link.id = "gettingStartedLink";
        link.className = "link-btn getting-started-link";
        link.addEventListener("click", () => { store(""); draw(); });
        document.querySelector(".page-header h1")?.after(link);
    }
    link.textContent = _("Getting started ({done}/{n})", { done: doneCount, n: list.length });
}

let setupCache = null;

function draw() {
    const box = document.getElementById("gettingStarted");
    if (!box) return;
    const list = steps(setupCache);
    const doneCount = list.filter((s) => s.done).length;
    const allDone = doneCount === list.length;
    const mode = stored();
    try { localStorage.setItem(COUNT_KEY, `${doneCount}/${list.length}`); } catch { /* private mode */ }
    headerLink(list, doneCount);
    if (mode === "done" || mode === "hidden") { box.classList.add("hidden"); box.innerHTML = ""; box.dataset.sig = ""; return; }
    box.classList.remove("hidden");
    // redrawn every few seconds while the models load: only when something changed (a step opened by hand stays open)
    const sig = JSON.stringify(list.map((s) => [s.done, s.text, !!s.problem, s.action?.href]));
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const current = list.find((s) => !s.done && !s.optional) || list.find((s) => !s.done);
    box.innerHTML = `
        <div class="gs-head">
            <div><h2>${allDone ? _h("All set") : _h("Getting started")}</h2>
                <span class="text-muted">${allDone ? _h("Everything the app needs is in place. The guide can go.")
                    : _h("{done} of {n} done - any order works, this only points the way.", { done: doneCount, n: list.length })}</span></div>
            <button type="button" class="link-btn" data-gs="${allDone ? "close" : "skip"}">${allDone ? _h("Close") : _h("Skip the guide")}</button>
        </div>
        <div class="gs-meter" aria-hidden="true">${list.map((s) => `<span class="${s.done ? "done" : s === current ? "now" : ""}"></span>`).join("")}</div>
        <ol class="gs-steps">${list.map((s, i) => {
            const open = s === current;
            return `<li class="gs-step${s.done ? " done" : ""}${open ? " open" : ""}${s.problem ? " problem" : ""}" data-step="${s.id}">
                <span class="gs-mark" aria-hidden="true">${s.done ? "&#10003;" : i + 1}</span>
                <div class="gs-body">
                    <button type="button" class="gs-title" data-gs-toggle="${s.id}" aria-expanded="${open}">${esc(s.title)}${s.optional ? ` <span class="text-muted">${_h("(optional)")}</span>` : ""}</button>
                    <div class="gs-detail">
                        <p>${esc(s.text)}</p>
                        <div class="gs-actions">
                            ${s.action ? `<a class="btn${open ? " primary" : ""}" href="${esc(s.action.href)}" data-gs-go="${s.id}">${esc(s.action.label)}</a>` : ""}
                            ${s.help ? `<button type="button" class="link-btn" data-gs-help="${s.help}">${_h("More in Help")}</button>` : ""}
                        </div>
                    </div>
                </div></li>`;
        }).join("")}</ol>`;
}

document.addEventListener("click", (e) => {
    const go = e.target.closest?.("#gettingStarted [data-gs-go]");
    if (go) {                                   // the page it leads to offers the way back (js/nav.js)
        try { sessionStorage.setItem(TRAIL_KEY, go.dataset.gsGo); } catch { /* private mode */ }
        return;
    }
    const t = e.target.closest?.("#gettingStarted [data-gs], #gettingStarted [data-gs-toggle], #gettingStarted [data-gs-help]");
    if (!t) return;
    if (t.dataset.gs === "skip") { store("hidden"); draw(); return; }
    if (t.dataset.gs === "close") { store("done"); draw(); return; }
    if (t.dataset.gsHelp) { window.oktHelp?.open?.(t.dataset.gsHelp); return; }
    const li = t.closest(".gs-step");
    const open = !li.classList.contains("open");
    li.classList.toggle("open", open);
    t.setAttribute("aria-expanded", String(open));
});

/** Draw (or update) the guide for these projects (each with .progress from GET /projects/{id}/progress). */
export async function renderGettingStarted(projects) {
    lastProjects = projects || [];
    try { sessionStorage.removeItem(TRAIL_KEY); } catch { /* back at the steps: no "back" link needed */ }
    try { setupCache = await api.system.setup(); } catch { setupCache = null; }
    draw();
    // the models / keys can change while the page is open (download finishing, key added in another window)
    clearTimeout(timer);
    const o = setupCache?.ocr || {};
    if (stored() === "" && o.state !== "ready") timer = setTimeout(() => renderGettingStarted(lastProjects), 3000);
}
window.addEventListener("focus", () => { if (document.getElementById("gettingStarted")) renderGettingStarted(lastProjects); });
