/**
 * @file frontend/js/editor-trim.js
 * @description "Crop page" (More ▾ > Crop page...): cut the part of a page that is not the comic - a scanlation
 * group's notice at the start or end of a chapter ("WARNING! ... read on our website", credits) glued to the first or
 * last webtoon strip - off the exports.
 *
 * Why: the user had to keep that notice in every exported page, and its text was erased into a smear. Asked for
 * (28.11.2026): "mark a place and cut everything below / above it".
 *
 * How: the mode draws a line under the pointer; a click opens a small menu - cut everything above or below that line
 * (pointing at an entry shades what would go). The backend (POST /pages/{id}/trim, services/page_trim.py) moves the
 * cut into a plain gap nearby (Shift+click: exactly there), stores {top, bottom} in the page JSON and skips the bubbles
 * in the cut-off part ("trimmed"). Nothing is cut in a file: the editor keeps the whole page and shades the cut-off
 * part (with "Take back"), the export leaves it out.
 */

import { api } from "./api.js";
import { state, el, pageId, showToast } from "./editor-shared.js";
import { notify } from "./dialogs.js";
import { _, _h, _n } from "./lang.js";

let hooks = {};
let active = false;
let guide = null;
let menu = null;
let preview = null;

/** hooks: {beforeStart() - leave other modes, afterChange(result) - reload the bubbles + image} */
export function initTrim(h) {
    hooks = h || {};
}

export function isTrimming() {
    return active;
}

function scale() {
    return state.baseScale * state.zoomFactor;
}

export function startTrim() {
    if (!state.imageReady) return;
    hooks.beforeStart?.();
    if (active) return;
    active = true;
    el.imageCanvas.classList.add("trim-mode");
    guide = document.createElement("div");
    guide.className = "trim-guide hidden";
    guide.innerHTML = `<span class="trim-guide-label">&#9986;</span>`;
    el.imageCanvas.appendChild(guide);
    el.imageCanvas.addEventListener("mousemove", onMove);
    el.imageCanvas.addEventListener("mouseleave", onLeave);
    el.imageCanvas.addEventListener("click", onClick, true);        // before a bubble outline takes the click
    window.addEventListener("keydown", onKey, true);
    showToast(_("Crop page: click where the comic starts or ends, then choose what to cut off. Esc cancels."), 5000);
}

export function stopTrim() {
    if (!active) return;
    active = false;
    el.imageCanvas.classList.remove("trim-mode");
    el.imageCanvas.removeEventListener("mousemove", onMove);
    el.imageCanvas.removeEventListener("mouseleave", onLeave);
    el.imageCanvas.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKey, true);
    guide?.remove();
    guide = null;
    closeMenu();
}

function onKey(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (menu) closeMenu();
    else stopTrim();
}

function rowAt(e) {
    const r = el.imageCanvas.getBoundingClientRect();
    const y = Math.max(0, Math.min(e.clientY - r.top, r.height));
    return { canvasY: y, row: Math.round(y / scale()) };
}

function onMove(e) {
    if (!guide || menu) return;
    guide.classList.remove("hidden");
    guide.style.top = `${rowAt(e).canvasY}px`;
}

function onLeave() {
    if (!menu) guide?.classList.add("hidden");
}

function onClick(e) {
    if (!active || e.button !== 0) return;
    if (e.target.closest?.(".trim-note")) return;       // "Take back" on a part cut off earlier
    if (menu && menu.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const { canvasY, row } = rowAt(e);
    if (guide) {
        guide.classList.remove("hidden");
        guide.style.top = `${canvasY}px`;
    }
    openMenu(e.clientX, e.clientY, row, !e.shiftKey);
}

function closeMenu() {
    menu?.remove();
    menu = null;
    showPreview(null);
    document.removeEventListener("mousedown", onOutside, true);
}

function onOutside(e) {
    if (menu && !menu.contains(e.target)) closeMenu();
}

/** The part that would be cut, shaded while an entry of the menu is pointed at. */
function showPreview(side, row) {
    preview?.remove();
    preview = null;
    if (!side) return;
    const s = scale();
    preview = document.createElement("div");
    preview.className = "trim-shade preview";
    const y = row * s;
    Object.assign(preview.style, side === "above"
        ? { top: "0px", height: `${y}px` }
        : { top: `${y}px`, height: `${state.naturalH * s - y}px` });
    el.imageCanvas.appendChild(preview);
}

function openMenu(x, y, row, snap) {
    closeMenu();
    menu = document.createElement("div");
    menu.className = "cleanup-menu trim-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `
        <div class="cleanup-menu-head">${snap
            ? _h("Cut the page here - the cut moves into a plain gap close by (Shift+click: exactly here)")
            : _h("Cut the page exactly here")}</div>
        <button type="button" role="menuitem" data-side="above">&#9986; ${_h("Cut off everything above")}</button>
        <button type="button" role="menuitem" data-side="below">&#9986; ${_h("Cut off everything below")}</button>
        <button type="button" role="menuitem" data-side="">${_h("Cancel")}</button>`;
    document.body.appendChild(menu);
    const w = menu.offsetWidth, h = menu.offsetHeight;
    Object.assign(menu.style, { left: `${Math.max(4, Math.min(x + 8, window.innerWidth - w - 4))}px`,
                                top: `${Math.max(4, Math.min(y + 8, window.innerHeight - h - 4))}px` });
    menu.querySelectorAll("button").forEach((b) => {
        b.addEventListener("mouseenter", () => showPreview(b.dataset.side, row));
        b.addEventListener("mouseleave", () => showPreview(null));
        b.addEventListener("click", () => {
            const side = b.dataset.side;
            closeMenu();
            if (!side) return;
            stopTrim();
            cut(side, row, snap);
        });
    });
    setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);
}

async function cut(side, row, snap) {
    showToast(_("Cutting the page..."), 20000);
    try {
        const result = await api.pages.trim(pageId, { side, y: row, snap });
        state.trim = result.trim || null;
        await hooks.afterChange?.(result);
        const n = (result.cut || []).length;
        showToast((side === "above" ? _("Everything above the line is cut off - it is left out of the export.")
                                    : _("Everything below the line is cut off - it is left out of the export."))
            + (n ? " " + _n(n, "{n} bubble there is skipped.", "{n} bubbles there are skipped.") : "")
            + " " + _("Take back: the button on the shaded part."), 6000);
    } catch (e) {
        showToast(_("Crop page failed: {error}", { error: e.message }), 6000);
    }
}

async function takeBack(side) {
    try {
        const result = await api.pages.trim(pageId, { side, y: null });
        state.trim = result.trim || null;
        await hooks.afterChange?.(result);
        const n = (result.back || []).length;
        showToast(_("The cut-off part is back in the page.")
            + (n ? " " + _n(n, "{n} bubble there will be translated again.", "{n} bubbles there will be translated again.") : ""), 4000);
    } catch (e) {
        notify(_("Couldn't take the cut back: {error}", { error: e.message }));
    }
}

/** The cut-off parts of the page, shaded, each with "Take back" at its edge (called on every zoom / redraw). */
export function renderTrim(s = scale()) {
    if (!el.imageCanvas) return;
    el.imageCanvas.querySelectorAll(".trim-shade:not(.preview)").forEach((n) => n.remove());
    const trim = state.trim;
    if (!trim || !state.naturalH) return;
    const parts = [];
    if (trim.top > 0) parts.push({ side: "above", top: 0, height: trim.top * s });
    if (trim.bottom < state.naturalH) parts.push({ side: "below", top: trim.bottom * s, height: (state.naturalH - trim.bottom) * s });
    for (const p of parts) {
        const shade = document.createElement("div");
        shade.className = `trim-shade ${p.side}`;
        Object.assign(shade.style, { top: `${p.top}px`, height: `${p.height}px` });
        shade.innerHTML = `<div class="trim-note">
            <span>${_h("Cut off - left out of the export")}</span>
            <button type="button" class="copy-btn" title="${_h("Put this part back into the page (its bubbles are translated again)")}">${_h("Take back")}</button>
        </div>`;
        shade.querySelector("button").addEventListener("click", (e) => {
            e.stopPropagation();
            takeBack(p.side);
        });
        el.imageCanvas.appendChild(shade);
    }
}
