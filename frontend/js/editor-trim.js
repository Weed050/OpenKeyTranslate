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
 * (pointing at an entry shades what would go). The backend (services/page_trim.py) moves the cut into a plain gap
 * nearby (Shift+click: exactly there), stores {top, bottom} in the page JSON and skips the bubbles in the cut-off part
 * ("trimmed"). Nothing is cut in a file: the editor keeps the whole page and shades the cut-off part (with "Take
 * back"), the export leaves it out.
 *
 * What you see is what is cut (28.11.2026 - the user saw the cut land well above the line they had clicked): the click
 * first asks where the cut would go (GET /pages/{id}/trim/snap, reach ~16 screen pixels at the current zoom), the line
 * moves THERE (the clicked row stays as a thin mark), the menu says the cut moved and offers "Exactly where I clicked",
 * and the cut is sent as that row with snap off.
 */

import { api } from "./api.js";
import { state, el, pageId, showToast } from "./editor-shared.js";
import { notify } from "./dialogs.js";
import { _, _h, _n } from "./lang.js";

let hooks = {};
let active = false;
let guide = null;
let clickMark = null;           // the clicked row, while the line shows the snapped one
let menu = null;
let preview = null;
let snapAsk = 0;                // the newest snap request; an older answer is dropped

const SNAP_REACH_SCREEN_PX = 16;   // how far a cut may move into a plain gap - on screen, so a zoomed-in click is exact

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
    closeMenu();
    guide?.remove();
    guide = null;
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
    const { row } = rowAt(e);
    openMenu(e.clientX, e.clientY, row, !e.shiftKey);
}

/** The line at `row` (the row that will be cut), plus a thin mark at the clicked row when the cut moved away from it. */
function placeLines(row, clicked) {
    const s = scale();
    if (guide) {
        guide.classList.remove("hidden");
        guide.style.top = `${row * s}px`;
    }
    if (clicked == null || clicked === row) {
        clickMark?.remove();
        clickMark = null;
        return;
    }
    if (!clickMark) {
        clickMark = document.createElement("div");
        clickMark.className = "trim-click-mark";
        el.imageCanvas.appendChild(clickMark);
    }
    clickMark.style.top = `${clicked * s}px`;
}

function closeMenu() {
    snapAsk++;
    menu?.remove();
    menu = null;
    showPreview(null);
    clickMark?.remove();
    clickMark = null;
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

/**
 * The menu for a click on row `clicked`. With snap, the cut row comes from the backend first (a moment) - the cut
 * entries wait for it, so the line on the page is always the row that will be cut.
 */
function openMenu(x, y, clicked, snap) {
    closeMenu();
    const ask = ++snapAsk;
    const pick = { clicked, snapped: snap ? null : clicked, exact: !snap };
    const cutRow = () => (pick.exact || pick.snapped == null ? pick.clicked : pick.snapped);
    menu = document.createElement("div");
    menu.className = "cleanup-menu trim-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `
        <div class="cleanup-menu-head"></div>
        <button type="button" role="menuitem" data-side="above">&#9986; ${_h("Cut off everything above")}</button>
        <button type="button" role="menuitem" data-side="below">&#9986; ${_h("Cut off everything below")}</button>
        <button type="button" role="menuitemcheckbox" class="trim-exact hidden" aria-checked="false"></button>
        <button type="button" role="menuitem" data-side="">${_h("Cancel")}</button>`;
    document.body.appendChild(menu);
    const head = menu.querySelector(".cleanup-menu-head");
    const exactBtn = menu.querySelector(".trim-exact");
    const cutBtns = [...menu.querySelectorAll("button[data-side]")].filter((b) => b.dataset.side);
    let pointed = null;                     // the entry under the pointer: its preview follows a change of the row

    function refresh() {
        const waiting = !pick.exact && pick.snapped == null;
        const moved = pick.snapped != null && pick.snapped !== pick.clicked;
        cutBtns.forEach((b) => { b.disabled = waiting; });
        exactBtn.classList.toggle("hidden", !moved);
        exactBtn.setAttribute("aria-checked", String(pick.exact));
        exactBtn.innerHTML = `${pick.exact ? "&#9745;" : "&#9744;"} ${_h("Exactly where I clicked")}`;
        head.textContent = waiting ? _("Looking for a plain gap close by...")
            : !snap ? _("Cut the page exactly here (Shift+click)")
            : !moved ? _("Cut the page on this line (Shift+click: never moved)")
            : pick.exact ? _("Cut exactly where you clicked (the plain gap close by is not used)")
            : pick.snapped < pick.clicked
                ? _("The cut moved UP into a plain gap close by - the thick line is where it cuts, the dotted one is your click")
                : _("The cut moved DOWN into a plain gap close by - the thick line is where it cuts, the dotted one is your click");
        placeLines(cutRow(), moved ? pick.clicked : null);
        showPreview(pointed, cutRow());
        // the text grows when the answer comes: keep the whole menu in the window
        const w = menu.offsetWidth, h = menu.offsetHeight;
        Object.assign(menu.style, { left: `${Math.max(4, Math.min(x + 8, window.innerWidth - w - 4))}px`,
                                    top: `${Math.max(4, Math.min(y + 8, window.innerHeight - h - 4))}px` });
    }

    refresh();
    menu.querySelectorAll("button[data-side]").forEach((b) => {
        b.addEventListener("mouseenter", () => { pointed = b.dataset.side || null; showPreview(pointed, cutRow()); });
        b.addEventListener("mouseleave", () => { pointed = null; showPreview(null); });
        b.addEventListener("click", () => {
            const side = b.dataset.side;
            const row = cutRow();
            closeMenu();
            if (!side) return;
            stopTrim();
            cut(side, row);
        });
    });
    exactBtn.addEventListener("click", () => {
        pick.exact = !pick.exact;
        refresh();
    });
    setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);

    if (snap) {
        const reach = Math.max(1, Math.round(SNAP_REACH_SCREEN_PX / scale()));
        api.pages.trimSnap(pageId, clicked, reach)
            .then((r) => { if (ask === snapAsk && menu) { pick.snapped = Number.isFinite(r?.y) ? r.y : clicked; refresh(); } })
            .catch(() => { if (ask === snapAsk && menu) { pick.snapped = clicked; refresh(); } });   // the click as it is
    }
}

async function cut(side, row) {
    showToast(_("Cutting the page..."), 20000);
    try {
        // the row the line showed - already snapped (or exactly the click), so the backend must not move it again
        const result = await api.pages.trim(pageId, { side, y: row, snap: false });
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
