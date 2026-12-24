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
import { _, _n, _h, tr, trDetail } from "./lang.js";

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
    keys_unreadable: TO_KEYS,
    no_model: TO_KEYS,
    unknown_provider: TO_KEYS,
    // opening Settings at #memory runs the test right away (js/settings.js)
    embedder_failed: { href: "settings.html#memory", label: _("Check if it works now") },
    // launcher.py fell back to the browser (core/launch_info.py)
    webview2_missing: { href: "https://developer.microsoft.com/microsoft-edge/webview2/", label: _("Download WebView2"), external: true },
    webview2_failed: { href: "https://developer.microsoft.com/microsoft-edge/webview2/", label: _("Download WebView2"), external: true },
};

/**
 * The notice in the interface language: the backend writes English (backend/core/startup_checks.py), so the common ones
 * are said here from their code and fields; any other is shown as sent.
 */
function healthText(i) {
    switch (i.code) {
        case "no_api_key":
            return _("No usable translation key - translation will fail. Paste a key (or switch one on) in Settings > Translation & API keys (saved at once, no restart).");
        case "empty_key_slot":
            return i.keys ? _("Switched on but not usable (no key, model or server address): {keys} - fix, switch off or remove them in Settings > Translation & API keys.", { keys: i.keys.join(", ") }) : i.message;
        case "keys_unreadable":
            return i.keys ? _("Saved keys cannot be read on this Windows account (settings from another computer or user, or Windows reinstalled): {keys} - paste them again in Settings > Translation & API keys.", { keys: i.keys.join(", ") }) : i.message;
        case "api_unreachable":
            if (!i.hosts) return i.message;
            return i.all
                ? _("Can't reach {hosts}. No internet / DNS / VPN? OCR still works; translation will fail until this is fixed.", { hosts: i.hosts.join(", ") })
                : _("Can't reach {hosts} - keys on that server are skipped, the others still work.", { hosts: i.hosts.join(", ") });
        case "webview2_missing":
            return _("OpenKeyTranslate opened in the browser because the Microsoft Edge WebView2 Runtime is not installed (it gives the app its own window; Windows 11 has it, Windows 10 gets it with Edge). Everything works in the browser too. To get the window: install the free runtime and start the app again.");
        case "webview2_failed":
            return i.reason ? _("The app window did not start ({reason}), so the browser is used. Installing the Microsoft Edge WebView2 Runtime again usually fixes it; start the app with --browser to skip the window.", { reason: i.reason }) : i.message;
        case "ocr_gpu_fallback":
            return i.reason ? _("The OCR runs on the processor (CPU): {reason}.", { reason: tr(i.reason) }) : i.message;
        case "embedder_failed":
            return i.reason ? _("The memory model did not load ({error}). Translation still works, but without memory hints, and saving corrections fails until it loads - the program tries again at the next translation (the internet is needed only for the first download).", { error: i.reason }) : i.message;
        default:        // reconcile_0, _1...: what the start-up check of the folders found
            return i.line ? _("Files on disk and the database do not match: {line} (page list > Rescan folders)", { line: trDetail(i.line) }) : i.message;
    }
}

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
        text.textContent = healthText(i);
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

/*
 * "Getting started" away from the project list (tester 04.12.2026: sent to Settings for the key, the user did not know
 * how to get back to the steps - and after pasting the key nothing pointed to the rest). Keys of js/getting-started.js:
 * okt-getting-started ("" = the guide is on), okt-getting-started-count ("3/6"), okt-gs-trail (session: the step whose
 * button led here).
 */
function guideOn() {
    try { return (localStorage.getItem("okt-getting-started") || "") === ""; } catch { return false; }
}

/** Sidebar: "Getting started 3/6" above Projects / Settings while the guide is on (not skipped, not finished). */
function renderGuideLink() {
    const footer = document.querySelector(".sidebar-footer");
    document.getElementById("gsSidebarLink")?.remove();
    if (!footer || !guideOn() || location.pathname.endsWith("index.html") || /\/app\/?$/.test(location.pathname)) return;
    let count = "";
    try { count = localStorage.getItem("okt-getting-started-count") || ""; } catch { /* private mode */ }
    const a = document.createElement("a");
    a.id = "gsSidebarLink";
    a.className = "sidebar-link gs-sidebar-link";
    a.href = "index.html#gettingStarted";
    a.title = _("The first steps: language, models, translation key, project, first page - on the project list");
    a.textContent = _("Getting started");
    if (count) {
        const c = document.createElement("span");
        c.className = "gs-count";
        c.textContent = count;
        a.appendChild(c);
    }
    footer.prepend(a);
}

/**
 * The page a step's button led to: a bar "Back to Getting started" on top of it. On Settings for the key step it
 * follows the keys (GET /system/setup every few seconds): once one is usable it says so and points to the next step.
 */
async function renderBackToSteps() {
    let trail = "";
    try { trail = sessionStorage.getItem("okt-gs-trail") || ""; } catch { /* private mode */ }
    const main = document.querySelector(".main-content");
    if (!trail || !main || !guideOn() || document.getElementById("gsBack")) return;
    const bar = document.createElement("div");
    bar.id = "gsBack";
    bar.className = "gs-back";
    bar.setAttribute("role", "status");
    bar.innerHTML = `<span class="gs-back-text"></span>
        <a class="btn" href="index.html#gettingStarted">${_h("← Back to Getting started")}</a>
        <button type="button" class="icon-btn" title="${_h("Close")}" aria-label="${_h("Close")}">&times;</button>`;
    const text = bar.querySelector(".gs-back-text");
    const back = bar.querySelector("a");
    bar.querySelector("button").addEventListener("click", () => {
        try { sessionStorage.removeItem("okt-gs-trail"); } catch { /* private mode */ }
        bar.remove();
    });
    const keysPage = trail === "keys" && location.pathname.endsWith("settings.html");
    // Settings opens scrolled to the card of the step: the bar goes into that card, else under the page title
    const card = keysPage ? document.querySelector("#translation > h2") : null;
    const header = main.querySelector(".page-header");
    if (card) card.after(bar);
    else if (header) header.after(bar);
    else main.prepend(bar);
    const say = (ready) => {
        bar.classList.toggle("done", !!ready);
        back.classList.toggle("primary", !!ready);
        text.textContent = !keysPage ? _("Getting started: when you are done here, the next steps are on the project list.")
            : ready ? _("✓ A translation key works. The next step - your first project - is in Getting started.")
                : _("Getting started: add a key below (+ Add key, paste it, Test). When the test passes, go back to the steps.");
    };
    say(false);
    if (!keysPage) return;
    const check = async () => {
        if (!bar.isConnected) return;
        let ready = false;
        try {
            const keys = (await api.system.setup()).translation || {};
            ready = keys.on === false || (keys.usable_keys || 0) > 0;
        } catch { /* backend busy: the next check */ }
        say(ready);
        if (!ready) setTimeout(check, 3000);
    };
    check();
}

let sidebarProject = null;           // the project the page shows (drawn again after a rename / archive / delete)

/**
 * Settings > Appearance: the order of the projects in the sidebar, stored in this browser (an okt-* key, so the
 * Backup takes it with the browser preferences). Before 0.8.0 the sidebar had the database order only - the oldest
 * project on top, a new one at the bottom of a long list.
 */
export const SIDEBAR_ORDER_KEY = "okt-sidebar-order";

/** Seconds since 1970 of a time from the API; created_at is UTC written without a zone ("2026-12-17T18:59:00"). */
function utcSeconds(text) {
    if (!text) return 0;
    const s = String(text);
    const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s}Z`);
    return Number.isNaN(ms) ? 0 : ms / 1000;
}

/**
 * When a project was last worked on: its newest page change (GET /projects last_activity, or the progress the project
 * list loads), else its creation - a new project with no page read yet is not put below every older one.
 */
export function lastWorkedOn(project) {
    return project.progress?.last_activity || project.last_activity || utcSeconds(project.created_at);
}

const byProjectName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
const SIDEBAR_ORDERS = {
    updated: (a, b) => lastWorkedOn(b) - lastWorkedOn(a),
    name: () => 0,                                   // the name tie-break below does it
    newest: (a, b) => b.id - a.id,                   // ids grow with every new project
    oldest: (a, b) => a.id - b.id,                   // the order before 0.8.0
};

export function sidebarOrder() {
    try {
        const value = localStorage.getItem(SIDEBAR_ORDER_KEY);
        return SIDEBAR_ORDERS[value] ? value : "updated";
    } catch {
        return "updated";                            // private mode
    }
}

function sortForSidebar(projects) {
    const cmp = SIDEBAR_ORDERS[sidebarOrder()];
    return [...projects].sort((a, b) => cmp(a, b) || byProjectName(a, b));
}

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
    renderGuideLink();
    renderBackToSteps();
 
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
 
    const sorted = sortForSidebar(projects);
    const active = sorted.filter((p) => p.status !== "archived");
    const archived = sorted.filter((p) => p.status === "archived");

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