/**
 * @file frontend/js/editor.js
 * @description Page editor: zoomable image with clickable bubble outlines,
 * a synced bubble list, and a detail panel to edit/save/reset/delete the
 * selected bubble. Left/Right arrow keys (or the Prev/Next buttons) cycle
 * through bubbles, auto-saving the current one first if it changed, and
 * fall through to the previous/next page once you run off either end.
 */
 
import { api, backendDownHint } from "./api.js";
import { PAGE_BADGES, shownStage } from "./stages.js";
import { renderSidebar } from "./nav.js";
import { params, pageId, state, el, escapeHtml, showToast, openOrAlert, groupByChapter, compareChapterNames, translationErrorText } from "./editor-shared.js";
import { showPagePicker } from "./pagepicker.js";
import { memoryEntryUrl, termStem } from "./memory-links.js";
import { initMerge, isMergePick, toggleMergePick, clearMergePicks, renderMergeBar, openMergeDialog } from "./editor-merge.js";
import { initSplit, startSplit, cancelSplit, isSplitting, renderSplitOverlay, splitDragStart } from "./editor-split.js";
import { initLettering, isLettering, setMode, toggleMode, enterCurrentMode, checkReviewedOnLoad, renderLetteringOverlay,
         renderLetteringPanel, letteringAction, letteringKey, layoutSaved, reloadLayout, exportPage, wordsToEdit,
         changeWords } from "./editor-lettering.js";
import { clearStage, isLetterPick, toggleLetterPick, textPlace } from "./editor-lettering-stage.js";
import { initInline, placeInline, commitInline, inlineKey, inlineDirty } from "./editor-inline.js";
import { actionFor, currentBindings, formatCombo } from "./shortcuts.js";
import { initReview, renderReviewControls, reviewBeforeNextPage, offerUndoFromPreviousPage, reviewMode } from "./editor-review.js";
import { initOcrDebug, renderOcrDebug, invalidateOcrDebug } from "./editor-ocrdebug.js";
import { initTrim, startTrim, stopTrim, renderTrim } from "./editor-trim.js";
import { openReplaceDialog } from "./replace-dialog.js";
import { choose, wordDiff, askOk, notify } from "./dialogs.js";
import { ready, _, _n, _h, escHtml, locale } from "./lang.js";
import { watchRun, progressHtml, shortLabel, formatElapsed, progressDetail } from "./editor-progress.js";
import { showRunBar, showFailureBar, showNoteBar, hideRunBar, runBarState } from "./editor-runbar.js";
import { watchOtherRuns } from "./editor-otherruns.js";
import { keysReady } from "./ocr-status.js";

const enterAt = params.get("enterAt"); // "first" | "last" | null - set when arriving via cross-page nav
const resumeBubbleIndex = params.get("bubble"); // set by the dashboard's "Resume where I left off" link
 
const SPELLCHECK_STORAGE_KEY = "okt-spellcheck-enabled";
 
function isSpellcheckEnabled() {
    return localStorage.getItem(SPELLCHECK_STORAGE_KEY) === "1";
}
function setSpellcheckEnabled(enabled) {
    localStorage.setItem(SPELLCHECK_STORAGE_KEY, enabled ? "1" : "0");
}
 
 
const PANEL_W_STORAGE_KEY = "okt-panel-width";
const DETAIL_H_STORAGE_KEY = "okt-detail-height";
 
const PANEL_W_DEFAULT = 320, PANEL_W_MIN = 240, PANEL_W_MAX = 640;
const DETAIL_H_DEFAULT_VH = 55, DETAIL_H_MIN_VH = 20, DETAIL_H_MAX_VH = 90;
 
function applyPanelWidth(px) {
    const clamped = Math.min(PANEL_W_MAX, Math.max(PANEL_W_MIN, px));
    document.getElementById("editorLayout").style.setProperty("--panel-w", `${clamped}px`);
    return clamped;
}
 
function applyDetailHeight(vh) {
    const clamped = Math.min(DETAIL_H_MAX_VH, Math.max(DETAIL_H_MIN_VH, vh));
    document.getElementById("editorLayout").style.setProperty("--detail-h", `${clamped}vh`);
    return clamped;
}
 
function restorePanelLayout() {
    const savedW = parseFloat(localStorage.getItem(PANEL_W_STORAGE_KEY));
    applyPanelWidth(Number.isFinite(savedW) ? savedW : PANEL_W_DEFAULT);
    const savedH = parseFloat(localStorage.getItem(DETAIL_H_STORAGE_KEY));
    applyDetailHeight(Number.isFinite(savedH) ? savedH : DETAIL_H_DEFAULT_VH);
}
 
function resetPanelLayout() {
    localStorage.removeItem(PANEL_W_STORAGE_KEY);
    localStorage.removeItem(DETAIL_H_STORAGE_KEY);
    applyPanelWidth(PANEL_W_DEFAULT);
    applyDetailHeight(DETAIL_H_DEFAULT_VH);
}
 
function setupResizers() {
    const resizerX = document.getElementById("panelResizerX");
    const resizerY = document.getElementById("panelResizerY");
 
    resizerX.addEventListener("mousedown", (startEvent) => {
        startEvent.preventDefault();
        resizerX.classList.add("dragging");
        const onMove = (e) => {
            const width = window.innerWidth - e.clientX; // side panel is to the right
            const applied = applyPanelWidth(width);
            localStorage.setItem(PANEL_W_STORAGE_KEY, String(applied));
        };
        const onUp = () => {
            resizerX.classList.remove("dragging");
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
    });
 
    resizerY.addEventListener("mousedown", (startEvent) => {
        startEvent.preventDefault();
        resizerY.classList.add("dragging");
        const onMove = (e) => {
            const panelRect = document.getElementById("sidePanel").getBoundingClientRect();
            const distanceFromBottom = panelRect.bottom - e.clientY;
            const vh = (distanceFromBottom / window.innerHeight) * 100;
            const applied = applyDetailHeight(vh);
            localStorage.setItem(DETAIL_H_STORAGE_KEY, String(applied));
        };
        const onUp = () => {
            resizerY.classList.remove("dragging");
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
    });
}
 
function autoGrowTextarea(el) {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 300)}px`; // cap so a huge paste doesn't explode the layout
}
 
 
// js/lang.js: the page starts once the language file is in (a DOMContentLoaded listener could miss the event)
ready.then(init);
 
async function init() {
    el.editorLayout = document.getElementById("editorLayout");
    el.processPrompt = document.getElementById("processPrompt");
    el.processBtn = document.getElementById("processBtn");
    el.processStatus = document.getElementById("processStatus");
    el.imageViewport = document.getElementById("imageViewport");
    el.imageState = document.getElementById("imageState");
    el.imageCanvas = document.getElementById("imageCanvas");
    el.pageImage = document.getElementById("pageImage");
    el.pageLabel = document.getElementById("pageLabel");
    el.zoomLabel = document.getElementById("zoomLabel");
    el.chapterNavBody = document.getElementById("chapterNavBody");
    el.bubbleListHeader = document.getElementById("bubbleListHeader");
    el.bubbleList = document.getElementById("bubbleList");
    el.bubbleDetail = document.getElementById("bubbleDetail");
    el.saveToast = document.getElementById("saveToast");
    el.pagePicker = document.getElementById("pagePicker");
    el.pagePickerBody = document.getElementById("pagePickerBody");
    el.pageToolsMenu = document.getElementById("pageToolsMenu");

    document.getElementById("resetLayoutBtn").addEventListener("click", resetPanelLayout);
    initMerge({
        save: saveCurrentBubble,
        reload: reloadBubbles,
        retranslate: retranslateCurrentBubble,
        select: (index) => selectBubble(index, { scroll: false }),
        rerender: () => { renderBubbleList(); applyZoom(); },
    });
    initSplit({
        save: saveCurrentBubble,
        reload: reloadBubbles,
        retranslateIds: retranslateBubbleIds,
        rerender: () => applyZoom(),
    });
    initLettering({
        select: (index) => selectBubble(index, { scroll: false }),
        rerender: () => { renderBubbleList(); applyZoom(); renderBubbleDetail(); },
        refreshImage: loadPageImage,
        rightImage: showRightPageImage,
        saveIfChanged: saveIfChanged,
        saveWords: storeTranslation,        // words edited on the page in Lettering: a correction like any other
        acceptOpen: saveCurrentBubble,      // the open, unchanged bubble: confirmed as when moving on (mode switch)
        status: savedStatus,
        navigate: navigateBubble,
        shortcutLabel: (id) => { const c = currentBindings()[id]; return c ? formatCombo(c) : ""; },
        renderReview: renderReviewControls,
    });
    initInline({                            // double-click on a text of the page: its words edited there
        ready: () => state.imageReady && !state.drawMode && !isSplitting() && !el.imageCanvas.classList.contains("trim-mode"),
        settled: () => saving,
        select: (index) => selectBubble(index, { scroll: false }),
        refuse: (bubble) => bubble.skip ? _("This bubble is skipped - Unskip in the panel brings it back")
            : state.translating.has(bubble.bubble_id) ? _("This bubble is being translated right now") : "",
        place: (bubble) => (isLettering() ? textPlace(bubble.bubble_id) : bubbleRect(bubble, state.baseScale * state.zoomFactor)),
        text: (bubble) => (isLettering() ? wordsToEdit(bubble) : document.getElementById("translationInput")?.value ?? ""),
        typed: typeTranslation,
        save: (id, value) => {
            if (isLettering()) return changeWords(id, value);
            typeTranslation(value);         // the panel may have been drawn anew meanwhile, with the saved text
            return saveCurrentBubble();
        },
        left: () => saveIfChanged(),
        spellcheck: isSpellcheckEnabled,
    });
    initReview({
        status: savedStatus,
        rerender: () => { renderBubbleList(); applyZoom(); },
        saveIfChanged: saveIfChanged,
    });
    initOcrDebug();            // "OCR debug" button when switched on in Settings > Editor (js/editor-ocrdebug.js)
    initTrim({                 // More > Crop page... (js/editor-trim.js)
        beforeStart: () => { setDrawMode(false); cancelSplit(); },
        afterChange: () => reloadBubbles(state.selectedIndex !== null ? state.bubbles[state.selectedIndex]?.bubble_id : null),
    });

    if (!pageId && !state.projectId) {
        document.querySelector(".main-content").innerHTML = `<p>${_h("Missing ?project= or ?page= in the URL.")}</p>`;
        return;
    }
 
    el.processBtn.addEventListener("click", runProcess);
    document.getElementById("promptPrevBtn").addEventListener("click", () => navigateToAdjacentPage(-1));
    document.getElementById("promptNextBtn").addEventListener("click", () => navigateToAdjacentPage(1));
    document.getElementById("excludePromptBtn").addEventListener("click", excludeCurrentPage);
    document.getElementById("showRawBtn").addEventListener("click", () => openOrAlert(state.rawPath));
    document.getElementById("zoomInBtn").addEventListener("click", () => zoomBy(1.25));
    document.getElementById("zoomOutBtn").addEventListener("click", () => zoomBy(0.8));
    document.getElementById("zoomResetBtn").addEventListener("click", fitToHeight);
    document.getElementById("zoomFitWidthBtn").addEventListener("click", fitToWidth);
    document.getElementById("retranslateBtn").addEventListener("click", (e) => runRetranslate(e.shiftKey));
    document.getElementById("reocrBtn").addEventListener("click", runReocr);
    document.getElementById("reinpaintBtn").addEventListener("click", runReinpaint);
    document.getElementById("previewBtn").addEventListener("click", togglePreview);
    document.getElementById("originalBtn").addEventListener("click", toggleOriginal);
    document.getElementById("addBubbleBtn").addEventListener("click", () => setDrawMode(state.drawMode === "add" ? false : "add"));
    document.getElementById("cleanAreaBtn").addEventListener("click", () => setDrawMode(state.drawMode === "clean" ? false : "clean"));
    document.getElementById("cleanToolMenuBtn").addEventListener("click", (e) => openCleanToolMenu(e.currentTarget));
    renderCleanTool();
    loadLamaState();
    const undoCleanBtn = document.getElementById("undoCleanBtn");
    undoCleanBtn.addEventListener("click", (e) => (e.shiftKey ? undoCleanup(true) : openCleanupMenu(e.currentTarget)));
    // one cleaned area: the button undoes it at once, so pointing at the button shows which one (several: the list does)
    undoCleanBtn.addEventListener("mouseenter", () => {
        const only = (state.cleanups || []).length === 1 ? state.cleanups[0] : null;
        if (only && !document.getElementById("cleanupMenu")) markCleanup(only.box, only.shape, only.points);
    });
    undoCleanBtn.addEventListener("mouseleave", () => { if (!document.getElementById("cleanupMenu")) markCleanup(null); });
    document.getElementById("orderSelect").addEventListener("change", applyAutoOrder);
    el.imageCanvas.addEventListener("mousedown", onDrawStart);
    document.getElementById("backToListBtn").addEventListener("click", goToPageList);
    document.getElementById("prevPageBtn").addEventListener("click", () => goToAdjacentPage(-1));
    document.getElementById("nextPageBtn").addEventListener("click", () => goToAdjacentPage(1));
    document.getElementById("nextToReviewBtn").addEventListener("click", goToNextToReview);
    el.imageViewport.addEventListener("wheel", onWheel, { passive: false });
    el.imageViewport.addEventListener("scroll", stopAtPageEdge);
    new ResizeObserver(applyRoom).observe(el.imageViewport);        // the window or the side panel got another size
    el.imageViewport.addEventListener("mousedown", (e) => { stopGlide(); onPanStart(e); });
    el.imageViewport.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); });
    window.addEventListener("keydown", onGlobalKeydown);
    // typed text that is not saved yet (the "unsaved" marker): leaving through a link would drop it silently
    window.addEventListener("beforeunload", (event) => {
        if (!state.unsavedId && !inlineDirty()) return;
        event.preventDefault();
        event.returnValue = "";
    });

    restorePanelLayout();
    setupResizers(); 
 
    renderSidebar(state.projectId);
    loadEditorSettings();   // not awaited: only decides whether "Approve to memory" is shown
 
    if (!pageId) {
        await showPagePicker();
    } else {
        await loadPage();
    }
}
 
/* ---------------------------- page loading ---------------------------- */
 
async function loadPage() {
    // Ask for the status FIRST: GET /pages/{id} answers 404 for a page that has no OCR result yet, which is a normal
    // state (pending / queued / failed) but showed up as a red error in the browser console on every such page.
    let running = null;                 // a run of this page the backend still does (the page was reloaded meanwhile)
    try {
        const { status, progress } = await api.pages.status(pageId);
        if (status !== "processed") {
            await showProcessPrompt(null);
            return;
        }
        running = progress;
    } catch { /* status endpoint unavailable - fall through to the normal load */ }

    let data;
    try {
        data = await api.pages.get(pageId);
    } catch (e) {
        await showProcessPrompt(e);
        return;
    }
 
    state.bubbles = data.bubbles;
    state.detectRotation = !!data.detect_rotation;
    state.cleanups = data.cleanups || [];
    state.bubbleOrder = data.bubble_order || "ttb";
    state.layoutCheckedAt = data.layout_checked_at || null;     // "Layout checked" (js/editor-review.js)
    state.trim = data.trim || null;                             // "Crop page": rows left out of the export
    state.retranslateUndo = data.retranslate_undo || 0;         // the last Retranslate page can still be taken back
    stopTrim();
    document.getElementById("orderSelect").value = state.bubbleOrder;
    renderCleanupButton();
    state.projectId = String(data.project_id);
    state.jsonPath = data.json_path;
    state.pageFolder = data.page_folder;
    state.rawPath = data.raw_path;
    state.hasLines = !!data.has_lines;
    state.selectedIndex = null;
    state.letterPicks = [];
    state.unsavedId = null;

    el.processPrompt.classList.add("hidden");
    el.pagePicker.classList.add("hidden");
    el.editorLayout.classList.remove("hidden");
 
    renderSidebar(state.projectId);
    renderPageTools();
    await loadChapterNav();
    if (isLettering()) {                // Lettering shows the typeset page (unless its text was hidden): load that one now
        if (state.previewBeforeLettering === undefined) state.previewBeforeLettering = !!state.preview;
        state.preview = !state.letteringTextHidden;
    }
    loadImage();
    // prefetched page: translate NOW, with the corrections made since (unless that already runs - followRunOnLoad below).
    // Its last try failed or was stopped: ask instead - Back + Forward used to send the same request again by itself
    // (a server that was overloaded a minute ago, a tight daily limit; user 04.12.2026)
    state.pendingOffered = false;
    if (data.pending_translation && !running) {
        if (data.pending_failed) offerPendingTranslation(data.pending_failed);
        else translatePendingPage();
    }
    renderBubbleList();
    renderBubbleDetail();
    prefetchNextPage();
    offerShortcutsTip();                // once: the keys of the editor (nobody looks for them in Settings)

    if (state.bubbles.length && (enterAt === "first" || enterAt === "last")) {
        selectBubble(enterAt === "first" ? 0 : state.bubbles.length - 1, { scroll: false });
    } else if (state.bubbles.length && resumeBubbleIndex !== null) {
        const idx = Math.min(parseInt(resumeBubbleIndex, 10) || 0, state.bubbles.length - 1);
        selectBubble(idx, { scroll: false });
    }
    // Show the bubble the page opens at - or, with none selected, the first one to translate (the view only: nothing
    // is selected for the user, a selection left behind counts as "accepted"). Waits for the image when needed.
    if (state.bubbles.length) {
        const firstOpen = state.bubbles.findIndex((b) => !b.skip);
        state.pendingScroll = state.selectedIndex !== null ? state.selectedIndex : Math.max(0, firstOpen);
        flushPendingScroll();
    }
    // Lettering mode on a page that is not fully reviewed switches to Translate (editor-lettering.js)
    await checkReviewedOnLoad();
    offerUndoFromPreviousPage();        // review mode "Next page: accept ...": Undo for the page just left
    followRunOnLoad();                  // a translation of this page still waiting since before a reload (F5)
    watchOtherRuns();                   // other pages of the project still translating in the background
}
 
/**
 * A prefetched page only has OCR + a clean image. Translating it here (when it is opened) instead of at
 * prefetch time means correction-memory and glossary already contain what the user fixed on the previous page.
 * Not awaited by loadPage (since 22.11.2026): the page is usable meanwhile - a slow server took minutes, and the
 * selection / review checks waited for it. The bar above the page shows the wait and Stop (js/editor-runbar.js).
 */
async function translatePendingPage() {
    if (keysReady() === false) {           // no key yet: the page waits, translated when opened after a key is added
        noteNoKeys();
        return;
    }
    let followAfter = false;
    ownRuns += 1;
    state.bubbles.filter((b) => !b.skip).forEach((b) => state.translating.add(b.bubble_id));
    renderBubbleList();                     // the list shows the page's bubbles as "Translating..." meanwhile
    lockTools("pending");
    showRunBar({ kind: "retranslate", step: "translate", elapsed: 0, step_elapsed: 0 }, "pending");
    const stop = watchRun(pageId, (p) => { if (p) showRunBar(p, "pending"); });
    try {
        const result = await api.pages.retranslate(pageId, false, true);
        stop();
        hideRunBar();
        state.translating.clear();
        await refreshBubbles();
        showToast(retranslatedText(result), 1800);
    } catch (e) {
        stop();
        console.error("[EDITOR] Pending translation failed:", e);
        state.translating.clear();
        renderBubbleList();
        renderBubbleDetail();
        if (e.status === 409 && !e.info) followAfter = true;       // already translated by a run started before
        else reportTranslationError(e, { pending: true });
    } finally {
        stop();
        if (followAfter) hideRunBar();
        unlockTools();
        ownRuns -= 1;
        if (followAfter) followRunOnLoad();
    }
}

/**
 * A waiting page whose last translation failed or was stopped (pending_failed {at, kind} in the page): not started
 * again by itself - the bar says why it waits and translates on a click. The user decides: the server may have been
 * overloaded a minute ago, the key's daily limit may be tight, or it was stopped on purpose (user 04.12.2026).
 */
function offerPendingTranslation(failed) {
    state.pendingOffered = true;             // reportLastRun: the same failure is not reported a second time
    const at = failed?.at ? new Date(failed.at) : null;
    const time = at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : "";
    const message = failed?.kind === "cancelled"
        ? (time ? _("This page waits for its translation - it was stopped at {time}.", { time }) : _("This page waits for its translation - it was stopped."))
        : (time ? _("This page waits for its translation - the last try at {time} failed: {reason}", { time, reason: translationErrorText(failed, _("an error (details in the app log)")) })
                : _("This page waits for its translation - the last try failed: {reason}", { reason: translationErrorText(failed, _("an error (details in the app log)")) }));
    showFailureBar(message, { label: _("Translate now"), run: () => translatePendingPage() });
}

/** Translations of this page this editor started and waits for itself (followRunOnLoad leaves those alone). */
let ownRuns = 0;

/**
 * The page's bubbles again from the backend after a translation of it ended - the selection stays (loadPage starts
 * the page over). Typed text of the open bubble is saved first; a bubble still shown as "Translating..." has none.
 */
async function refreshBubbles() {
    const keepId = state.selectedIndex !== null ? state.bubbles[state.selectedIndex]?.bubble_id : null;
    const input = document.getElementById("translationInput");
    if (input && !input.disabled) await saveIfChanged();
    let fresh;
    try {
        fresh = await api.pages.get(pageId);
    } catch (e) {
        console.error("[EDITOR] Reloading the bubbles failed:", e);
        return;
    }
    state.bubbles = fresh.bubbles;
    const idx = keepId ? state.bubbles.findIndex((b) => b.bubble_id === keepId) : -1;
    state.selectedIndex = idx >= 0 ? idx : null;
    renderBubbleList();
    renderBubbleDetail();
    if (state.preview) refreshPageImage();          // "Preview text" shows the typeset translation
}

/** The answer of POST /retranslate in the user's words (the backend's message is English). */
function retranslatedText(r) {
    if (!r?.bubble_count) return _("Nothing to translate - every bubble is edited or skipped");
    const parts = [r.empty_count
        ? _n(r.empty_count, "Translated - {n} bubble still came back empty", "Translated - {n} bubbles still came back empty")
        : _("Translated")];
    if (r.kept_edited) parts.push(_n(r.kept_edited, "{n} edited or skipped bubble kept", "{n} edited or skipped bubbles kept"));
    if (r.changed_meanwhile) {
        parts.push(_n(r.changed_meanwhile, "{n} bubble you changed meanwhile kept your version",
            "{n} bubbles you changed meanwhile kept your version"));
    }
    return parts.join("; ");
}

/**
 * A translation of this page that did not happen: stopped by the user = a short note; the page busy (409, the text
 * comes worded by api.js) = a message; else why it failed, in the bar above the page until the user closes it.
 */
function reportTranslationError(e, { pending = false, bubbleId = null } = {}) {
    if (e.kind === "cancelled") {
        if (pending) {                      // it waits for a click now - also when the page is opened again
            showNoteBar(_("Translation stopped - the page has the text read by the OCR. It is not started again by itself."), 12000,
                        { label: _("Translate now"), run: () => translatePendingPage() });
        } else {
            showNoteBar(bubbleId ? _("Translation stopped - the bubble kept its text.") : _("Translation stopped - the page is as it was."));
        }
        markRunSeen();
        return;
    }
    if (e.status === 409 && !e.info) {
        showToast(e.message, 7000);
        return;
    }
    const reason = translationErrorText(e.info, e.message);
    const retry = bubbleId
        ? { label: _("Retranslate bubble"), run: () => retranslateBubbleById(bubbleId) }
        : pending ? { label: _("Translate now"), run: () => translatePendingPage() }
        : { label: _("Retranslate page"), run: () => runRetranslate(false, true) };
    showFailureBar(pending ? _("This page was not translated: {reason}", { reason })
        : _("Retranslate failed: {error}", { error: reason }), retry);
    markRunSeen();
}

/* how the last run of a page ended (GET /status last_run) is reported once - after that it was seen */
const seenKey = () => `okt-run-seen-${pageId}`;
function rememberSeen(last) {
    if (!last?.ended) return;
    try { sessionStorage.setItem(seenKey(), String(last.ended)); } catch { /* private mode */ }
}
function alreadySeen(last) {
    try { return sessionStorage.getItem(seenKey()) === String(last.ended); } catch { return false; }
}
function markRunSeen() {
    api.pages.status(pageId).then((s) => rememberSeen(s.last_run)).catch(() => {});
}

/**
 * A run of this page that goes on without this editor - the page was reloaded (F5) or opened again while the backend
 * still waits for the translation: it is shown like one started here, and how it ended is reported. Without a run:
 * how the last one ended, if it failed and the user has not seen that yet (the answer went to the closed page).
 */
async function followRunOnLoad() {
    if (ownRuns) return;
    let st;
    try { st = await api.pages.status(pageId); } catch { return; }
    if (ownRuns) return;
    if (st.progress) followRun(st.progress);
    else reportLastRun(st.last_run);
}

let followingRun = false;

function followRun(first) {
    if (followingRun) return;
    followingRun = true;
    const kind = first.kind;
    const marked = kind === "retranslate" ? markPageTranslating(false) : [];
    if (kind === "bubble" && first.bubble) {
        state.translating.add(first.bubble);
        marked.push(first.bubble);
        renderBubbleList();
        renderBubbleDetail();
    }
    lockTools(kind);
    showRunBar(first, kind);
    const stop = watchRun(pageId, async (p) => {
        if (p) { showRunBar(p, kind); return; }
        stop();
        followingRun = false;
        unlockTools();
        let last = null;
        try { last = (await api.pages.status(pageId)).last_run; } catch { /* reported as far as known */ }
        hideRunBar();
        marked.forEach((id) => state.translating.delete(id));
        if (kind === "reocr" || kind === "process") await loadPage();     // the page was read again
        else await refreshBubbles();
        reportLastRun(last, { fresh: true });
    });
}

/** How a run of this page ended (GET /status last_run), once: a failure stays in the bar, a success is a message. */
function reportLastRun(last, { fresh = false } = {}) {
    if (!last || alreadySeen(last)) return;
    if (!fresh && state.pendingOffered && last.kind === "retranslate") { rememberSeen(last); return; }
    rememberSeen(last);
    const err = last.error;
    if (err?.kind === "cancelled") {
        if (fresh) showNoteBar(_("Translation stopped - the page is as it was."));
        return;
    }
    const retry = last.kind === "bubble" && last.bubble
        ? { label: _("Retranslate bubble"), run: () => retranslateBubbleById(last.bubble) }
        : { label: _("Retranslate page"), run: () => runRetranslate(false, true) };
    const reason = err ? translationErrorText(err, err.message) : "";
    if (err && last.ok) {                       // Re-OCR / processing kept its OCR result, the translation failed
        showFailureBar(_("The page was read, but not translated: {reason}", { reason }), retry);
    } else if (err) {
        const reocr = last.kind === "reocr" || last.kind === "process";
        showFailureBar(reocr ? _("Re-OCR failed: {error}", { error: reason }) : _("Retranslate failed: {error}", { error: reason }),
            reocr ? null : retry);
    } else if (fresh) {
        showToast(last.kind === "reocr" ? _("Re-OCR done") : _("Translated"), 2500);
    }
}

/** Toolbar buttons a run of the page refuses (409) or makes pointless until it ends - disabled, with the reason. */
const RUN_LOCKS = {
    retranslate: ["retranslateBtn", "reocrBtn"],
    pending: ["retranslateBtn", "reocrBtn"],
    bubble: ["retranslateBtn", "reocrBtn"],
    reocr: ["retranslateBtn", "cleanAreaBtn", "cleanToolMenuBtn", "undoCleanBtn", "reinpaintBtn", "addBubbleBtn"],
    process: ["retranslateBtn", "reocrBtn", "cleanAreaBtn", "cleanToolMenuBtn", "undoCleanBtn", "reinpaintBtn", "addBubbleBtn"],
};

function lockTools(kind) {
    const why = kind === "reocr" || kind === "process"
        ? _("Wait until the page is read again (the bar above the page shows how far it is)")
        : _("Wait until the translation of this page ends - or press Stop in the bar above the page");
    for (const id of RUN_LOCKS[kind] || []) {
        const b = document.getElementById(id);
        if (!b || b.disabled) continue;
        b.disabled = true;
        b.dataset.runLocked = b.title || "";
        b.title = why;
    }
}

function unlockTools() {
    if (ownRuns > 1 || followingRun) return;         // another run of this page still holds them
    document.querySelectorAll("[data-run-locked]").forEach((b) => {
        b.disabled = false;
        b.title = b.dataset.runLocked;
        delete b.dataset.runLocked;
    });
    renderCleanupButton();                           // Undo clean: disabled again when the page has no cleaned area
}

/** Settings > Editor: "prepare the next page in the background" - on unless switched off ("0"; js/settings.js). */
const PREFETCH_KEY = "okt-prefetch-next";

function prefetchNextPage() {
    try { if (localStorage.getItem(PREFETCH_KEY) === "0") return; } catch { /* private mode: as by default */ }
    if (!state.flatPageList.length) return;
    const idx = state.flatPageList.findIndex((p) => String(p.page_id) === String(pageId));
    if (idx === -1) return;
    const next = state.flatPageList[idx + 1];
    if (!next || next.status !== "pending") return;
    api.pages.processAsync(next.page_id, false).catch(() => {}); // OCR + clean image only; translated when opened
}
 
async function showProcessPrompt(error) {
    el.editorLayout.classList.add("hidden");
    el.pagePicker.classList.add("hidden");
    el.processPrompt.classList.remove("hidden");
    el.processBtn.disabled = false;
    el.processStatus.textContent = "";
    showRunProgress(null);
    // no answer at all: nothing on this card can work (it showed "Failed to fetch" next to "Run OCR + translation")
    const offline = !!error?.offline;
    el.processBtn.classList.toggle("hidden", offline);
    document.getElementById("processHint")?.classList.toggle("hidden", offline);
    document.getElementById("excludePromptBtn")?.classList.toggle("hidden", offline);
    document.getElementById("showRawBtn")?.classList.toggle("hidden", offline);
    const thumb = document.getElementById("processThumb");          // the page itself, top part (a webtoon strip)
    const thumbBox = document.getElementById("processThumbBox");
    thumb.onerror = () => thumbBox.classList.add("no-image");
    thumb.onload = () => thumbBox.classList.remove("no-image");
    if (pageId && !thumb.src.endsWith(api.pages.originalUrl(pageId))) thumb.src = api.pages.originalUrl(pageId);
 
    const backLink = document.getElementById("backToPagesLink");
    if (backLink) backLink.href = state.projectId ? `editor.html?project=${state.projectId}` : "index.html";
 
    // load chapter/page context now too - previously only happened after a
    // successful page load, so both the sidebar nav and this info panel
    // stayed blank while viewing an unprocessed page
    await loadChapterNav();
    renderProcessPromptInfo();
    watchOtherRuns();
 
    const isNotProcessed = !error || /not.*processed/i.test(error.detail || error.message || "");
    const msgEl = document.getElementById("processPromptMsg");
 
    if (offline) {
        msgEl.innerHTML = `<b>${_h("This page cannot be shown - OpenKeyTranslate is not running.")}</b><br>${backendDownHint()}`;
        return;
    }
    if (!isNotProcessed) {
        msgEl.textContent = _("Couldn't load this page: {error}", { error: error.message });
        return;
    }
 
    const errEl = document.getElementById("processPromptError");
    errEl.classList.add("hidden");
    try {
        const { status, error: lastError, raw_path } = await api.pages.status(pageId);
        state.rawPath = raw_path;
        if (status === "queued" || status === "processing") {
            msgEl.textContent = status === "queued"
                ? _("This page is waiting in the background queue - it opens by itself when it is done.")
                : _("This page is being processed in the background - it opens by itself when it is done.");
            el.processBtn.disabled = true;
            pollUntilProcessed();
            return;
        }
        if (status === "failed") {
            msgEl.textContent = _("Processing failed for this page.");
            if (lastError) { errEl.textContent = lastError; errEl.classList.remove("hidden"); }
            return;
        }
    } catch { /* status endpoint failed - fall through to the normal prompt */ }
 
    msgEl.textContent = _("This page hasn't been processed yet.");
}
 
function renderProcessPromptInfo() {
    const infoEl = document.getElementById("processPromptInfo");
    if (!infoEl) return;
 
    const current = state.flatPageList.find((p) => String(p.page_id) === String(pageId));
    if (!current) {
        infoEl.innerHTML = "";
        return;
    }
 
    const chapterPages = state.flatPageList.filter((p) => p.chapter === current.chapter);
    const idxInChapter = chapterPages.findIndex((p) => String(p.page_id) === String(pageId));
 
    const stage = shownStage(current.stage || current.status, current.layout);
    const [stageLabel, stageWhat] = PAGE_BADGES[stage] || [current.status, ""];
    infoEl.innerHTML = `
        <div class="process-prompt-meta">
            <span class="field-label">${_h("Chapter")}</span><span>${escapeHtml(current.chapter)}</span>
            <span class="field-label">${_h("Page")}</span><span>${escapeHtml(current.file_name)} <span class="text-muted">${_h("({n} of {total} in the chapter)", { n: idxInChapter + 1, total: chapterPages.length })}</span></span>
            <span class="field-label">${_h("Stage")}</span><span><span class="badge stage-badge" data-status="${escapeHtml(stage)}" title="${escHtml(stageWhat)}">${escapeHtml(stageLabel)}</span></span>
        </div>
    `;
}
 
function pollUntilProcessed() {
    clearTimeout(pollUntilProcessed._t);
    pollUntilProcessed._t = setTimeout(async () => {
        try {
            const { status, progress } = await api.pages.status(pageId);
            if (status === "processed") {
                showRunProgress(null);
                await loadPage();
            } else if (status === "failed") {
                showRunProgress(null);
                document.getElementById("processPromptMsg").textContent = _("Background processing failed - try running it manually.");
                el.processBtn.disabled = false;
            } else {
                showRunProgress(progress);         // the background run's steps, like a run started here
                pollUntilProcessed();
            }
        } catch {
            pollUntilProcessed();
        }
    }, 1000);
}

/** The step list of a page run on the process card (js/editor-progress.js); null hides it and shows the hint again. */
function showRunProgress(progress) {
    const box = document.getElementById("processProgress");
    const hint = document.getElementById("processHint");
    if (!box) return;
    box.classList.toggle("hidden", !progress);
    hint?.classList.toggle("hidden", !!progress);
    if (progress) box.innerHTML = progressHtml(progress);
    if (!box.dataset.wired) {                  // "Skip translation" (rebuilt with every snapshot: one listener here)
        box.dataset.wired = "1";
        box.addEventListener("click", async (e) => {
            const skip = e.target.closest("[data-run-skip]");
            if (!skip) return;
            skip.disabled = true;
            skip.textContent = _("Stopping...");
            try { await api.pages.cancelRun(pageId); } catch { /* the run ended meanwhile */ }
        });
    }
}
 
function renderPageTools() {
    el.pageToolsMenu.innerHTML = `
        <button class="copy-btn" id="trimPageBtn" title="${_h("Cut a part that is not the comic off the page - e.g. the scanlation group's notice at the start or end of a chapter: click where the comic starts or ends, then cut everything above or below. Left out of the export, its bubbles are not translated; nothing is deleted (Take back on the shaded part).")}">&#9986; ${_h("Crop page...")}</button>
        <button class="copy-btn" id="copyJsonPathBtn" title="${_h("Copy the translation JSON's file path")}">${_h("Copy path")}</button>
        <button class="copy-btn" id="openFolderBtn" title="${_h("Open this page's folder in the file explorer")}">${_h("Open folder")}</button>
        <button class="copy-btn" id="openJsonBtn" title="${_h("Reveal the translation JSON in the file explorer")}">${_h("Open JSON")}</button>
        <button class="copy-btn" id="replaceBtn" title="${_h("Find & replace in the translations of every page of the project (e.g. a term you changed your mind about) - preview first")}">${_h("Find & replace...")}</button>
        ${state.retranslateUndo ? `<button class="copy-btn" id="undoRetranslateBtn" title="${_h("The last Retranslate page of this page replaced these translations - put them back (bubbles you changed since keep your change)")}">${escapeHtml(_n(state.retranslateUndo, "Bring back the previous translation ({n})", "Bring back the previous translations ({n})"))}</button>` : ""}
        <button class="copy-btn" id="openRawBtn" title="${_h("Reveal the ORIGINAL page file (raw folder) in the file explorer - the Original button shows it here")}">${_h("Show original file")}</button>
        <button class="copy-btn danger" id="excludePageBtn" title="${_h("Remove this page from the list without deleting the file (for stray/junk scans)")}">${_h("Delete page")}</button>
    `;
    const more = document.getElementById("toolbarMore");
    if (more && !more.dataset.wired) {           // close the More menu on a click outside it / after picking an entry
        more.dataset.wired = "1";
        document.addEventListener("click", (e) => { if (!more.contains(e.target)) more.open = false; });
        more.querySelector(".toolbar-more-menu").addEventListener("click", (e) => { if (e.target.closest("button")) setTimeout(() => { more.open = false; }, 0); });
    }
    document.getElementById("copyJsonPathBtn").addEventListener("click", async (e) => {
        await navigator.clipboard.writeText(state.jsonPath || "");
        const btn = e.target;
        btn.textContent = _("Copied");
        setTimeout(() => { btn.textContent = _("Copy path"); }, 1200);
    });
    document.getElementById("trimPageBtn").addEventListener("click", () => setTimeout(startTrim, 0));   // after More closes
    document.getElementById("openFolderBtn").addEventListener("click", () => openOrAlert(state.pageFolder));
    document.getElementById("openJsonBtn").addEventListener("click", () => openOrAlert(state.jsonPath));
    document.getElementById("openRawBtn").addEventListener("click", () => openOrAlert(state.rawPath));
    document.getElementById("replaceBtn").addEventListener("click", async () => {
        if (!(await saveIfChanged())) return;            // the open bubble's typed text first: the replace reads the files
        const typed = window.getSelection?.().toString().trim().slice(0, 80) || "";
        openReplaceDialog(state.projectId, { initialFind: typed, onDone: reloadAfterReplace() });
    });
    document.getElementById("excludePageBtn").addEventListener("click", excludeCurrentPage);
    document.getElementById("undoRetranslateBtn")?.addEventListener("click", undoRetranslate);
}
 
async function excludeCurrentPage() {
    if (!(await askOk(_("Remove this page from the list? The image file stays on disk - toggle 'Show excluded' in the page list to undo."), { ok: _("Remove from the list") }))) return;
    try {
        await api.pages.exclude(pageId);
        window.location.href = `editor.html?project=${state.projectId}`;
    } catch (e) {
        notify(_("Couldn't exclude page: {error}", { error: e.message }));
    }
}
 
 
 








 
 
 
 

 
async function runProcess() {
    el.processBtn.disabled = true;
    el.processStatus.textContent = "";
    // until the backend's first answer: the first step, so something moves at once
    showRunProgress({ step: "load", steps: ["load", "ocr", "clean", "save"], elapsed: 0, step_elapsed: 0 });
    const stop = watchRun(pageId, (p) => { if (p) showRunProgress(p); });
    try {
        // read + clean only: the page opens and is translated there (bar above the page, Stop) - the cleaning used to
        // wait for the translation, up to 2 minutes on an overloaded server (user 04.12.2026)
        const result = await api.pages.process(pageId, true);
        stop();
        el.processStatus.textContent = _("Done - opening the page...");
        await loadPage();
        if (result.translation_error) showTranslationFailure(result.translation_error_info, result.message);
        else if (result.no_keys) noteNoKeys();
    } catch (e) {
        stop();
        showRunProgress(null);
        console.error("[EDITOR] Processing failed:", e);
        el.processStatus.textContent = _("Failed: {error}", { error: e.message });
        el.processBtn.disabled = false;
    }
}
 
/**
 * A page run that kept its OCR result but not a translation (process / Re-OCR): the reason in the user's language
 * (editor-shared.js translationErrorText), with Retranslate one click away. Skipped by the user = a short note only.
 */
function showTranslationFailure(info, fallback) {
    const retry = { label: _("Retranslate page"), run: () => runRetranslate(false, true) };
    markRunSeen();
    if (info?.kind === "cancelled") {
        showNoteBar(_("Translation skipped - the page has the text read by the OCR. Retranslate page translates it."), 12000, retry);
        return;
    }
    // stays until closed (it used to be a 9-s message that went while the user was busy on the page)
    showFailureBar(_("The page was read, but not translated: {reason}", { reason: translationErrorText(info, fallback) }), retry);
}

/** No usable translation key (first start): the page was read and cleaned, its translation waits - say where to add a
 *  key (once per page view; js/ocr-status.js explains it in full on a click). */
function noteNoKeys() {
    markRunSeen();
    showNoteBar(translationErrorText({ kind: "no_keys" }), 15000,
                { label: _("Add a key"), run: () => { window.location.href = "settings.html#translation"; } });
}

/** "Translating..." on the bubbles a page retranslation sends (the edited / skipped ones are kept as they are). */
function markPageTranslating(overwriteEdited) {
    const ids = state.bubbles
        .filter((b) => !b.skip && (overwriteEdited || (b.translation || "") === (b.ai_translation || "")))
        .map((b) => b.bubble_id);
    ids.forEach((id) => state.translating.add(id));
    renderBubbleList();
    renderBubbleDetail();
    return ids;
}

function unmarkTranslating(ids) {
    ids.forEach((id) => state.translating.delete(id));
    renderBubbleList();
    renderBubbleDetail();
}

/**
 * Translate the whole page again. While it runs: "Translating..." on the bubbles it sends, the time on the toolbar
 * button, and after a few seconds the bar above the page with what the backend waits for ("key X, gemini-3.8-flash -
 * 0:43 of max. 2:00") and Stop (POST /pages/{id}/run/cancel). The rest of the page stays editable: the backend writes
 * the result into the page as it is then (routers/pages.py retranslate_page). A failure stays in the bar until closed.
 * Before 22.11.2026 a key answering 503 only after minutes kept the page in "Retranslating..." with no way out.
 */
async function runRetranslate(overwriteEdited = false, skipConfirm = false) {
    if (!state.bubbles.some((b) => !b.skip && (b.text || "").trim())) {     // no text, or all of it skipped / the user's own
        showToast(_("Nothing to translate on this page"), 3000);
        return;
    }
    if (!skipConfirm) {
        // "Don't ask again" in the question (or Settings > Editor) -> this answer every time; Shift+click asks anyway
        const saved = overwriteEdited ? "ask" : retranslateScopePref();
        const choice = saved !== "ask" ? saved : await askRetranslateScope(overwriteEdited);
        if (!choice) return;
        if (choice === "bubble") { retranslateCurrentBubble(); return; }
        overwriteEdited = choice === "all";
        if (saved !== "ask") {
            showToast(choice === "all" ? _("Translating all bubbles again, edits too (Settings > Editor: change it; Shift+click asks)")
                                       : _("Translating the bubbles with the AI text again (Settings > Editor: change it; Shift+click asks)"), 4000);
        }
    }
    // the open bubble's typed text first: marking it "Translating..." below would empty its field
    if (!(await saveIfChanged())) return;

    ownRuns += 1;
    const btn = document.getElementById("retranslateBtn");
    const originalText = btn.textContent;
    const originalTitle = btn.title;
    btn.disabled = true;
    btn.textContent = _("Retranslating...");
    if (runBarState() === "failed") hideRunBar();          // the old failure is being retried
    const marked = markPageTranslating(overwriteEdited);
    lockTools("retranslate");
    const stop = watchRun(pageId, (p) => {
        if (!p) return;
        btn.title = `${progressDetail(p)}${progressDetail(p) ? " - " : ""}${_("running for {time}", { time: formatElapsed(p.elapsed) })}`;
        btn.textContent = p.elapsed >= 5 ? _("Retranslating... {time}", { time: formatElapsed(p.elapsed) }) : _("Retranslating...");
        if (p.elapsed >= 3 || p.cancel) showRunBar(p, "retranslate");     // a quick answer needs no bar
    });

    try {
        const result = await api.pages.retranslate(pageId, overwriteEdited);
        stop();
        hideRunBar();
        state.translating.clear();
        await loadPage();
        if (result.undo) {                  // clicked by mistake? the replaced translations can come back (one step)
            showNoteBar(retranslatedText(result), 30000, { label: _n(result.undo, "Bring back the previous translation ({n})",
                "Bring back the previous translations ({n})"), run: undoRetranslate });
        } else {
            showToast(retranslatedText(result), 3500);
        }
    } catch (e) {
        stop();
        if (runBarState() === "run") hideRunBar();
        unmarkTranslating(marked);
        reportTranslationError(e);
    } finally {
        stop();
        unlockTools();
        ownRuns -= 1;
        btn.disabled = false;
        btn.textContent = originalText;
        btn.title = originalTitle;
    }
}

/**
 * Take the last "Retranslate page" back: the translations it replaced come back (bubbles edited since keep the edit).
 * Offered in the bar after the retranslation and in More while the backend still has it (POST /retranslate/undo).
 */
async function undoRetranslate() {
    if (!(await saveIfChanged())) return;
    try {
        const r = await api.pages.undoRetranslate(pageId);
        await loadPage();
        showToast(r.kept
            ? _n(r.restored, "{n} bubble has its previous translation again; {kept} changed since kept the change",
                "{n} bubbles have their previous translation again; {kept} changed since kept the change", { kept: r.kept })
            : _n(r.restored, "{n} bubble has its previous translation again", "{n} bubbles have their previous translation again"), 5000);
    } catch (e) {
        showToast(_("Couldn't bring the previous translations back: {error}", { error: e.message }), 6000);
    }
}

/**
 * What "Retranslate page" translates - asked every time, with the numbers of this page: "ai" = the bubbles that still
 * have the AI text (edited / skipped / own texts stay), "all" = also the edited ones (their edits are overwritten),
 * "bubble" = only the open bubble (the same as Retranslate bubble in the panel). null = cancelled. Shift+click starts
 * with "all" picked. Before 22.11.2026 a yes/no question, and it was unclear whether the button translates everything.
 */
const RETRANSLATE_SCOPE_KEY = "okt-retranslate-scope";

/** The remembered answer of the question below: "ask" (default) | "ai" | "all" - same key as js/settings.js. */
function retranslateScopePref() {
    try {
        const v = localStorage.getItem(RETRANSLATE_SCOPE_KEY);
        return v === "ai" || v === "all" ? v : "ask";
    } catch { return "ask"; }
}

async function askRetranslateScope(preferAll = false) {
    const open = state.bubbles.filter((b) => !b.skip && !b.own_text);
    const edited = open.filter((b) => (b.translation || "") !== (b.ai_translation || "")).length;
    const fresh = open.length - edited;
    const current = state.selectedIndex !== null ? state.bubbles[state.selectedIndex] : null;
    const canBubble = current && !current.skip && !current.own_text && (current.text || "").trim();
    const buttons = [];
    if (canBubble) {
        buttons.push({ id: "bubble", left: true, label: _("Only bubble {n}", { n: state.selectedIndex + 1 }),
            title: _("The open bubble only - its neighbours are sent as context, nothing else changes") });
    }
    if (edited) {
        buttons.push({ id: "all", danger: true, primary: preferAll && edited > 0,
            label: _n(open.length, "All {n} bubble (edits overwritten)", "All {n} bubbles (edits overwritten)"),
            title: _("Also the bubbles you edited: your text is replaced by a new AI draft (corrections already saved to memory stay)") });
    }
    if (fresh || !edited) {
        buttons.push({ id: "ai", primary: !(preferAll && edited), label: fresh
            ? _n(fresh, "Translate {n} bubble", "Translate {n} bubbles")
            : _("Nothing to translate") });
    }
    const lines = [_n(fresh, "{n} bubble still has the AI text - it is translated again.", "{n} bubbles still have the AI text - they are translated again.")];
    if (edited) lines.push(_n(edited, "{n} bubble you edited stays as it is (unless you pick All).", "{n} bubbles you edited stay as they are (unless you pick All)."));
    const kept = state.bubbles.length - open.length;
    if (kept) lines.push(_n(kept, "{n} skipped bubble or own text is never translated.", "{n} skipped bubbles or own texts are never translated."));
    const { choice, remember } = await choose({
        title: _("Translate this page again?"),
        html: `<p>${lines.map((l) => escapeHtml(l)).join("<br>")}</p>
               <p class="text-muted" style="font-size:12px;">${_h("While it runs you can keep working on the page; the bar above the page shows the wait and Stop.")}</p>`,
        buttons,
        remember: _("Don't ask again - always translate like this (only bubble = not remembered; change it in Settings > Editor)"),
    });
    if (remember && (choice === "ai" || choice === "all")) {
        try { localStorage.setItem(RETRANSLATE_SCOPE_KEY, choice); } catch { /* private mode */ }
    }
    if (choice === "ai" && !fresh) return null;
    return choice;
}

/** Re-OCR confirmation with the page's "whole page is rotated" choice. Resolves to null (cancelled) or the choice. */
function askReocrOptions() {
    return new Promise((resolve) => {
        const dlg = document.createElement("dialog");
        dlg.className = "import-dialog";
        dlg.style.width = "min(560px, 94vw)";
        dlg.innerHTML = `
            <h2 style="margin:0;">${_h("Run OCR + inpainting again on this page?")}</h2>
            <p class="text-muted" style="margin:0;">${_h("Bubbles whose text did not change keep their translation and the edits. New or changed bubbles are translated. This can take a while.")}</p>
            <label class="checkbox-label" title="${_h("Turns on PaddleOCR's whole-image orientation step for this page only (it is off by default because it wrongly turns upright manga strips). Sideways text INSIDE an upright page does not need it.")}">
                <input type="checkbox" id="reocrRotated" ${state.detectRotation ? "checked" : ""}> ${_h("The whole page is rotated (scan lying sideways or upside down)")}
            </label>
            <div class="import-footer">
                <button data-act="cancel">${_h("Cancel")}</button>
                <button class="primary" data-act="ok">${_h("Re-OCR")}</button>
            </div>`;
        let answer = null;
        dlg.querySelector('[data-act="cancel"]').addEventListener("click", () => dlg.close());
        dlg.querySelector('[data-act="ok"]').addEventListener("click", () => {
            answer = { detectRotation: dlg.querySelector("#reocrRotated").checked };
            dlg.close();
        });
        dlg.addEventListener("close", () => { dlg.remove(); resolve(answer); });
        document.body.appendChild(dlg);
        dlg.showModal();
    });
}

async function runReocr() {
    const options = await askReocrOptions();
    if (!options) return;
    const btn = document.getElementById("reocrBtn");
    const originalText = btn.textContent;
    const originalTitle = btn.title;
    btn.disabled = true;
    btn.textContent = _("Re-OCR...");
    ownRuns += 1;
    lockTools("reocr");                  // the backend refuses clean tools / bubble edits (409) until it ends
    // what the run does, on the button itself ("Re-OCR: reading 40%") and in the bar above the page (with Stop while
    // it translates) - the page stays visible meanwhile
    const stop = watchRun(pageId, (p) => {
        if (!p) return;
        btn.textContent = _("Re-OCR: {step}", { step: shortLabel(p) });
        const detail = progressDetail(p);
        btn.title = `${detail}${detail ? " - " : ""}${_("running for {time}", { time: formatElapsed(p.elapsed) })}`;
        if (p.elapsed >= 2 || p.cancel) showRunBar(p, "reocr");
    });
    let released = false;
    const release = () => {                 // the page is read: its tools are free again (also while it translates)
        if (released) return;
        released = true;
        stop();
        unlockTools();
        ownRuns -= 1;
        btn.disabled = false;
        btn.textContent = originalText;
        btn.title = originalTitle;
    };
    try {
        // new / changed bubbles are translated after the page is shown again (bar above the page), not inside the run
        const result = await api.pages.reocr(pageId, options.detectRotation, true);
        stop();
        hideRunBar();
        release();
        await loadPage();
        if (result.translation_error) showTranslationFailure(result.translation_error_info, result.message);
        else showToast(_n(result.bubble_count, "Re-OCR done: {n} bubble, translation kept: {kept}",
            "Re-OCR done: {n} bubbles, translation kept: {kept}", { kept: result.carried_over }), 5000);
    } catch (e) {
        stop();
        hideRunBar();
        notify(_("Re-OCR failed: {error}", { error: e.message }) + "\n" + _("(The previous result is untouched.)"));
    } finally {
        release();
    }
}

async function runReinpaint() {
    try {
        const result = await api.pages.reinpaint(pageId);
        refreshPageImage();
        showToast(_("Clean image rebuilt"));
    } catch (e) {
        const noLines = /line data/i.test(e.detail || e.message);
        if (noLines && (await askOk(`${e.message}\n\n${_("Run Re-OCR now?")}`, { ok: _("Run Re-OCR") }))) await runReocr();
        else if (!noLines) notify(_("Rebuild failed: {error}", { error: e.message }));
    }
}

/**
 * What the page image shows: "clean" = the clean page; "text" = with the translation typeset in (Preview text, rendered
 * by the server); "original" = the raw page as it was imported (what the OCR and the cleaning started from). In
 * Lettering always the clean page: the texts lie over it as pictures of their own (js/editor-lettering-stage.js) - with
 * a backend older than those pictures the page with the text. Same size, so the outlines / text boxes stay in place.
 */
function pageImageKind() {
    if (state.showOriginal) return "original";
    if (isLettering() && state.letterLayers !== false) return "clean";
    return state.preview ? "text" : "clean";
}

function pageImageSrc(bust = false) {
    state.imageKind = pageImageKind();
    const base = { original: api.pages.originalUrl, text: api.pages.renderUrl, clean: api.pages.imageUrl }[state.imageKind](pageId);
    return bust ? `${base}${base.includes("?") ? "&" : "?"}t=${Date.now()}` : base;
}

function loadPageImage() {
    el.pageImage.src = pageImageSrc(true);
}

/** Another image only when the shown one is not the right one any more (mode, Preview text, Original). */
function showRightPageImage() {
    if (pageImageKind() !== state.imageKind) loadPageImage();
}

/** The page's files changed (cleaning, a saved translation...). */
function refreshPageImage() {
    loadPageImage();
    reloadLayout();                     // Lettering: white or black letters by itself follows the clean page
}

/** "Original": the raw page instead of the clean / typeset one - a quick look at what the text looked like (a line
 *  the OCR missed, a cleaning leftover) without opening the file. Works in both modes; the other buttons stay. */
function toggleOriginal() {
    state.showOriginal = !state.showOriginal;
    document.getElementById("originalBtn").classList.toggle("primary", state.showOriginal);
    el.imageCanvas.classList.toggle("showing-original", state.showOriginal);
    showRightPageImage();
    showToast(state.showOriginal ? _("Original page (as imported) - Original again goes back") : _("Back to the cleaned page"), 2200);
}

/** Preview text: the typeset page or the clean one. In Lettering too (before 11.2026 it always showed the text
 *  there): hidden text = the clean page under the text boxes, which stay; kept for the next pages in Lettering. */
function togglePreview() {
    if (state.showOriginal) toggleOriginal();      // Preview text = the typeset page, not the original
    state.preview = !state.preview;
    if (isLettering()) state.letteringTextHidden = !state.preview;
    document.getElementById("previewBtn").classList.toggle("primary", state.preview);
    showRightPageImage();
    if (isLettering()) applyZoom();                // the texts over the page appear / go
    showToast(isLettering()
        ? (state.preview ? _("Lettering: the text is drawn on the page again")
                         : _("Lettering: text hidden - the clean page under the boxes; Preview text shows it again"))
        : (state.preview ? _("Preview: translation typeset into the bubbles") : _("Showing the clean page")), 2500);
}

/* --------------------------- chapter / page nav ------------------------- */
 
async function loadChapterNav() {
    if (!state.projectId) return;
    let pages;
    try {
        pages = await api.pages.listByProject(state.projectId);
    } catch (e) {
        el.chapterNavBody.innerHTML = `<p class="sidebar-error">${_h("Couldn't load pages.")}</p>`;
        return;
    }
 
    state.flatPageList = [...pages].sort((a, b) => {
        const chapterCmp = compareChapterNames(a.chapter, b.chapter);
        return chapterCmp !== 0 ? chapterCmp : a.order - b.order;
    });
 
    const byChapter = groupByChapter(pages);
 
    el.chapterNavBody.innerHTML = "";
    for (const [chapter, chapterPages] of byChapter) {
        const label = document.createElement("div");
        label.className = "chapter-group-label";
        label.textContent = chapter;
        el.chapterNavBody.appendChild(label);
 
        chapterPages.sort((a, b) => a.order - b.order);
        chapterPages.forEach((p) => {
            const row = document.createElement("a");
            row.href = `editor.html?project=${state.projectId}&page=${p.page_id}`;
            row.className = "page-nav-row" + (String(p.page_id) === String(pageId) ? " selected" : "");
            const stage = shownStage(p.stage || p.status, p.layout);
            const [label, what] = PAGE_BADGES[stage] || [stage, ""];
            row.title = what;
            row.innerHTML = `${escapeHtml(p.file_name)} <span class="badge stage-badge" data-status="${escapeHtml(stage)}">${escapeHtml(label)}</span>`;
            el.chapterNavBody.appendChild(row);
        });
    }
 
    const current = pages.find((p) => String(p.page_id) === String(pageId));
    if (current) el.pageLabel.textContent = `${current.chapter} / ${current.file_name}`;
    state.chapterId = current?.chapter_id ?? null;    // "Back" opens this chapter (goToPageList)
}

/** "Back" in the toolbar: the chapters + pages of the project with this page's chapter open (pagepicker.js). */
async function goToPageList() {
    if (state.selectedIndex !== null && !(await saveCurrentBubble())) return;
    await layoutSaved();
    const chapter = state.chapterId != null ? `&chapter=${encodeURIComponent(state.chapterId)}` : "";
    window.location.href = `editor.html?project=${state.projectId}${chapter}`;
}
 
/* -------------------------------- image -------------------------------- */
 
function zoomStorageKey() {
    return `okt-zoom-project-${state.projectId}`;
}
 
function lastEditStorageKey(projectId) {
    return `okt-lastedit-project-${projectId}`;
}
 
function recordLastEdit() {
    if (!state.projectId || state.selectedIndex === null) return;
    try {
        localStorage.setItem(lastEditStorageKey(state.projectId), JSON.stringify({
            pageId, bubbleIndex: state.selectedIndex,
        }));
    } catch { /* localStorage unavailable - not critical */ }
}
 
function loadImage() {
    state.imageReady = false;
    el.imageCanvas.classList.add("hidden");
    el.imageState.classList.remove("hidden");
    el.imageState.innerHTML = `<p>${_h("Loading page image...")}</p>`;
 
    const img = el.pageImage;
    img.onload = () => {
        // the same page in another version (Original, Preview text, after a cleaning): the zoom stays as it is. It was
        // counted anew from the space left at that moment, so the page jumped from e.g. 58% to 52%
        if (state.imageReady && img.naturalWidth === state.naturalW && img.naturalHeight === state.naturalH) {
            applyZoom();
            return;
        }
        state.naturalW = img.naturalWidth;
        state.naturalH = img.naturalHeight;
        state.baseScale = el.imageViewport.clientHeight / state.naturalH;
 
        // "width" = Fit width was the last choice in this project: every page fits the width (webtoon strips of
        // different heights got different widths from one remembered factor); a number = a zoom of its own
        const stored = localStorage.getItem(zoomStorageKey());
        const remembered = parseFloat(stored);
        state.zoomFactor = stored === "width" ? widthFactor() : Number.isFinite(remembered) ? remembered : 1;

        el.imageState.classList.add("hidden");
        el.imageCanvas.classList.remove("hidden");
        applyZoom();
        state.imageReady = true;
        flushPendingScroll();           // the bubble the page was opened at (set in loadPage)
        offerFitWidthTip(stored === "width");
    };
    img.onerror = () => {
        el.imageState.innerHTML = `
            <p>${_h("Couldn't load the page image.")}</p>
            <button id="retryImageBtn">${_h("Retry")}</button>
        `;
        document.getElementById("retryImageBtn").addEventListener("click", loadImage);
    };
    img.src = pageImageSrc();
}
 
function onWheel(event) {
    stopGlide();
    if (!event.ctrlKey && !event.metaKey) { rollPage(event); return; }      // plain scroll = the browser's own
    event.preventDefault();
    // Ctrl+wheel zooms at the mouse pointer (the point under it stays there); the buttons zoom at the middle
    setZoom(state.zoomFactor * (event.deltaY < 0 ? 1.1 : 0.9), { persist: true, at: { x: event.clientX, y: event.clientY } });
}

/* ---- the empty room around a page larger than the view ----
 * Half a view on every side, so any place of the page can be brought to the middle - a bubble at the page's edge could
 * not be (user 23.12.2026): the view ended with the page. Only on an axis where the page does not fit: one that fits
 * is seen whole. What moves by itself (arrows, a list row, a cleaned area) still stops at the page's edges, and so
 * does the wheel - it goes on into the room when it is turned again; the middle button and the scrollbars go there
 * straight away.
 */
function applyRoom() {
    if (!state.naturalW || !el.imageCanvas.getClientRects().length) return;
    const vp = el.imageViewport, canvas = el.imageCanvas;
    const scale = state.baseScale * state.zoomFactor;
    const x = state.naturalW * scale > vp.clientWidth ? `${Math.round(vp.clientWidth / 2)}px` : "";
    const y = state.naturalH * scale > vp.clientHeight + 1 ? `${Math.round(vp.clientHeight / 2)}px` : "";
    if (canvas.style.marginLeft === x && canvas.style.marginTop === y) return;
    const before = { left: canvas.offsetLeft, top: canvas.offsetTop };
    Object.assign(canvas.style, { marginLeft: x, marginRight: x, marginTop: y, marginBottom: y });
    vp.scrollLeft += canvas.offsetLeft - before.left;           // what is in view stays where it is
    vp.scrollTop += canvas.offsetTop - before.top;
}

/** The scroll positions that show the page's own edges: {left, top, right, bottom} (without a room: the whole range). */
function pageEdges() {
    const vp = el.imageViewport, style = el.imageCanvas.style;
    const x = parseFloat(style.marginLeft) || 0, y = parseFloat(style.marginTop) || 0;
    return { left: x, right: Math.max(x, vp.scrollWidth - vp.clientWidth - x),
             top: y, bottom: Math.max(y, vp.scrollHeight - vp.clientHeight - y) };
}

/** A scroll position kept within the page's edges. */
function withinPage({ left, top }) {
    const edge = pageEdges();
    return { left: Math.max(edge.left, Math.min(left, edge.right)), top: Math.max(edge.top, Math.min(top, edge.bottom)) };
}

const ROLL_PAUSE_MS = 300;              // the wheel stands still this long: the next turn is a new one
let roll = null;                        // one turn of the wheel: {at, open: {left: may it leave the page here?, ...}, held}

/** Which edges of the page are reached: the view shows the edge itself or the room behind it. */
function edgesReached() {
    const vp = el.imageViewport, edge = pageEdges();
    return { left: vp.scrollLeft <= edge.left + 1, right: vp.scrollLeft >= edge.right - 1,
             top: vp.scrollTop <= edge.top + 1, bottom: vp.scrollTop >= edge.bottom - 1 };
}

function rollPage(event) {
    const now = performance.now();
    if (!roll || now - roll.at > ROLL_PAUSE_MS) roll = { at: now, open: edgesReached(), held: {} };
    roll.at = now;
    const across = event.deltaX || (event.shiftKey ? event.deltaY : 0), down = event.shiftKey ? 0 : event.deltaY;
    const { held } = roll;
    if ((across < 0 && held.left) || (across > 0 && held.right) || (down < 0 && held.top) || (down > 0 && held.bottom)) event.preventDefault();
}

/** The wheel brought the page's edge into view: it stops there (scroll event). */
function stopAtPageEdge() {
    if (!roll || performance.now() - roll.at > ROLL_PAUSE_MS) return;
    const vp = el.imageViewport, edge = pageEdges();
    if (!roll.open.left && vp.scrollLeft < edge.left) { roll.held.left = true; vp.scrollLeft = edge.left; }
    if (!roll.open.right && vp.scrollLeft > edge.right) { roll.held.right = true; vp.scrollLeft = edge.right; }
    if (!roll.open.top && vp.scrollTop < edge.top) { roll.held.top = true; vp.scrollTop = edge.top; }
    if (!roll.open.bottom && vp.scrollTop > edge.bottom) { roll.held.bottom = true; vp.scrollTop = edge.bottom; }
}

/** Middle mouse button (the wheel) held down + drag = move the page in the view (the browser's autoscroll is off). */
function onPanStart(event) {
    if (event.button !== 1) return;
    event.preventDefault();
    const vp = el.imageViewport;
    const sx = event.clientX, sy = event.clientY, left = vp.scrollLeft, top = vp.scrollTop;
    roll = null;
    vp.classList.add("panning");
    const move = (e) => {
        vp.scrollLeft = left - (e.clientX - sx);
        vp.scrollTop = top - (e.clientY - sy);
    };
    const up = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        vp.classList.remove("panning");
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
}
 
function zoomBy(factor) {
    setZoom(state.zoomFactor * factor, { persist: true });
}
 
/** Fit height: to the view as it is now - the window may have another size than when the page was opened. */
function fitToHeight() {
    if (!state.naturalH) return;
    const scale = state.baseScale * state.zoomFactor;
    state.baseScale = el.imageViewport.clientHeight / state.naturalH;
    state.zoomFactor = scale / state.baseScale;         // the zoom on the screen, told by the new measure
    setZoom(1, { persist: true });
}

/** Zoom factor at which the page is ~80% of the view wide. */
function widthFactor() {
    return (el.imageViewport.clientWidth * 0.8) / (state.naturalW * state.baseScale);
}

/** Fit width - and keep fitting the width on the next pages of this project until a zoom of its own is chosen. */
function fitToWidth() {
    if (!state.naturalW) return;
    setZoom(widthFactor());
    localStorage.setItem(zoomStorageKey(), "width");
    closeFitWidthTip();
}

/* ---- keyboard tip: shown once (the first page opened in the editor) - nobody looks for shortcuts in Settings ---- */
const KEYS_TIP_KEY = "okt-tip-shortcuts";            // "off" = seen and closed

function offerShortcutsTip() {
    try { if (localStorage.getItem(KEYS_TIP_KEY) === "off") return; } catch { return; }
    if (document.getElementById("keysTip") || document.getElementById("tallPageTip")) return;
    const keys = currentBindings();
    const k = (id) => (keys[id] ? `<kbd>${escapeHtml(formatCombo(keys[id]))}</kbd>` : "");
    const pair = (a, b) => [k(a), k(b)].filter(Boolean).join(" ");
    const rows = [
        [pair("prevBubble", "nextBubble"), _h("previous / next bubble")],
        [pair("prevPage", "nextPage"), _h("previous / next page")],
        [k("save"), _h("save the translation")],
        [k("toggleMode"), _h("Translate / Lettering")],
        [k("cleanArea"), _h("clean an area (draw it)")],
        [k("toggleOriginal"), _h("the original page / back")],
        [k("help"), _h("Help")],
    ].filter(([key]) => key);
    const tip = document.createElement("div");
    tip.id = "keysTip";
    tip.className = "editor-tip tip-right";
    tip.setAttribute("role", "dialog");
    tip.setAttribute("aria-label", _("Tip: keyboard shortcuts"));
    tip.innerHTML = `
        <button type="button" class="editor-tip-close" title="${_h("Close")}" aria-label="${_h("Close")}">&times;</button>
        <b>${_h("The keyboard is quicker")}</b>
        <dl class="keys-tip-list">${rows.map(([key, what]) => `<dt>${key}</dt><dd>${what}</dd>`).join("")}</dl>
        <p class="text-muted">${_h("All of them, and your own keys: {where}. The arrows do not move bubbles while you type in a text field.", { where: `<a href="settings.html#shortcuts">${_h("Settings > Keyboard shortcuts")}</a>` })}</p>
        <div class="editor-tip-actions"><span></span><span class="editor-tip-buttons"><button type="button" class="primary" data-act="ok">${_h("Got it")}</button></span></div>`;
    const close = () => {
        try { localStorage.setItem(KEYS_TIP_KEY, "off"); } catch { /* not critical */ }
        tip.remove();
    };
    tip.querySelector(".editor-tip-close").addEventListener("click", close);
    tip.querySelector('[data-act="ok"]').addEventListener("click", close);
    document.querySelector(".image-pane")?.appendChild(tip);
}

/* ---- tall page tip: a webtoon strip fitted to the height is a narrow ribbon; Fit width is hidden in More ---- */
const TALL_TIP_KEY = "okt-tip-tall-page";            // "off" = "Don't show this again" was ticked

function closeFitWidthTip(dontShowAgain = false) {
    const tip = document.getElementById("tallPageTip");
    if (!tip) return;
    if (dontShowAgain || tip.querySelector("#tallTipNever")?.checked) {
        try { localStorage.setItem(TALL_TIP_KEY, "off"); } catch { /* not critical */ }
    }
    tip.remove();
}

/**
 * A page at least 2.5x taller than wide shown at less than half the view's width: say once per project and browser
 * session that Fit width exists and where. Not when the project already fits the width or the tip was switched off.
 */
function offerFitWidthTip(widthMode) {
    if (widthMode || state.naturalH < 2.5 * state.naturalW) return;
    if (state.naturalW * state.baseScale * state.zoomFactor >= 0.5 * el.imageViewport.clientWidth) return;
    try {
        if (localStorage.getItem(TALL_TIP_KEY) === "off") return;
        const seen = `okt-tip-tall-page-${state.projectId}`;
        if (sessionStorage.getItem(seen)) return;
        sessionStorage.setItem(seen, "1");
    } catch { return; }
    if (document.getElementById("tallPageTip")) return;
    const tip = document.createElement("div");
    tip.id = "tallPageTip";
    tip.className = "editor-tip";
    tip.setAttribute("role", "dialog");
    tip.setAttribute("aria-label", _("Tip: tall page"));
    const fitWidth = `<b>${_h("Fit width")}</b>`;
    tip.innerHTML = `
        <button type="button" class="editor-tip-close" title="${_h("Close")}" aria-label="${_h("Close")}">&times;</button>
        <b>${_h("Tall page (webtoon strip)")}</b>
        <p>${_h("Fitted to the height, this page is a narrow strip. {fitWidth} makes it as wide as the view, and the editor keeps that for every page of this project. Then scroll with the mouse wheel to go down the page; Ctrl + wheel zooms. The button is also in {more} › {fitWidth} (Fit height goes back).",
                { fitWidth, more: `<b>${_h("More")} &#9662;</b>` })}</p>
        <div class="editor-tip-actions">
            <label class="checkbox-label"><input type="checkbox" id="tallTipNever"> ${_h("Don't show this again")}</label>
            <span class="editor-tip-buttons">
                <button type="button" data-act="ok">${_h("OK")}</button>
                <button type="button" class="primary" data-act="fit">${_h("Fit width")}</button>
            </span>
        </div>`;
    tip.querySelector(".editor-tip-close").addEventListener("click", () => closeFitWidthTip());
    tip.querySelector('[data-act="ok"]').addEventListener("click", () => closeFitWidthTip());
    tip.querySelector('[data-act="fit"]').addEventListener("click", fitToWidth);   // closes the tip, reads the box
    document.querySelector(".image-pane")?.appendChild(tip);
}
 
/** at: {x, y} client coordinates of the point to keep in place (the mouse pointer); default = the middle of the view. */
function setZoom(factor, { persist = false, at = null } = {}) {
    // that point of the page stays where it is: zooming in used to keep the top-left corner instead, so the bubble
    // being looked at slid out of the view with every step
    const vp = el.imageViewport;
    const before = state.baseScale * state.zoomFactor;
    const keep = state.imageReady && before > 0;
    const v = vp.getBoundingClientRect();
    const ax = at ? Math.max(0, Math.min(at.x - v.left, vp.clientWidth)) : vp.clientWidth / 2;
    const ay = at ? Math.max(0, Math.min(at.y - v.top, vp.clientHeight)) : vp.clientHeight / 2;
    let cx = 0, cy = 0;
    const had = keep ? { from: pageEdges(), left: vp.scrollLeft, top: vp.scrollTop } : null;
    if (keep) {
        const off = canvasOffset();
        cx = (vp.scrollLeft + ax - off.x) / before;
        cy = (vp.scrollTop + ay - off.y) / before;
    }
    // the factor is relative to "fit height": a webtoon strip 15x taller than wide needs more than 20x to fill the width
    const most = state.naturalW ? Math.max(20, widthFactor() * 3) : 20;
    state.zoomFactor = Math.min(most, Math.max(0.3, factor));
    applyZoom();
    if (keep) {
        const scale = state.baseScale * state.zoomFactor;
        const off = canvasOffset();
        const to = { left: off.x + cx * scale - ax, top: off.y + cy * scale - ay };
        // the room around the page comes into view only when it was there already (zooming out at the page's edge)
        const page = withinPage(to);
        if (had.left >= had.from.left - 1 && had.left <= had.from.right + 1) to.left = page.left;
        if (had.top >= had.from.top - 1 && had.top <= had.from.bottom + 1) to.top = page.top;
        vp.scrollTo({ ...to, behavior: "auto" });
        placeInline();                  // again: only now is it known which part of the page is in view
    }
    if (persist) localStorage.setItem(zoomStorageKey(), String(state.zoomFactor));
}
 
function applyZoom() {
    if (!state.naturalW) return;
    const scale = state.baseScale * state.zoomFactor;
    const w = state.naturalW * scale;
    const h = state.naturalH * scale;
    el.imageCanvas.style.width = `${w}px`;
    el.imageCanvas.style.height = `${h}px`;
    applyRoom();
    // percent of the image's own pixels: the factor is relative to "fit height", which read "2915%" for a webtoon
    // strip fitted to the width
    el.zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    renderBubbleOutlines(scale);
    renderTrim(scale);                  // the cut-off part of the page, shaded ("Crop page", js/editor-trim.js)
    renderOcrDebug();                   // OCR debug view on top (labels follow the zoom)
    placeInline();                      // the field of a double-clicked text (js/editor-inline.js)
}
 
function bubbleRect(bubble, scale) {
    const xs = bubble.box.map((p) => p[0]);
    const ys = bubble.box.map((p) => p[1]);
    const x1 = Math.min(...xs), x2 = Math.max(...xs);
    const y1 = Math.min(...ys), y2 = Math.max(...ys);
    return { x: x1 * scale, y: y1 * scale, w: (x2 - x1) * scale, h: (y2 - y1) * scale };
}
 
function renderBubbleOutlines(scale) {
    el.imageCanvas.querySelectorAll(".bubble-outline").forEach((n) => n.remove());
    if (isLettering()) {                // Lettering mode: the text areas instead of the OCR boxes (editor-lettering.js)
        renderLetteringOverlay(scale);
        return;
    }
    clearStage();
    state.bubbles.forEach((bubble, index) => {
        const rect = bubbleRect(bubble, scale);
        const box = document.createElement("div");
        box.className = "bubble-outline" + (index === state.selectedIndex ? " selected" : "") + (isMergePick(bubble.bubble_id) ? " merge-pick" : "");
        box.style.left = `${rect.x}px`;
        box.style.top = `${rect.y}px`;
        box.style.width = `${rect.w}px`;
        box.style.height = `${rect.h}px`;
        box.dataset.id = bubble.bubble_id;
        box.title = _("Bubble {n} - double-click: edit the translation here; Shift+click: merge with the selected bubble", { n: index + 1 });
        const badge = document.createElement("span");
        badge.className = "bubble-index";
        badge.textContent = String(index + 1);
        box.appendChild(badge);
        box.addEventListener("click", (e) => (e.shiftKey ? toggleMergePick(index) : selectBubble(index, { scroll: false })));
        el.imageCanvas.appendChild(box);
    });
    renderSplitOverlay(scale);          // Split mode: the selected bubble's lines on top (editor-split.js)
}
 
/** Where the page image starts inside the scrolled area (it is centred / padded when smaller than the view). */
function canvasOffset() {
    const vp = el.imageViewport;
    const c = el.imageCanvas.getBoundingClientRect();
    const v = vp.getBoundingClientRect();
    return { x: c.left - v.left + vp.scrollLeft, y: c.top - v.top + vp.scrollTop };
}

/*
 * Bring a bubble to the middle of the view. Before the image has loaded there is no scale yet: the index waits in
 * state.pendingScroll and the image's onload calls again (a page opened zoomed in used to stay at its top-left corner
 * with the first bubble somewhere below). The view glides there (glideTo) - also a far jump and the first view of a
 * page that was just OCR'd / translated, which used to jump: the browser's own smooth scroll was cut short by the next
 * redraw at a high zoom, so it was switched off for those.
 */
function scrollToBubble(index, { instant = false } = {}) {
    const bubble = state.bubbles[index];
    if (!bubble) return;
    if (!state.imageReady) { state.pendingScroll = index; return; }
    const vp = el.imageViewport;
    const target = () => {
        const rect = bubbleRect(bubble, state.baseScale * state.zoomFactor);
        const off = canvasOffset();
        return withinPage({ left: off.x + rect.x + rect.w / 2 - vp.clientWidth / 2, top: off.y + rect.y + rect.h / 2 - vp.clientHeight / 2 });
    };
    if (instant) {
        stopGlide();
        vp.scrollTo({ ...target(), behavior: "auto" });
        return;
    }
    glideTo(target);
}

let glide = null;           // the running glideTo animation

function stopGlide() {
    if (glide) cancelAnimationFrame(glide.raf);
    glide = null;
}

/**
 * Smooth scroll of the image view to target() = {left, top}, recomputed every frame - a redraw on the way (the image
 * of a page just processed, outlines, zoom) does not stop it as it stopped the browser's smooth scroll. 250-650 ms by
 * distance, easing out. The wheel, a click or the middle-button drag in the view stop it (the user takes over).
 */
function glideTo(target) {
    const vp = el.imageViewport;
    stopGlide();
    const from = { left: vp.scrollLeft, top: vp.scrollTop };
    const first = target();
    const dist = Math.hypot(first.left - from.left, first.top - from.top);
    if (dist < 2) return;
    const ms = Math.min(650, 250 + dist / 6);
    const start = performance.now();
    const g = { raf: 0 };
    glide = g;
    const step = (now) => {
        if (glide !== g) return;
        const p = Math.min(1, (now - start) / ms);
        const ease = 1 - Math.pow(1 - p, 3);
        const t = target();
        vp.scrollLeft = from.left + (t.left - from.left) * ease;
        vp.scrollTop = from.top + (t.top - from.top) * ease;
        if (p < 1) g.raf = requestAnimationFrame(step);
        else glide = null;
    };
    g.raf = requestAnimationFrame(step);
}

function flushPendingScroll() {
    if (!state.imageReady || state.pendingScroll === null || state.pendingScroll === undefined) return;
    const index = state.pendingScroll;
    state.pendingScroll = null;
    scrollToBubble(index);
}
 
/* ------------------------------ bubble list ----------------------------- */
 
/*
 * Review status of a bubble, shown as a marker in the list (legend: Help > "Bubble list markers"). Read from the page
 * data, so it survives a reload: `translation` only changes when the user saves (the backend writes ai_translation =
 * translation when it translates), and the backend stamps confirmed_translation on every save / move-on.
 *   unsaved  - the open textarea differs from the saved text (saved by Save, Ctrl+Enter or moving to another bubble)
 *   edited   - the saved text differs from the AI draft (also stored in the correction memory unless too short)
 *   accepted - the AI text was kept: you moved on without changing it (page JSON only, never memory)
 *   null     - not looked at yet, or retranslated since
 */
const STATUS_MARKS = {
    unsaved: _("Unsaved changes - saved by Save, Ctrl+Enter or moving to another bubble"),
    edited: _("Edited - the saved text differs from the AI draft"),
    accepted: _("Accepted - moved on without changing the AI text (not stored in memory)"),
};
/** skip_reason codes of the page JSON, as the bubble list shows them ("skipped (number): 12") */
const SKIP_CODES = { number: _("number"), symbols: _("symbols"), manual: _("manual"), empty: _("empty"),
                     ignored: _("ignored text"), trimmed: _("cut off") };

/** What is stored for the bubble: "edited" | "accepted" | null (typing in progress does not count). */
function savedStatus(bubble) {
    const text = bubble.translation || "";
    if (bubble.skip || !text) return null;
    if (text !== (bubble.ai_translation || "")) return "edited";
    return isConfirmed(bubble) ? "accepted" : null;
}

function bubbleStatus(bubble) {
    if (!bubble.skip && state.unsavedId === bubble.bubble_id) return "unsaved";
    return savedStatus(bubble);
}

function isConfirmed(bubble) {
    return !!bubble.confirmed_at && bubble.confirmed_translation === (bubble.translation || "");
}

function statusMarkHtml(status) {
    return status ? `<span class="status-mark ${status}" title="${escHtml(STATUS_MARKS[status])}"></span>` : "";
}

/** Swap only one row's marker (typing must not rebuild the whole list on every key). */
function refreshRowMark(index) {
    const row = el.bubbleList.children[index];
    const bubble = state.bubbles[index];
    if (!row || !bubble) return;
    row.querySelector(".status-mark")?.remove();
    row.insertAdjacentHTML("beforeend", statusMarkHtml(bubbleStatus(bubble)));
}

/** Header: bubble count + how many are edited / accepted, and the "?" that opens the marker legend. */
function renderBubbleListHeader() {
    const counts = { edited: 0, accepted: 0 };
    state.bubbles.forEach((b) => {
        const s = savedStatus(b);
        if (s) counts[s] += 1;
    });
    const open = state.bubbles.filter((b) => !b.skip).length - counts.edited - counts.accepted;
    el.bubbleListHeader.innerHTML = `
        <span>${_h("Bubbles — {n}", { n: state.bubbles.length })}</span>
        <span class="bubble-list-counts">
            <span title="${escHtml(STATUS_MARKS.edited)}"><span class="status-mark edited"></span>${counts.edited}</span>
            <span title="${escHtml(STATUS_MARKS.accepted)}"><span class="status-mark accepted"></span>${counts.accepted}</span>
            <span title="${_h("Not reviewed yet (no marker)")}">${escHtml(_n(open, "{n} left", "{n} left"))}</span>
        </span>
        <button type="button" class="help-chip" id="markersHelpBtn" title="${_h("What do the markers mean? (Help)")}">?</button>`;
    document.getElementById("markersHelpBtn").addEventListener("click", () => window.oktHelp?.open("markers"));
    renderReviewControls(document.getElementById("reviewSlot"));   // "Accept page (N)" follows the markers
}

function renderBubbleList() {
    renderBubbleListHeader();
    el.bubbleList.innerHTML = "";
    state.bubbles.forEach((bubble, index) => {
        const isSkipped = !!bubble.skip;
        const isEmpty = !isSkipped && !bubble.translation && !bubble.ai_translation;
        const textFixed = bubble.text_raw && bubble.text_raw !== bubble.text;
        const row = document.createElement("div");
        row.className = "bubble-row" + (index === state.selectedIndex ? " selected" : "") + (isSkipped ? " skipped" : "")
            + (isMergePick(bubble.bubble_id) ? " merge-pick" : "") + (isLetterPick(bubble.bubble_id) ? " letter-pick" : "");
        const translating = state.translating.has(bubble.bubble_id);
        const preview = translating ? `<span class="translating">${_h("Translating...")}</span>`
            : isSkipped
            ? _h("skipped ({why}): {text}", { why: escapeHtml(SKIP_CODES[bubble.skip_reason] || bubble.skip_reason || ""), text: escapeHtml(bubble.text || "") })
            : isEmpty ? `<span style="color: var(--danger);">${_h("(no AI translation)")}</span>` : escapeHtml(bubble.translation || bubble.text || _("(empty)"));
        row.innerHTML = `
            <span class="bubble-num">${index + 1}</span>
            <span class="bubble-preview">${preview}</span>
            ${bubble.missed_text ? `<span class="bubble-tag warn" title="${_h("Dark pixels inside this bubble are not covered by the OCR text - some text may be missing. Try Re-OCR bubble.")}">${_h("check text")}</span>` : ""}
            ${bubble.refined ? `<span class="bubble-tag" title="${_h("This bubble was read again as a whole because the first pass missed lines")}">${_h("re-read")}</span>` : ""}
            ${textFixed ? `<span class="bubble-tag" title="${_h("Source text was cleaned / edited. Raw OCR: {raw}", { raw: escHtml(bubble.text_raw) })}">${_h("text fixed")}</span>` : ""}
            ${bubble.own_text ? (bubble.own_kind === "target"
                ? `<span class="bubble-tag" title="${_h("Polish text you typed for lettering the OCR could not read - drawn as typed, never translated")}">${_h("Polish text")}</span>`
                : `<span class="bubble-tag" title="${_h("Your own text (translator's note) - no original, never translated")}">${_h("translator's note")}</span>`) : ""}
            ${bubble.split_check && !isSkipped ? `<span class="bubble-tag warn" title="${_h("Part of a split bubble whose translation could not be divided cleanly - check it (saving or retranslating clears this)")}">${_h("check translation")}</span>` : ""}
            ${statusMarkHtml(bubbleStatus(bubble))}
        `;
        // Shift+click: another text to edit together (Lettering) / another bubble to merge with (Translate)
        row.addEventListener("click", (e) => (!e.shiftKey ? selectBubble(index) : isLettering() ? toggleLetterPick(index) : toggleMergePick(index)));
        row.addEventListener("mousedown", (e) => { if (e.shiftKey) e.preventDefault(); });      // no text selection
        el.bubbleList.appendChild(row);
    });
}
 
 
/**
 * The selected row stays visible in the list, with its neighbour on the side it moves to: going down with the arrow
 * keys the selected bubble is the second-to-last row in view, going up the second one. With many bubbles the selection
 * used to walk out of the list and it had to be scrolled by hand (user 04.12.2026).
 */
function keepRowInView(index) {
    const list = el.bubbleList;
    const row = list?.children[index];
    if (!row || list.scrollHeight <= list.clientHeight) return;
    const next = list.children[index + 1] || row;
    const prev = list.children[index - 1] || row;
    const box = list.getBoundingClientRect();
    const below = next.getBoundingClientRect().bottom - box.bottom;     // > 0: the next row is hidden below
    const above = box.top - prev.getBoundingClientRect().top;           // > 0: the previous row is hidden above
    if (below > 0) list.scrollTop += below + 4;
    else if (above > 0) list.scrollTop -= above + 4;
}

/* ------------------------------ bubble detail ---------------------------- */

async function selectBubble(index, { scroll = true, save = true } = {}) {
    if (save && state.selectedIndex !== null && state.selectedIndex !== index) {
        const ok = await saveCurrentBubble();
        if (!ok) return; // save failed or in-flight — don't jump away
    }
    if (state.selectedIndex !== index) {
        state.mergePicks = [];          // picks belong to the bubble they would be merged into
        cancelSplit();                  // so do the lines picked for a split
    }
    state.letterPicks = [];             // Lettering: one text again (Shift+click sets its picks after this)
    state.selectedIndex = index;
    renderBubbleList();
    keepRowInView(index);
    applyZoom();
    renderBubbleDetail();
    renderMergeBar();
    if (scroll) scrollToBubble(index);
}
 
function renderBubbleDetail() {
    if (isLettering()) {                // Lettering mode has its own panel (editor-lettering.js)
        renderLetteringPanel();
        return;
    }
    if (state.selectedIndex === null) {
        el.bubbleDetail.classList.remove("hidden");
        // same place for the arrows as with a bubble open (bottom of the panel): muscle memory finds them
        el.bubbleDetail.innerHTML = `
            <p class="text-muted detail-empty">${state.bubbles.length ? _h("Pick a bubble in the list or on the page.") : _h("No text on this page.")}</p>
            <div class="detail-actions detail-bottom" style="justify-content:flex-end;">
                <div class="detail-nav-actions">
                    <button id="prevBtn" class="nav-crosses-page" title="${_h("Previous page")}">\u23EE</button>
                    <button id="nextBtn" class="nav-crosses-page" title="${_h("Next page")}">\u23ED</button>
                </div>
            </div>
        `;
        document.getElementById("prevBtn").addEventListener("click", () => goToAdjacentPage(-1));
        document.getElementById("nextBtn").addEventListener("click", () => goToAdjacentPage(1));
        return;
    }
 
    const bubble = state.bubbles[state.selectedIndex];
    const isFirst = state.selectedIndex === 0;
    const isLast = state.selectedIndex === state.bubbles.length - 1;
    if (state.unsavedId) {
        // the textarea is rebuilt from the saved text below, so whatever was typed before is no longer pending
        const stale = state.bubbles.findIndex((b) => b.bubble_id === state.unsavedId);
        state.unsavedId = null;
        refreshRowMark(stale);
    }
    const isSkipped = !!bubble.skip;
    const isEmpty = !isSkipped && !bubble.translation && !bubble.ai_translation;
    const textFixed = bubble.text_raw && bubble.text_raw !== bubble.text;
    const canSplit = state.hasLines && (bubble.line_count || 0) >= 2;
    const translating = state.translating.has(bubble.bubble_id);   // a request runs: no stale text to edit meanwhile
    // ignore-list text (watermark, scanlation notice): skipped, but its letters are erased - Erase can be switched off
    const ignored = isSkipped && bubble.skip_reason === "ignored";
    const keepsLetters = (!isSkipped || ignored) && !!bubble.no_auto_erase;      // "Erase: off" (the user cleans this spot by hand)
    const own = !!bubble.own_text;          // the user's own text (translator's note): no original, nothing to translate / read
    const skipWhy = { number: _("only digits (page number?)"), symbols: _("only symbols / punctuation"), manual: _("skipped by hand"), empty: _("empty text"),
                      ignored: _("matches the ignored text list"), trimmed: _("in the cut-off part of the page") }[bubble.skip_reason] || bubble.skip_reason || "";
    const skipTip = ignored ? _("Not translated - it matches Settings > OCR: ignored text (watermarks, site names). Its letters are still erased like a watermark; Erase: off keeps the original, Unskip translates it.")
        : bubble.skip_reason === "trimmed" ? _("Not translated - it is in the part of the page cut off with Crop page (More), which is left out of the export.")
        : _("Not translated; the original pixels stay on the page");
    const spellLabel = isSpellcheckEnabled() ? _h("Spellcheck: On") : _h("Spellcheck: Off");
 
    el.bubbleDetail.classList.remove("hidden");
    el.bubbleDetail.innerHTML = `
        <div class="bubble-detail-title">
            <span>${_h("Bubble {n} of {total}", { n: state.selectedIndex + 1, total: state.bubbles.length })}</span>
            <button id="deleteBubbleBtn" class="icon-btn danger" title="${_h("Delete this bubble from the page (use for OCR false positives)")}">${_h("Delete")}</button>
        </div>
 
 
        <div>
            <div class="source-head">
                <label>${_h("Original text")}</label>
                <span style="display:flex; gap:6px;">
                    ${textFixed ? `<button id="undoCleanupBtn" class="copy-btn" title="${_h("Put the raw OCR string back (the automatic cleanup was wrong)")}">${_h("Use raw OCR")}</button>` : ""}
                    <button id="copySourceBtn" class="copy-btn icon-copy" ${own ? "disabled" : ""} aria-label="${_h("Copy the original text")}" title="${_h("Copy the original text to the clipboard - e.g. to translate it yourself in an AI chat when no key works. Shift+click: the whole page (every bubble that is not skipped, numbered).")}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg></button>
                    <button id="googleTranslateBtn" class="copy-btn" ${own ? "disabled" : ""} title="${_h("Open this text in Google Translate in the browser - a second opinion to compare. Needs internet; the text goes to Google. Nothing is saved here.")}">Google &#8599;</button>
                    <button id="editSourceBtn" class="copy-btn" ${own ? "disabled" : ""} title="${_h("Fix an OCR mistake in the source text")}">${_h("Edit")}</button>
                </span>
            </div>
            ${own ? `<div class="source-text text-muted" id="sourceView">${bubble.own_kind === "target"
                    ? _h("No original text - you typed the Polish text yourself (the OCR could not read the lettering). It is not translated and not stored in the memory.")
                    : _h("No original - this is your own text (translator's note). It is not translated and not stored in the memory.")}</div>`
                  : `<div class="source-text" id="sourceView">${escapeHtml(bubble.text || "")}</div>`}
            ${textFixed ? `<div class="source-raw">${_h("Raw OCR: {raw}", { raw: escapeHtml(bubble.text_raw) })}</div>` : ""}
            ${sourceChanged.has(bubble.bubble_id) && !isSkipped && !translating ? `<div class="source-changed-note" role="status">
                <span>${_h("The original text changed after this translation was made - it may not match any more.")}</span>
                <button id="staleRetranslateBtn" class="primary">${_h("Translate again")}</button>
                <button id="staleDismissBtn" title="${_h("It still fits (or it will be fixed by hand) - hide this note")}">${_h("It fits")}</button>
            </div>` : ""}
            <div class="source-edit hidden" id="sourceEdit">
                <textarea id="sourceInput" rows="3" spellcheck="false">${escapeHtml(bubble.text || "")}</textarea>
                <div class="detail-actions">
                    <button id="saveSourceBtn" class="primary">${_h("Save source")}</button>
                    <button id="cancelSourceBtn">${_h("Cancel")}</button>
                </div>
            </div>
        </div>

        <div>
            <label>${_h("Translated text")}${isSkipped ? ` <span class="bubble-tag warn" title="${escHtml(skipTip)}">${_h("skipped - {why}", { why: escapeHtml(skipWhy) })}</span>` : ""}${keepsLetters ? ` <span class="bubble-tag warn" title="${_h("Erase: off - the original letters of this bubble are not erased automatically")}">${_h("original letters kept")}</span>` : ""}</label>
            <textarea id="translationInput" rows="4" lang="pl" spellcheck="${isSpellcheckEnabled()}" ${isSkipped || translating ? "disabled" : ""}
                class="${translating ? "translating" : ""}"
                placeholder="${translating ? _h("Translating... (the text appears here)") : isSkipped ? _h("Skipped - press Unskip below to translate it") : isEmpty ? _h("The AI returned no translation for this bubble (see the backend log) - type one (saved as written from scratch) or press Retranslate") : ""}">${translating ? "" : escapeHtml(bubble.translation || "")}</textarea>
            ${keepsLetters && !ignored ? `<div class="field-label text-muted">${_h("Erase: off - the original letters stay under this text. Remove them with the clean tools (Erase text, Redraw (AI), Fill with background), or press {button} to switch the automatic erase back on.", { button: `<b>${_h("Erase: off")}</b>` })}</div>` : ""}
        </div>
        <div id="memoryUsedPanel" class="memory-used"></div>

        <!-- every button is always there, in the same place (disabled where it does not apply): muscle memory -->
        <div class="detail-tools">
            <button id="resetBtn" ${isSkipped || own ? "disabled" : ""} title="${_h("Revert to the AI's original translation (does not save)")}">${_h("Reset to AI")}</button>
            <button id="undoBtn" ${isSkipped ? "disabled" : ""} title="${_h("Revert to the value shown when this bubble was opened")}">${_h("Undo")}</button>
            <button id="retranslateBubbleBtn" data-needs-keys ${isSkipped || translating || own ? "disabled" : ""} title="${own ? _h("Your own text - there is nothing to translate") : _h("Translate only this bubble again (neighbours are sent as context; memory + glossary apply)")}">${translating ? _h("Translating...") : _h("Retranslate bubble")}</button>
            <button id="reocrBubbleBtn" data-needs-ocr ${own ? "disabled" : ""} title="${_h("Read this bubble again as ONE crop of its whole interior - finds lines the page pass missed. The previous text stays available under 'Use raw OCR'.")}">${_h("Re-OCR bubble")}</button>
            <button id="reocrAreaBtn" data-needs-ocr ${own ? "disabled" : ""} title="${_h("Draw the area by hand - for a bubble whose detected box misses a line (e.g. text below the box). That exact area is read.")}">${_h("Set area & re-OCR")}</button>
            <button id="moveUpBtn" ${isFirst ? "disabled" : ""} title="${_h("Moves this bubble one place up the bubble list = it is read and translated one place earlier (its number goes down by one). Its place on the page does not change.")}">${_h("Move bubble up the list")}</button>
            <button id="moveDownBtn" ${isLast ? "disabled" : ""} title="${_h("Moves this bubble one place down the bubble list = it is read and translated one place later (its number goes up by one). Its place on the page does not change.")}">${_h("Move bubble down the list")}</button>
            <button id="mergePrevBtn" ${isFirst || own ? "disabled" : ""} title="${_h("Join this bubble with the one above it (the OCR cut one speech bubble into pieces)")}">${_h("Merge with ↑")}</button>
            <button id="mergeNextBtn" ${isLast || own ? "disabled" : ""} title="${_h("Join this bubble with the one below it")}">${_h("Merge with ↓")}</button>
            <button id="splitBtn" ${canSplit ? "" : "disabled"} title="${canSplit ? _h("The OCR glued two bubbles (or map labels) together: pick the lines of the new bubble on the page. The translation is divided too - no new translation unless asked") : _h("Only for a bubble with at least two text lines")}">${_h("Split...")}</button>
            ${isSkipped
                ? `<button id="unskipBtn" class="primary" title="${_h("Undo Skip: translate this bubble (its text will be erased from the image)")}">${_h("Unskip")}</button>`
                : `<button id="skipBtn" title="${_h("Do not translate this bubble and put the original pixels back (page numbers, junk)")}">${_h("Skip")}</button>`}
            <button id="spellcheckToggleBtn" ${isSkipped ? "disabled" : ""} class="${isSpellcheckEnabled() ? "primary" : ""}" title="${_h("Toggle Polish spellcheck")}">${spellLabel}</button>
            <button id="autoEraseBtn" ${(isSkipped && !ignored) || own ? "disabled" : ""} title="${isSkipped && !ignored ? _h("A skipped bubble keeps its original pixels anyway") : keepsLetters
                ? _h("Erase this bubble's original letters automatically again")
                : ignored ? _h("Keep this text's ORIGINAL pixels on the page (the automatic erase smeared it) - it stays untranslated")
                : _h("Keep this bubble's ORIGINAL pixels (the automatic erase smeared the drawing) while it stays translated and lettered - then remove the letters by hand with the clean tools, e.g. Erase text")}">${keepsLetters ? _h("Erase: off") : _h("Erase: auto")}</button>
        </div>

        <div class="detail-actions detail-bottom" style="align-items:center;">
            <button id="saveBtn" class="primary" ${isSkipped ? "disabled" : ""} title="${_h("Save this translation (Ctrl/Cmd+Enter also works while typing)")}">${_h("Save")}</button>
            ${state.storeApproved ? `<button id="approveBtn" ${isSkipped ? "disabled" : ""} title="${_h("Store this UNCHANGED translation in the correction memory as an approved example (Settings: memory_store_approved). Moving on never does that.")}">${_h("Approve to memory")}</button>` : ""}
            <span id="saveInlineStatus" style="font-size:12px;"></span>
            <div class="detail-nav-actions" style="margin-left:auto;">
                <button id="prevBtn" class="${isFirst ? "nav-crosses-page" : ""}"
                    title="${isFirst ? _h("Go to the previous page (saves this bubble first)") : _h("Previous bubble — saves this one first if changed (Left arrow)")}">${isFirst ? "\u23EE" : "\u2190"}</button>
                <button id="nextBtn" class="${isLast ? "nav-crosses-page" : ""}"
                    title="${isLast ? _h("Go to the next page (saves this bubble first)") : _h("Next bubble — saves this one first if changed (Right arrow)")}">${isLast ? "\u23ED" : "\u2192"}</button>
            </div>
        </div>
    `;

    document.getElementById("deleteBubbleBtn").addEventListener("click", () => deleteBubble());
    document.getElementById("prevBtn").addEventListener("click", () => navigateBubble(-1));
    document.getElementById("nextBtn").addEventListener("click", () => navigateBubble(1));

    // ---- source text: edit / use raw OCR ----
    const sourceEdit = document.getElementById("sourceEdit");
    document.getElementById("editSourceBtn").addEventListener("click", () => {
        sourceEdit.classList.toggle("hidden");
        document.getElementById("sourceInput").focus();
    });
    document.getElementById("cancelSourceBtn").addEventListener("click", () => sourceEdit.classList.add("hidden"));
    document.getElementById("googleTranslateBtn").addEventListener("click", () => openGoogleTranslate(bubble.text));
    document.getElementById("copySourceBtn").addEventListener("click", (e) => copySourceText(e.shiftKey ? null : bubble));
    document.getElementById("saveSourceBtn").addEventListener("click", () => saveSourceText(document.getElementById("sourceInput").value));
    document.getElementById("undoCleanupBtn")?.addEventListener("click", () => saveSourceText(bubble.text_raw));
    document.getElementById("staleRetranslateBtn")?.addEventListener("click", () => retranslateCurrentBubble(true));
    document.getElementById("staleDismissBtn")?.addEventListener("click", () => {
        sourceChanged.delete(bubble.bubble_id);
        renderBubbleDetail();
    });

    // tools that also work on a skipped bubble (wrong box, glued / cut bubbles)
    document.getElementById("reocrBubbleBtn").addEventListener("click", reocrCurrentBubble);
    document.getElementById("reocrAreaBtn").addEventListener("click", () => setDrawMode("reocr", bubble.bubble_id));
    document.getElementById("moveUpBtn").addEventListener("click", () => moveCurrentBubble(-1));
    document.getElementById("moveDownBtn").addEventListener("click", () => moveCurrentBubble(1));
    document.getElementById("mergePrevBtn").addEventListener("click", () => mergeCurrentBubble(-1));
    document.getElementById("mergeNextBtn").addEventListener("click", () => mergeCurrentBubble(1));
    document.getElementById("splitBtn").addEventListener("click", startSplit);
    if (isSkipped) {
        document.getElementById("unskipBtn").addEventListener("click", () => setSkip(false));
        document.getElementById("memoryUsedPanel").innerHTML = `<div class="field-label text-muted">${ignored
            ? (keepsLetters ? _h("Not translated - the original letters stay on the page (Erase: off).")
                            : _h("Not translated - its letters are erased like a watermark (Erase: off keeps them)."))
            : _h("Not translated - the original pixels stay on the page.")}</div>`;
        // ignore-list text: Erase auto / off works on it (watermark erased or kept)
        if (ignored) document.getElementById("autoEraseBtn").addEventListener("click", () => setAutoErase(!!bubble.no_auto_erase));
        return;
    }

    const textarea = document.getElementById("translationInput");
    const loadedValue = bubble.translation || "";
    // live "unsaved" marker on this bubble's row while the text differs from what is saved
    const updateUnsaved = () => {
        const id = textarea.value.trim() !== loadedValue ? bubble.bubble_id : null;
        if (state.unsavedId === id) return;
        state.unsavedId = id;
        refreshRowMark(state.bubbles.indexOf(bubble));
    };

    autoGrowTextarea(textarea);
    textarea.addEventListener("input", () => { autoGrowTextarea(textarea); updateUnsaved(); });

    document.getElementById("spellcheckToggleBtn").addEventListener("click", (e) => {
    const next = !isSpellcheckEnabled();
    setSpellcheckEnabled(next);
    textarea.spellcheck = next;
    e.target.textContent = next ? _("Spellcheck: On") : _("Spellcheck: Off");
    e.target.classList.toggle("primary", next);
    });
 
    document.getElementById("resetBtn").addEventListener("click", () => {
        textarea.value = bubble.ai_translation || "";
        updateUnsaved();
    });
    document.getElementById("undoBtn").addEventListener("click", () => {
        textarea.value = loadedValue;
        updateUnsaved();
    });
    document.getElementById("retranslateBubbleBtn").addEventListener("click", () => retranslateCurrentBubble());
    document.getElementById("skipBtn").addEventListener("click", () => setSkip(true));
    document.getElementById("autoEraseBtn").addEventListener("click", () => setAutoErase(!!bubble.no_auto_erase));
    document.getElementById("saveBtn").addEventListener("click", () => saveCurrentBubble());
    document.getElementById("approveBtn")?.addEventListener("click", () => approveCurrentBubble());
 
    // Ctrl+Enter (shortcut "save") is handled by onGlobalKeydown - also while typing here
    loadMemoryUsed(bubble.bubble_id);
}

/* ------------- "Used from memory": what the memory gave the AI for this bubble (links open the Memory page) ------------- */

async function loadMemoryUsed(bubbleId) {
    const panel = document.getElementById("memoryUsedPanel");
    if (!panel || !pageId) return;
    let used;
    try {
        used = await api.corrections.usedFor(pageId, bubbleId);
    } catch (e) {
        panel.innerHTML = "";
        return;
    }
    const current = state.selectedIndex !== null ? state.bubbles[state.selectedIndex] : null;
    const target = document.getElementById("memoryUsedPanel");
    if (!target || !current || current.bubble_id !== bubbleId) return;     // the user moved on meanwhile

    const entries = used.entries || [];
    const glossary = used.glossary || [];
    if (!entries.length && !glossary.length) {
        const why = used.stale
            ? _h("the source text changed after the last translation (merge / split / edited text) - Retranslate shows what memory gives now")
            : _h("nothing for this AI draft");
        target.innerHTML = `<div class="field-label">${_h("Used from memory:")} <span class="text-muted">${why}</span></div>`;
        return;
    }
    const laneNote = used.lane === "exact" ? _h("exact line (reused verbatim unless grammar requires otherwise)") : _h("similar lines (examples)");
    const KINDS = { corrected: _("corrected"), approved: _("approved") };
    const rows = entries.map((e) => {
        const sim = e.similarity != null ? `${Math.round(e.similarity * 100)}%` : "";
        const changed = e.exists && e.pl_now && e.pl_now !== e.pl_shown;
        const link = e.exists
            ? `<a href="${memoryEntryUrl(state.projectId, e.correction_id)}" target="_blank" rel="noopener" title="${_h("Open this entry on the Memory page (new tab) - edit or delete it there")}">${_h("open in memory")} &#8599;</a>`
            : `<span class="text-muted" title="${_h("This memory entry was deleted after the translation")}">${_h("deleted")}</span>`;
        return `
            <div class="memory-used-row">
                ${sim ? `<span class="badge" title="${_h("Similarity to this bubble's source")}">${sim}</span>` : ""}
                ${e.kind ? `<span class="badge">${escapeHtml(KINDS[e.kind] || e.kind)}</span>` : ""}
                <span class="memory-used-text">
                    <span class="text-muted">${escapeHtml(e.en || "")}</span><br>
                    &rarr; ${escapeHtml(changed ? e.pl_now : (e.pl_shown || e.pl_now || ""))}
                    ${changed ? `<span class="text-muted" title="${_h("The model was given the old text")}">${_h("(model saw: {text})", { text: escapeHtml(e.pl_shown) })}</span>` : ""}
                </span>
                ${link}
            </div>`;
    }).join("");
    const terms = glossary.length
        ? `<div class="memory-used-row text-muted">${_h("Glossary: {terms}", { terms: glossary.map((g) => `${escapeHtml(g.source_term)} &rarr; ${escapeHtml(g.target_term)}`).join(", ") })}</div>`
        : "";
    target.innerHTML = `
        <details class="memory-used-box">
            <summary class="field-label">${_h("Used from memory:")} ${entries.length} ${entries.length ? `&middot; ${laneNote}` : ""}${glossary.length ? ` &middot; ${escapeHtml(_n(glossary.length, "{n} glossary term", "{n} glossary terms"))}` : ""}</summary>
            ${rows}${terms}
        </details>`;
}

/* ---------------- per-bubble source edit / skip / retranslate ---------------- */

function replaceCurrentBubble(updated) {
    state.bubbles[state.selectedIndex] = updated;
    renderBubbleList();
    renderBubbleDetail();
}

/*
 * The source of a bubble changed (typed by the user, or read again by Re-OCR bubble / Set area & re-OCR): what happens
 * to its translation. Asked in our own dialog (js/dialogs.js) - confirm() had only OK / Cancel, and Cancel looked like
 * "cancel the re-read" although it only meant "keep the old translation". A kept translation gets a note in the
 * panel ("the original text changed after this translation") until it is retranslated, saved or dismissed - for this
 * session only (sourceChanged).
 * Settings > Editor (localStorage SOURCE_CHANGE_KEY): after a typed source edit ask / always translate / always keep.
 * A re-read always shows the dialog: the user did not type the new text, so they see what the OCR read and can undo it.
 */
const SOURCE_CHANGE_KEY = "okt-source-change";
const sourceChanged = new Set();

function sourceChangePref() {
    try {
        const v = localStorage.getItem(SOURCE_CHANGE_KEY);
        return v === "translate" || v === "keep" ? v : "ask";
    } catch {
        return "ask";
    }
}

/**
 * -> "translate" | "keep" | "undo" | null (closed). `reread` = the change came from the OCR (offers "Put the old
 * text back"); `bubble` = the bubble after the change.
 */
async function askAfterSourceChange(bubble, before, { reread = false } = {}) {
    const hasTranslation = !!(bubble.translation || "").trim();
    const pref = sourceChangePref();
    if (!reread && pref !== "ask") return hasTranslation || pref === "translate" ? pref : "keep";
    const diff = wordDiff(before, bubble.text);
    const buttons = [];
    if (reread) buttons.push({ id: "undo", label: _("Put the old text back"), left: true, title: _("Undo the re-read: the previous text, box and text lines come back (the image is rebuilt)") });
    if (!bubble.skip && hasTranslation) {
        // with a translation, keeping it is the default answer (right, focused) - as merging does not translate again
        // by default; most re-reads only add or fix a word the translation already got right
        buttons.push({ id: "translate", label: _("Translate again"), title: _("One request for this bubble; the edited old translation is replaced") });
        buttons.push({ id: "keep", label: _("Keep the translation"), primary: true, title: _("Nothing is sent; the panel reminds that the text changed") });
    } else if (!bubble.skip) {
        buttons.push({ id: "keep", label: _("Leave untranslated"), title: _("Type the translation by hand") });
        buttons.push({ id: "translate", label: _("Translate now"), primary: true, title: _("One request for this bubble") });
    } else {
        buttons.push({ id: "keep", label: _("OK"), primary: true });
    }
    const { choice, remember } = await choose({
        title: reread ? _("The OCR read a different text") : _("The original text changed"),
        html: `<div class="text-change">
                <span>${_h("Before")}</span><div>${diff.before || `<i class="text-muted">${_h("(empty)")}</i>`}</div>
                <span>${_h("Now")}</span><div>${diff.after}</div>
                ${hasTranslation ? `<span>${_h("Translation")}</span><div>${escapeHtml(bubble.translation)}</div>` : ""}
            </div>
            <p class="text-muted">${bubble.skip ? _h("The bubble is skipped, so nothing is translated.")
                : hasTranslation ? _h("The translation was made for the text before. Keep it and fix it by hand, or translate again.")
                : _h("The bubble has no translation yet.")}</p>`,
        buttons,
        remember: !reread && !bubble.skip ? _("Do this every time the original text is edited (change it in Settings > Editor)") : "",
    });
    if (remember && (choice === "translate" || choice === "keep")) {
        try { localStorage.setItem(SOURCE_CHANGE_KEY, choice); } catch { /* private mode: asks again next time */ }
    }
    return choice;
}

/** Act on the answer for the bubble that is open now (its id: `id`). */
async function afterSourceChange(id, choice) {
    const bubble = state.bubbles[state.selectedIndex];
    if (!bubble || bubble.bubble_id !== id || bubble.skip) return;
    if (choice === "translate") {
        await retranslateCurrentBubble(true);
    } else if ((bubble.translation || "").trim()) {          // kept (or closed): remind in the panel
        sourceChanged.add(id);
        renderBubbleDetail();
    }
}

/**
 * The original text was emptied: the bubble can become the user's own text - a translator's note or the Polish text
 * of that lettering (asked 15.12.2026: a note over an OCR bubble meant Delete + Add bubble + paste). -> "note" /
 * "target", or null. Same names as Add bubble's typed choice (askTypedBubble).
 */
async function askOwnTextKind() {
    const { choice } = await choose({
        title: _("No original text"),
        html: `<p>${_h("Without the original text there is nothing to translate. The bubble can stay as your own text instead: drawn as you type it in Translated text, not translated and not stored in the memory. Its original letters are still erased.")}</p>
               <dl class="typed-kinds">
                   <dt>${_h("Translator's note")}</dt><dd>${_h("your own addition that the original does not have.")}</dd>
                   <dt>${_h("Polish text")}</dt><dd>${_h("you write the Polish text of this lettering yourself.")}</dd>
               </dl>
               <p class="text-muted" style="font-size:12px;">${_h("To remove the bubble use Delete; to leave the original on the page, Skip.")}</p>`,
        buttons: [
            { id: "cancel", label: _("Cancel"), left: true },
            { id: "target", label: _("Polish text") },
            { id: "note", label: _("Translator's note"), primary: true },
        ],
    });
    return choice === "note" || choice === "target" ? choice : null;
}

async function saveSourceText(newText) {
    const bubble = state.bubbles[state.selectedIndex];
    const text = (newText || "").trim();
    if (!text) {
        const kind = await askOwnTextKind();
        if (!kind) return;
        try {
            const result = await api.pages.patchBubble(pageId, bubble.bubble_id, { own_text: true, own_kind: kind });
            replaceCurrentBubble(result.bubble);
            if (result.reinpainted) refreshPageImage();
            showToast(_("Now your own text - type it in Translated text and press Save"), 5000);
            document.getElementById("translationInput")?.focus();
        } catch (e) {
            notify(_("Couldn't save source text: {error}", { error: e.message }));
        }
        return;
    }
    if (text === bubble.text) { renderBubbleDetail(); return; }
    const before = bubble.text;
    try {
        const result = await api.pages.patchBubble(pageId, bubble.bubble_id, { text });
        replaceCurrentBubble(result.bubble);
        if (result.reinpainted) refreshPageImage();
        showToast(_("Source text saved"));
        if (!result.bubble.skip) await afterSourceChange(result.bubble.bubble_id, await askAfterSourceChange(result.bubble, before));
    } catch (e) {
        notify(_("Couldn't save source text: {error}", { error: e.message }));
    }
}

/**
 * After Re-OCR bubble / Set area & re-OCR: same text = a short message; a different text = the dialog with before /
 * after, where "Put the old text back" undoes the re-read on the server (text, box and lines - restoring only the
 * text would leave the lines of a wrongly drawn area, and the cleaning follows the lines).
 */
async function afterReread(result, id, what) {
    const area = what === "area";
    if (!result.text_changed) {
        showToast(area ? _("Area read again - the OCR read the same text, nothing changed (translation kept)")
                       : _("Bubble read again - the OCR read the same text, nothing changed (translation kept)"), 5000);
        return;
    }
    // replaces "Reading the selected area..."
    showToast(area ? _("Area read again - the text changed") : _("Bubble read again - the text changed"), 2500);
    const choice = await askAfterSourceChange(result.bubble, result.previous_text ?? "", { reread: true });
    if (choice === "undo") {
        try {
            await api.pages.undoReocrBubble(pageId, id);
            await reloadBubbles(id);
            sourceChanged.delete(id);
            showToast(_("The old text is back"));
        } catch (e) {
            showToast(_("Couldn't undo: {error}", { error: e.message }), 6000);
        }
        return;
    }
    await afterSourceChange(id, choice);
}

async function setSkip(skip) {
    const bubble = state.bubbles[state.selectedIndex];
    if (skip && (bubble.translation || "").trim() && !(await askOk(_("Skip this bubble? Its translation stays in the file but it will not be translated, and the original pixels come back on the page."), { ok: _("Skip") }))) return;
    try {
        const result = await api.pages.patchBubble(pageId, bubble.bubble_id, { skip });
        replaceCurrentBubble(result.bubble);
        if (result.reinpainted) refreshPageImage();
        else if (result.needs_reocr) showToast(_("Saved, but this older page can't rebuild the image - run Re-OCR to update it."), 6000);
        if (!skip && !(result.bubble.translation || "").trim()) await retranslateCurrentBubble(true);
        else showToast(skip ? _("Bubble skipped") : _("Bubble will be translated"));
    } catch (e) {
        notify(_("Couldn't change skip: {error}", { error: e.message }));
    }
}

/**
 * "Erase: auto / off" of the selected bubble. Off = its original pixels come back while it stays translated and
 * lettered (the automatic erase smeared the drawing; the user cleans the spot with the clean tools). A CHANGED
 * translation is saved first (the panel is rebuilt from the saved bubble); an unchanged one is not - saving it would
 * also stamp it as reviewed, which this click is not.
 */
async function setAutoErase(on) {
    const bubble = state.bubbles[state.selectedIndex];
    const typing = document.getElementById("translationInput");
    const changed = typing && !typing.disabled && typing.value.trim() !== (bubble.translation || "");
    if (changed && !(await saveCurrentBubble())) return;
    try {
        const result = await api.pages.patchBubble(pageId, bubble.bubble_id, { auto_erase: on });
        replaceCurrentBubble(result.bubble);
        if (result.reinpainted) {
            refreshPageImage();
            showToast(on ? _("The letters of this bubble are erased automatically again")
                         : _("Original letters back - remove them with the clean tools (e.g. Erase text)"), on ? 2500 : 5000);
        } else if (result.needs_reocr) {
            showToast(_("Saved, but this older page can't rebuild the image - run Re-OCR to update it."), 6000);
        }
    } catch (e) {
        notify(_("Couldn't change the erase setting: {error}", { error: e.message }));
    }
}

/**
 * Google Translate in the browser with the bubble's source text filled in - a second opinion the user asked for.
 * Only a link: no key, nothing comes back into the app (embedding the site is blocked by Google, the free web
 * endpoint is not an API). Languages = Settings source_lang / target_lang.
 * In a browser this is a new tab; in the app's own window (backend/app_window.py) every link to another site -
 * this one, target="_blank", window.open - is sent to the system browser.
 */
/**
 * The copy icon next to "Original text": a fallback when no key translates (asked by the user 29.11.2026) - paste
 * into any AI chat, type the answer back. bubble null (Shift+click) = every bubble of the page that is translated
 * (not skipped, not the user's own text), numbered like the list, so the answers can be matched back.
 */
async function copySourceText(bubble) {
    let text;
    if (bubble) {
        text = bubble.text || "";
    } else {
        text = state.bubbles.map((b, i) => (b.skip || b.own_text || !(b.text || "").trim() ? null : `${i + 1}. ${b.text.trim()}`))
            .filter(Boolean).join("\n");
    }
    if (!text.trim()) { showToast(_("Nothing to copy"), 1800); return; }
    if (await copyToClipboard(text)) {
        showToast(bubble ? _("Original text copied") : _n(text.split("\n").length, "{n} bubble of this page copied", "{n} bubbles of this page copied"), 1800);
    } else {
        showToast(_("The clipboard is blocked - select the text and press Ctrl+C"), 4000);
    }
}

/** navigator.clipboard, or the old hidden-textarea copy when the browser / app window refuses it. -> copied? */
async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch { /* not allowed here - try the old way */ }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    Object.assign(area.style, { position: "fixed", left: "-9999px", top: "0" });
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
}

function openGoogleTranslate(text) {
    const { source, target } = state.langs || { source: "en", target: "pl" };
    const url = `https://translate.google.com/?sl=${encodeURIComponent(source)}&tl=${encodeURIComponent(target)}`
        + `&text=${encodeURIComponent(text || "")}&op=translate`;
    window.open(url, "_blank", "noopener");
}

/** After a server-side bubble edit: fetch the bubbles again (ids / order / flags changed) and select `selectId`. */
async function reloadBubbles(selectId) {
    const fresh = await api.pages.get(pageId);
    state.bubbles = fresh.bubbles;
    state.hasLines = !!fresh.has_lines;
    state.layoutCheckedAt = fresh.layout_checked_at || null;     // a Re-OCR writes a new page JSON without it
    const idx = state.bubbles.findIndex((b) => b.bubble_id === selectId);
    state.selectedIndex = idx === -1 ? null : idx;
    renderBubbleList();
    renderBubbleDetail();
    applyZoom();
    loadPageImage();
    renderMergeBar();
    invalidateOcrDebug();                             // a Re-OCR / bubble edit changed the readings
    if (isLettering()) await enterCurrentMode();      // text areas follow the new bubbles
}

async function reocrCurrentBubble() {
    const bubble = state.bubbles[state.selectedIndex];
    const btn = document.getElementById("reocrBubbleBtn");
    if (btn) { btn.disabled = true; btn.textContent = _("Reading..."); }
    try {
        const result = await api.pages.reocrBubble(pageId, bubble.bubble_id);
        await reloadBubbles(bubble.bubble_id);
        await afterReread(result, bubble.bubble_id, "bubble");
    } catch (e) {
        notify(_("Re-OCR bubble failed: {error}", { error: e.message }));
        renderBubbleDetail();
    }
}

/** "Merge with ↑ / ↓": the list neighbour, through the same preview dialog as Shift+click picks (editor-merge.js). */
async function mergeCurrentBubble(direction) {
    const other = state.bubbles[state.selectedIndex + direction];
    if (other) await openMergeDialog([other.bubble_id]);
}

async function moveCurrentBubble(direction) {
    const index = state.selectedIndex;
    const target = index + direction;
    if (target < 0 || target >= state.bubbles.length) return;
    const order = state.bubbles.map((b) => b.bubble_id);
    [order[index], order[target]] = [order[target], order[index]];
    try {
        await api.pages.reorderBubbles(pageId, { order });
        await reloadBubbles(state.bubbles[index].bubble_id);
    } catch (e) {
        notify(_("Reorder failed: {error}", { error: e.message }));
    }
}

const ORDER_NAMES = { ttb: _("top to bottom"), rtl: _("right to left"), ltr: _("left to right") };

/**
 * The order select: a mode sorts this page at once (Undo in the message puts the previous order back); the last two
 * entries apply the page's current mode to every processed page of the chapter / project (after a confirmation).
 */
async function applyAutoOrder() {
    const select = document.getElementById("orderSelect");
    const choice = select.value;
    const keep = state.selectedIndex === null ? null : state.bubbles[state.selectedIndex].bubble_id;
    if (choice === "chapter" || choice === "project") {
        select.value = state.bubbleOrder;
        const order = ORDER_NAMES[state.bubbleOrder];
        const question = choice === "chapter"
            ? _("Sort every processed page of this chapter: {order}?", { order })
            : _("Sort every processed page of the WHOLE project: {order}?", { order });
        if (!(await askOk(`${question}\n\n${_("Bubbles moved up / down the list by hand on those pages are put in the new order too. Translations are not changed.")}`, { ok: _("Sort") }))) return;
        try {
            const { pages } = await api.pages.reorderBubbles(pageId, { auto: state.bubbleOrder, scope: choice });
            await reloadBubbles(keep);
            showToast(_n(pages, "Sorted {n} page: {order}", "Sorted {n} pages: {order}", { order }), 3000);
        } catch (e) {
            notify(_("Sort failed: {error}", { error: e.message }));
        }
        return;
    }
    const previous = state.bubbles.map((b) => b.bubble_id);
    const previousMode = state.bubbleOrder;
    try {
        await api.pages.reorderBubbles(pageId, { auto: choice });
        state.bubbleOrder = choice;
        await reloadBubbles(keep);
        const changed = state.bubbles.some((b, i) => b.bubble_id !== previous[i]);
        showToast(changed ? _("Sorted: {order} - check the numbers on the page", { order: ORDER_NAMES[choice] })
                          : _("Already sorted: {order}", { order: ORDER_NAMES[choice] }), 2500,
            changed ? { label: _("Undo"), run: async () => {
                await api.pages.reorderBubbles(pageId, { order: previous });
                state.bubbleOrder = previousMode;
                select.value = previousMode;
                await reloadBubbles(keep);
            } } : null);
    } catch (e) {
        select.value = previousMode;
        notify(_("Sort failed: {error}", { error: e.message }));
    }
}

/* ------------------------------ add a bubble by drawing ------------------------------ */

/**
 * mode: false | "add" (new bubble from the drawn area) | "reocr" (read the drawn area as the selected bubble's text)
 *       | "clean" (repaint a leftover trace - stored with the page, see cleanArea).
 */
function setDrawMode(mode, targetId = null) {
    if (mode) stopTrim();               // one way of clicking on the page at a time
    if (mode !== "clean") cancelPolygon(true);
    state.drawMode = mode;
    state.drawTarget = mode === "reocr" ? targetId : null;
    el.imageCanvas.classList.toggle("draw-mode", !!mode);
    document.getElementById("addBubbleBtn").classList.toggle("primary", mode === "add");
    document.getElementById("cleanAreaBtn").classList.toggle("primary", mode === "clean");
    const hints = {
        reocr: _("Drag a rectangle around ALL the text of this bubble (Esc cancels)"),
        clean: cleanShape() === "polygon"
            ? _("{tool}: click the corners of the area one by one - double-click, Enter or a click on the first corner closes it (Backspace: one corner back, Esc cancels)", { tool: currentCleanTool().label })
            : currentCleanTool().hint,
        add: _("Drag a rectangle over the text - or over an empty spot for your own text (Esc cancels)"),
    };
    renderPolygonHint();                // the polygon's keys stay on the page while it is drawn (the message goes)
    if (mode && !(mode === "clean" && cleanShape() === "polygon")) showToast(hints[mode] || _("Drag a rectangle over the text (Esc cancels)"), 3500, null, { hint: true });
}

/* ------------------------------ clean tools (one button + a list, like a GIMP tool group) ------------------------------ */

/**
 * The tools behind the "Clean area" button. The button runs the last chosen one (localStorage okt-clean-tool), the
 * arrow next to it lists them. "redraw" and "text_ai" (ai: true) exist only once the optional AI model is installed (Settings > Add-ons) - it
 * is never used automatically, only on the rectangle drawn with it. Backend: utils.inpainting._add_cleanups.
 */
const CLEAN_TOOLS = {
    text: { label: _("Erase text"), short: _("Erase text"),
            desc: _("Finds the letters inside the area and erases only them - the drawing and screentone between them stay. Each hole is filled the best way found: plain colour, the screentone continued, a black area's edge carried on, a drawing redrawn by the AI model (when installed). The message says what was used."),
            hint: _("Drag over the text - only its letters are erased (Esc cancels)") },
    text_ai: { label: _("Erase text (AI)"), short: _("Erase text (AI)"), ai: true,
               desc: _("The same letters, but the AI model redraws under all of them - when Erase text left a visible pattern (lines of a drawing broken, a gradient). A few seconds; a fine screentone becomes a smoother grey."),
               hint: _("Drag over the text - its letters are erased and the AI redraws under them (Esc cancels)") },
    clean: { label: _("Clean area"), short: _("Clean"),
             desc: _("Removes the marks inside the area (letter remains, ghosts, specks). Lines and drawing that cross its edge stay."),
             hint: _("Drag over the leftover marks - box borders and drawing crossing its edge are kept (Esc cancels)") },
    fill: { label: _("Fill with background"), short: _("Fill"),
            desc: _("Paints the whole area with the most common colour around it."),
            hint: _("Drag over what to paint over with the background colour (Esc cancels)") },
    redraw: { label: _("Redraw (AI)"), short: _("AI redraw"), ai: true,
              desc: _("The AI model redraws everything under the area - for marks the OCR cannot read over artwork or gradients. A few seconds."),
              hint: _("Drag over the marks on the drawing - the AI redraws what is under the whole area (Esc cancels)") },
};
// how an "Erase text" area was filled (POST /pages/{id}/cleanups -> "filled"), for the message
const FILLED_WITH = { colour: _("background colour"), tone: _("screentone continued"), ai: _("AI model"), telea: _("filled from around") };
const CLEAN_TOOL_KEY = "okt-clean-tool";
// "rect" | "ellipse" | "polygon": the area of every clean tool (ellipse: oval / spiky bubbles; polygon: clicked corner
// by corner - slanted watermark bands)
const CLEAN_SHAPE_KEY = "okt-clean-shape";
const SHAPE_ICONS = { rect: "▭", ellipse: "◯", polygon: "⬠" };
let lamaInstalled = false;

function cleanShape() {
    try {
        const shape = localStorage.getItem(CLEAN_SHAPE_KEY);
        return shape === "ellipse" || shape === "polygon" ? shape : "rect";
    } catch { return "rect"; }
}

function currentCleanTool() {
    let id = "clean";
    try { id = localStorage.getItem(CLEAN_TOOL_KEY) || "clean"; } catch { /* private mode */ }
    if (!CLEAN_TOOLS[id]) id = "clean";
    if (CLEAN_TOOLS[id].ai && !lamaInstalled) id = id === "text_ai" ? "text" : "clean";   // the model was removed
    return { id, ...CLEAN_TOOLS[id] };
}

function renderCleanTool() {
    const tool = currentCleanTool();
    const btn = document.getElementById("cleanAreaBtn");
    const shape = cleanShape();
    const icon = SHAPE_ICONS[shape];      // the shape always shows (it used to only for the ellipse)
    // every tool's label stacked in one cell: the button keeps the width of the longest one, so picking another tool
    // does not move the buttons after it / wrap the toolbar at another place (css .label-stack)
    btn.innerHTML = `<span class="label-stack">${Object.entries(CLEAN_TOOLS).map(([id, t]) =>
        `<span${id === tool.id ? ` class="on"` : ` aria-hidden="true"`}>${escapeHtml(`${t.label} ${icon}`)}</span>`).join("")}</span>`;
    const shapeTip = { rect: _("Shape: rectangle."), ellipse: _("Shape: ellipse - only the oval inside the dragged box."),
                       polygon: _("Shape: polygon - click its corners one by one.") }[shape];
    btn.title = `${tool.desc} ${shapeTip} `
        + _("Kept by Rebuild image and Re-OCR. The arrow next to it: other clean tools and the shape. (Esc cancels)");
}

async function loadLamaState() {
    try {
        lamaInstalled = !!(await api.system.lama()).installed;
    } catch {
        lamaInstalled = false;
    }
    renderCleanTool();
}

function openCleanToolMenu(anchor) {
    document.getElementById("cleanToolMenu")?.remove();
    const menu = document.createElement("div");
    menu.id = "cleanToolMenu";
    menu.className = "cleanup-menu clean-tool-menu";
    menu.setAttribute("role", "menu");
    const current = currentCleanTool().id;
    const ids = Object.keys(CLEAN_TOOLS).filter((id) => !CLEAN_TOOLS[id].ai || lamaInstalled);
    // the shape first: it applies to every tool below (it was at the bottom, easy to miss)
    menu.innerHTML = `<div class="clean-shape-row"><span>${_h("Shape")}</span>
            <div class="segmented" role="radiogroup" aria-label="${_h("Shape of the area")}">
                <button type="button" data-shape="rect" class="${cleanShape() === "rect" ? "selected" : ""}" title="${_h("The whole dragged rectangle")}">▭ ${_h("Rectangle")}</button>
                <button type="button" data-shape="ellipse" class="${cleanShape() === "ellipse" ? "selected" : ""}" title="${_h("Only the oval inside the dragged rectangle - for oval or spiky bubbles, where the corners of a rectangle would paint over the outline")}">◯ ${_h("Ellipse")}</button>
                <button type="button" data-shape="polygon" class="${cleanShape() === "polygon" ? "selected" : ""}" title="${_h("Click the corners of the area one by one - for a slanted watermark band, where a rectangle around it would take as much of the drawing. Double-click, Enter or a click on the first corner closes it.")}">${SHAPE_ICONS.polygon} ${_h("Polygon")}</button>
            </div></div>`
        + `<div class="cleanup-menu-head">${_h("Clean tools - the button keeps the one picked here")}</div>`
        + ids.map((id) => `<button type="button" role="menuitem" data-tool="${id}"><span class="tool-check">${id === current ? "✓" : ""}</span>`
            + `<span>${escapeHtml(CLEAN_TOOLS[id].label)}</span><span class="tool-desc">${escapeHtml(CLEAN_TOOLS[id].desc)}</span></button>`).join("")
        + (lamaInstalled ? "" : `<div class="cleanup-menu-head" style="padding-top:6px;">${_h("Erase text (AI) and Redraw (AI) for text over drawings: install the optional model in {link}.", { link: `<a href="settings.html#addons" target="_blank" rel="noopener">${_h("Settings > Add-ons")}</a>` })}</div>`);
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    Object.assign(menu.style, { left: `${Math.max(4, r.right - menu.offsetWidth)}px`, top: `${r.bottom + 4}px` });
    const close = () => { menu.remove(); document.removeEventListener("mousedown", outside, true); };
    const outside = (e) => { if (!menu.contains(e.target) && e.target !== anchor) close(); };
    menu.querySelectorAll("button[data-tool]").forEach((b) => b.addEventListener("click", () => {
        try { localStorage.setItem(CLEAN_TOOL_KEY, b.dataset.tool); } catch { /* private mode */ }
        close();
        renderCleanTool();
        setDrawMode("clean");                       // picking a tool = start drawing with it
    }));
    menu.querySelectorAll("button[data-shape]").forEach((b) => b.addEventListener("click", () => {
        try { localStorage.setItem(CLEAN_SHAPE_KEY, b.dataset.shape); } catch { /* private mode */ }
        close();
        renderCleanTool();
        setDrawMode("clean");
    }));
    document.addEventListener("mousedown", outside, true);
}

/* ------------------------------ manual cleanup of leftover traces ------------------------------ */

/**
 * Always there (disabled with nothing to undo) and always as wide as its longest label: it used to appear with the
 * first cleaned area and grow with "(2) ▾", so the toolbar wrapped at another button on every page - Original jumped
 * between the 1st and the 2nd row (user 29.11.2026). The labels are stacked in one grid cell (css .label-stack).
 */
function renderCleanupButton() {
    const btn = document.getElementById("undoCleanBtn");
    const n = (state.cleanups || []).length;
    if (!btn.dataset.runLocked) btn.disabled = !n;
    const longest = _("Undo clean ({n}) ▾", { n: 88 });
    const shown = n > 1 ? _("Undo clean ({n}) ▾", { n }) : _("Undo clean");
    btn.innerHTML = `<span class="label-stack"><span class="on">${escapeHtml(shown)}</span><span aria-hidden="true">${escapeHtml(longest)}</span></span>`;
}

/** Outline a cleaned area on the page (pointing at it in the Undo clean list / at the button with one area); null = none.
 *  points: the corners of a "polygon" area (image pixels) - drawn as that shape over its box. */
function markCleanup(box, shape, points = null) {
    el.imageCanvas.querySelectorAll(".cleanup-mark").forEach((m) => m.remove());
    if (!box) return;
    const s = state.baseScale * state.zoomFactor;
    const m = document.createElement("div");
    const x0 = Math.min(box[0], box[2]), y0 = Math.min(box[1], box[3]);
    const w = Math.abs(box[2] - box[0]), h = Math.abs(box[3] - box[1]);
    const poly = shape === "polygon" && Array.isArray(points) && points.length >= 3;
    m.className = `cleanup-mark${shape === "ellipse" ? " ellipse" : ""}${poly ? " polygon" : ""}`;
    Object.assign(m.style, { left: `${x0 * s}px`, top: `${y0 * s}px`, width: `${w * s}px`, height: `${h * s}px` });
    if (poly) {
        m.innerHTML = `<svg viewBox="0 0 ${w * s} ${h * s}" width="${w * s}" height="${h * s}" aria-hidden="true">`
            + `<polygon points="${points.map(([x, y]) => `${(x - x0) * s},${(y - y0) * s}`).join(" ")}"/></svg>`;
    }
    el.imageCanvas.appendChild(m);
}

async function cleanArea(box, points = null) {
    const tool = currentCleanTool();
    showToast(tool.id === "redraw" ? _("Redrawing the area (AI, a few seconds)...")
        : tool.id === "text_ai" ? _("Erasing the letters (AI, a few seconds)...")
        : tool.id === "text" ? (lamaInstalled ? _("Erasing the letters (over a drawing the AI needs a few seconds)...") : _("Erasing the letters..."))
        : _("Cleaning the area..."), 60000);
    try {
        const result = await api.pages.addCleanup(pageId, box, tool.id, points ? "polygon" : cleanShape() === "ellipse" ? "ellipse" : "rect", points);
        state.cleanups = result.cleanups;
        renderCleanupButton();
        if (result.unchanged) {                 // nothing in the area changed: not added to Undo clean
            showToast(tool.id === "text" || tool.id === "text_ai"
                ? _("{tool}: nothing changed - the letters in this area are erased already. Nothing was added to Undo clean.", { tool: tool.label })
                : _("{tool}: nothing changed in this area. Nothing was added to Undo clean.", { tool: tool.label }), 5000);
            return;
        }
        refreshPageImage();
        // Erase text says what filled the holes ("I don't know what it erased with")
        const used = (result.filled || []).map((m) => FILLED_WITH[m] || m);
        showToast(used.length ? _("{tool}: done ({how}) - Undo clean takes it back", { tool: tool.label, how: used.join(" + ") })
                              : _("{tool}: done - Undo clean takes it back", { tool: tool.label }), used.length ? 5000 : undefined);
    } catch (err) {
        if (err.status === 422 && /No text was found/i.test(err.detail || "")) {     // Erase text over no letters
            showToast(_("{tool}: no text found in this area - nothing was changed or added to Undo clean. Draw it over the letters, or use Clean area / Redraw (AI) for marks the OCR cannot read.", { tool: tool.label }), 7000);
            return;
        }
        showToast(_("{tool} failed: {error}", { tool: tool.label, error: err.message }), 6000);
        if (tool.ai) loadLamaState();                   // the model may have been removed meanwhile
    }
}

/** index: that cleaned area (0 = oldest); null = the last one; all = every one. */
async function undoCleanup(all, index = null) {
    if (all && !(await askOk(_n(state.cleanups.length, "Remove the {n} cleaned area of this page?", "Remove all {n} cleaned areas of this page?"), { ok: _("Remove all"), danger: true }))) return;
    try {
        const result = await api.pages.removeCleanups(pageId, all, all ? null : index);
        state.cleanups = result.cleanups;
        renderCleanupButton();
        refreshPageImage();
        showToast(all ? _("Cleaned areas removed") : index === null ? _("Last cleaned area removed") : _("Cleaned area {n} removed", { n: index + 1 }));
    } catch (err) {
        showToast(_("Undo clean failed: {error}", { error: err.message }), 6000);
    }
}

/**
 * "Undo clean": one cleaned area = undo it at once; several = a list (newest first) - pointing at an entry outlines
 * that area on the page, a click removes just that one; "All" removes every one. (Before: only the last one.)
 */
function openCleanupMenu(anchor) {
    const n = (state.cleanups || []).length;
    if (!n) return;
    if (n === 1) { markCleanup(null); undoCleanup(false); return; }
    document.getElementById("cleanupMenu")?.remove();
    const menu = document.createElement("div");
    menu.id = "cleanupMenu";
    menu.className = "cleanup-menu";
    const size = (b) => `${Math.round(Math.abs(b[2] - b[0]))} x ${Math.round(Math.abs(b[3] - b[1]))} px`;
    menu.innerHTML = `<div class="cleanup-menu-head">${_h("Cleaned areas - point at one to see it, click to undo it")}</div>`
        + state.cleanups.map((c, i) => ({ c, i })).reverse().map(({ c, i }) =>
            `<button type="button" data-i="${i}">#${i + 1}${i === n - 1 ? ` ${_h("(last)")}` : ""} <span class="text-muted">${escapeHtml(CLEAN_TOOLS[c.mode]?.short || _("Clean"))}${SHAPE_ICONS[c.shape] && c.shape !== "rect" ? ` ${SHAPE_ICONS[c.shape]}` : ""} · ${size(c.box)}</span></button>`).join("")
        + `<button type="button" data-all="1" class="danger">${escapeHtml(_n(n, "Undo all {n}", "Undo all {n}"))}</button>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    Object.assign(menu.style, { left: `${r.left}px`, top: `${r.bottom + 4}px` });
    const mark = markCleanup;
    // an area outside the view: the view glides to it while it is pointed at, and back to where it was when the pointer
    // leaves the list without a pick - the outline alone was drawn off screen (user 04.12.2026)
    const vp = el.imageViewport;
    const home = { left: vp.scrollLeft, top: vp.scrollTop };
    let moved = false;
    const goHome = () => { if (moved) { moved = false; glideTo(() => home); } };
    const close = (picked = false) => {
        menu.remove();
        mark(null);
        document.removeEventListener("mousedown", outside, true);
        if (!picked) goHome();
    };
    const outside = (e) => { if (!menu.contains(e.target)) close(); };
    menu.querySelectorAll("button[data-i]").forEach((b) => {
        const { box, shape, points } = state.cleanups[parseInt(b.dataset.i, 10)];
        b.addEventListener("mouseenter", () => {
            mark(box, shape, points);
            if (!areaInView(box)) { moved = true; glideTo(() => areaTarget(box)); }
        });
        b.addEventListener("mouseleave", () => mark(null));
        b.addEventListener("click", () => { close(true); undoCleanup(false, parseInt(b.dataset.i, 10)); });
    });
    menu.addEventListener("mouseleave", goHome);
    menu.querySelector("button[data-all]").addEventListener("click", () => { close(true); undoCleanup(true); });
    document.addEventListener("mousedown", outside, true);
}

/** An area of the image (image pixels [x1, y1, x2, y2]) in the view's scroll coordinates. */
function areaRect(box) {
    const s = state.baseScale * state.zoomFactor;
    const off = canvasOffset();
    const x1 = Math.min(box[0], box[2]) * s + off.x, x2 = Math.max(box[0], box[2]) * s + off.x;
    const y1 = Math.min(box[1], box[3]) * s + off.y, y2 = Math.max(box[1], box[3]) * s + off.y;
    return { x1, y1, x2, y2 };
}

/** The whole area is visible in the view (with a small margin). */
function areaInView(box) {
    const vp = el.imageViewport;
    const a = areaRect(box);
    return a.x1 >= vp.scrollLeft + 8 && a.x2 <= vp.scrollLeft + vp.clientWidth - 8
        && a.y1 >= vp.scrollTop + 8 && a.y2 <= vp.scrollTop + vp.clientHeight - 8;
}

/** Scroll position that puts the area in the middle of the view. */
function areaTarget(box) {
    const vp = el.imageViewport;
    const a = areaRect(box);
    return withinPage({ left: (a.x1 + a.x2) / 2 - vp.clientWidth / 2, top: (a.y1 + a.y2) / 2 - vp.clientHeight / 2 });
}

function onDrawStart(event) {
    if (isSplitting() && !state.drawMode) { splitDragStart(event); return; }    // a box around several lines
    if (!state.drawMode || event.button !== 0) return;
    const mode = state.drawMode;
    if (mode === "clean" && cleanShape() === "polygon") { polygonClick(event); return; }   // corners, not a drag
    const targetId = state.drawTarget;
    event.preventDefault();
    const canvasRect = el.imageCanvas.getBoundingClientRect();
    const startX = event.clientX - canvasRect.left;
    const startY = event.clientY - canvasRect.top;
    const rectEl = document.createElement("div");
    rectEl.className = `draw-rect${mode === "clean" && cleanShape() === "ellipse" ? " ellipse" : ""}`;
    el.imageCanvas.appendChild(rectEl);

    const geometry = (e) => {
        const x = Math.max(0, Math.min(e.clientX - canvasRect.left, canvasRect.width));
        const y = Math.max(0, Math.min(e.clientY - canvasRect.top, canvasRect.height));
        return { left: Math.min(startX, x), top: Math.min(startY, y), width: Math.abs(x - startX), height: Math.abs(y - startY) };
    };
    const onMove = (e) => {
        const g = geometry(e);
        Object.assign(rectEl.style, { left: `${g.left}px`, top: `${g.top}px`, width: `${g.width}px`, height: `${g.height}px` });
    };
    const stop = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("keydown", onKey, true);
    };
    // Esc with the mouse button still held = nothing happens on release (it used to clean / read the area anyway)
    const onKey = (e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        stop();
        rectEl.remove();
        setDrawMode(false);
        showToast(_("Cancelled"), 1500);
    };
    const onUp = async (e) => {
        stop();
        const g = geometry(e);
        rectEl.remove();
        setDrawMode(false);
        if (g.width < 8 || g.height < 8) return;               // a click, not a drag
        const scale = state.baseScale * state.zoomFactor;       // canvas pixels -> image pixels
        const box = [g.left / scale, g.top / scale, (g.left + g.width) / scale, (g.top + g.height) / scale].map((v) => Math.round(v));
        if (mode === "clean") {
            await cleanArea(box);
            return;
        }
        showToast(_("Reading the selected area..."), 20000);
        try {
            const saved = await saveCurrentBubble();
            if (!saved) return;
            if (mode === "reocr") {
                const result = await api.pages.reocrBubble(pageId, targetId, box);
                await reloadBubbles(targetId);
                await afterReread(result, targetId, "area");
                return;
            }
            let result;
            try {
                result = await api.pages.addBubble(pageId, box);
            } catch (err) {
                // the OCR sees nothing here (drawn sound effect, hand lettering, an empty spot for a note):
                // the user types the text and says what it is
                if (!/No text was found/i.test(err.detail || "")) throw err;
                const typed = await askTypedBubble();
                if (!typed) { showToast(_("No bubble added"), 1800); return; }
                if (typed.kind === "note" || typed.kind === "target") {
                    result = await api.pages.addBubble(pageId, box, { ownText: typed.text, ownKind: typed.kind });
                    await reloadBubbles(result.bubble.bubble_id);
                    showToast(typed.kind === "note"
                        ? _("Translator's note added - it is not translated; place and style it in Lettering")
                        : _("Polish text added as typed - erase the original lettering with the clean tools, then check it in Lettering"), 5500);
                    return;
                }
                result = await api.pages.addBubble(pageId, box, { text: typed.text, translate: typed.kind === "translate" });
                await reloadBubbles(result.bubble.bubble_id);
                if (typed.kind === "none") {
                    showToast(_("Bubble added without a translation - type it yourself (or press Translate bubble later). Erase the original lettering with the clean tools."), 6000);
                    return;
                }
            }
            if (!result.bubble.manual_text) await reloadBubbles(result.bubble.bubble_id);
            showToast(result.bubble.manual_text ? _("Bubble added - erase the original lettering with the clean tools") : _("Bubble added"), result.bubble.manual_text ? 5000 : 2200);
            if (!result.bubble.skip && !state.bubbles[state.selectedIndex]?.translation) await retranslateCurrentBubble(true);
        } catch (err) {
            showToast(mode === "reocr" ? _("Re-OCR of the area failed: {error}", { error: err.message })
                                       : _("Add bubble failed: {error}", { error: err.message }), 6000);
        }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("keydown", onKey, true);
}

/* ------------------------------ polygon clean area (shape "polygon", asked by the user 29.11.2026) ------------------------------ */
// A slanted watermark band across a panel: any rectangle around it takes as much of the drawing as of the band. The
// corners are clicked one by one (image pixels, so zooming meanwhile does not move them); double-click, Enter or a
// click on the first corner closes it, Backspace takes the last corner back, Esc cancels. Backend: shape "polygon".
const POLYGON_MAX = 64;          // = utils.inpainting.CLEANUP_POLYGON_MAX
const POLYGON_CLOSE_PX = 9;      // a click this close (screen px) to the first corner closes the shape
let poly = null;                 // {points: [[x, y], ...], hover: [x, y], svg} while one is clicked

function polygonPoint(event) {
    const r = el.imageCanvas.getBoundingClientRect();
    const s = state.baseScale * state.zoomFactor;
    return [Math.max(0, Math.min(event.clientX - r.left, r.width)) / s, Math.max(0, Math.min(event.clientY - r.top, r.height)) / s];
}

function polygonClick(event) {
    event.preventDefault();
    const p = polygonPoint(event);
    if (!poly) {
        poly = { points: [p], hover: p, svg: document.createElementNS("http://www.w3.org/2000/svg", "svg") };
        poly.svg.classList.add("draw-polygon");
        el.imageCanvas.appendChild(poly.svg);
        window.addEventListener("mousemove", polygonMove);
        window.addEventListener("keydown", polygonKey, true);
        el.imageCanvas.addEventListener("dblclick", polygonDoubleClick);
        renderPolygon();
        return;
    }
    const s = state.baseScale * state.zoomFactor;
    const near = (a, px) => Math.hypot((p[0] - a[0]) * s, (p[1] - a[1]) * s) <= px;
    if (poly.points.length >= 3 && near(poly.points[0], POLYGON_CLOSE_PX)) { finishPolygon(); return; }
    if (near(poly.points[poly.points.length - 1], 3)) return;      // the second click of a double-click
    poly.points.push(p);
    if (poly.points.length >= POLYGON_MAX) { finishPolygon(); return; }
    renderPolygon();
}

function polygonMove(event) {
    if (!poly) return;
    poly.hover = polygonPoint(event);
    renderPolygon();
}

function polygonDoubleClick(event) {
    if (!poly) return;
    event.preventDefault();
    finishPolygon();
}

function polygonKey(event) {
    if (!poly || !["Escape", "Enter", "Backspace"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") { finishPolygon(); return; }
    if (event.key === "Backspace" && poly.points.length > 1) { poly.points.pop(); renderPolygon(); return; }
    cancelPolygon();
    setDrawMode(false);
    showToast(_("Cancelled"), 1500);
}

/**
 * The keys of the polygon, on the page while one is clicked (and while the polygon shape waits for its first corner):
 * the message at the start went away after 3.5 s and nothing said that Enter closes the shape (user 04.12.2026).
 */
function renderPolygonHint() {
    let hint = document.getElementById("polygonHint");
    const on = state.drawMode === "clean" && cleanShape() === "polygon";
    if (!on) { hint?.remove(); return; }
    if (!hint) {
        hint = document.createElement("div");
        hint.id = "polygonHint";
        hint.className = "draw-hint";
        hint.setAttribute("role", "status");
        document.querySelector(".image-pane")?.appendChild(hint);
    }
    const n = poly ? poly.points.length : 0;
    const kbd = (k) => `<kbd>${escapeHtml(k)}</kbd>`;
    hint.innerHTML = n === 0
        ? `<b>${escapeHtml(currentCleanTool().label)} ${SHAPE_ICONS.polygon}</b> ${_h("Click the first corner of the area.")} ${_h("{esc} cancels", { esc: kbd("Esc") })}`
        : `<b>${escapeHtml(_n(n, "{n} corner", "{n} corners"))}</b> `
          + (n >= 3 ? _h("{enter}, a double-click or a click on the first corner closes the area", { enter: kbd("Enter") })
                    : _h("click the next corner (at least 3)"))
          + ` · ${_h("{bs} takes a corner back", { bs: kbd("Backspace") })} · ${_h("{esc} cancels", { esc: kbd("Esc") })}`;
}

function renderPolygon() {
    renderPolygonHint();
    const s = state.baseScale * state.zoomFactor;
    const w = el.imageCanvas.clientWidth, h = el.imageCanvas.clientHeight;
    poly.svg.setAttribute("width", w);
    poly.svg.setAttribute("height", h);
    poly.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const at = ([x, y]) => `${x * s},${y * s}`;
    poly.svg.innerHTML = `<polygon points="${[...poly.points, poly.hover].map(at).join(" ")}"/>`
        + poly.points.map(([x, y], i) => `<circle class="${i === 0 ? "first" : ""}" cx="${x * s}" cy="${y * s}" r="${i === 0 ? 5 : 3}"/>`).join("");
}

/** Drop the shape being clicked (also when another draw mode starts or the clean mode ends). */
function cancelPolygon() {
    if (!poly) return;
    poly.svg.remove();
    window.removeEventListener("mousemove", polygonMove);
    window.removeEventListener("keydown", polygonKey, true);
    el.imageCanvas.removeEventListener("dblclick", polygonDoubleClick);
    poly = null;
    renderPolygonHint();
}

function finishPolygon() {
    const points = poly.points.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    cancelPolygon();
    setDrawMode(false);
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    if (points.length < 3 || box[2] - box[0] < 3 || box[3] - box[1] < 3) {
        showToast(_("A polygon needs at least 3 corners around an area - nothing was cleaned"), 3000);
        return;
    }
    cleanArea(box, points);
}

/**
 * "Add bubble" found no text in the drawn area (hand lettering, a drawn sound effect, or an empty spot for a note):
 * the user types the text and picks what it is - one button each (asked by the user 22.11.2026: one Add bubble, the
 * choice comes after, instead of a menu of ways before drawing):
 *   translate - the original (English) text, the AI translates it (manual_ops add_bubble_manual)
 *   none      - the original text, no AI: the user types the translation (add_bubble_manual, translate=False)
 *   target    - already the Polish text for that lettering, drawn as typed (own_text, own_kind "target")
 *   note      - a translator's note, drawn as typed (own_text, own_kind "note")
 * -> {text, kind}, or null when cancelled. Enter = Translate (the usual case); the text is one line anyway (own line
 * breaks: Lettering > Lines). The field lives in the dialog's own HTML, so its value is kept as it is typed.
 */
async function askTypedBubble() {
    const answer = choose({
        title: _("No text was found in that area"),
        width: "min(720px, 94vw)",
        html: `<p>${_h("The OCR could not read anything there (hand lettering and drawn sound effects often fail, an empty spot has nothing to read). Type the text and choose what it is.")}</p>
               <textarea id="typedBubbleText" rows="2" style="width:100%;" autocomplete="off" placeholder="${_h("e.g. SCRUB, or your own text")}"></textarea>
               <dl class="typed-kinds">
                   <dt>${_h("Translate it")}</dt><dd>${_h("the English text from the page - the AI translates it like any bubble (Enter).")}</dd>
                   <dt>${_h("No translation")}</dt><dd>${_h("the English text is kept, the AI is not asked - you type the translation yourself.")}</dd>
                   <dt>${_h("Polish text")}</dt><dd>${_h("you typed the translation already - it goes onto the page as typed.")}</dd>
                   <dt>${_h("Translator's note")}</dt><dd>${_h("your own addition that the original does not have - goes onto the page as typed, nothing to erase.")}</dd>
               </dl>
               <p class="text-muted" style="font-size:12px;">${_h("Nothing is erased automatically for a typed bubble: remove the original lettering with Fill with background or Redraw (AI), then place the text in Lettering.")}</p>`,
        buttons: [
            { id: "cancel", label: _("Cancel"), left: true },
            { id: "note", label: _("Translator's note") },
            { id: "target", label: _("Polish text") },
            { id: "none", label: _("No translation") },
            { id: "translate", label: _("Translate it"), primary: true },
        ],
    });
    const input = document.getElementById("typedBubbleText");
    let typed = "";
    input.addEventListener("input", () => { typed = input.value; });
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); input.closest("dialog").querySelector('[data-choice="translate"]').click(); }
    });
    input.focus();
    const { choice } = await answer;
    if (!choice || choice === "cancel") return null;
    if (!typed.trim()) { showToast(_("No text typed - no bubble added"), 2500); return null; }
    return { text: typed.trim(), kind: choice };
}

/** Translate the given bubbles again, one request each (the parts of a split bubble, when the user asks for it). */
async function retranslateBubbleIds(ids) {
    let failed = 0;
    ids.forEach((id) => state.translating.add(id));
    renderBubbleList();
    renderBubbleDetail();
    for (const id of ids) {
        const bubble = state.bubbles.find((b) => b.bubble_id === id);
        if (!bubble) { state.translating.delete(id); continue; }
        try {
            const result = await api.pages.retranslateBubble(pageId, id);
            bubble.translation = result.translation;
            bubble.ai_translation = result.ai_translation;
            delete bubble.split_check;
        } catch (e) {
            failed += 1;
            console.error(`[EDITOR] retranslate ${id} failed:`, e);
        }
        state.translating.delete(id);     // each part shows its text as soon as it is in
        renderBubbleList();
        if (state.bubbles[state.selectedIndex]?.bubble_id === id) renderBubbleDetail();
    }
    renderBubbleList();
    renderBubbleDetail();
    showToast(failed ? _n(failed, "{n} part could not be translated - use Retranslate", "{n} parts could not be translated - use Retranslate")
                     : _("Parts translated"), failed ? 5000 : 1800);
}

// The backend translates one thing per page at a time (a second request got 409 "a translation of this page is
// running"): Retranslate bubble pressed on another bubble meanwhile waits here for its turn instead of failing.
let bubbleQueue = Promise.resolve();

async function retranslateCurrentBubble(silent = false) {
    const bubble = state.bubbles[state.selectedIndex];
    if (!bubble || state.translating.has(bubble.bubble_id)) return;
    const edited = (bubble.translation || "") !== (bubble.ai_translation || "");
    if (!silent && edited && !(await askOk(_("This translation was edited. Retranslate and overwrite it?"), { ok: _("Retranslate bubble") }))) return;
    const id = bubble.bubble_id;
    state.translating.add(id);                       // shown as "Translating..." while it waits for its turn too
    renderBubbleList();
    renderBubbleDetail();
    const turn = bubbleQueue.then(() => retranslateBubbleNow(id));
    bubbleQueue = turn.catch(() => {});
    return turn;
}

async function retranslateBubbleNow(id) {
    const live = () => state.bubbles.find((b) => b.bubble_id === id);
    const redraw = () => {
        renderBubbleList();
        if (state.bubbles[state.selectedIndex]?.bubble_id === id) renderBubbleDetail();
    };
    if (!live()) { state.translating.delete(id); redraw(); return; }   // deleted / merged while it waited
    ownRuns += 1;
    lockTools("bubble");
    // a slow server: the bar above the page with the wait and Stop (the backend tracks it like a page translation)
    const stop = watchRun(pageId, (p) => { if (p && (p.elapsed >= 3 || p.cancel)) showRunBar(p, "bubble"); });
    try {
        const result = await api.pages.retranslateBubble(pageId, id);
        stop();
        if (runBarState() === "run") hideRunBar();
        const bubble = live();                       // the list may have been reloaded meanwhile: the current object
        if (bubble) {
            bubble.translation = result.translation;
            bubble.ai_translation = result.ai_translation;
        }
        state.translating.delete(id);
        sourceChanged.delete(id);
        redraw();
        showToast(_("Bubble retranslated"));
    } catch (e) {
        stop();
        if (runBarState() === "run") hideRunBar();
        state.translating.delete(id);                // the old text comes back
        redraw();
        reportTranslationError(e, { bubbleId: id });
    } finally {
        stop();
        unlockTools();
        ownRuns -= 1;
    }
}

/** Retranslate a bubble named by id (the Retranslate of a failure message: the user may have moved on meanwhile). */
function retranslateBubbleById(id) {
    const idx = state.bubbles.findIndex((b) => b.bubble_id === id);
    if (idx < 0) return;
    selectBubble(idx).then(() => { if (state.selectedIndex === idx) retranslateCurrentBubble(true); });
}
 
let saveInFlight = false;
let saving = Promise.resolve();                 // the last save: resolves when it is over (js/editor-inline.js waits for it)
 
function setNavButtonsDisabled(disabled) {
    ["saveBtn", "prevBtn", "nextBtn"].forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = disabled;
    });
}
 
async function saveCurrentBubble() {
    if (isLettering()) return commitInline();       // no field here but the one opened by a double-click on the page
    if (state.selectedIndex === null) return true;
    if (saveInFlight) return false; // block concurrent save = block duplicate POSTs
 
    const bubble = state.bubbles[state.selectedIndex];
    const textarea = document.getElementById("translationInput");
    if (!textarea || textarea.disabled || bubble.skip) return true; // skipped bubble: nothing to save / confirm
    const newValue = textarea.value.trim();

    if (newValue === (bubble.translation || "")) {
        // Unchanged = the user read it and moved on: confirm it once as REVIEWED (stamped in the page JSON for the
        // evaluation; "accepted" marker in the list). It does NOT go into the correction memory - that needs the
        // explicit "Approve to memory". Already confirmed with this text (earlier visit / session): nothing to send.
        if (newValue && !isConfirmed(bubble)) {
            await confirmUnchanged(bubble, newValue);
        } else {
            flashInlineStatus(_("No changes to save"));
        }
        return true;
    }

    return storeTranslation(bubble, newValue);
}

/** Text typed on the page (js/editor-inline.js) into the panel's field: its height and "unsaved" marker follow. */
function typeTranslation(value) {
    const field = document.getElementById("translationInput");
    if (!field || field.disabled || field.value === value) return;
    field.value = value;
    field.dispatchEvent(new Event("input"));
}

/** Store the user's translation of a bubble: into the page and the correction memory. -> saved? */
function storeTranslation(bubble, newValue) {
    saving = sendTranslation(bubble, newValue);
    return saving;
}

async function sendTranslation(bubble, newValue) {
    saveInFlight = true;
    setNavButtonsDisabled(true);
    try {
        const result = await api.corrections.save(pageId, bubble.bubble_id, {
            source_text: bubble.text,
            ai_translation: bubble.ai_translation,
            final_translation: newValue,
        });
        bubble.translation = newValue;
        markConfirmed(bubble, newValue);
        sourceChanged.delete(bubble.bubble_id);      // the user wrote it for the text as it is now
        state.unsavedId = null;
        renderBubbleList();
        recordLastEdit();
        if (state.preview && !isLettering()) refreshPageImage();      // the typeset text follows what was just saved
        showToast(result.correction_id ? _("Saved") : _("Saved (not added to memory: duplicate/too short)"));
        flashInlineStatus(_("Saved \u2713"));
        offerGlossarySuggestions(result.glossary_suggestions,
            { correctionId: result.correction_id, bubbleId: bubble.bubble_id });
        return true;
    } catch (e) {
        console.error("[EDITOR] Save failed:", e);
        showToast(_("Save failed: {error}", { error: e.message }));
        flashInlineStatus(_("Save failed"), true);
        return false;
    } finally {
        saveInFlight = false;
        setNavButtonsDisabled(false);
    }
}
 
/** Silent "reviewed" confirmation of an unchanged translation (approve: false = no memory entry). Never blocks navigation. */
async function confirmUnchanged(bubble, value) {
    try {
        await api.corrections.save(pageId, bubble.bubble_id, {
            source_text: bubble.text,
            ai_translation: bubble.ai_translation,
            final_translation: value,
            approve: false,
        });
        markConfirmed(bubble, value);
        refreshRowMark(state.bubbles.indexOf(bubble));
        renderBubbleListHeader();
    } catch (e) {
        console.warn("[EDITOR] review confirmation not stored:", e);
    }
}

/** Local copy of the backend's review stamp (page_export.update_bubble_translation), so the marker shows at once. */
function markConfirmed(bubble, value) {
    bubble.confirmed_translation = value;
    bubble.confirmed_at = new Date().toISOString();
    delete bubble.split_check;          // the backend drops it too: the user has looked at this part's translation
}

/** Explicit "Approve to memory": an unchanged translation becomes an approved memory entry (edits: use Save). */
async function approveCurrentBubble() {
    if (state.selectedIndex === null) return;
    const bubble = state.bubbles[state.selectedIndex];
    const value = (document.getElementById("translationInput")?.value || "").trim();
    if (!value) return;
    if (value !== (bubble.translation || "")) {
        await saveCurrentBubble();      // edited: that is a correction, stored as "corrected"
        return;
    }
    try {
        const result = await api.corrections.save(pageId, bubble.bubble_id, {
            source_text: bubble.text,
            ai_translation: bubble.ai_translation,
            final_translation: value,
            approve: true,
        });
        markConfirmed(bubble, value);
        renderBubbleList();
        if (result.correction_id) {
            flashInlineStatus(_("Approved to memory ✓"));
            showToast(_("Approved - stored in memory"));
        } else {
            showToast(_("Not added to memory (duplicate, too short, or approvals are off in Settings)"));
        }
    } catch (e) {
        showToast(_("Approve failed: {error}", { error: e.message }));
    }
}

/** memory_store_approved decides whether the "Approve to memory" button exists at all (off by default). */
async function loadEditorSettings() {
    try {
        const settings = await api.settings.get();
        state.storeApproved = settings.memory_store_approved === true;
        state.langs = { source: settings.source_lang || "en", target: settings.target_lang || "pl" };   // Google Translate link
        const typing = document.getElementById("translationInput");
        const untouched = !typing || state.selectedIndex === null
            || typing.value === (state.bubbles[state.selectedIndex]?.translation || "");
        if (state.storeApproved && state.selectedIndex !== null && untouched) renderBubbleDetail();   // never wipe typing
    } catch (e) {
        console.warn("[EDITOR] settings not loaded, approve button hidden:", e);
    }
}

/* ---------- glossary suggestions offered right after a correction (glossary_suggest_on_save) ---------- */

/* "Not a term" is kept in the PROJECT (project_prefs glossary_not_terms; the backend leaves those words out of the
   suggestions). Until 2026-11-19 it was kept in this browser only (localStorage), so the app window, the browser and
   another PC each asked again; that old list still hides its words and moves to the project with the next click. */
function legacyNotTermsKey() { return `okt-glossary-dismissed-${state.projectId}`; }

function legacyNotTerms() {
    try { return JSON.parse(localStorage.getItem(legacyNotTermsKey()) || "[]").map((t) => String(t).toUpperCase()); } catch { return []; }
}

async function markNotATerm(sourceTerm) {
    const words = [...new Set([...legacyNotTerms(), sourceTerm.toUpperCase()])];
    try {
        await api.projects.setPrefs(state.projectId, { glossary_not_terms_add: words });
        try { localStorage.removeItem(legacyNotTermsKey()); } catch { /* ignore */ }
    } catch (e) {
        // backend unreachable: at least this browser does not ask again
        try { localStorage.setItem(legacyNotTermsKey(), JSON.stringify(words)); } catch { /* ignore */ }
        console.warn("[GLOSSARY] 'Not a term' kept in this browser only:", e);
    }
}

/** Terms closed with × ("not now"): not offered again until the browser tab is closed (sessionStorage, per project). */
function snoozedTermsKey() { return `okt-glossary-snoozed-${state.projectId}`; }

function snoozedTerms() {
    try { return new Set(JSON.parse(sessionStorage.getItem(snoozedTermsKey()) || "[]")); } catch { return new Set(); }
}

function snoozeTerms(sourceTerms) {
    const set = snoozedTerms();
    sourceTerms.forEach((t) => set.add(t.toUpperCase()));
    try { sessionStorage.setItem(snoozedTermsKey(), JSON.stringify([...set])); } catch { /* ignore */ }
}

/*
 * One box at a time (each save replaces it), up to 3 rows, every row on its own:
 *   [field]    -> the Polish term as the glossary will hold it; proposed = your newest fix, change it before Add when
 *                 that was an inflected form (WYWERNY -> WYWERNA); the proposal is kept in proposed_term
 *   Add        -> glossary term (origin "edit") + offer one find & replace of the OLD form in the translations of the
 *                 project and in the memory (the glossary only steers translations made from now on)
 *   Not a term -> never offered again in this project (project prefs)
 *   ×          -> "not now": the rows still open are not offered again until this tab is closed
 * A row left alone disappears with the next save and can come back when the same fix is saved again.
 *
 * Every row SHOWN is recorded for the study with what was done with it (models.GlossarySuggestionLog, since
 * 2026-11-28): Add (recorded by the glossary add itself) / Not a term / × / "replaced" = still open when the next
 * save replaced the box. A row whose page is left or reloaded keeps no outcome. The log never holds up or breaks the
 * box: a failed call is only a console warning.
 */
let openSuggestions = [];          // [{logId: Promise<id | null>}] - the rows of the box still waiting for a decision

function logSuggestionsShown(shown, context) {
    const ids = api.glossary.logSuggestionsShown(state.projectId, {
        correction_id: context.correctionId ?? null, page_id: pageId, bubble_id: context.bubbleId ?? null,
        shown: shown.map((s) => ({ source_term: s.source_term, proposed_term: s.new_translation,
                                   old_translation: s.old_translation, occurrences: s.occurrences })),
    }).then((r) => r.ids || []).catch((e) => {
        console.warn("[GLOSSARY] suggestion log not written:", e);
        return [];
    });
    return shown.map((s, i) => ids.then((list) => list[i] ?? null));
}

function logSuggestionOutcome(logId, outcome) {
    logId.then((id) => id && api.glossary.logSuggestionOutcome(id, outcome))
        .catch((e) => console.warn("[GLOSSARY] suggestion outcome not written:", e));
}

/** The rows still open get this outcome (the box is closed with × or replaced by the next one). */
function settleOpenSuggestions(outcome) {
    const open = openSuggestions;
    openSuggestions = [];
    open.forEach((entry) => logSuggestionOutcome(entry.logId, outcome));
}

function offerGlossarySuggestions(suggestions, context = {}) {
    const hidden = new Set([...legacyNotTerms(), ...snoozedTerms()]);
    const fresh = (suggestions || []).filter((s) => !hidden.has(s.source_term.toUpperCase()));
    settleOpenSuggestions("replaced");              // rows of the previous box nobody answered: seen and left alone
    document.getElementById("glossarySuggestBox")?.remove();
    if (!fresh.length || !state.projectId) return;
    const shown = fresh.slice(0, 3);
    const logIds = logSuggestionsShown(shown, context);

    const box = document.createElement("div");
    box.id = "glossarySuggestBox";
    box.className = "glossary-suggest";
    box.innerHTML = `
        <div class="glossary-suggest-title">
            <span>${_h("Add to glossary?")} <span class="text-muted">${_h("(fixed the same way more than once)")}</span></span>
            <button type="button" class="glossary-suggest-close" aria-label="${_h("Close")}" title="${_h("Not now - these terms are not offered again until this tab is closed ('Not a term' hides one for good)")}">&times;</button>
        </div>`;
    box.querySelector(".glossary-suggest-close").addEventListener("click", () => {
        snoozeTerms([...box.querySelectorAll(".glossary-suggest-row")].map((r) => r.dataset.term));
        settleOpenSuggestions("closed");
        box.remove();
    });
    shown.forEach((s, i) => {
        const entry = { logId: logIds[i] };
        openSuggestions.push(entry);
        // answered = out of the open rows at once (a save while Add is still in flight must not call it "replaced")
        const answered = () => { openSuggestions = openSuggestions.filter((e) => e !== entry); };
        const row = document.createElement("div");
        row.className = "glossary-suggest-row";
        row.dataset.term = s.source_term;
        row.innerHTML = `
            <span class="glossary-suggest-pair"><b>${escapeHtml(s.source_term)}</b> →
                <input type="text" class="glossary-suggest-input" value="${escapeHtml(s.new_translation)}" spellcheck="false"
                       aria-label="${_h("Polish term for {term}", { term: escHtml(s.source_term) })}"
                       title="${_h("The Polish term as the glossary will hold it. Use the base (dictionary) form - the model inflects it - so change an inflected form before Add (WYWERNY -> WYWERNA).")}">
                <span class="text-muted">${_h("(was {old}, {n}×)", { old: escapeHtml(s.old_translation || "-"), n: s.occurrences })}</span></span>
            <span class="glossary-suggest-actions">
                <button class="primary" data-act="add">${_h("Add")}</button>
                <button data-act="no">${_h("Not a term")}</button>
            </span>`;
        const input = row.querySelector(".glossary-suggest-input");
        const fit = () => { input.style.width = `${Math.min(26, Math.max(8, input.value.length + 2))}ch`; };
        input.addEventListener("input", fit);
        fit();
        const closeRow = () => {
            row.remove();
            if (!box.querySelector(".glossary-suggest-row")) box.remove();
        };
        const add = async () => {
            const target = input.value.trim() || s.new_translation;
            answered();
            try {
                const logId = await entry.logId;            // never rejects (null when the log was not written)
                await api.glossary.add(state.projectId, {
                    source_term: s.source_term, target_term: target,
                    auto_detected: true, occurrences: s.occurrences, origin: "edit", proposed_term: s.new_translation,
                    ...(logId ? { suggestion_log_id: logId } : {}),
                });
                showToast(_("Glossary: {term}", { term: `${s.source_term} → ${target}` }));
                closeRow();
                offerOldFormCleanup(s.old_translation, target);
            } catch (e) {
                showToast(_("Glossary: {term}", { term: e.message }), 3500);
                closeRow();
            }
        };
        row.querySelector('[data-act="add"]').addEventListener("click", add);
        input.addEventListener("keydown", (e) => {
            e.stopPropagation();                         // typing here is not an editor shortcut
            if (e.key === "Enter") { e.preventDefault(); add(); }
        });
        row.querySelector('[data-act="no"]').addEventListener("click", () => {
            answered();
            logSuggestionOutcome(entry.logId, "not_a_term");
            markNotATerm(s.source_term);
            closeRow();
        });
        box.appendChild(row);
    });
    document.body.appendChild(box);
}

/**
 * After "Add": the glossary steers only translations made from now on - pages translated earlier and memory entries
 * still hold the old form (WIWERNY). When there are any, offer ONE find & replace of the old stem with the new one
 * ("Word + its inflected forms", so each keeps its ending); the dialog shows every change first, with a tick box per
 * bubble and one for the memory.
 */
async function offerOldFormCleanup(oldTerm, newTerm) {
    const find = termStem(oldTerm);
    const replace = termStem(newTerm);
    if (!state.projectId || find.length < 3 || !replace || find.toLowerCase() === replace.toLowerCase()) return;
    const query = { find, replace, mode: "prefix", apply: false };
    let bubbles = 0, entries = 0;
    try {
        const [found, memory] = await Promise.all([
            api.projects.replaceTranslations(state.projectId, query),
            api.corrections.replace(state.projectId, query).catch(() => ({ count: 0 })),
        ]);
        bubbles = (found.changes || []).length;
        entries = memory.count || 0;
    } catch (e) {
        console.warn("[GLOSSARY] old-form preview failed:", e);
        return;
    }
    if (!bubbles && !entries) return;
    const where = [bubbles ? _n(bubbles, "{n} translated bubble", "{n} translated bubbles") : "",
                   entries ? _n(entries, "{n} memory entry", "{n} memory entries") : ""].filter(Boolean).join(_(" and "));
    if (!(await askOk(_("Still using \"{find}...\": {where} - the glossary now says \"{term}\".", { find, where, term: newTerm }) + "\n\n"
        + _("Open find & replace \"{find}...\" → \"{replace}...\"? Every change is shown first and any can be unticked.", { find, replace }),
        { ok: _("Open find & replace") }))) return;
    if (!(await saveIfChanged())) return;            // the replace reads the files: the open bubble's typing first
    openReplaceDialog(state.projectId, {
        initialFind: find, initialReplace: replace, initialMode: "prefix", onDone: reloadAfterReplace(),
    });
}

/** onDone of the find & replace dialog: when this page changed, show its new text (the selected bubble stays). */
function reloadAfterReplace() {
    const selected = state.selectedIndex === null ? null : state.bubbles[state.selectedIndex].bubble_id;
    return async (keys) => {
        if (keys.some((k) => k.startsWith(`${pageId}:`))) {
            await reloadBubbles(selected);
            if (state.preview) refreshPageImage();
        }
    };
}

function flashInlineStatus(text, isError = false) {
    const statusEl = document.getElementById("saveInlineStatus");
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.style.color = isError ? "var(--danger)" : "var(--success)";
    clearTimeout(flashInlineStatus._t);
    flashInlineStatus._t = setTimeout(() => { if (statusEl) statusEl.textContent = ""; }, 2200);
}
 
async function deleteBubble() {
    if (state.selectedIndex === null) return;
    const bubble = state.bubbles[state.selectedIndex];
    if (!(await askOk(_("Delete bubble {n}? This removes it from the page entirely.", { n: state.selectedIndex + 1 }), { ok: _("Delete"), danger: true }))) return;
 
    try {
        await api.pages.deleteBubble(pageId, bubble.bubble_id);
        state.bubbles.splice(state.selectedIndex, 1);
        state.selectedIndex = state.bubbles.length ? Math.min(state.selectedIndex, state.bubbles.length - 1) : null;
        renderBubbleList();
        renderBubbleDetail();
        applyZoom();
        if (state.selectedIndex !== null) scrollToBubble(state.selectedIndex); // the list jumped to the next bubble - move the image too
        refreshPageImage();    // backend rebuilt the clean image without this bubble's text lines
        recordLastEdit();
        showToast(_("Bubble deleted"));
    } catch (e) {
        console.error("[EDITOR] Delete failed:", e);
        showToast(_("Delete failed: {error}", { error: e.message }));
    }
}
 
async function navigateBubble(direction) {
    if (state.selectedIndex === null) {
        // nothing selected yet (fresh page) or a page with NO bubbles: arrows used to do nothing at all,
        // so a blank page was a dead end for keyboard navigation.
        if (state.bubbles.length) await selectBubble(direction > 0 ? 0 : state.bubbles.length - 1, { save: false });
        else await navigateToAdjacentPage(direction);
        return;
    }
    if (!state.bubbles.length) return;

    const next = state.selectedIndex + direction;
    if (next < 0 || next >= state.bubbles.length) {
        const ok = await saveCurrentBubble();
        if (!ok) return;
        await navigateToAdjacentPage(direction);
        return;
    }
    await selectBubble(next); // saves current bubble internally
}
 
async function navigateToAdjacentPage(direction) {
    if (!state.flatPageList.length) return;
    const idx = state.flatPageList.findIndex((p) => String(p.page_id) === String(pageId));
    if (idx === -1) return;
 
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= state.flatPageList.length) {
        window.location.href = `editor.html?project=${state.projectId}`;
        return;
    }
 
    const target = state.flatPageList[targetIdx];
    await layoutSaved();
    if (direction > 0) await reviewBeforeNextPage();    // review mode "Next page: accept ..." (editor-review.js)
    const enter = direction > 0 ? "first" : "last";
    window.location.href = `editor.html?project=${state.projectId}&page=${target.page_id}&enterAt=${enter}`;
}
 
async function goToAdjacentPage(direction) {
    if (state.selectedIndex !== null) {
        const ok = await saveCurrentBubble();
        if (!ok) return;
    }
    await navigateToAdjacentPage(direction);
}
 
/**
 * "Next page to review" (&raquo; next to the page arrows): the first page AFTER this one (then from the start) that still
 * needs the user - its translation is not reviewed (not started, OCR done, partly translated, translated by the AI);
 * with the review mode "accept text + layout" also pages whose layout is not checked yet. Done pages are skipped, so
 * the review goes on where it is needed without the page list. The fast review modes accept this page first, as
 * Next page does (editor-review.js). Stages: the page list loaded with the chapter nav (services/page_progress.py).
 */
async function goToNextToReview() {
    const list = state.flatPageList || [];
    if (!list.length) return;
    const withLayout = reviewMode() === "all";
    const done = (p) => (withLayout
        ? p.stage === "checked" || (p.stage === "exported" && p.layout)
        : ["reviewed", "checked", "exported"].includes(p.stage));
    const idx = list.findIndex((p) => String(p.page_id) === String(pageId));
    const order = [...list.slice(idx + 1), ...list.slice(0, Math.max(idx, 0))];
    const target = order.find((p) => p.status !== "excluded" && !done(p));
    if (!target) {
        showToast(withLayout ? _("Every other page is fully reviewed") : _("The translation of every other page is reviewed"), 4000);
        return;
    }
    if (state.selectedIndex !== null && !(await saveCurrentBubble())) return;
    await layoutSaved();
    await reviewBeforeNextPage();
    window.location.href = `editor.html?project=${state.projectId}&page=${target.page_id}&enterAt=first`;
}

/**
 * Keys of the editor through the shortcut registry (js/shortcuts.js; the user's own keys from Settings). Fixed:
 * Escape cancels a drawing / merge picks / split, in Lettering also several selected texts; Ctrl+A / Ctrl+Z there =
 * every text / undo. While typing in a text field only the "also while typing"
 * actions fire (Ctrl+Enter save, Alt+L mode, ...), so arrows still move the cursor. Help ("?") is help.js's.
 */
function onGlobalKeydown(event) {
    if (document.querySelector("dialog[open]")) return;   // Help / merge / Re-OCR dialog: keys belong to it
    if (event.key === "Escape" && state.drawMode) { setDrawMode(false); return; }
    if (event.key === "Escape" && state.mergePicks.length) { clearMergePicks(); return; }
    if (event.key === "Escape" && isSplitting()) { cancelSplit(); applyZoom(); return; }
    const t = document.activeElement;
    const typing = !!t && (t.isContentEditable || ["TEXTAREA", "INPUT", "SELECT"].includes(t.tagName));
    if (inlineKey(event, actionFor(event, { typing, scopes: ["global", "editor", "translate"] }) === "save")) { event.preventDefault(); return; }
    if (letteringKey(event, typing)) { event.preventDefault(); return; }       // Esc, Ctrl+A, Ctrl+Z in Lettering
    const action = actionFor(event, { typing, scopes: ["global", "editor", isLettering() ? "lettering" : "translate"] });
    if (!action || action === "help") return;
    event.preventDefault();
    const actions = {
        prevBubble: () => navigateBubble(-1),
        nextBubble: () => navigateBubble(1),
        prevPage: () => goToAdjacentPage(-1),
        nextPage: () => goToAdjacentPage(1),
        nextToReview: () => goToNextToReview(),
        toggleMode: () => toggleMode(),
        toggleOriginal: () => toggleOriginal(),
        cleanArea: () => setDrawMode(state.drawMode === "clean" ? false : "clean"),
        exportPage: () => exportPage(),
        save: () => saveCurrentBubble(),
        addBubble: () => setDrawMode(state.drawMode === "add" ? false : "add"),
        splitBubble: () => { if (state.selectedIndex !== null && (state.bubbles[state.selectedIndex].line_count || 0) >= 2) startSplit(); },
    };
    (actions[action] || (() => letteringAction(action)))();
}

/** Save the open translation only if it was changed (a mode switch / export must not stamp it "accepted"). */
async function saveIfChanged() {
    if (isLettering()) return commitInline();
    const textarea = document.getElementById("translationInput");
    if (state.selectedIndex === null || !textarea) return true;
    if (textarea.value.trim() === (state.bubbles[state.selectedIndex].translation || "")) return true;
    return saveCurrentBubble();
}
