/**
 * @file frontend/js/replace-dialog.js
 * @description Find & replace in the TRANSLATIONS of the whole project (editor > More, project page): a term the
 * user changed their mind about ("ŻELAZNY SMOK" -> "STALOWY SMOK") after it was accepted on many pages.
 * Preview first - every bubble that would change, with a diff and a tick box - then "Replace in N bubbles".
 * The same words can be replaced in the correction memory too (its own find & replace, /corrections/replace), so new
 * translations stop getting the old term as an example. Backend: services/translation_replace.py.
 */

import { api } from "./api.js";
import { diffHtml } from "./diff.js";
import { _, _n, _h } from "./lang.js";

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text ?? "";
    return div.innerHTML;
}

/**
 * onDone(changedKeys) runs after a replacement (the editor reloads its page). initialReplace / initialMode + a
 * non-empty initialFind open the dialog with the preview already shown (the editor's "Add to glossary?" box: the old
 * form of a term just added, still on other pages).
 */
export function openReplaceDialog(projectId, { onDone = null, initialFind = "", initialReplace = "", initialMode = "" } = {}) {
    const dlg = document.createElement("dialog");
    dlg.className = "import-dialog replace-dialog";
    dlg.addEventListener("close", () => dlg.remove());
    dlg.innerHTML = `
        <h2 style="margin:0;">${_h("Find & replace in translations")}</h2>
        <p class="text-muted" style="margin:0;">${_h("Every page of the project. The AI drafts stay as they were (the History still compares against them); replaced bubbles count as edited by you.")}</p>
        <div class="replace-form">
            <input type="text" id="rpFind" placeholder="${_h("Find (e.g. ŻELAZNY SMOK)")}" spellcheck="false" value="${escapeHtml(initialFind)}">
            <span>&rarr;</span>
            <input type="text" id="rpReplace" placeholder="${_h("Replace with (e.g. STALOWY SMOK)")}" spellcheck="false" value="${escapeHtml(initialReplace)}">
            <select id="rpMode" title="${_h("Whole words: only exactly these words. Word + its forms: also the word with Polish endings (WIWERN, WIWERNY, WIWERNAMI - each keeps its ending)")}">
                <option value="word">${_h("Whole words")}</option>
                <option value="prefix">${_h("Word + its inflected forms")}</option>
            </select>
            <button type="button" id="rpPreview" class="primary">${_h("Preview")}</button>
        </div>
        <div id="rpBody" class="replace-body"><p class="text-muted">${_h("Type what to find and press Preview (Enter).")}</p></div>
        <label class="checkbox-label hidden" id="rpMemoryRow"><input type="checkbox" id="rpMemory" checked> <span id="rpMemoryText"></span></label>
        <div class="import-footer">
            <button type="button" data-act="close">${_h("Close")}</button>
            <button type="button" class="primary" id="rpApply" disabled>${_h("Replace")}</button>
        </div>`;
    document.body.appendChild(dlg);
    const $ = (sel) => dlg.querySelector(sel);
    let changes = [];
    let memoryCount = 0;

    const payload = () => ({ find: $("#rpFind").value.trim(), replace: $("#rpReplace").value, mode: $("#rpMode").value });

    function picked() {
        return [...dlg.querySelectorAll(".rp-row input:checked")].map((c) => c.dataset.key);
    }

    function updateApply() {
        const n = picked().length;
        $("#rpApply").disabled = !n && !(memoryCount && $("#rpMemory").checked);
        $("#rpApply").textContent = n ? _n(n, "Replace in {n} bubble", "Replace in {n} bubbles")
            : memoryCount ? _("Replace in memory only") : _("Replace");
        const unreviewed = changes.filter((c) => !c.reviewed && picked().includes(c.key)).length;
        $("#rpUnreviewed")?.classList.toggle("hidden", !unreviewed);
        if ($("#rpUnreviewed")) {
            $("#rpUnreviewed").textContent = _n(unreviewed,
                "{n} not reviewed yet - after the replacement it shows the \"edited\" marker",
                "{n} not reviewed yet - after the replacement they show the \"edited\" marker");
        }
    }

    async function preview() {
        const p = payload();
        if (p.find.length < 2) { $("#rpBody").innerHTML = `<p class="import-error">${_h("Type at least 2 characters to find.")}</p>`; return; }
        $("#rpBody").innerHTML = `<p class="text-muted">${_h("Searching every page...")}</p>`;
        $("#rpApply").disabled = true;
        let mem = { count: 0 };
        try {
            [{ changes }, mem] = await Promise.all([
                api.projects.replaceTranslations(projectId, { ...p, apply: false }),
                api.corrections.replace(projectId, { ...p, apply: false }).catch(() => ({ count: 0 })),
            ]);
        } catch (e) {
            $("#rpBody").innerHTML = `<p class="import-error">${escapeHtml(e.message)}</p>`;
            return;
        }
        memoryCount = mem.count || 0;
        $("#rpMemoryRow").classList.toggle("hidden", !memoryCount);
        $("#rpMemoryText").textContent = _n(memoryCount,
            "Also in the correction memory ({n} entry) - so new translations do not get the old words as an example",
            "Also in the correction memory ({n} entries) - so new translations do not get the old words as an example");
        if (!changes.length) {
            $("#rpBody").innerHTML = `<p class="text-muted">${p.mode === "word"
                ? _h("No translation contains \"{find}\" as a whole word - try \"Word + its inflected forms\".", { find: escapeHtml(p.find) })
                : _h("No translation contains \"{find}\".", { find: escapeHtml(p.find) })}</p>`;
            updateApply();
            return;
        }
        $("#rpBody").innerHTML = `
            <div class="rp-head"><label class="checkbox-label"><input type="checkbox" id="rpAll" checked> ${escapeHtml(_n(changes.length, "{n} bubble", "{n} bubbles"))}</label>
                <span class="import-error hidden" id="rpUnreviewed"></span></div>
            <div class="rp-list">${changes.map((c) => `
                <label class="rp-row">
                    <input type="checkbox" data-key="${escapeHtml(c.key)}" checked>
                    <span class="rp-where">${escapeHtml(c.chapter)} &middot; ${escapeHtml(c.file_name.replace(/\.[^.]+$/, ""))} &middot; #${c.bubble_no}${c.reviewed ? "" : ` <span class="badge" title="${_h("Not reviewed in the editor yet")}">${_h("not reviewed")}</span>`}</span>
                    <span class="rp-text">${diffHtml(c.before, c.after, escapeHtml)}</span>
                </label>`).join("")}</div>`;
        $("#rpAll").addEventListener("change", (e) => {
            dlg.querySelectorAll(".rp-row input").forEach((c) => { c.checked = e.target.checked; });
            updateApply();
        });
        dlg.querySelectorAll(".rp-row input").forEach((c) => c.addEventListener("change", updateApply));
        updateApply();
    }

    async function apply() {
        const p = payload();
        const keys = picked();
        $("#rpApply").disabled = true;
        try {
            let done = 0, mem = 0;
            if (keys.length) done = (await api.projects.replaceTranslations(projectId, { ...p, keys, apply: true })).count;
            if (memoryCount && $("#rpMemory").checked) mem = (await api.corrections.replace(projectId, { ...p, apply: true })).count;
            const text = _n(keys.length, "Replaced in {n} bubble.", "Replaced in {n} bubbles.")
                + (mem ? ` ${_n(mem, "Also in {n} memory entry.", "Also in {n} memory entries.")}` : "");
            $("#rpBody").innerHTML = `<p>${escapeHtml(text)}</p>`;
            $("#rpMemoryRow").classList.add("hidden");
            memoryCount = 0;
            changes = [];
            $("#rpApply").textContent = _("Replace");
            onDone?.(keys, done);
        } catch (e) {
            $("#rpBody").insertAdjacentHTML("afterbegin", `<p class="import-error">${_h("Replace failed: {error}", { error: escapeHtml(e.message) })}</p>`);
            updateApply();
        }
    }

    $("#rpPreview").addEventListener("click", preview);
    ["#rpFind", "#rpReplace"].forEach((s) => $(s).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); preview(); } }));
    $("#rpMode").addEventListener("change", () => { if (changes.length || $("#rpFind").value.trim()) preview(); });
    $("#rpMemory").addEventListener("change", updateApply);
    $("#rpApply").addEventListener("click", apply);
    dlg.querySelector('[data-act="close"]').addEventListener("click", () => dlg.close());
    if (initialMode) $("#rpMode").value = initialMode;
    dlg.showModal();
    $("#rpFind").focus();
    if (initialFind && initialReplace) preview();
}
