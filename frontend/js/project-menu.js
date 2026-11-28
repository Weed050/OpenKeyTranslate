/**
 * @file frontend/js/project-menu.js
 * @description Rename / archive / delete a project - the "..." of a project card (index.html, js/dashboard.js) and the
 * "..." that shows up next to a project in the sidebar when the mouse is over it (js/nav.js).
 *
 * Rename changes the project FOLDER too (PATCH /projects/{id}: the folder <workspace>/<name> is where its files are);
 * the backend refuses while a page of the project runs or when the name is taken. Archive only moves the project to the
 * "Archived" part of the sidebar and the project list - nothing on disk changes, Restore brings it back.
 * After a change every open list is told (window event "okt-projects-changed"): the sidebar and the project list
 * draw themselves again. Added 22.11.2026 (before: only Delete, in the card's menu).
 */

import { api } from "./api.js";
import { choose, askOk, notify } from "./dialogs.js";
import { _, _h } from "./lang.js";

export const PROJECTS_CHANGED = "okt-projects-changed";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function changed(detail) {
    window.dispatchEvent(new CustomEvent(PROJECTS_CHANGED, { detail }));
}

/** Ask for the new name and rename. -> the updated project, or null (cancelled / refused - the reason was shown). */
export async function renameProject(p) {
    const answer = choose({
        title: _("Rename the project"),
        html: `<p>${_h("The project folder on disk gets the new name too. Translations, memory and glossary stay with the project.")}</p>
               <input type="text" id="projectRenameInput" style="width:100%;" autocomplete="off" value="${esc(p.name)}">
               <p class="text-muted" style="font-size:12px;">${_h("Characters a folder name cannot have (such as : ? * /) become _.")}</p>`,
        buttons: [{ id: "cancel", label: _("Cancel") }, { id: "ok", label: _("Rename"), primary: true }],
    });
    const input = document.getElementById("projectRenameInput");
    let typed = p.name;
    input.addEventListener("input", () => { typed = input.value; });
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); input.closest("dialog").querySelector('[data-choice="ok"]').click(); }
    });
    input.focus();
    input.select();
    const { choice } = await answer;
    const name = typed.trim();
    if (choice !== "ok" || !name || name === p.name) return null;
    try {
        const updated = await api.projects.update(p.id, { name });
        changed({ id: p.id, project: updated });
        if (updated.name !== name) notify(_("Renamed to \"{name}\" (characters a folder name cannot have were replaced).", { name: updated.name }));
        return updated;
    } catch (e) {
        notify(_("Not renamed: {error}", { error: e.message }));
        return null;
    }
}

/** Move to the archive (archived = true) or back. */
export async function setArchived(p, archived) {
    try {
        const updated = await api.projects.update(p.id, { status: archived ? "archived" : "active" });
        changed({ id: p.id, project: updated });
        return updated;
    } catch (e) {
        notify(_("Not changed: {error}", { error: e.message }));
        return null;
    }
}

/** Delete with its files, after a clear question. -> true when deleted. */
export async function deleteProject(p) {
    if (!(await askOk(_("Delete project \"{name}\"?\n\nThis removes its files on disk too (scans, cleaned pages, translations). It cannot be undone - consider Settings > Backup first.", { name: p.name }), { ok: _("Delete project"), danger: true }))) return false;
    try {
        await api.projects.delete(p.id);
        changed({ id: p.id, deleted: true });
        return true;
    } catch (e) {
        notify(_("Delete failed: {error}", { error: e.message }));
        return false;
    }
}

let closeOpenMenu = null;   // the menu now open (one at a time) - its close() also drops its document listeners

/** The small menu of a project in the sidebar (the card on the project list has its own "..." list).
 *  A second click on the same "..." closes it. */
export function openProjectMenu(anchor, p) {
    const wasOpenHere = anchor.getAttribute("aria-expanded") === "true";
    closeOpenMenu?.();
    document.getElementById("projectMenu")?.remove();
    if (wasOpenHere) return;
    const archived = p.status === "archived";
    const menu = document.createElement("div");
    menu.id = "projectMenu";
    menu.className = "project-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `
        <div class="project-menu-head">${esc(p.name)}</div>
        <button type="button" role="menuitem" data-act="rename">${_h("Rename…")}</button>
        <button type="button" role="menuitem" data-act="archive">${archived ? _h("Restore from the archive") : _h("Archive")}</button>
        <button type="button" role="menuitem" data-act="folder">${_h("Open folder")}</button>
        <hr>
        <button type="button" role="menuitem" data-act="delete" class="danger">${_h("Delete project…")}</button>`;
    // Placement inline, not only in css/layout.css: with a stale cached stylesheet (Live Server :5500 kept the old
    // layout.css) the menu landed below the page, out of sight, and "..." looked dead.
    Object.assign(menu.style, { position: "fixed", zIndex: "1500" });
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8);
    Object.assign(menu.style, { left: `${Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`, top: `${Math.max(4, top)}px` });
    const close = () => {
        menu.remove();
        anchor.setAttribute("aria-expanded", "false");
        document.removeEventListener("mousedown", outside, true);
        document.removeEventListener("keydown", onKey, true);
        if (closeOpenMenu === close) closeOpenMenu = null;
    };
    closeOpenMenu = close;
    anchor.setAttribute("aria-expanded", "true");
    const outside = (e) => { if (!menu.contains(e.target) && e.target !== anchor) close(); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); anchor.focus(); } };
    menu.addEventListener("click", async (e) => {
        const act = e.target.closest("[data-act]")?.dataset.act;
        if (!act) return;
        close();
        if (act === "rename") await renameProject(p);
        else if (act === "archive") await setArchived(p, !archived);
        else if (act === "folder") api.system.openPath(p.workspace_path).catch((err) => notify(_("Couldn't open folder: {error}", { error: err.message })));
        else if (act === "delete") await deleteProject(p);
    });
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", onKey, true);
    menu.querySelector("button")?.focus();
}
