/**
 * @file frontend/js/editor-lettering-stage.js
 * @description The page in Lettering mode: the texts and their frames over the clean page - picking, dragging,
 * resizing, turning, lining up.
 *
 * Why it works this way (23.12.2026, "dragging a text looks terrible"): the text used to be part of the page image, so
 * a drag moved an empty frame and only after the release the server drew the whole page again (0.1 s on a small page,
 * 7 s on a tall strip) and the browser downloaded it. Now every text is a small transparent picture of its own (GET
 * /pages/{id}/layout: text_image at text_at, drawn by the code that draws the export), so:
 *   - moving and turning = the browser moves that picture with the mouse, once per screen frame; nothing is asked of
 *     the server until the button is released, then the place is saved once;
 *   - resizing changes the line breaks and the size, so the server is asked while the corner moves (POST
 *     /layout/preview, nothing saved) - one question at a time, always the newest.
 * A text keeps its look when it is moved: one in the shape of an oval bubble takes its lines and size along
 * (movedChanges), one dragged over the page's edge has its frame cut evenly, so the letters stay where they were put.
 *
 * Magnet: while moving, the edges and the middle of the TEXT (not of its frame, which is usually larger) catch the
 * same edges of the other texts in view and the middle of the page. Not a grid: a list or a table of contents is lined
 * up with its neighbours, and grid lines would fall between them. Off = the switch in the panel, or Ctrl held.
 *
 * Several texts: Shift+click, a rectangle drawn on an empty place, Ctrl+A. state.letterPicks holds their ids (empty =
 * just the selected bubble); the panel (js/editor-lettering.js) edits all of them.
 */

import { state, el } from "./editor-shared.js";
import { _, _h } from "./lang.js";

const SNAP_KEY = "okt-lettering-snap";      // "off" = the magnet is switched off
const LINE_KEY = "okt-lettering-line-up";   // "outer" = lining up goes by the outermost text, not by the first picked one
const SNAP_SCREEN_PX = 6;                   // how near (on the screen) an edge must be to catch
const DRAG_SCREEN_PX = 4;                   // less than this = a click

/** Callbacks from editor-lettering.js: select(index), rerender(), change(items, {how, shifts, say}), preview(items) ->
 *  placements. */
let hooks = {};

let layer = null;               // the element over the page image that holds everything below
const items = new Map();        // bubble id -> {box, img, src, shown (placement of the picture shown), handles}
let live = {};                  // bubble id -> placement of a picture that is not saved yet (resizing, turning)
let drag = null;                // what the mouse is doing: {paint(), finish(), cancel(), ...}
let scale = 1;                  // screen px per page px
let snapping = true;
let byFirst = true;

export function initStage(stageHooks) {
    hooks = stageHooks;
    state.letterPicks = [];
    try {
        snapping = localStorage.getItem(SNAP_KEY) !== "off";
        byFirst = localStorage.getItem(LINE_KEY) !== "outer";
    } catch { /* the defaults */ }
    const canvas = el.imageCanvas;
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("dragstart", (e) => { if (state.mode === "lettering") e.preventDefault(); });
    el.imageViewport.addEventListener("scroll", () => drag?.moved && schedule());    // the wheel while dragging
}

export function snapOn() {
    return snapping;
}

export function setSnap(on) {
    snapping = on;
    try { localStorage.setItem(SNAP_KEY, on ? "on" : "off"); } catch { /* this page only */ }
}

/** Does "Line up" go by the first picked text (it stays, the others come to it), or by the outermost one? */
export function lineUpByFirst() {
    return byFirst;
}

export function setLineUpByFirst(on) {
    byFirst = on;
    try { localStorage.setItem(LINE_KEY, on ? "first" : "outer"); } catch { /* this page only */ }
    renderStage();
}

/* ------------------------------------------------------------------ what is picked */

const indexOf = (id) => state.bubbles.findIndex((b) => b.bubble_id === id);
const currentId = () => (state.selectedIndex === null ? null : state.bubbles[state.selectedIndex]?.bubble_id ?? null);

/** Ids of the texts the panel and the keys work on: the picked ones, or just the selected bubble's ([] = none). */
export function selectedIds() {
    const picks = state.letterPicks.filter((id) => state.layout[id]);
    if (picks.length > 1) return picks;
    const id = currentId();
    return id && state.layout[id] ? [id] : [];
}

/** Is this bubble one of SEVERAL picked texts (marker in the bubble list)? */
export function isLetterPick(id) {
    return state.mode === "lettering" && state.letterPicks.length > 1 && state.letterPicks.includes(id);
}

/** Pick exactly these texts; one of them is the selected bubble (the one that was, when it is still among them). */
async function setPicks(ids) {
    const known = ids.filter((id) => state.layout[id]);
    const lead = known.includes(currentId()) ? currentId() : known[known.length - 1];
    if (lead && lead !== currentId()) await hooks.select(indexOf(lead));     // forgets the picks: they are set after it
    state.letterPicks = known.length > 1 ? known : [];
    hooks.rerender();
}

/** Shift+click on a text or on its row in the list: add it / take it out. */
export function toggleLetterPick(index) {
    const id = state.bubbles[index]?.bubble_id;
    if (!id || !state.layout[id]) return;
    const now = selectedIds();
    if (!now.includes(id)) setPicks([...now, id]);
    else if (now.length > 1) setPicks(now.filter((x) => x !== id));
}

export function pickAll() {
    return setPicks(state.bubbles.map((b) => b.bubble_id));
}

/** Back to one selected bubble; true when several were picked. */
export function dropPicks() {
    const had = state.letterPicks.length > 1;
    state.letterPicks = [];
    if (had) hooks.rerender();
    return had;
}

/* ------------------------------------------------------------------ geometry (page pixels) */

const rad = (deg) => (deg * Math.PI) / 180;

/** The text as it is seen: its lines' block, for a turned one the rectangle around it. [x1, y1, x2, y2] */
function blockOf(p) {
    if (p.angle && p.text_at) return [p.text_at[0], p.text_at[1], p.text_at[0] + p.text_at[2], p.text_at[1] + p.text_at[3]];
    return p.text_block || p.box;
}

/** Where a text is seen over the page, in screen px {x, y, w, h} - null when it is not drawn (js/editor-inline.js). */
export function textPlace(id) {
    const p = state.layout[id];
    if (!p) return null;
    const [x1, y1, x2, y2] = (p.angle ? blockOf(p) : p.box).map((v) => v * scale);
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

const around = (blocks) => [Math.min(...blocks.map((b) => b[0])), Math.min(...blocks.map((b) => b[1])),
                            Math.max(...blocks.map((b) => b[2])), Math.max(...blocks.map((b) => b[3]))];
const edges = (b, axis) => [b[axis], (b[axis] + b[axis + 2]) / 2, b[axis + 2]];         // start, middle, end

/** The page without the part cut off with "Crop page": [x1, y1, x2, y2]. */
function pageBox() {
    const bottom = state.trim?.bottom;
    return [0, state.trim?.top || 0, state.naturalW, Number.isFinite(bottom) && bottom > 0 ? bottom : state.naturalH];
}

/**
 * The change that moves a text by (dx, dy) WITHOUT changing how it looks.
 *  - A text in the shape of an oval bubble (p.shaped: every line has the bubble's width at its height) would be wrapped
 *    again in a plain frame: it takes its lines and size with it.
 *  - The part of a frame outside the page is not used for the text, so a frame hanging over the edge is cut on both
 *    sides of the text (or behind it, for a text aligned to a side) - otherwise the letters jump on release.
 */
function movedChanges(p, dx, dy) {
    let [x1, y1, x2, y2] = p.box;
    const changes = {};
    if (p.shaped) {
        const off = (p.text_block[0] + p.text_block[2]) / 2 - (x1 + x2) / 2;      // the lines' own middle
        x1 += off;
        x2 += off;
        changes.font_size = p.font_size;
        changes.lines = p.line_texts;
    }
    const w = x2 - x1, h = y2 - y1;
    x1 = Math.round(x1 + dx);
    y1 = Math.round(y1 + dy);
    const cut = (a, b, most, side) => {
        const over = Math.max(0, -a, b - most);
        if (!over) return [a, b];
        if (side === "start") return [Math.max(0, a), Math.min(most, b)];
        return [a + over, b - over];
    };
    const sideX = p.angle || p.align === "center" ? "middle" : "start";
    const sideY = p.angle || (p.valign || "middle") === "middle" ? "middle" : "start";
    const [nx1, nx2] = cut(x1, x1 + Math.round(w), state.naturalW, sideX);
    const [ny1, ny2] = cut(y1, y1 + Math.round(h), state.naturalH, sideY);
    changes.box = [nx1, ny1, nx2, ny2];
    return changes;
}

/**
 * Save a move of several texts. shiftsOf(layout) gives {id: [dx, dy]} (whole page pixels) from where the texts are; it
 * may be asked a moment later, once an earlier change is drawn. A drag knows its shifts already: pass them as `shifts`.
 */
function moveTexts(ids, shiftsOf, options) {
    return hooks.changeByLook(ids, (layout) => {
        const moved = Object.entries(shiftsOf(layout)).filter(([id, [dx, dy]]) => layout[id] && (dx || dy));
        return { items: moved.map(([id, [dx, dy]]) => ({ bubble_id: id, ...movedChanges(layout[id], dx, dy) })),
                 shifts: Object.fromEntries(moved) };
    }, options);
}

/* ------------------------------------------------------------------ lining up (buttons of the panel) */

/**
 * Several texts on one line: "left" | "center" | "right" | "top" | "middle" | "bottom". The line is where the first
 * picked text has that edge (it stays where it is; asked by the user 23.12.2026) or the outermost one of them.
 */
export function lineUp(edge) {
    const ids = selectedIds();
    if (ids.length < 2) return;
    const axis = ["left", "center", "right"].includes(edge) ? 0 : 1;
    const at = { left: 0, top: 0, center: 1, middle: 1, right: 2, bottom: 2 }[edge];
    const first = byFirst;
    return moveTexts(ids, (layout) => {
        const there = ids.filter((id) => layout[id]);
        const target = edges(first && there.length ? blockOf(layout[there[0]]) : around(there.map((id) => blockOf(layout[id]))), axis)[at];
        return Object.fromEntries(there.map((id) => {
            const d = Math.round(target - edges(blockOf(layout[id]), axis)[at]);
            return [id, axis ? [0, d] : [d, 0]];
        }));
    }, { how: `align_${edge}${first ? "_first" : ""}`, say: _("Texts lined up") });
}

/** The same gap between three or more texts ("y" = one under another, "x" = side by side); the outer two stay. */
export function spaceOut(direction) {
    const ids = selectedIds();
    if (ids.length < 3) return;
    const axis = direction === "y" ? 1 : 0;
    return moveTexts(ids, (layout) => {
        const row = ids.filter((id) => layout[id]).map((id) => ({ id, b: blockOf(layout[id]) }))
            .sort((a, b) => edges(a.b, axis)[1] - edges(b.b, axis)[1]);
        if (row.length < 3) return {};
        const from = row[0].b[axis], to = row[row.length - 1].b[axis + 2];
        const gap = (to - from - row.reduce((sum, r) => sum + r.b[axis + 2] - r.b[axis], 0)) / (row.length - 1);
        let at = from;
        const shifts = {};
        for (const r of row) {
            const d = Math.round(at - r.b[axis]);
            shifts[r.id] = axis ? [0, d] : [d, 0];
            at += r.b[axis + 2] - r.b[axis] + gap;
        }
        return shifts;
    }, { how: `space_${direction}`, say: _("Equal gaps between the texts") });
}

/** The selected text (or all picked ones together) to the middle of the page: "x" = left - right, "y" = up - down. */
export function toPageMiddle(direction) {
    const ids = selectedIds();
    if (!ids.length) return;
    const axis = direction === "y" ? 1 : 0;
    return moveTexts(ids, (layout) => {
        const there = ids.filter((id) => layout[id]);
        const d = Math.round(edges(pageBox(), axis)[1] - edges(around(there.map((id) => blockOf(layout[id]))), axis)[1]);
        return Object.fromEntries(there.map((id) => [id, axis ? [0, d] : [d, 0]]));
    }, { how: `page_middle_${direction}`, say: _("Texts moved") });
}

/* ------------------------------------------------------------------ drawing */

/** Draw / update every text and its frame (editor.js renderBubbleOutlines calls this at every zoom and selection). */
export function renderStage(newScale = scale) {
    scale = newScale;
    if (!layer?.isConnected) {
        items.clear();
        layer = document.createElement("div");
        layer.className = "letter-layer";
        el.imageCanvas.appendChild(layer);
    }
    layer.classList.toggle("text-hidden", !!state.letteringTextHidden);
    const chosen = selectedIds();
    const many = chosen.length > 1;
    const present = new Set();
    state.bubbles.forEach((bubble, index) => {
        const id = bubble.bubble_id;
        const p = state.layout[id];
        if (!p) return;
        present.add(id);
        const item = items.get(id) || newItem(id);
        const picture = live[id] || p;
        const on = chosen.includes(id);
        const first = many && byFirst && id === chosen[0];          // the one "Line up" leaves where it is
        item.box.className = "letter-area" + (on ? (many ? " picked" : " selected") : "") + (first ? " first" : "")
            + (picture.overflow ? " overflow" : "") + (p.manual_box ? " manual" : "");
        item.box.title = picture.overflow ? _("Bubble {n} - the text does not fit", { n: index + 1 })
            : first ? _("Bubble {n} - picked first: Line up brings the others to it", { n: index + 1 })
            : _("Bubble {n} - double-click edits the words", { n: index + 1 });
        item.label.textContent = String(index + 1);
        setHandles(item, on && !many);
        placeBox(item.box, p.box, p.angle);
        setPicture(item, picture);
    });
    for (const [id, item] of items) {
        if (present.has(id)) continue;
        item.box.remove();
        item.img?.remove();
        items.delete(id);
    }
    if (drag?.moved) drag.paint();
}

export function clearStage() {
    drag?.cancel();
    layer?.remove();
    layer = null;
    items.clear();
    live = {};
}

function newItem(id) {
    const box = document.createElement("div");
    box.dataset.id = id;
    const label = document.createElement("span");
    label.className = "letter-index";
    box.appendChild(label);
    layer.appendChild(box);
    const item = { box, label, img: null, src: null, shown: null, handles: false };
    items.set(id, item);
    return item;
}

/** Corners: both sides at once; edges (the whole side can be grabbed): that side only; the knob above turns. */
function setHandles(item, on) {
    if (item.handles === on) return;
    item.handles = on;
    if (!on) {
        item.box.querySelectorAll("[data-h]").forEach((n) => n.remove());
        return;
    }
    const sideTip = _h("Drag: move this side (Alt: both opposite sides)");
    item.box.insertAdjacentHTML("beforeend", ["n", "s", "e", "w"].map((h) => `<i class="le le-${h}" data-h="${h}" title="${sideTip}"></i>`).join("")
        + ["nw", "ne", "sw", "se"].map((h) => `<i class="lh lh-${h}" data-h="${h}"></i>`).join("")
        + `<i class="lrot" data-h="rotate" title="${_h("Turn (Shift: free, otherwise snaps to 5°)")}"></i>`);
}

function placeBox(node, b, angle, dx = 0, dy = 0) {
    Object.assign(node.style, {
        left: `${b[0] * scale}px`, top: `${b[1] * scale}px`,
        width: `${(b[2] - b[0]) * scale}px`, height: `${(b[3] - b[1]) * scale}px`,
        transform: (dx || dy ? `translate(${dx * scale}px, ${dy * scale}px) ` : "") + (angle ? `rotate(${angle}deg)` : ""),
    });
}

/** p.turn: degrees the picture is turned further than it was drawn (the knob is being dragged). */
function placePicture(img, p, dx = 0, dy = 0) {
    const [x, y, w, h] = p.text_at;
    const cx = (p.box[0] + p.box[2]) / 2, cy = (p.box[1] + p.box[3]) / 2;
    Object.assign(img.style, {
        left: `${x * scale}px`, top: `${y * scale}px`, width: `${w * scale}px`, height: `${h * scale}px`,
        transformOrigin: `${(cx - x) * scale}px ${(cy - y) * scale}px`,
        transform: (dx || dy ? `translate(${dx * scale}px, ${dy * scale}px) ` : "") + (p.turn ? `rotate(${p.turn}deg)` : ""),
    });
}

/** A new picture takes the place of the old one only when it is ready - no empty or stretched text in between. */
function setPicture(item, p) {
    if (!p.text_image) return;                       // a backend older than the pictures: the page image has the text
    if (item.src === p.text_image) {
        item.next = p;
        if (item.img) {
            item.shown = p;
            placePicture(item.img, p);
        }
        return;
    }
    item.src = p.text_image;
    item.next = p;
    if (item.img) placePicture(item.img, item.shown);              // the zoom may have changed meanwhile
    const img = new Image();
    img.className = "letter-text";
    img.alt = "";
    img.draggable = false;
    img.src = p.text_image;
    const show = () => {
        if (item.src !== p.text_image || !item.box.isConnected) return;       // a newer one is on its way
        item.shown = item.next;
        placePicture(img, item.shown);
        if (item.img) item.img.replaceWith(img);
        else layer.prepend(img);                                              // under the frames
        item.img = img;
        if (drag?.moved) drag.paint();
    };
    img.decode().then(show, show);
}

/* ------------------------------------------------------------------ unsaved look while resizing */

let asked = null;               // the newest question not sent yet
let asking = false;
let round = 0;                  // answers to questions asked before a release are dropped

/** Show how the texts would look with these changes ([{bubble_id, ...}]) - a slider being moved; nothing is saved. */
export function previewLook(changes) {
    if (state.letterLayers) askPreview(changes);
}

async function askPreview(changes) {
    asked = changes;
    if (asking) return;
    asking = true;
    while (asked) {
        const now = asked, mine = round;
        asked = null;
        let got = null;
        try { got = await hooks.preview(now); } catch { /* the last picture stays */ }
        if (got && mine === round) {
            for (const p of got) live[p.bubble_id] = p;
            renderStage();
        }
    }
    asking = false;
}

function stopAsking() {
    round += 1;
    asked = null;
}

/** The saved state is here (editor-lettering.js, after the server's answer): unsaved pictures are history. */
export function settleStage() {
    if (drag?.moved) {                               // the next text is being resized already: only that one goes on
        live = live[drag.id] ? { [drag.id]: live[drag.id] } : {};
        return;
    }
    stopAsking();
    live = {};
}

/* ------------------------------------------------------------------ mouse */

const pagePoint = (e) => {
    const r = el.imageCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
};

function onDown(e) {
    if (state.mode !== "lettering" || !layer || e.button !== 0 || !e.isPrimary || drag) return;
    if (state.drawMode || !state.imageReady || el.imageCanvas.classList.contains("trim-mode")) return;
    const node = e.target.closest?.(".letter-area");
    if (!node && ![el.pageImage, el.imageCanvas, layer].includes(e.target)) return;      // a button over the page
    // a field of the panel being typed in belongs to the text selected NOW: it is saved before the selection moves
    const field = document.activeElement;
    if (field && el.bubbleDetail.contains(field)) field.blur();
    if (!node) startRectangle(e);
    else if (e.target.dataset.h) startReshape(e, node.dataset.id, e.target.dataset.h);
    else startMove(e, node.dataset.id);
}

/**
 * One drag: follows the mouse until the button is released. job: {paint() - called once per screen frame with
 * drag.event = the newest mouse event, finish(moved), cancel(), id - the text that is resized or turned}.
 */
function track(e, job) {
    const canvas = el.imageCanvas;
    canvas.setPointerCapture(e.pointerId);
    const stop = () => {
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("keyup", onKey, true);
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        document.body.classList.remove("lettering-drag");
        showGuides([]);
        drag = null;
    };
    const onMove = (ev) => {
        const d = drag;
        d.event = ev;
        if (!d.moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_SCREEN_PX) return;
        if (!d.moved) {
            d.moved = true;
            document.body.classList.add("lettering-drag");
            job.begin?.();
        }
        schedule();
    };
    const onUp = (ev) => {
        const d = drag;
        if (d.moved) {
            d.event = ev;
            d.paint();                    // the place under the mouse NOW, not one frame ago
        }
        stop();
        job.finish(d.moved);
    };
    const cancel = () => {
        stop();
        stopAsking();
        live = {};
        job.cancel?.();
        renderStage();
    };
    const onKey = (ev) => {
        if (ev.key === "Escape" && ev.type === "keydown") {        // Esc while the button is held = nothing happened
            ev.preventDefault();
            ev.stopPropagation();
            cancel();
        } else if (["Control", "Shift", "Alt"].includes(ev.key) && drag?.moved) {
            ev.preventDefault();                                   // Alt alone would focus the browser's menu
            const { clientX, clientY } = drag.event;
            drag.event = { clientX, clientY, ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, altKey: ev.altKey };
            schedule();
        }
    };
    drag = { id: job.id, event: e, moved: false, cancel, paint: () => job.paint(drag.event) };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
}

let frame = 0;

function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
        frame = 0;
        if (drag?.moved) drag.paint();
    });
}

/* ---- moving */

function startMove(e, id) {
    const before = selectedIds();
    const add = e.shiftKey;
    // pressing a text that is not selected picks it up at once: no first click needed before it can be dragged
    if (!add && !before.includes(id)) {
        state.letterPicks = [];
        hooks.select(indexOf(id));
    }
    const start = pagePoint(e);
    let ids = before.includes(id) ? before : add ? [...before, id] : [id];
    let shift = [0, 0];
    let others = null;
    track(e, {
        begin() {
            if (add && !before.includes(id)) setPicks(ids);
            others = snapTargets(ids);
        },
        paint(ev) {
            const at = pagePoint(ev);
            let dx = at.x - start.x, dy = at.y - start.y;
            let free = [true, true];
            if (ev.shiftKey && !(add && Math.hypot(dx, dy) * scale < 12)) {        // Shift: straight across or straight down
                free = Math.abs(dx) >= Math.abs(dy) ? [true, false] : [false, true];
                if (!free[0]) dx = 0;
                if (!free[1]) dy = 0;
            }
            ids = ids.filter((x) => state.layout[x]);
            const block = around(ids.map((x) => blockOf(state.layout[x])));
            const page = [0, 0, state.naturalW, state.naturalH];
            const inside = (d, axis) => {                 // the text stays on the page (one larger than it: free)
                const least = page[axis] - block[axis], most = page[axis + 2] - block[axis + 2];
                return least <= most ? Math.min(most, Math.max(least, d)) : d;
            };
            const d = [inside(dx, 0), inside(dy, 1)];
            const catching = snapping && !ev.ctrlKey;
            if (catching) for (const axis of [0, 1]) if (free[axis]) d[axis] = inside(snapped(block, d, axis, others), axis);
            shift = [Math.round(d[0]), Math.round(d[1])];
            for (const x of ids) {
                const item = items.get(x);
                placeBox(item.box, state.layout[x].box, state.layout[x].angle, ...shift);
                if (item.img) placePicture(item.img, item.shown, ...shift);
            }
            showGuides(catching ? guidesFor(block, shift, others, free) : []);
        },
        finish(moved) {
            if (!moved) {
                if (add) toggleLetterPick(indexOf(id));
                else if (before.length > 1 && before.includes(id)) {               // a plain click on one of several: that one
                    state.letterPicks = [];
                    hooks.select(indexOf(id));
                }
                return;
            }
            if (shift[0] || shift[1]) {
                const shifts = Object.fromEntries(ids.map((x) => [x, shift]));
                moveTexts(ids, () => shifts, { how: "move", shifts });
            } else renderStage();
        },
    });
}

/* ---- resizing and turning */

/** The frame after dragging `kind` (n / s / e / w / nw ...) by (dx, dy) page px. Works in the frame's own, turned
 *  directions; the opposite corner / side stays where it is, with Alt the middle does. */
function reshaped(b, turn, kind, dx, dy, even) {
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, w0 = b[2] - b[0], h0 = b[3] - b[1];
    const a = rad(turn);
    const lx = dx * Math.cos(a) + dy * Math.sin(a);
    const ly = -dx * Math.sin(a) + dy * Math.cos(a);
    const sx = kind.includes("e") ? 1 : kind.includes("w") ? -1 : 0;
    const sy = kind.includes("s") ? 1 : kind.includes("n") ? -1 : 0;
    const grow = even ? 2 : 1;
    const w = sx ? Math.max(12, w0 + grow * sx * lx) : w0;
    const h = sy ? Math.max(12, h0 + grow * sy * ly) : h0;
    if (even) return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    const ax = (-sx * w0) / 2, ay = (-sy * h0) / 2;                      // the fixed corner, in the frame's directions
    const gx = cx + ax * Math.cos(a) - ay * Math.sin(a);                 // ... and on the page
    const gy = cy + ax * Math.sin(a) + ay * Math.cos(a);
    const nx = (-sx * w) / 2, ny = (-sy * h) / 2;
    const mx = gx - (nx * Math.cos(a) - ny * Math.sin(a));
    const my = gy - (nx * Math.sin(a) + ny * Math.cos(a));
    return [mx - w / 2, my - h / 2, mx + w / 2, my + h / 2];
}

function startReshape(e, id, kind) {
    const start = pagePoint(e);
    const p = state.layout[id];
    const from = p.box.slice(), turn = p.angle || 0;
    const middle = { x: (from[0] + from[2]) / 2, y: (from[1] + from[3]) / 2 };
    const others = snapTargets([id]);
    let box = from.slice(), angle = turn;
    let askedFor = "";
    track(e, {
        id,
        paint(ev) {
            const at = pagePoint(ev);
            const item = items.get(id);
            if (kind === "rotate") {
                angle = (Math.atan2(at.x - middle.x, -(at.y - middle.y)) * 180) / Math.PI;
                angle = ev.shiftKey ? Math.round(angle * 10) / 10 : Math.round(angle / 5) * 5;
                placeBox(item.box, from, angle);
                // the picture is turned by the browser; the server draws it at the new angle after the release
                const base = state.layout[id];
                live[id] = { ...base, angle, turn: angle - (base.angle || 0) };
                if (item.img) placePicture(item.img, live[id]);
                return;
            }
            box = reshaped(from, turn, kind, at.x - start.x, at.y - start.y, ev.altKey);
            const marks = [];
            if (snapping && !ev.ctrlKey && !ev.altKey && !turn) {         // a side catches the sides of other texts / frames
                for (const [axis, side] of [[0, kind.includes("e") ? 2 : kind.includes("w") ? 0 : -1],
                                            [1, kind.includes("s") ? 2 : kind.includes("n") ? 0 : -1]]) {
                    if (side < 0) continue;
                    const hit = nearest(box[axis + side], others.flatMap((o) => o.sides[axis].map((v) => ({ v, o }))));
                    if (hit && Math.abs(box[axis + 2 - side] - hit.v) >= 12) {
                        box[axis + side] = hit.v;
                        marks.push(line(axis, hit.v, [box, hit.o.block]));
                    }
                }
            }
            box = box.map(Math.round);
            placeBox(item.box, box, turn);
            showGuides(marks);
            if (askedFor !== box.join()) {                    // painted again without a move (an answer came): nothing new
                askedFor = box.join();
                previewLook([{ bubble_id: id, box }]);
            }
        },
        finish(moved) {
            stopAsking();
            if (!moved) return;
            const changes = kind === "rotate" ? { angle } : { box };
            if (kind === "rotate" ? angle === turn : box.every((v, i) => v === Math.round(from[i]))) {
                live = {};
                renderStage();
                return;
            }
            hooks.change([{ bubble_id: id, ...changes }], {});
        },
    });
}

/* ---- a rectangle around several texts */

function startRectangle(e) {
    const start = pagePoint(e);
    const add = e.shiftKey;
    const before = add ? selectedIds() : [];
    let node = null;
    let area = null;
    track(e, {
        begin() {
            node = document.createElement("div");
            node.className = "letter-rect";
            layer.appendChild(node);
        },
        paint(ev) {
            const at = pagePoint(ev);
            const clamp = (v, most) => Math.max(0, Math.min(v, most));
            const x = clamp(at.x, state.naturalW), y = clamp(at.y, state.naturalH);
            area = [Math.min(start.x, x), Math.min(start.y, y), Math.max(start.x, x), Math.max(start.y, y)];
            placeBox(node, area, 0);
        },
        cancel() { node?.remove(); },
        finish(moved) {
            node?.remove();
            if (!moved) {
                dropPicks();                      // a click beside the texts: just the selected one again
                return;
            }
            const hit = Object.values(state.layout).filter((p) => {
                const b = blockOf(p);
                return b[0] < area[2] && b[2] > area[0] && b[1] < area[3] && b[3] > area[1];
            }).map((p) => p.bubble_id);
            if (hit.length || add) setPicks([...new Set([...before, ...hit])]);
        },
    });
}

/* ------------------------------------------------------------------ magnet */

/** What can be caught: the other texts in view (their edges and middles) and the middle of the page. */
function snapTargets(moving) {
    const c = el.imageCanvas.getBoundingClientRect(), v = el.imageViewport.getBoundingClientRect();
    const view = [(v.left - c.left) / scale, (v.top - c.top) / scale, (v.right - c.left) / scale, (v.bottom - c.top) / scale];
    const page = pageBox();
    const targets = [{ page: true, block: page, at: [[null, (page[0] + page[2]) / 2, null], [null, (page[1] + page[3]) / 2, null]],
                       sides: [[], []] }];
    for (const p of Object.values(state.layout)) {
        if (moving.includes(p.bubble_id)) continue;
        const b = blockOf(p);
        if (b[2] < view[0] || b[0] > view[2] || b[3] < view[1] || b[1] > view[3]) continue;
        const frameToo = p.angle ? [] : p.box;
        targets.push({ block: b, at: [edges(b, 0), edges(b, 1)],
                       sides: [[b[0], b[2], ...(frameToo.length ? [p.box[0], p.box[2]] : [])],
                               [b[1], b[3], ...(frameToo.length ? [p.box[1], p.box[3]] : [])]] });
    }
    return targets;
}

/** The nearest candidate within reach, or null. */
function nearest(value, candidates) {
    let best = null;
    for (const c of candidates) {
        const d = Math.abs(c.v - value);
        if (d <= SNAP_SCREEN_PX / scale && (!best || d < best.d)) best = { ...c, d };
    }
    return best;
}

/** The move along one axis, changed so that an edge / the middle of `block` meets the same one of a target. */
function snapped(block, move, axis, targets) {
    let best = null;
    edges(block, axis).forEach((edge, i) => {
        const hit = nearest(edge + move[axis], targets.filter((t) => t.at[axis][i] !== null).map((t) => ({ v: t.at[axis][i] })));
        if (hit && (!best || hit.d < best.d)) best = { d: hit.d, move: hit.v - edge };
    });
    return best ? best.move : move[axis];
}

/** A guide: a line across the page at `at`, from the first to the last of the blocks it joins. */
function line(axis, at, blocks) {
    const other = 1 - axis;
    return { axis, at, from: Math.min(...blocks.map((b) => b[other])), to: Math.max(...blocks.map((b) => b[other + 2])) };
}

function guidesFor(block, shift, targets, free) {
    const now = block.map((v, i) => v + shift[i % 2]);
    const out = [];
    for (const axis of [0, 1]) {
        if (!free[axis]) continue;
        edges(now, axis).forEach((edge, i) => {
            const met = targets.filter((t) => t.at[axis][i] !== null && Math.abs(t.at[axis][i] - edge) < 0.8);
            if (met.length) out.push(line(axis, met[0].at[axis][i], [now, ...met.map((t) => t.block)]));
        });
    }
    return out;
}

function showGuides(lines) {
    layer?.querySelectorAll(".letter-guide").forEach((n) => n.remove());
    for (const g of lines) {
        const n = document.createElement("i");
        n.className = `letter-guide ${g.axis ? "across" : "down"}`;
        const at = `${g.at * scale}px`, from = `${g.from * scale}px`, size = `${(g.to - g.from) * scale}px`;
        Object.assign(n.style, g.axis ? { top: at, left: from, width: size } : { left: at, top: from, height: size });
        layer.appendChild(n);
    }
}
