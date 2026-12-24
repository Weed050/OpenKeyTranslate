/**
 * @file frontend/js/memory.js
 * @description Correction-memory browser (the "TM analytics" panel):
 * lists every stored Correction for a project; an entry can be edited in place or deleted, and a find & replace
 * fixes a term across many entries at once (WIWERN -> WYWERN). Also owns the Corrections/Glossary tab switcher
 * shared with glossary.js.
 *
 * URL parameters (the editor opens this page in a new tab):
 *   ?project=1&correction=12                              open, highlight and scroll to entry 12
 *   ?project=1&find=WIWERN&replace=WYWERN&mode=prefix     prefill the find & replace and show its preview
 */
 
import { api } from "./api.js";
import { renderSidebar } from "./nav.js";
import { diffHtml } from "./diff.js";
 
import { askOk, notify } from "./dialogs.js";
// escHtml escapes quotes too: escapeHtml(...) also goes into value="..." / title="..." (js/editor-shared.js)
import { ready, _, _n, _h, locale, escHtml as escapeHtml } from "./lang.js";
const params = new URLSearchParams(window.location.search);
const projectId = params.get("project");
 
// js/lang.js: the page starts once the language file is in (a DOMContentLoaded listener could miss the event)
ready.then(() => {
    renderSidebar(projectId);
    setupTabs();
    if (!projectId) {
        document.getElementById("noProject").classList.remove("hidden");
        return;
    }
    loadCorrections().then(applyUrlTargets);
});
 
function setupTabs() {
    const buttons = document.querySelectorAll(".tab-btn");
    buttons.forEach((btn) => {
        btn.addEventListener("click", () => {
            buttons.forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            document.getElementById("correctionsTab").classList.toggle("hidden", btn.dataset.tab !== "corrections");
            document.getElementById("glossaryTab").classList.toggle("hidden", btn.dataset.tab !== "glossary");
        });
    });
}
 
let allCorrections = [];
const usageCache = new Map();
const SORT_KEY = "okt-memory-sort";          // one of COLUMN_SORTS (column headers above the list)
const CHUNK = 200;                           // rows drawn at once ("Show more" for the rest)
const COLUMN_SORTS = { text: ["text_asc", "text_desc"], kind: ["kind_asc", "kind_desc"], used: ["most_used", "least_used"],
                       saved: ["newest", "oldest"] };
let sortMode = (() => { try { return localStorage.getItem(SORT_KEY) || "newest"; } catch { return "newest"; } })();
let shownCount = CHUNK;
 
async function loadCorrections() {
    const listEl = document.getElementById("correctionList");
    try {
        allCorrections = await api.corrections.listByProject(projectId);
    } catch (e) {
        listEl.innerHTML = `<p class="text-muted">${_h("Couldn't load corrections: {error}", { error: escapeHtml(e.message) })}</p>`;
        return;
    }

    updateCountBadge();

    if (!allCorrections.length) {
        listEl.innerHTML = `<p class="text-muted">${_h("No corrections stored yet for this project.")}</p>`;
        return;
    }

    renderList();
}

function updateCountBadge() {
    const approvedCount = allCorrections.filter((c) => c.kind === "approved").length;
    const correctedCount = allCorrections.length - approvedCount;
    document.getElementById("correctionsCountBadge").textContent =
        `${_n(correctedCount, "{n} corrected", "{n} corrected")}, ${_n(approvedCount, "{n} approved", "{n} approved")}`;
}

/** Badge of an entry's kind: the stored code ("corrected" / "approved") shown in the interface language. */
const KIND_BADGE = {
    corrected: [_("corrected"), _("The AI text was changed - ranked first, the AI text is shown to the model as rejected")],
    approved: [_("approved"), _("Accepted unchanged - a plain translation-memory entry")],
};

function renderList() {
    const listEl = document.getElementById("correctionList");
    const query = (document.getElementById("memorySearchInput").value || "").toLowerCase();
    if (!Object.values(COLUMN_SORTS).flat().includes(sortMode)) sortMode = "newest";
    const kindFilter = document.getElementById("memoryKindSelect")?.value || "all";
 
    let items = allCorrections.filter((c) =>
        (kindFilter === "all" || (c.kind || "corrected") === kindFilter) && (
        !query ||
        c.source_text.toLowerCase().includes(query) ||
        c.final_translation.toLowerCase().includes(query))
    );
 
    const cmpText = (a, b) => a.final_translation.localeCompare(b.final_translation, "pl", { sensitivity: "base" });
    const kindRank = (c) => ((c.kind || "corrected") === "corrected" ? 0 : 1);
    const sorters = {
        newest: (a, b) => new Date(b.created_at) - new Date(a.created_at),
        oldest: (a, b) => new Date(a.created_at) - new Date(b.created_at),
        most_used: (a, b) => (b.reuse_count || 0) - (a.reuse_count || 0),
        least_used: (a, b) => (a.reuse_count || 0) - (b.reuse_count || 0),
        text_asc: cmpText,
        text_desc: (a, b) => cmpText(b, a),
        kind_asc: (a, b) => kindRank(a) - kindRank(b) || cmpText(a, b),
        kind_desc: (a, b) => kindRank(b) - kindRank(a) || cmpText(a, b),
    };
    items = [...items].sort(sorters[sortMode] || sorters.newest);
    markSortedColumn(sortMode);
 
    listEl.innerHTML = "";
    const more = document.getElementById("correctionMore");
    if (!items.length) {
        listEl.innerHTML = `<p class="text-muted">${_h("No corrections match \"{query}\".", { query: escapeHtml(query) })}</p>`;
        more.classList.add("hidden");
        return;
    }
    // drawn in chunks: a long memory (thousands of entries) does not build every row at once
    items.slice(0, shownCount).forEach((c) => listEl.appendChild(correctionRow(c)));
    const left = items.length - Math.min(shownCount, items.length);
    more.classList.toggle("hidden", left <= 0);
    document.getElementById("correctionMoreBtn").textContent = _n(Math.min(CHUNK, left), "Show {n} more", "Show {n} more");
    document.getElementById("correctionMoreBtn").onclick = () => { shownCount += CHUNK; renderList(); };
    document.getElementById("correctionMoreNote").textContent = _("{shown} of {total} shown", { shown: Math.min(shownCount, items.length), total: items.length });
}
 
function correctionRow(c) {
    const details = document.createElement("details");
    details.className = "item-row cols";
    details.dataset.correctionId = c.id;
    details.innerHTML = `
        <summary>
            <span class="cell main"><span title="${escapeHtml(c.final_translation)}">${escapeHtml(c.final_translation)}</span>
                ${c.edited_at ? `<span class="badge" title="${_h("Edited on the Memory page {date}. First saved as: {text}", { date: escapeHtml(formatDate(c.edited_at)), text: escapeHtml(c.final_before_edit || "") })}">${_h("edited")}</span>` : ""}</span>
            <span class="cell">${(() => {
                const [label, tip] = KIND_BADGE[c.kind === "approved" ? "approved" : "corrected"];
                return `<span class="badge" title="${escapeHtml(tip)}">${escapeHtml(label)}</span>`;
            })()}</span>
            <span class="cell num" title="${_h("Times used as a hint")}">${c.reuse_count || 0}×</span>
            <span class="cell num" title="${escapeHtml(formatDate(c.created_at))}">${escapeHtml(shortDate(c.created_at))}</span>
        </summary>
        <div class="item-body">
            <div>
                <div class="field-label">${_h("Source (EN)")}</div>
                <div class="field-value">${escapeHtml(c.source_text)}</div>
            </div>
            <div>
                <div class="field-label">${_h("AI's original proposal")}</div>
                <div class="field-value">${escapeHtml(c.ai_translation || _("(none)"))}</div>
            </div>
            <div>
                <div class="field-label">${_h("Final translation")}</div>
                <div class="field-value" data-final>${escapeHtml(c.final_translation)}</div>
                <div class="hidden" data-edit-box>
                    <textarea rows="2" lang="pl" data-edit-input style="width:100%;">${escapeHtml(c.final_translation)}</textarea>
                    <div style="display:flex; gap:8px; margin-top:6px;">
                        <button class="primary" data-edit-save>${_h("Save")}</button>
                        <button data-edit-cancel>${_h("Cancel")}</button>
                    </div>
                </div>
            </div>
            ${c.final_before_edit ? `<div class="text-muted" style="font-size:11px;">${_h("First saved as: {text}", { text: escapeHtml(c.final_before_edit) })}</div>` : ""}
            <div class="text-muted" style="font-size:11px;">${_h("Saved {date}", { date: escapeHtml(formatDate(c.created_at)) })}</div>
            <div style="display:flex; gap:8px;">
                <button class="copy-btn usage-toggle" data-usage="${c.id}">${_h("Show usage ({n})", { n: c.reuse_count || 0 })}</button>
                <button data-edit title="${_h("Change the stored final translation (the English source and its search vector stay)")}">${_h("Edit")}</button>
                <button class="danger" data-id="${c.id}">${_h("Delete from memory")}</button>
            </div>
            <div class="usage-panel hidden" id="usage-${c.id}"></div>
        </div>
    `;
    details.querySelector("button.danger").addEventListener("click", (event) => {
        event.preventDefault();
        deleteCorrection(c.id, details);
    });
    details.querySelector("[data-usage]").addEventListener("click", (event) => {
        event.preventDefault();
        toggleUsage(c.id);
    });
    setupInlineEdit(details, c);
    return details;
}

function setupInlineEdit(details, c) {
    const view = details.querySelector("[data-final]");
    const box = details.querySelector("[data-edit-box]");
    const input = details.querySelector("[data-edit-input]");
    const toggle = (editing) => {
        view.classList.toggle("hidden", editing);
        box.classList.toggle("hidden", !editing);
        if (editing) input.focus();
    };
    details.querySelector("[data-edit]").addEventListener("click", (event) => {
        event.preventDefault();
        input.value = c.final_translation;
        toggle(true);
    });
    details.querySelector("[data-edit-cancel]").addEventListener("click", (event) => {
        event.preventDefault();
        toggle(false);
    });
    details.querySelector("[data-edit-save]").addEventListener("click", async (event) => {
        event.preventDefault();
        const value = input.value.trim();
        if (!value) {
            notify(_("The translation must not be empty - use 'Delete from memory' instead."));
            return;
        }
        try {
            const result = await api.corrections.edit(c.id, value);
            if (c.final_before_edit == null && value !== c.final_translation) c.final_before_edit = c.final_translation;
            c.final_translation = result.final_translation;
            c.kind = result.kind;
            c.edited_at = result.edited_at;
            const fresh = correctionRow(c);
            fresh.open = true;
            details.replaceWith(fresh);
            updateCountBadge();
        } catch (e) {
            notify(_("Save failed: {error}", { error: e.message }));
        }
    });
}

/* -------- deep links from the editor: ?correction=ID, ?find=..&replace=..&mode=.. -------- */

function applyUrlTargets() {
    const targetId = params.get("correction");
    if (targetId && !document.querySelector(`[data-correction-id="${CSS.escape(targetId)}"]`)) {
        shownCount = Infinity;                // the entry may be further down than the first chunk
        renderList();
    }
    if (targetId) {
        const row = document.querySelector(`[data-correction-id="${CSS.escape(targetId)}"]`);
        if (row) {
            row.open = true;
            row.style.outline = "2px solid var(--accent, #6c8cff)";
            row.scrollIntoView({ block: "center" });
        } else {
            notify(_("Memory entry #{id} no longer exists (it was deleted).", { id: targetId }));
        }
    }
    if (params.get("find")) {
        document.getElementById("replaceFindInput").value = params.get("find");
        document.getElementById("replaceWithInput").value = params.get("replace") || "";
        document.getElementById("replaceModeSelect").value = params.get("mode") === "word" ? "word" : "prefix";
        setReplacePanel(true);
        document.getElementById("memoryReplaceBox").scrollIntoView({ block: "start" });
        previewReplace();
    }
}

/* ---------------------------- find & replace ---------------------------- */

/*
 * A TOOL, not a memory entry: opened from the toolbar button into its own accented panel. It used to be a collapsed
 * row styled exactly like the entries below it, so it read as one more stored hint and was easy to miss.
 */
function setReplacePanel(open) {
    document.getElementById("memoryReplaceBox").classList.toggle("hidden", !open);
    const toggle = document.getElementById("replaceToggleBtn");
    toggle.classList.toggle("active", open);
    toggle.setAttribute("aria-expanded", String(open));
    if (open) document.getElementById("replaceFindInput").focus();
}

document.getElementById("replaceToggleBtn")?.addEventListener("click", () =>
    setReplacePanel(document.getElementById("memoryReplaceBox").classList.contains("hidden")));
document.getElementById("replaceCloseBtn")?.addEventListener("click", () => setReplacePanel(false));
document.getElementById("replaceHelpBtn")?.addEventListener("click", () => window.oktHelp?.open("memory"));

function replacePayload() {
    return {
        find: document.getElementById("replaceFindInput").value.trim(),
        replace: document.getElementById("replaceWithInput").value.trim(),
        mode: document.getElementById("replaceModeSelect").value,
    };
}

async function previewReplace() {
    const out = document.getElementById("replacePreview");
    const payload = replacePayload();
    if (payload.find.length < 2) {
        out.innerHTML = `<p class="text-muted">${_h("Type at least 2 characters to search for.")}</p>`;
        return;
    }
    let result;
    try {
        result = await api.corrections.replace(projectId, { ...payload, apply: false });
    } catch (e) {
        out.innerHTML = `<p class="text-muted">${_h("Preview failed: {error}", { error: escapeHtml(e.message) })}</p>`;
        return;
    }
    if (!result.count) {
        out.innerHTML = `<p class="text-muted">${_h("No stored translation contains \"{find}\".", { find: escapeHtml(payload.find) })}</p>`;
        return;
    }
    out.innerHTML = `
        <div class="text-muted" style="margin:6px 0;">${_n(result.count, "{n} entry would change:", "{n} entries would change:")}</div>
        ${result.changes.map((ch) => `
            <label class="usage-row" style="display:flex; gap:8px; align-items:flex-start;">
                <input type="checkbox" data-replace-id="${ch.id}" checked>
                <span>
                    <span class="text-muted" style="font-size:11px;">${escapeHtml(ch.source_text)}</span><br>
                    ${diffHtml(ch.before, ch.after, escapeHtml)}
                </span>
            </label>`).join("")}
        <button class="primary" id="replaceApplyBtn" style="margin-top:8px;">${_h("Replace in selected entries")}</button>`;
    document.getElementById("replaceApplyBtn").addEventListener("click", () => applyReplace(payload));
}

async function applyReplace(payload) {
    const ids = [...document.querySelectorAll("[data-replace-id]")]
        .filter((box) => box.checked).map((box) => Number(box.dataset.replaceId));
    if (!ids.length) {
        notify(_("Nothing selected."));
        return;
    }
    const question = _n(ids.length, "Change {n} memory entry: \"{find}\" -> \"{replace}\"?",
        "Change {n} memory entries: \"{find}\" -> \"{replace}\"?", { find: payload.find, replace: payload.replace });
    if (!(await askOk(question, { ok: _("Change") }))) return;
    try {
        const result = await api.corrections.replace(projectId, { ...payload, ids, apply: true });
        document.getElementById("replacePreview").innerHTML =
            `<p class="text-muted">${_n(result.count, "Changed {n} entry.", "Changed {n} entries.")}</p>`;
        await loadCorrections();
    } catch (e) {
        notify(_("Replace failed: {error}", { error: e.message }));
    }
}

document.getElementById("replacePreviewBtn")?.addEventListener("click", previewReplace);
document.getElementById("replaceFindInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") previewReplace(); });
document.getElementById("replaceWithInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") previewReplace(); });
 
async function toggleUsage(correctionId) {
    const panel = document.getElementById(`usage-${correctionId}`);
    if (!panel) return;
 
    if (!panel.classList.contains("hidden")) {
        panel.classList.add("hidden");
        return;
    }
 
    panel.classList.remove("hidden");
    if (usageCache.has(correctionId)) {
        renderUsage(panel, usageCache.get(correctionId));
        return;
    }
 
    panel.innerHTML = `<p class="usage-empty">${_h("Loading...")}</p>`;
    try {
        const usage = await api.corrections.usage(correctionId);
        usageCache.set(correctionId, usage);
        renderUsage(panel, usage);
    } catch (e) {
        panel.innerHTML = `<p class="usage-empty">${_h("Couldn't load usage: {error}", { error: escapeHtml(e.message) })}</p>`;
    }
}

function renderUsage(panel, usage) {
    if (!usage.length) {
        panel.innerHTML = `<p class="usage-empty">${_h("Never used as a hint yet.")}</p>`;
        return;
    }
    panel.innerHTML = usage.map((u) => {
        const hasZeroShot = u.zero_shot_output != null;
        const hasFinal = u.final_correction != null;
        return `
        <div class="usage-row">
            <div class="usage-source"><strong>${escapeHtml(u.source_text)}</strong> <span class="badge" title="${_h("Similarity to this correction's source text")}">${_h("{pct}% match", { pct: Math.round((u.similarity_score || 0) * 100) })}</span></div>

            ${hasZeroShot ? `
            <div class="usage-variant">
                <span class="usage-variant-label">${_h("Without hint (zero-shot):")}</span>
                <span>${escapeHtml(u.zero_shot_output)}</span>
            </div>` : ""}

            <div class="usage-variant">
                <span class="usage-variant-label">${_h("With this hint (shown in the editor):")}</span>
                <span>${escapeHtml(u.memory_injected_output)}</span>
            </div>

            ${hasFinal ? `
            <div class="usage-variant">
                <span class="usage-variant-label">${_h("Final edit of this line:")}</span>
                <span>${diffHtml(u.memory_injected_output, u.final_correction, escapeHtml)}</span>
            </div>` : `<div class="usage-variant text-muted">${_h("Not corrected yet - hint was accepted as-is (or the line hasn't been saved).")}</div>`}

            <div class="text-muted" style="font-size:10px;">${_h("Page #{id} · {date}", { id: u.page_id, date: escapeHtml(formatDate(u.created_at)) })}</div>
        </div>
    `}).join("");
}
 
async function deleteCorrection(id, rowEl) {
    if (!(await askOk(_("Remove this correction from memory? It will no longer be suggested as a hint."), { ok: _("Remove"), danger: true }))) return;
    try {
        await api.corrections.delete(id);
        rowEl.remove();
        allCorrections = allCorrections.filter((c) => c.id !== id);
        usageCache.delete(id);
        updateCountBadge();
    } catch (e) {
        notify(_("Delete failed: {error}", { error: e.message }));
    }
}

function formatDate(iso) {
    if (!iso) return _("unknown date");
    return new Date(iso).toLocaleString(locale());
}

document.getElementById("memorySearchInput")?.addEventListener("input", () => { shownCount = CHUNK; renderList(); });

/* column headers: first click = the natural direction, second click = reversed (the old sort dropdown is gone -
   it offered exactly these orders) */
document.querySelectorAll("#correctionCols button[data-sort]").forEach((btn) => btn.addEventListener("click", () => {
    const [first, second] = COLUMN_SORTS[btn.dataset.sort];
    sortMode = sortMode === first ? second : first;
    try { localStorage.setItem(SORT_KEY, sortMode); } catch { /* this visit only */ }
    shownCount = CHUNK;
    renderList();
}));

function markSortedColumn(mode) {
    document.querySelectorAll("#correctionCols button[data-sort]").forEach((btn) => {
        const pair = COLUMN_SORTS[btn.dataset.sort];
        const i = pair.indexOf(mode);
        btn.classList.toggle("sorted", i >= 0);
        btn.querySelector(".arrow").textContent = i < 0 ? "" : i === 0 ? "\u25BE" : "\u25B4";
    });
}

/** "4 Nov 2026" - the full date + time stays in the tooltip. */
function shortDate(iso) {
    return iso ? new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) : "";
}
 
document.getElementById("exportMemoryBtn")?.addEventListener("click", async () => {
    const data = await api.corrections.export(projectId);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `corrections_${data.project_name}.json`;
    a.click();
    URL.revokeObjectURL(url);
});
 
document.getElementById("importMemoryBtn")?.addEventListener("click", () => {
    document.getElementById("importMemoryFile").click();
});
document.getElementById("importMemoryFile")?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
        const payload = JSON.parse(await file.text());
        const result = await api.corrections.import(projectId, payload);
        notify(_n(result.added, "{n} correction imported.", "{n} corrections imported."));
        loadCorrections();
    } catch (err) {
        notify(_("Import failed: {error}", { error: err.message }));
    }
    e.target.value = "";
});

document.getElementById("memoryKindSelect")?.addEventListener("change", () => { shownCount = CHUNK; renderList(); });

document.getElementById("reembedMemoryBtn")?.addEventListener("click", async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
        const result = await api.corrections.reembed(projectId);
        notify(_n(result.count, "Search vectors recomputed for {n} entry.", "Search vectors recomputed for {n} entries."));
    } catch (e) {
        notify(_("Re-embed failed: {error}", { error: e.message }));
    } finally {
        btn.disabled = false;
    }
});
