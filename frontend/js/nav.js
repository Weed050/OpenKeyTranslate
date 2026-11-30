/**
 * @file frontend/js/nav.js
 * @description Shared sidebar: project switcher (grouped Active/Archived,
 * currently-open project highlighted). Every page calls renderSidebar()
 * once on load, passing the project id it's currently showing (if any).
 *
 * Each project has a "..." (shown when the mouse is over it): rename, archive / restore, open folder, delete
 * (js/project-menu.js, since 22.11.2026). Archived projects are listed apart under "Archived".
 */
 
import { api } from "./api.js";
import { openProjectMenu, PROJECTS_CHANGED } from "./project-menu.js";
import { watchOcrLoad } from "./ocr-status.js";
import { _, _n, _h } from "./lang.js";

/**
 * Keep the place in the page over a reload (F5) and Back / Forward. The pages scroll inside <main class="main-content">,
 * not the window, so the browser's own scroll restoration does nothing - and their lists are built after a fetch, so
 * the old position does not exist yet when the page appears. The position is saved per page (path + query) in
 * sessionStorage when the page is left and put back while the page builds itself; any scrolling by the user (wheel,
 * keys, touch, the scroll bar) or 6 seconds stop the attempt. A normal link click opens a page at the top, and an
 * address with #section opened from a link goes to that section instead (F5 / Back keep the place even with one).
 *
 * The place is remembered as an ANCHOR - the element with an id nearest to the top of the view and how far it was from
 * the top - not only as pixels: on Settings the cards above fill in one after another (key list, OCR runtime, fonts),
 * so a pixel position put back early drifted down card by card (Translation -> OCR engine -> bubble handling). While
 * the page is still growing, the anchor is put back after every change of size.
 */
function keepScrollOnReload() {
    const scroller = document.querySelector(".main-content:not(.no-scroll)");
    if (!scroller) return;
    const key = `okt-scroll:${location.pathname}${location.search}`;
    const viewTop = () => scroller.getBoundingClientRect().top;

    // a sticky / fixed element (Settings' "On this page" list) is always at the top of the view - as an anchor it
    // meant "scroll so that it is at the top", which is true at scroll 0: the page went back to the top
    const pinned = (el) => {
        for (let e = el; e && e !== scroller; e = e.parentElement) {
            const pos = getComputedStyle(e).position;
            if (pos === "sticky" || pos === "fixed") return true;
        }
        return false;
    };

    /** The element under the top edge of the view (the smallest one that spans it), else the one nearest to it. */
    function currentAnchor() {
        const top = viewTop() + 1;
        let covering = null;
        let nearest = null;
        let nearestDist = Infinity;
        for (const el of scroller.querySelectorAll("[id]")) {
            const r = el.getBoundingClientRect();
            if (!r.height || pinned(el)) continue;
            if (r.top <= top && r.bottom > top) {
                if (!covering || r.height < covering.getBoundingClientRect().height) covering = el;
            } else if (Math.abs(r.top - top) < nearestDist) {
                nearest = el;
                nearestDist = Math.abs(r.top - top);
            }
        }
        const best = covering || nearest;
        return best ? { id: best.id, delta: Math.round(best.getBoundingClientRect().top - viewTop()) } : null;
    }

    window.addEventListener("pagehide", () => {
        const saved = { top: Math.round(scroller.scrollTop), anchor: scroller.scrollTop > 0 ? currentAnchor() : null };
        try { sessionStorage.setItem(key, JSON.stringify(saved)); } catch { /* private mode */ }
    });
    const nav = performance.getEntriesByType?.("navigation")?.[0];
    if (!nav || !["reload", "back_forward"].includes(nav.type)) return;
    let saved = null;
    try {
        const raw = sessionStorage.getItem(key) || "";
        saved = raw.startsWith("{") ? JSON.parse(raw) : { top: parseInt(raw, 10) || 0, anchor: null };   // older: pixels
    } catch { /* private mode */ }
    if (!saved || saved.top <= 0) return;

    let done = false;
    const stop = () => {
        done = true;
        observer.disconnect();
        ["wheel", "keydown", "touchstart", "mousedown"].forEach((t) => scroller.removeEventListener(t, stop));
    };
    const restore = () => {
        if (done) return;
        const el = saved.anchor && document.getElementById(saved.anchor.id);
        if (el && scroller.contains(el) && el.getBoundingClientRect().height && !pinned(el)) {
            scroller.scrollTop += el.getBoundingClientRect().top - viewTop() - saved.anchor.delta;
        } else if (scroller.scrollHeight - scroller.clientHeight >= saved.top) {
            scroller.scrollTop = saved.top;
        }
    };
    // put it back after every growth of the page, until the user scrolls or 6 s pass (no jump to the bottom then)
    const observer = new ResizeObserver(restore);
    const watch = () => [...scroller.querySelectorAll(":scope > *, :scope > * > *")].forEach((child) => observer.observe(child));
    watch();
    ["wheel", "keydown", "touchstart", "mousedown"].forEach((t) => scroller.addEventListener(t, stop, { passive: true }));
    setTimeout(() => { if (!done) stop(); }, 6000);
    restore();
    setTimeout(() => { if (!done) { watch(); restore(); } }, 300);    // cards / ids added by the page scripts
}
keepScrollOnReload();

/**
 * Small fixed banner for config/connectivity problems reported by GET /system/health
 * (missing API key, API host unreachable, ...). Dismissal is remembered per session.
 */
const TO_KEYS = { href: "settings.html#translation", label: _("Open Settings > Translation & API keys") };
const FIX_LINKS = {
    no_api_key: TO_KEYS,
    empty_key_slot: TO_KEYS,
    no_model: TO_KEYS,
    unknown_provider: TO_KEYS,
    // opening Settings at #memory runs the test right away (js/settings.js)
    embedder_failed: { href: "settings.html#memory", label: _("Check if it works now") },
    // launcher.py fell back to the browser (core/launch_info.py)
    webview2_missing: { href: "https://developer.microsoft.com/microsoft-edge/webview2/", label: _("Download WebView2"), external: true },
    webview2_failed: { href: "https://developer.microsoft.com/microsoft-edge/webview2/", label: _("Download WebView2"), external: true },
};

async function renderHealthBanner() {
    if (document.getElementById("healthBanner")) return;
    let issues;
    try {
        issues = (await api.system.health()).issues.filter((i) => i.level === "error" || i.level === "warn");
    } catch {
        return; // backend down: the rest of the page already shows its own errors
    }
    const dismissed = new Set(JSON.parse(sessionStorage.getItem("okt-health-dismissed") || "[]"));
    issues = issues.filter((i) => !dismissed.has(i.code));
    if (!issues.length) return;

    const banner = document.createElement("div");
    banner.id = "healthBanner";
    banner.className = "health-banner";
    issues.forEach((i) => {
        const row = document.createElement("div");
        row.className = `health-row ${i.level}`;
        row.dataset.code = i.code;   // a passing check can remove its own row (Settings > Correction memory > Test)
        const text = document.createElement("span");
        text.textContent = i.message;
        const fix = FIX_LINKS[i.code];
        if (fix && (fix.external || !location.pathname.endsWith("settings.html"))) {   // straight to the field that fixes it
            const a = document.createElement("a");
            a.href = fix.href;
            if (fix.external) { a.target = "_blank"; a.rel = "noopener"; }
            a.className = "health-fix";
            a.textContent = fix.label;
            text.append(" ", a);
        }
        const close = document.createElement("button");
        close.className = "icon-btn";
        close.textContent = "\u00d7";
        close.title = _("Dismiss for this session");
        close.addEventListener("click", () => {
            dismissed.add(i.code);
            sessionStorage.setItem("okt-health-dismissed", JSON.stringify([...dismissed]));
            row.remove();
            if (!banner.querySelector(".health-row")) banner.remove();
        });
        row.append(text, close);
        banner.appendChild(row);
    });
    if (issues.length >= 3) {                       // many notices at once: one click hides them all (for this session)
        const all = document.createElement("div");
        all.className = "health-all";
        const count = document.createElement("span");
        count.textContent = _n(issues.length, "{n} notice", "{n} notices");
        all.appendChild(count);
        const btn = document.createElement("button");
        btn.className = "link-btn";
        btn.textContent = _("Dismiss all");
        btn.addEventListener("click", () => {
            issues.forEach((i) => dismissed.add(i.code));
            sessionStorage.setItem("okt-health-dismissed", JSON.stringify([...dismissed]));
            banner.remove();
        });
        all.appendChild(btn);
        banner.prepend(all);
    }
    document.body.appendChild(banner);
}

let sidebarProject = null;           // the project the page shows (drawn again after a rename / archive / delete)

window.addEventListener(PROJECTS_CHANGED, (e) => {
    const d = e.detail || {};
    if (d.deleted && String(d.id) === String(sidebarProject)) {      // the open project is gone
        window.location.href = "index.html";
        return;
    }
    renderSidebar(sidebarProject);
});

export async function renderSidebar(currentProjectId) {
    const activeEl = document.getElementById("sidebarActive");
    if (!activeEl) return;
    sidebarProject = currentProjectId;
    renderHealthBanner();
    watchOcrLoad();
 
    const archivedSection = document.getElementById("sidebarArchivedSection");
    const archivedEl = document.getElementById("sidebarArchived");
    const projectLinksEl = document.getElementById("sidebarProjectLinks");
 
    if (projectLinksEl) {
        if (currentProjectId) {
            projectLinksEl.classList.remove("hidden");
            const id = encodeURIComponent(currentProjectId);
            projectLinksEl.innerHTML = `
                <a class="sidebar-link" href="memory.html?project=${id}">${_h("Memory")}</a>
                <a class="sidebar-link" href="logs.html?project=${id}" title="${_h("What the AI translated, where and with which hints")}">${_h("History")}</a>
            `;
        } else {
            projectLinksEl.classList.add("hidden");
        }
    }
 
    let projects;
    try {
        projects = await api.projects.list();
    } catch (e) {
        activeEl.innerHTML = `<p class="sidebar-error">${_h("Couldn't load projects.")}</p>`;
        console.error("[NAV] Failed to load projects:", e);
        return;
    }
 
    const active = projects.filter((p) => p.status !== "archived");
    const archived = projects.filter((p) => p.status === "archived");
 
    activeEl.innerHTML = "";
    if (!active.length) {
        activeEl.innerHTML = `<p class="sidebar-error">${_h("No projects yet.")}</p>`;
    } else {
        active.forEach((p) => activeEl.appendChild(projectRow(p, currentProjectId)));
        addProjectFilter(activeEl, active.length);
        activeEl.querySelector(".sidebar-project.selected")?.scrollIntoView({ block: "nearest" });
    }
 
    if (archivedEl && archivedSection) {
        archivedEl.innerHTML = "";
        archived.forEach((p) => archivedEl.appendChild(projectRow(p, currentProjectId)));
        archivedSection.classList.toggle("hidden", archived.length === 0);
    }
}
 
/** From this many projects on, a "Find a project" field above the list (the list itself scrolls - css/layout.css). */
const SIDEBAR_FILTER_FROM = 9;

function addProjectFilter(listEl, count) {
    document.getElementById("sidebarProjectFilter")?.remove();
    if (count < SIDEBAR_FILTER_FROM) return;
    const input = document.createElement("input");
    input.type = "search";
    input.id = "sidebarProjectFilter";
    input.className = "sidebar-filter";
    input.placeholder = _("Find a project ({n})", { n: count });
    input.addEventListener("input", () => {
        const q = input.value.trim().toLowerCase();
        listEl.querySelectorAll(".sidebar-project-row").forEach((row) => {
            const name = row.querySelector(".sidebar-project")?.textContent.toLowerCase() || "";
            row.classList.toggle("hidden", !!q && !name.includes(q));
        });
    });
    listEl.before(input);
}

function projectRow(project, currentProjectId) {
    const wrap = document.createElement("div");
    wrap.className = "sidebar-project-row";
    const row = document.createElement("a");
    row.href = `editor.html?project=${project.id}`;
    row.className = "sidebar-project" + (String(project.id) === String(currentProjectId) ? " selected" : "");
    row.textContent = project.name;
    row.title = project.workspace_path;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "sidebar-project-more";
    more.textContent = "⋯";
    more.title = _("Rename, archive, delete…");
    more.setAttribute("aria-label", _("Project actions: {name}", { name: project.name }));
    more.setAttribute("aria-haspopup", "menu");
    more.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openProjectMenu(more, project);
    });
    wrap.append(row, more);
    return wrap;
}