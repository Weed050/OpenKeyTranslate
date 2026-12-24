/**
 * @file frontend/js/api.js
 * @description Single source of truth for talking to the FastAPI backend.
 * Every fetch() call in the app goes through here - if the host/port or an
 * endpoint path ever changes, this is the one file to edit.
 */

import { _, _h, tr, trDetail } from "./lang.js";

// Pages served by the backend itself (/app/... - the packaged app, or http://127.0.0.1:8000/app/ from the source) call
// the API on their own origin, whatever port the launcher picked. Opened from another local server (VS Code Live
// Server :5500): the backend's usual address.
const SERVED_BY_APP = location.protocol.startsWith("http") && location.pathname.startsWith("/app/");
export const API_BASE = SERVED_BY_APP ? location.origin : "http://127.0.0.1:8000";

/**
 * What to tell the user when the backend does not answer. Served from /app/ (the packaged exe, `python launcher.py` or
 * `python main.py`) the program itself is gone - closed, or crashed - and "python main.py" would be wrong advice for
 * the exe; from another local server (Live Server :5500) the backend is a separate thing to start. (In the app's own
 * window the page closes together with the program; this is seen in a browser tab or a window opened on a backend
 * started separately.)
 */
export function backendDownHint() {
    return SERVED_BY_APP
        ? _h("OpenKeyTranslate is not running any more - was it closed (its window, or the console in browser mode)? Start it again (OpenKeyTranslate.exe, or {cmd} from the source), then reload this page (F5).",
            { cmd: "<code>python launcher.py</code>" })
        : _h("Is the backend running? Start it with {cmd} in the backend folder, then reload this page.",
            { cmd: "<code>python main.py</code>" });
}
 
/**
 * Backend refusals the user meets in normal work, in the user's language (HTTPException texts stay English in the
 * backend). Since 22.11.2026 a page that is being translated / read again refuses other runs of it (routers/pages.py
 * BUSY_MESSAGES) - the editor's bar above the page has Stop.
 */
const KNOWN_DETAILS = {
    "This page is being processed - wait for it to finish.":
        _("This page is being read again (Re-OCR) right now - wait until it ends, or press Stop in the bar above the page while it translates."),
    "This page is already being processed - wait for it to finish.":
        _("This page is being read again (Re-OCR) right now - wait until it ends, or press Stop in the bar above the page while it translates."),
    "This page is being translated right now - wait for it to finish (or stop it).":
        _("This page is being translated right now - wait until it ends, or press Stop in the bar above the page."),
    "A bubble of this page is being translated right now - wait for it to finish (or stop it).":
        _("A bubble of this page is being translated right now - wait until it ends, or press Stop in the bar above the page."),
    "The bubble changed while it was being translated (merged, split or re-read) - the translation was not written. Retranslate it again.":
        _("The bubble changed while it was being translated (merged, split or read again) - the translation was not written. Retranslate it again."),
    // project rename (routers/projects.py, js/project-menu.js)
    "A project or folder with this name already exists.": _("A project or folder with this name already exists - pick another name."),
    "A page of this project is being processed or translated - wait for it to finish, then rename.":
        _("A page of this project is being processed or translated - wait until it ends, then rename."),
};

/**
 * Other fixed refusals of the backend that people can meet, shown in the same words: request() translates a detail that
 * is on this list. What only a wrong program could send ("order must be a list of bubble ids") stays English. The texts
 * are the backend's, letter for letter - tests/test_project_rules.py finds one that changed there.
 */
const SHOWN_DETAILS = new Set();
const N_ = (text) => { SHOWN_DETAILS.add(text); };
// pages and the editor
N_("This page was processed before line data was saved - use Re-OCR once.");
N_("Page has not been OCR-processed yet");
N_("Page not found");
N_("Raw image not found");
N_("Bubble not found on this page");
N_("Bubble has no source text");
N_("No bubbles found on this page to translate");
N_("This bubble is skipped - press Unskip first");
N_("That bubble is skipped - press Unskip on it first.");
N_("The AI returned no translation for this bubble (asked twice). The text it had was kept - press Retranslate again or type your own.");
N_("There is no retranslation of this page to take back (only the last one, until the page is read again or the program restarts).");
N_("Nothing to undo: only the last re-read of a bubble can be undone, right after it (before any other change of the page).");
N_("That bubble is not on the page any more - nothing to undo.");
N_("The selected area is too small.");
N_("The text area is too small.");
N_("No text was found in this bubble's area.");
N_("No text was found in the selected area.");
N_("No text was found in that area - draw it over the letters, or use Redraw (AI) / Clean area for marks the OCR cannot read.");
N_("Type the text of the note.");
N_("Type the text of the new bubble.");
N_("Choose at least two different bubbles.");
N_("This bubble has only one text line - nothing to split.");
N_("Some of the chosen lines do not belong to this bubble.");
N_("Pick some, but not all, lines of the bubble for the new bubble.");
N_("Pick another bubble to move the lines to.");
N_("Only the line breaks can be changed here - edit the words in Translate.");
N_("Source text cannot be empty (use Delete or Skip instead)");
N_("The AI redraw model is not installed - Settings > Add-ons.");
N_("This page has no cleaned areas");
N_("No such cleaned area (the page changed - reload it)");
// projects and chapters
N_("Project not found");
N_("Chapter not found");
N_("Type a name for the project.");
N_("This name cannot be used for a folder.");
N_("Project already exists in workspace");
N_("Source folder not found");
N_("Missing or invalid source path");
N_("Nothing selected");
N_("This page has not been exported yet");
// Memory, Glossary, search
N_("Correction not found");
N_("Term not found");
N_("The translation must not be empty - delete the entry instead");
N_("Search text must have at least 2 characters");
// Settings
N_("New folder can't be inside the current workspace (or contain it).");
N_("Source directory doesn't exist.");
N_("An export or import is running or paused - finish or cancel it first.");
N_("Only .ttf, .otf or .ttc font files.");
N_("The font file is empty or larger than 30 MB.");
N_("This file is not a font Pillow can open.");
N_("A language code is 2-3 small letters, optionally with a region: pl, cs, pt-BR, zh-Hant.");
N_("English is the language of the app itself - pick another code.");
N_("Give the language's name, as its speakers write it (e.g. Čeština), up to 60 characters.");
N_("The uninstall is made for Windows.");

/**
 * No answer at all (fetch threw - the program is closed or crashed): the error says so in plain words (the browser's
 * own text was "Failed to fetch", shown as "Couldn't load this page: Failed to fetch") and a bar at the top of the page
 * tells what to do. It stays a TypeError with `offline: true` (settings.js retries a save on a TypeError); the bar
 * goes away by itself with the next request that gets an answer.
 */
function offlineError(cause) {
    const error = new TypeError(_("No answer from OpenKeyTranslate - the program is not running (closed or crashed)."));
    error.offline = true;
    error.cause = cause;
    showOfflineBanner();
    return error;
}

function showOfflineBanner() {
    if (typeof document === "undefined" || !document.body || document.getElementById("offlineBanner")) return;
    const bar = document.createElement("div");
    bar.id = "offlineBanner";
    bar.className = "offline-banner";
    bar.setAttribute("role", "alert");
    bar.innerHTML = `<span><b>${_h("OpenKeyTranslate is not answering.")}</b> ${backendDownHint()}</span>
        <button type="button" class="primary">${_h("Reload the page")}</button>`;
    bar.querySelector("button").addEventListener("click", () => location.reload());
    document.body.appendChild(bar);
}

function hideOfflineBanner() {
    document.getElementById("offlineBanner")?.remove();
}

async function request(path, options = {}) {
    const hasBody = options.body !== undefined;
    let response;
    try {
        response = await fetch(`${API_BASE}${path}`, {
            ...options,
            headers: hasBody ? { "Content-Type": "application/json", ...(options.headers || {}) } : options.headers,
        });
    } catch (e) {
        if (e?.name === "AbortError") throw e;
        throw offlineError(e);
    }
    hideOfflineBanner();
 
    if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        let info = null;
        try {
            const err = await response.json();
            if (Array.isArray(err.detail)) detail = err.detail.map(d => d.msg || JSON.stringify(d)).join("; ");
            else if (err.detail && typeof err.detail === "object" && typeof err.detail.message === "string") {
                // a structured error (a translation failure: {message, kind, keys, models, retry_in}) - the text
                // stays the message, the rest goes on the error for the page's own wording (translationErrorText)
                detail = err.detail.message;
                info = err.detail;
            }
            else if (err.detail && typeof err.detail === "object") detail = JSON.stringify(err.detail);
            else if (err.detail) detail = err.detail;
        } catch {}
        const shown = KNOWN_DETAILS[detail] || (SHOWN_DETAILS.has(detail) ? tr(detail) : trDetail(info, detail));
        const error = new Error(shown);
        error.status = response.status;
        error.detail = detail;                  // the backend's own words: what the code compares (message is translated)
        if (info) { error.kind = info.kind; error.info = info; }
        throw error;
    }
 
    if (response.status === 204) return null;
    return response.json();
}
 
export const api = {
    fonts: {
        list: (refresh = false) => request(`/fonts/${refresh ? "?refresh=true" : ""}`),   // {fonts: [{family, source, polish, styles}], folder}
        user: () => request("/fonts/user"),                                                // {files: [{file, family, style, polish}], folder}
        upload: (name, data) => request("/fonts/user", { method: "POST", body: JSON.stringify({ name, data }) }),
        remove: (file) => request(`/fonts/user/${encodeURIComponent(file)}`, { method: "DELETE" }),
    },
    projects: {
        list: () => request("/projects/"),
        // {name} = rename (the project folder too), {status: "archived" | "active"} = archive / restore
        update: (projectId, payload) => request(`/projects/${projectId}`, { method: "PATCH", body: JSON.stringify(payload) }),
        // pages of the project with a run going on now: [{page_id, chapter, file_name, kind, elapsed, bubble?}]
        runs: (projectId) => request(`/projects/${projectId}/runs`),
        progress: (projectId) => request(`/projects/${projectId}/progress`),   // {total, processed, reviewed}
        // project-wide choices: {bubble_order, lettering_style} (services/project_prefs.py)
        prefs: (projectId) => request(`/projects/${projectId}/prefs`),
        setPrefs: (projectId, payload) => request(`/projects/${projectId}/prefs`, { method: "PATCH", body: JSON.stringify(payload) }),
        // find & replace in the bubbles' translations: {find, replace, mode: "word" | "prefix", keys?, apply}
        replaceTranslations: (projectId, payload) =>
            request(`/projects/${projectId}/replace-translations`, { method: "POST", body: JSON.stringify(payload) }),
        openExported: (projectId) => request(`/projects/${projectId}/open-exported`, { method: "POST" }),
        selectFolder: () => request("/projects/select-folder"),
        import: (path, projectName) =>
            request("/projects/import", { method: "POST", body: JSON.stringify({ path, projectName }) }),
        // add chapters: scan -> user picks/renames in a dialog -> import exactly that selection
        previewChapters: (projectId, path, orderMode = "auto") =>
            request(`/projects/${projectId}/chapters/preview`, { method: "POST", body: JSON.stringify({ path, order_mode: orderMode }) }),
        rescan: (projectId) => request(`/projects/${projectId}/rescan`, { method: "POST" }),
        exportPages: (projectId, payload) =>
            request(`/projects/${projectId}/export-pages`, { method: "POST", body: JSON.stringify(payload) }),
        importChapterSelection: (projectId, payload) =>
            request(`/projects/${projectId}/chapters/import`, { method: "POST", body: JSON.stringify(payload) }),
        deleteChapter: (chapterId) => request(`/projects/chapters/${chapterId}`, { method: "DELETE" }),
        deleteChapters: (chapterIds) =>
            request(`/projects/chapters/delete-many`, { method: "POST", body: JSON.stringify({ chapter_ids: chapterIds }) }),
        delete: (id) => request(`/projects/${id}`, { method: "DELETE" }),
    },
 
    settings: {
        get: () => request("/settings/"),
        update: (payload) => request("/settings/", { method: "POST", body: JSON.stringify(payload) }),
        resetToDefault: () => request("/settings/reset-to-default", { method: "POST" }),
        updateMemory: (payload) => request("/settings/memory", { method: "POST", body: JSON.stringify(payload) }),
        updateIgnorePatterns: (payload) => request("/settings/ignore-patterns", { method: "POST", body: JSON.stringify(payload) }),
        updateTranslation: (payload) => request("/settings/translation", { method: "POST", body: JSON.stringify(payload) }),
        testTranslation: () => request("/settings/test-translation", { method: "POST" }),
        // one key of the pool, by id "provider/label": a tiny translation / the models its server offers
        testKey: (id) => request("/settings/test-key", { method: "POST", body: JSON.stringify({ id }) }),
        keyModels: (id) => request("/settings/key-models", { method: "POST", body: JSON.stringify({ id }) }),
        // {keys: {"provider/label": {today, limit_day, limit_source, left, exhausted_today, ...}}} - an estimate
        keyUsage: () => request("/settings/key-usage"),
        updateOcrOptions: (payload) => request("/settings/ocr-options", { method: "POST", body: JSON.stringify(payload) }),
        updateOcrEngine: (payload) => request("/settings/ocr-engine", { method: "POST", body: JSON.stringify(payload) }),
    },
 
    pages: {
        listByProject: (projectId, includeExcluded = false) =>
            request(`/pages/by-project/${projectId}${includeExcluded ? "?include_excluded=true" : ""}`),
        get: (pageId) => request(`/pages/${pageId}`),
        imageUrl: (pageId) => `${API_BASE}/pages/${pageId}/image`,
        // the raw page (text not erased) - the editor's "Original" view
        originalUrl: (pageId) => `${API_BASE}/pages/${pageId}/original`,
        // the page with the translation typeset into the bubbles (rendered on every request)
        renderUrl: (pageId, download = false) => `${API_BASE}/pages/${pageId}/render${download ? "?download=true" : ""}`,
        // translateLater: OCR + cleaning only - the editor translates the page right after it opens (pending_translation)
        process: (pageId, translateLater = false) => request(`/pages/${pageId}/process?translate_later=${translateLater}`, { method: "POST" }),
        // translate=false: prefetch OCR + inpainting only; the page is translated when opened (fresh memory/glossary)
        processAsync: (pageId, translate = true) => request(`/pages/${pageId}/process-async?translate=${translate}`, { method: "POST" }),
        // detectRotation: true / false = the page's own whole-page-rotation choice; null = keep the stored one
        reocr: (pageId, detectRotation = null, translateLater = false) => request(`/pages/${pageId}/reocr?translate_later=${translateLater}`, {
            method: "POST", body: detectRotation === null ? undefined : JSON.stringify({ detect_rotation: detectRotation }),
        }),
        reinpaint: (pageId) => request(`/pages/${pageId}/reinpaint`, { method: "POST" }),
        // manual clean-tool rectangles (stored in the page JSON, kept by Rebuild image / Re-OCR);
        // mode: "clean" (marks inside) | "fill" (background colour) | "redraw" (AI model, when installed) |
        //       "text" (only the letters inside, each hole filled the best way found) | "text_ai" (the same letters,
        //       all redrawn by the AI model - needs it); answer: {cleanups, filled: how the new letters were filled};
        // shape: "rect" | "ellipse" (only the ellipse inside the box)
        // shape "polygon": points = [[x, y], ...] in image pixels (box = their bounding box)
        addCleanup: (pageId, box, mode = "clean", shape = "rect", points = null) =>
            request(`/pages/${pageId}/cleanups`, { method: "POST", body: JSON.stringify(points ? { box, mode, shape, points } : { box, mode, shape }) }),
        // all = every cleaned area; index = that one (0 = the oldest); neither = the last one
        removeCleanups: (pageId, all = false, index = null) =>
            request(`/pages/${pageId}/cleanups?all=${all}${index === null ? "" : `&index=${index}`}`, { method: "DELETE" }),
        // "Crop page" (js/editor-trim.js): side "above" | "below" + y (image row; null = take that side's cut back),
        // snap = move the cut into a plain band close by; {clear: true} = take both back -> {trim, y, cut, back}
        trim: (pageId, payload) => request(`/pages/${pageId}/trim`, { method: "POST", body: JSON.stringify(payload) }),
        // where a cut for a click on row y would go (reach = how far it may move, image px) -> {y, clicked, height}
        trimSnap: (pageId, y, reach) => request(`/pages/${pageId}/trim/snap?y=${encodeURIComponent(y)}&reach=${encodeURIComponent(reach)}`),
        patchBubble: (pageId, bubbleId, payload) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}`, { method: "PATCH", body: JSON.stringify(payload) }),
        // box (optional) = [x1, y1, x2, y2] the user drew: that exact area is read instead of the detected bubble
        reocrBubble: (pageId, bubbleId, box = null) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/reocr`, { method: "POST", body: box ? JSON.stringify({ box }) : undefined }),
        // right after a re-read only: text, box and lines of the bubble come back (409 after any other page edit)
        undoReocrBubble: (pageId, bubbleId) => request(`/pages/${pageId}/bubbles/${bubbleId}/reocr/undo`, { method: "POST" }),
        reorderBubbles: (pageId, payload) =>
            request(`/pages/${pageId}/bubbles/reorder`, { method: "POST", body: JSON.stringify(payload) }),
        // text given = no OCR, the bubble gets the typed text (drawn sound effects)
        // nothing = read the area (OCR); {text} = the English text typed (no OCR), translate: false = no AI asked;
        // {ownText, ownKind: "note" | "target"} = the user's own text in the target language, drawn as typed
        addBubble: (pageId, box, { text, translate, ownText, ownKind } = {}) => request(`/pages/${pageId}/bubbles`, { method: "POST",
            body: JSON.stringify(ownText !== undefined ? { box, own_text: ownText, own_kind: ownKind || "note" }
                : text === undefined ? { box } : { box, text, ...(translate === false ? { translate: false } : {}) }) }),
        // otherIds: one id or a list; order: every merged id in joining order (null = reading-order setting)
        mergeBubble: (pageId, bubbleId, otherIds, order = null) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/merge`, { method: "POST", body: JSON.stringify({ with: otherIds, order }) }),
        bubbleLines: (pageId, bubbleId) => request(`/pages/${pageId}/bubbles/${bubbleId}/lines`),
        // Lettering mode: text areas of the page, one bubble's placement, export of this page
        layout: (pageId) => request(`/pages/${pageId}/layout`),
        setLayout: (pageId, bubbleId, changes) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/layout`, { method: "PATCH", body: JSON.stringify(changes) }),
        // several texts at once ([{bubble_id, ...changes}]) = one step; how: its name in the page's log of manual work
        setLayouts: (pageId, items, how) =>
            request(`/pages/${pageId}/layout`, { method: "PATCH", body: JSON.stringify({ items, how }) }),
        // how the texts would look with these changes (nothing is saved)
        previewLayout: (pageId, items) =>
            request(`/pages/${pageId}/layout/preview`, { method: "POST", body: JSON.stringify({ items }) }),
        exportPage: (pageId, options) => request(`/pages/${pageId}/export`, { method: "POST", body: JSON.stringify(options) }),
        // target: an existing bubble id = MOVE the picked lines there (with their part of the translation)
        // translations: [first part, second part] in reading order = the user's own cut of the translation
        splitPreview: (pageId, bubbleId, newLines, target = null, translations = null) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/split`, { method: "POST", body: JSON.stringify({ new_lines: newLines, preview: true, ...(target ? { target } : {}), ...(translations ? { translations } : {}) }) }),
        splitBubble: (pageId, bubbleId, newLines, target = null, translations = null) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/split`, { method: "POST", body: JSON.stringify({ new_lines: newLines, ...(target ? { target } : {}), ...(translations ? { translations } : {}) }) }),
        mergePreview: (pageId, bubbleId, otherIds, order = null) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/merge`, { method: "POST", body: JSON.stringify({ with: otherIds, order, preview: true }) }),
        retranslateBubble: (pageId, bubbleId) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}/retranslate`, { method: "POST" }),
        status: (pageId) => request(`/pages/${pageId}/status`),
        // stop waiting for the translation of the run going on (page run / page retranslation): {cancelled: bool}
        cancelRun: (pageId) => request(`/pages/${pageId}/run/cancel`, { method: "POST" }),
        // pending: the waiting page's own translation (only the bubbles its page run left; a failure is noted in the page)
        retranslate: (pageId, overwriteEdited = false, pending = false) =>
            request(`/pages/${pageId}/retranslate?overwrite_edited=${overwriteEdited}&pending=${pending}`, { method: "POST" }),
        // the last "Retranslate page": the translations it replaced come back -> {restored, kept}
        undoRetranslate: (pageId) => request(`/pages/${pageId}/retranslate/undo`, { method: "POST" }),
        deleteBubble: (pageId, bubbleId) =>
            request(`/pages/${pageId}/bubbles/${bubbleId}`, { method: "DELETE" }),
        // page-level review: {layout: true|false, accept: true, unaccept: [bubble ids]} (js/editor-review.js)
        review: (pageId, payload) => request(`/pages/${pageId}/review`, { method: "POST", body: JSON.stringify(payload) }),
        // raw OCR readings, rejected / dropped ones and slice cuts (js/editor-ocrdebug.js)
        ocrDebug: (pageId) => request(`/pages/${pageId}/ocr-debug`),
        exclude: (pageId) => request(`/pages/${pageId}/exclude`, { method: "POST" }),
        restore: (pageId) => request(`/pages/${pageId}/restore`, { method: "POST" }),
    },
 
    system: {
        health: () => request("/system/health"),
        ocrRuntime: () => request("/system/ocr-runtime"),
        // the background load of the OCR model (js/ocr-status.js): state / retry after a failed load
        ocrStatus: () => request("/system/ocr"),
        desktopShortcut: () => request("/system/desktop-shortcut", { method: "POST" }),
        ocrRetry: () => request("/system/ocr/retry", { method: "POST" }),
        // first start (js/ocr-status.js, js/getting-started.js): models (load + download), translation keys
        setup: () => request("/system/setup"),
        modelPause: (key) => request(`/system/models/${key}/pause`, { method: "POST" }),
        modelResume: (key) => request(`/system/models/${key}/resume`, { method: "POST" }),
        // correction-memory model: state (no loading) / real test (loads it if needed, checks similarities)
        embedder: () => request("/system/embedder"),
        embedderTest: () => request("/system/embedder/test", { method: "POST" }),
        // Settings > Storage & uninstall: places + sizes; delete only caches / logs / spare copies (by item id)
        storage: () => request("/system/storage"),
        storageDelete: (id) => request("/system/storage/delete", { method: "POST", body: JSON.stringify({ id }) }),
        uninstallStart: (lang) => request("/system/uninstall/start", { method: "POST", body: JSON.stringify({ lang }) }),
        // Study results page (research.html): run folders of <app root>/research; files at /system/research/{run}/{file}
        researchRuns: () => request("/system/research"),
        // interface languages (Settings > Appearance > Language; the pages load one through js/i18n.js)
        languages: () => request("/system/lang"),
        languageCreate: (code, language, locale) =>
            request("/system/lang", { method: "POST", body: JSON.stringify({ code, language, locale }) }),
        languageFill: (code) => request(`/system/lang/${encodeURIComponent(code)}/fill`, { method: "POST" }),
        languageDelete: (code) => request(`/system/lang/${encodeURIComponent(code)}/delete`, { method: "POST" }),
        languageFolder: () => request("/system/lang/open-folder", { method: "POST" }),
        // optional AI redraw model (Settings > Add-ons): state / start the one-time download / stop it
        lama: () => request("/system/lama"),
        lamaInstall: () => request("/system/lama/install", { method: "POST" }),
        lamaCancel: () => request("/system/lama/cancel", { method: "POST" }),
        changelog: () => request("/system/changelog"),
        openPath: (path) => request("/system/open-path", { method: "POST", body: JSON.stringify({ path }) }),
        tailLog: (lines = 200, errorsOnly = false) =>
            request(`/system/tail-log?lines=${lines}&errors_only=${errorsOnly}`),
        // export / import everything (moving to another computer)
        pickSaveFile: (defaultName) => request(`/system/pick-save-file?default_name=${encodeURIComponent(defaultName)}`),
        pickOpenFile: () => request("/system/pick-open-file"),
        exportAll: (payload) => request("/system/export", { method: "POST", body: JSON.stringify(payload) }),
        inspectBackup: (path) => request("/system/import/inspect", { method: "POST", body: JSON.stringify({ path }) }),
        unlockBackup: (path, password) => request("/system/import/unlock", { method: "POST", body: JSON.stringify({ path, password }) }),
        importBackup: (payload) => request("/system/import", { method: "POST", body: JSON.stringify(payload) }),
        job: (jobId) => request(`/system/jobs/${jobId}`),
        jobControl: (jobId, action) => request(`/system/jobs/${jobId}/${action}`, { method: "POST" }),   // pause | resume | cancel
        latestJob: () => request("/system/jobs/latest"),                      // {job}: the last export / import of all data, or null
    },
 
    corrections: {
        save: (pageId, bubbleId, payload) =>
            request(`/corrections/pages/${pageId}/bubbles/${bubbleId}`, {
                method: "POST",
                body: JSON.stringify(payload),
            }),
        listByProject: (projectId) => request(`/corrections/by-project/${projectId}`),
        delete: (correctionId) => request(`/corrections/${correctionId}`, { method: "DELETE" }),
        export: (projectId) => request(`/corrections/export/${projectId}`),
        import: (projectId, payload) => request(`/corrections/import/${projectId}`, { method: "POST", body: JSON.stringify(payload) }),
        usage: (correctionId) => request(`/corrections/${correctionId}/usage`),
        reembed: (projectId) => request(`/corrections/reembed/${projectId}`, { method: "POST" }),
        edit: (correctionId, finalTranslation) =>
            request(`/corrections/${correctionId}`, { method: "PATCH", body: JSON.stringify({ final_translation: finalTranslation }) }),
        // payload: {find, replace, mode: "word" | "prefix", ids?: [...], apply: bool} - apply=false is a preview
        replace: (projectId, payload) =>
            request(`/corrections/replace/${projectId}`, { method: "POST", body: JSON.stringify(payload) }),
        // what the memory contributed to this bubble's latest AI translation (editor panel)
        usedFor: (pageId, bubbleId) => request(`/corrections/used/${pageId}/${encodeURIComponent(bubbleId)}`),
    },
 
    glossary: {
    listByProject: (projectId) => request(`/glossary/by-project/${projectId}`),
    add: (projectId, payload) => request(`/glossary/by-project/${projectId}`, { method: "POST", body: JSON.stringify(payload) }),
    delete: (termId) => request(`/glossary/${termId}`, { method: "DELETE" }),
    suggestions: (projectId, minOccurrences = 2) => request(`/glossary/suggestions/${projectId}?min_occurrences=${minOccurrences}`),
    suggestionsLlm: (projectId) => request(`/glossary/suggestions/${projectId}/llm`, { method: "POST" }),
    // research log of the editor's "Add to glossary?" box (models.GlossarySuggestionLog): rows shown -> {ids}, then
    // one outcome per row (Add is recorded by add itself, through suggestion_log_id)
    logSuggestionsShown: (projectId, payload) =>
        request(`/glossary/suggestion-log/${projectId}`, { method: "POST", body: JSON.stringify(payload) }),
    logSuggestionOutcome: (logId, outcome) =>
        request(`/glossary/suggestion-log/entry/${logId}`, { method: "POST", body: JSON.stringify({ outcome }) }),
    usage: (termId) => request(`/glossary/${termId}/usage`),
    export: (projectId) => request(`/glossary/export/${projectId}`),
    import: (projectId, payload) => request(`/glossary/import/${projectId}`, { method: "POST", body: JSON.stringify(payload) }),
    },
 
    logs: {
    listByProject: (projectId) => request(`/logs/by-project/${projectId}`),
    export: (projectId) => request(`/logs/export/${projectId}`),
    },
};