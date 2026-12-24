/**
 * @file frontend/js/editor-inline.js
 * @description Double-click on a text of the page = edit its words right there (asked by the user 23.12.2026: "as in
 * GIMP, instead of playing with the editor"). Works in Translate and in Lettering, with the typeset text shown or not.
 *
 * - Translate: the field is a second view of the panel's own translation field - what is typed here is typed there too,
 *   so the "unsaved" marker, saving, the correction memory and leaving the page work as they always did.
 * - Lettering: the panel has no field for the words (only for the line breaks). The words are saved like a correction
 *   in Translate, Enter = the user's own line break, then the text is drawn again (editor-lettering.js changeWords).
 *
 * A double-click is a click with event.detail 2, not the "dblclick" event: the first click selects the bubble and its
 * outline is drawn anew, so the element the browser would send "dblclick" to may be gone by then. For the same reason
 * (and because Lettering catches the mouse for the whole page) the text is looked up by the place, not by the target.
 */

import { state, el, showToast } from "./editor-shared.js";
import { _, _h } from "./lang.js";

const DRAG_PX = 4;                      // the mouse went further between press and release: a drag, not a click
const WIDTH_LEAST = 240, WIDTH_MOST = 460, EDGE = 8;

/**
 * Callbacks from editor.js:
 *   ready()            nothing else uses clicks on the page now (drawing an area, cropping, splitting)
 *   settled()          resolves when a save that is running is over
 *   select(index)      select a bubble (saves the open one first)
 *   refuse(bubble)     why its words can not be edited now ("" = they can)
 *   place(bubble)      {x, y, w, h} of its text over the page, screen px
 *   text(bubble)       what the field starts with
 *   typed(value)       the text changed (Translate: into the panel's field)
 *   save(id, value)    -> promise of true = saved
 *   left()             the field was left by a click on the page (Translate): save what is in the panel's field
 *   spellcheck()       as in the panel
 */
let hooks = {};
let open = null;                        // {id, mode, node, area, first: the text it started with}
let pressed = null;                     // where the mouse button went down

export function initInline(editorHooks) {
    hooks = editorHooks;
    el.imageCanvas.addEventListener("pointerdown", (e) => { pressed = { x: e.clientX, y: e.clientY }; }, true);
    el.imageCanvas.addEventListener("click", onClick, true);
    window.addEventListener("pointerdown", onPressOutside, true);
}

/** Typed here and not saved yet (leaving the page asks first). */
export function inlineDirty() {
    return !!open && open.area.value.trim() !== open.first.trim();
}

function onClick(e) {
    if (e.detail !== 2 || e.button !== 0 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    if (open?.node.contains(e.target) || !hooks.ready()) return;
    if (pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_PX) return;
    const id = textAt(e.clientX, e.clientY);
    if (!id) return;
    e.stopPropagation();
    start(id);
}

/** The text under the mouse; of several one over another the selected one. */
function textAt(x, y) {
    const ids = document.elementsFromPoint(x, y).map((n) => n.closest(".letter-area, .bubble-outline")?.dataset.id).filter(Boolean);
    const now = state.selectedIndex === null ? null : state.bubbles[state.selectedIndex]?.bubble_id;
    return ids.includes(now) ? now : ids[0];
}

async function start(id) {
    const index = state.bubbles.findIndex((b) => b.bubble_id === id);
    await hooks.settled();                                              // the first click may still be saving the last bubble
    if (state.selectedIndex !== index) await hooks.select(index);
    if (state.selectedIndex !== index) return;                          // that save failed - its message says why
    const bubble = state.bubbles[index];
    const no = hooks.refuse(bubble);
    if (no) { showToast(no, 3500); return; }

    drop();
    const node = document.createElement("div");
    node.className = "inline-edit";
    node.innerHTML = `<textarea rows="1" lang="pl" spellcheck="${hooks.spellcheck()}" aria-label="${_h("Text of the bubble")}"></textarea>
        <div class="inline-hint">${_h("{save} or a click beside saves, {esc} cancels", { save: "<kbd>Ctrl+Enter</kbd>", esc: "<kbd>Esc</kbd>" })}</div>`;
    const area = node.querySelector("textarea");
    area.value = hooks.text(bubble);
    open = { id, mode: state.mode, node, area, first: area.value };
    area.addEventListener("input", () => { hooks.typed(area.value); placeInline(); });
    el.imageCanvas.appendChild(node);
    placeInline();
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
}

/** The field over its text, as large as what is typed (editor.js applyZoom: every zoom, selection, redraw). */
export function placeInline() {
    if (!open) return;
    const bubble = state.selectedIndex === null ? null : state.bubbles[state.selectedIndex];
    const at = bubble?.bubble_id === open.id && state.mode === open.mode ? hooks.place(bubble) : null;
    if (!at) { drop(); return; }                                        // another bubble / mode: this text was saved on the way
    const vp = el.imageViewport;
    const { node, area } = open;
    const width = Math.min(Math.max(at.w + 2 * EDGE, WIDTH_LEAST), WIDTH_MOST, vp.clientWidth - 2 * EDGE);
    node.style.width = `${width}px`;
    area.style.height = "auto";
    area.style.height = `${Math.min(Math.max(area.scrollHeight + 4, Math.min(at.h, 160)), vp.clientHeight * 0.6)}px`;
    let x = at.x + at.w / 2 - width / 2;
    let y = at.y + at.h / 2 - area.offsetHeight / 2;
    // a text at the edge of the view: the whole field stays in sight (not when the text itself was scrolled away)
    const c = el.imageCanvas.getBoundingClientRect(), v = vp.getBoundingClientRect();
    const seen = { x1: v.left - c.left, y1: v.top - c.top, x2: v.left - c.left + vp.clientWidth, y2: v.top - c.top + vp.clientHeight };
    if (at.x < seen.x2 && at.x + at.w > seen.x1 && at.y < seen.y2 && at.y + at.h > seen.y1) {
        x = Math.max(seen.x1 + EDGE, Math.min(x, seen.x2 - EDGE - width));
        y = Math.max(seen.y1 + EDGE, Math.min(y, seen.y2 - EDGE - node.offsetHeight));
    }
    node.style.left = `${Math.round(x)}px`;
    node.style.top = `${Math.round(y)}px`;
}

function drop() {
    const node = open?.node;
    open = null;                                                        // first: removing the field makes it lose focus
    node?.remove();
}

/** Close the field and save a changed text -> promise of true = saved, or nothing to save. */
export function commitInline({ always = false } = {}) {
    if (!open) return Promise.resolve(true);
    const { id, area } = open;
    const changed = inlineDirty();
    drop();
    return changed || always ? hooks.save(id, area.value) : Promise.resolve(true);
}

/** Keys while the field is open (editor.js asks before its own shortcuts). `saving` = the shortcut of "save". */
export function inlineKey(event, saving) {
    if (!open || !open.node.contains(document.activeElement)) return false;
    if (event.key === "Escape") {
        hooks.typed(open.first);
        drop();
        return true;
    }
    if (saving || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
        commitInline({ always: open.mode !== "lettering" });            // unchanged in Translate = read and accepted
        return true;
    }
    return false;
}

function onPressOutside(e) {
    if (!open || e.button !== 0 || open.node.contains(e.target)) return;
    const vp = el.imageViewport;
    if (e.target === vp) {                                              // the scrollbars of the view
        const v = vp.getBoundingClientRect();
        if (e.clientX - v.left > vp.clientWidth || e.clientY - v.top > vp.clientHeight) return;
    }
    if (open.mode === "lettering") { commitInline(); return; }
    drop();                                                             // Translate: the panel's field has the text already
    if (e.target.closest?.(".side-panel")) return;                      // ... and the user goes on there
    const released = () => {
        window.removeEventListener("pointerup", released, true);
        window.removeEventListener("pointercancel", released, true);
        setTimeout(() => hooks.left());                                 // after the click: it may have saved by itself
    };
    window.addEventListener("pointerup", released, true);
    window.addEventListener("pointercancel", released, true);
}
