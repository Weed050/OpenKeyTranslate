/**
 * @file frontend/js/dashboard.js
 * @description Project list and "create new project" flow for index.html.
 *
 * One card per project: the stage bar of its pages (same stages and colours as the chapter bars of the page list -
 * js/stages.js, GET /projects/{id}/progress), the main actions (Resume, Open, Export) and the rare ones in a "..."
 * menu (rename, archive, copy path, open folder, delete - kept apart so a slip of the mouse does not hit it). Sortable
 * by last activity (newest page change), name, progress or creation date; the choice is remembered. Archived projects
 * (js/project-menu.js) are listed below the others in a folded "Archived" group.
 */

import { api, backendDownHint } from "./api.js";
import { renderSidebar, lastWorkedOn } from "./nav.js";
import { countGroups, doneScore, exportedDraftNote, stageBarHtml, stageLegendHtml } from "./stages.js";
import { notify } from "./dialogs.js";
import { renameProject, setArchived, deleteProject, PROJECTS_CHANGED } from "./project-menu.js";
import { attachCombo } from "./combo.js";
import { _, _n, _h, ready, locale, tr } from "./lang.js";
import { renderGettingStarted } from "./getting-started.js";

const SORT_KEY = "okt-project-sort";          // {"field", "dir"} (older versions: a bare mode string)
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
/** Sort fields: ascending comparator + the natural direction picked when the field changes. */
const SORT_FIELDS = {
    // a project with no page read yet counts from its creation (it used to sink below every older project)
    updated: { dir: "desc", cmp: (a, b) => lastWorkedOn(a) - lastWorkedOn(b) },
    name: { dir: "asc", cmp: byName },
    progress: { dir: "desc", cmp: (a, b) => a.score - b.score },
    created: { dir: "desc", cmp: (a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0) },
};

function loadSort() {
    const raw = localStorage.getItem(SORT_KEY);
    let s;
    try { s = JSON.parse(raw); } catch { s = raw; }
    const legacy = { recent: ["updated", "desc"], name: ["name", "asc"], least: ["progress", "asc"], most: ["progress", "desc"], created: ["created", "desc"] };
    if (!s || typeof s !== "object") s = legacy[s] ? { field: legacy[s][0], dir: legacy[s][1] } : { field: "updated", dir: "desc" };
    if (!SORT_FIELDS[s.field]) s = { field: "updated", dir: "desc" };
    if (s.dir !== "asc" && s.dir !== "desc") s.dir = SORT_FIELDS[s.field].dir;
    return s;
}

// js/lang.js: the page starts once the language file is in (a DOMContentLoaded listener could miss the event)
ready.then(() => {
    renderSidebar(null); // no project is "open" on the dashboard itself
    loadProjects();
    window.addEventListener(PROJECTS_CHANGED, () => loadProjects());     // renamed / archived / deleted (here or in the sidebar)
});

const ARCHIVE_OPEN_KEY = "okt-archived-open";        // the folded "Archived" group of the list, "1" = unfolded

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function loadProjects() {
    const list = document.getElementById("projectList");
    let projects;
    try {
        projects = await api.projects.list();
    } catch (e) {
        list.innerHTML = `<div class="card dash-empty"><p>${_h("Couldn't load projects: {error}", { error: esc(e.message) })}</p>
            <p class="text-muted">${backendDownHint()}</p></div>`;
        return;
    }

    if (!projects.length) {
        renderGettingStarted([]);
        list.innerHTML = `<div class="card dash-empty"><p>${_h("No projects yet.")}</p><p class="text-muted">${_h("Create one below: pick the folder with the scans (one sub-folder per chapter).")}</p></div>`;
        return;
    }

    // progress first (for sorting by it), then the cards in the chosen order
    await Promise.all(projects.map(async (p) => {
        try {
            p.progress = await api.projects.progress(p.id);
            p.score = doneScore(countGroups(p.progress.stages || {}));
        } catch {
            p.progress = null;
            p.score = 0;
        }
    }));
    renderGettingStarted(projects);           // the first-start steps (js/getting-started.js) see the same progress
    const select = document.getElementById("projectSortSelect");
    const dirBtn = document.getElementById("projectSortDir");
    const render = () => {
        const { field, dir } = loadSort();
        select.value = field;
        dirBtn.textContent = dir === "asc" ? "↑" : "↓";
        dirBtn.title = dir === "asc" ? _("Ascending - click to reverse") : _("Descending - click to reverse");
        const sign = dir === "asc" ? 1 : -1;
        const sorted = [...projects].sort((a, b) => sign * SORT_FIELDS[field].cmp(a, b) || byName(a, b));
        list.innerHTML = "";
        for (const p of sorted.filter((x) => x.status !== "archived")) list.appendChild(projectCard(p));
        const archived = sorted.filter((x) => x.status === "archived");
        if (archived.length) {
            const group = document.createElement("details");
            group.className = "dash-archived";
            let open = false;
            try { open = localStorage.getItem(ARCHIVE_OPEN_KEY) === "1"; } catch { /* private mode */ }
            group.open = open;
            group.innerHTML = `<summary>${esc(_n(archived.length, "Archived ({n} project)", "Archived ({n} projects)"))}</summary>`;
            group.addEventListener("toggle", () => { try { localStorage.setItem(ARCHIVE_OPEN_KEY, group.open ? "1" : "0"); } catch { /* private mode */ } });
            for (const p of archived) group.appendChild(projectCard(p));
            list.appendChild(group);
        }
    };
    const save = (s) => { localStorage.setItem(SORT_KEY, JSON.stringify(s)); render(); };
    select.onchange = () => save({ field: select.value, dir: SORT_FIELDS[select.value].dir });
    dirBtn.onclick = () => { const s = loadSort(); save({ field: s.field, dir: s.dir === "asc" ? "desc" : "asc" }); };
    render();
    document.addEventListener("click", (e) => {        // close an open "..." menu on a click elsewhere
        document.querySelectorAll(".dash-menu[open]").forEach((m) => { if (!m.contains(e.target)) m.open = false; });
    });
}

function projectCard(p) {
    const card = document.createElement("div");
    const archived = p.status === "archived";
    card.className = "card project-card" + (archived ? " archived" : "");
    const lastEdit = getLastEdit(p.id);
    const resumeHref = lastEdit ? `editor.html?project=${p.id}&page=${lastEdit.pageId}&bubble=${lastEdit.bubbleIndex}` : null;

    card.innerHTML = `
        <div class="project-head">
            <div class="project-title">
                <h2>${esc(p.name)}</h2>
                <span class="text-muted text-mono project-path" title="${esc(p.workspace_path)}">${esc(p.workspace_path)}</span>
            </div>
            <details class="dash-menu">
                <summary class="icon-btn" title="${_h("More actions")}">&#8943;</summary>
                <div class="dash-menu-list">
                    <button data-act="rename" title="${_h("The project folder on disk gets the new name too")}">${_h("Rename…")}</button>
                    <button data-act="archive" title="${archived ? _h("Back to the list of projects") : _h("Hide it from the list and the sidebar (in the Archived group) - nothing on disk changes")}">${archived ? _h("Restore from the archive") : _h("Archive")}</button>
                    <hr>
                    <button data-act="copy">${_h("Copy folder path")}</button>
                    <button data-act="open">${_h("Open folder")}</button>
                    <button data-act="exported" title="${_h("project folder > exported")}">${_h("Open exported files")}</button>
                    <hr>
                    <button data-act="delete" class="danger">${_h("Delete project…")}</button>
                </div>
            </details>
        </div>
        <div class="stage-bar progress-bar" aria-hidden="true"></div>
        <div class="progress-legend text-muted">${_h("Loading…")}</div>
        <div class="project-actions">
            ${resumeHref ? `<a class="btn primary" href="${resumeHref}" title="${_h("Back to the bubble you edited last")}">${_h("Resume")}</a>` : ""}
            <a class="btn ${resumeHref ? "" : "primary"}" href="editor.html?project=${p.id}" title="${_h("Chapters and pages of the project")}">${_h("Open")}</a>
            <a class="btn export-link" href="editor.html?project=${p.id}&export=1" title="${_h("Export translated / clean pages of all or selected chapters")}">${_h("Export…")}</a>
        </div>`;

    card.querySelector('[data-act="copy"]').addEventListener("click", async (e) => {
        await navigator.clipboard.writeText(p.workspace_path);
        e.target.textContent = _("Copied");
        setTimeout(() => { e.target.textContent = _("Copy folder path"); }, 1200);
    });
    card.querySelector('[data-act="open"]').addEventListener("click", async () => {
        try {
            await api.system.openPath(p.workspace_path);
        } catch (err) {
            notify(_("Couldn't open folder: {error}", { error: err.message }));
        }
    });
    card.querySelector('[data-act="exported"]').addEventListener("click", () =>
        api.projects.openExported(p.id).catch((err) => notify(_("Couldn't open folder: {error}", { error: err.message }))));
    // the list and the sidebar draw themselves again after each of these (window event from js/project-menu.js)
    card.querySelector('[data-act="rename"]').addEventListener("click", () => renameProject(p));
    card.querySelector('[data-act="archive"]').addEventListener("click", () => setArchived(p, !archived));
    card.querySelector('[data-act="delete"]').addEventListener("click", () => deleteProject(p));

    fillProgress(card, p.progress);
    return card;
}

function fillProgress(card, progress) {
    const legend = card.querySelector(".progress-legend");
    if (!progress) {
        legend.textContent = _("Progress unavailable");
        return;
    }
    const counts = countGroups(progress.stages || {});
    card.querySelector(".progress-bar").innerHTML = stageBarHtml(counts);
    const when = progress.last_activity
        ? new Date(progress.last_activity * 1000).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }) : "";
    const pages = esc(_n(progress.total, "{n} page", "{n} pages"));
    legend.innerHTML = stageLegendHtml(counts, esc) + exportedDraftNote(progress.stages, esc)
        + `<span class="legend-total" title="${_h("Last change on any page")}">${when ? `${_h("last change {when}", { when: esc(when) })} &middot; ` : ""}${pages}</span>`;
    if (!progress.processed) {
        const exp = card.querySelector(".export-link");
        exp.classList.add("disabled");
        exp.setAttribute("aria-disabled", "true");
        exp.title = _("Nothing to export yet - process (OCR) some pages first");
        exp.addEventListener("click", (e) => e.preventDefault());
    }
}

let selectedPath = "";          // the scans folder picked for a new project ("" = none yet)
let nameSuggestions = [];       // [{name, why, exists}] for the picked folder (GET /projects/select-folder)
let autoName = "";              // the name this page filled in itself - replaced when another folder is picked

const N_ = (text) => text;               // marks a text for check_lang; translated with tr() where it is shown
const WHY = {
    series: N_("series (folder above)"),
    series_volume: N_("series + volume"),
    volume: N_("volume folder"),
    folder: N_("picked folder"),
    chapter: N_("chapter folder"),
};

const projectInput = document.getElementById("projectName");
// js/combo.js: the names made from the picked folder and the ones above it, best first
attachCombo(projectInput, () => nameSuggestions.map((s) => ({
    value: s.name, note: s.exists ? _("a project with this name exists") : tr(WHY[s.why] || s.why) })));

// "+ New project" at the top: the form is below the (possibly long) list - scroll there and start with the folder
document.getElementById("newProjectLink")?.addEventListener("click", (e) => {
    e.preventDefault();
    const card = document.getElementById("newProject");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("flash");
    void card.offsetWidth;                                     // restart the highlight
    card.classList.add("flash");
    setTimeout(() => document.getElementById(selectedPath ? "projectName" : "selectFolderBtn").focus({ preventScroll: true }), 350);
});

// back to the top of a long list (the same round button as the page list - css/layout.css)
{
    const toTop = document.getElementById("scrollToTopBtn");
    const scroller = document.querySelector(".main-content");
    if (toTop && scroller) {
        const update = () => toTop.classList.toggle("visible", scroller.scrollTop > 200);
        scroller.addEventListener("scroll", update, { passive: true });
        toTop.addEventListener("click", () => scroller.scrollTo({ top: 0, behavior: "smooth" }));
        update();
    }
}

document.getElementById("selectFolderBtn").addEventListener("click", async () => {
    let data;
    try {
        data = await api.projects.selectFolder();
    } catch (e) {
        document.getElementById("statusMsg").textContent = _("Failed: {error}", { error: e.message });
        return;
    }
    if (!data.path) return;

    selectedPath = data.path;
    document.getElementById("pathPreview").textContent = data.path;
    nameSuggestions = data.suggestions || [];

    const info = document.getElementById("folderInfo");
    if (data.chapters !== undefined) {
        info.textContent = data.is_chapter
            ? (data.chapters > 1
                ? _n(data.chapters - 1, "This folder holds pages itself (one chapter) and {n} more chapter folder.", "This folder holds pages itself (one chapter) and {n} more chapter folders.")
                : _("This folder holds the pages itself - it becomes ONE chapter. The project name comes from the folders above it."))
            : data.chapters
                ? _n(data.chapters, "{n} chapter folder found.", "{n} chapter folders found.")
                : _("No images found in this folder or its sub-folders.");
        info.classList.remove("hidden");
    } else {
        info.classList.add("hidden");
    }

    // the best name that is not a project yet - unless the user typed their own
    if (!projectInput.value.trim() || projectInput.value === autoName) {
        const best = nameSuggestions.find((s) => !s.exists) || nameSuggestions[0];
        const fallback = data.path.split(/[\\/]/).filter((p) => p.length > 0).pop() || "";
        projectInput.value = autoName = best ? best.name : fallback;
    }
    if (nameSuggestions.length > 1) {
        projectInput.focus();                                  // the list of the other names opens right away
        projectInput.select();
    }
});

document.getElementById("importBtn").addEventListener("click", async () => {
    const projectName = document.getElementById("projectName").value;
    const statusMsg = document.getElementById("statusMsg");

    if (!selectedPath || !projectName.trim()) {
        statusMsg.textContent = _("Select a folder and enter a project name.");
        return;
    }

    try {
        const result = await api.projects.import(selectedPath, projectName);
        // the page's own words (result.message is the backend's English); the name differs when the folder name
        // had to be changed (characters Windows does not allow, a name already taken)
        statusMsg.textContent = result.name && result.name !== projectName.trim()
            ? _("Project created - its folder is called \"{name}\". Open it in the list above.", { name: result.name })
            : _("Project created - open it in the list above.");
        document.getElementById("projectName").value = "";
        selectedPath = "";
        nameSuggestions = [];
        autoName = "";
        document.getElementById("folderInfo").classList.add("hidden");
        document.getElementById("pathPreview").textContent = _("None selected");
        loadProjects();
        renderSidebar(null);
    } catch (e) {
        statusMsg.textContent = _("Failed: {error}", { error: e.message });
    }
});

function getLastEdit(projectId) {
    try {
        const raw = localStorage.getItem(`okt-lastedit-project-${projectId}`);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}
