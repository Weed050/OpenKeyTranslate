/**
 * @file frontend/js/combo.js
 * @description A text field with a list of suggestions under it (the model of an API key, the name of a new project).
 *
 * Why not <datalist>: the browser filters a datalist by what is already in the field, so a field holding
 * "gemini-3.5-flash-lite" listed only that one entry - the user could not see the other models without first
 * clearing the field (22.11.2026). This list always shows every suggestion: the ones matching the typed text first
 * (exact, then starting with it, then containing it), a thin line, then the rest. The field stays a plain text input -
 * any value may be typed.
 *
 * Keyboard: Down / Alt+Down opens the list and moves, Up moves, Enter picks, Esc closes; Tab leaves as usual.
 * A pick sets the value and fires "input" and "change" on the field (the page's own listeners save it).
 */

let stylesAdded = false;

function ensureStyles() {
    if (stylesAdded || document.querySelector('link[href$="css/combo.css"]')) return;
    stylesAdded = true;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "css/combo.css";
    document.head.appendChild(link);
}

/** Matching suggestions first (exact > starts with > contains), then the rest - each part in its own order. */
function ranked(options, typed) {
    const q = typed.trim().toLowerCase();
    if (!q) return { top: options, rest: [] };
    const score = (o) => {
        const v = o.value.toLowerCase();
        return v === q ? 0 : v.startsWith(q) ? 1 : v.includes(q) ? 2 : 3;
    };
    const scored = options.map((o, i) => ({ o, s: score(o), i }));
    const top = scored.filter((x) => x.s < 3).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.o);
    const rest = scored.filter((x) => x.s === 3).map((x) => x.o);
    return { top, rest };
}

/**
 * Turns `input` into a combo box. getOptions() -> [string | {value, note?}] is asked every time the list opens, so it
 * may change (a fetched model list). Returns {open, close, refresh}.
 */
export function attachCombo(input, getOptions, { emptyText = "" } = {}) {
    ensureStyles();
    input.classList.add("combo-input");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.autocomplete = "off";
    let list = null;
    let items = [];
    let active = -1;

    const options = () => (getOptions() || []).map((o) => (typeof o === "string" ? { value: o } : o))
        .filter((o, i, all) => o.value && all.findIndex((x) => x.value === o.value) === i);

    function place() {
        if (!list) return;
        const r = input.getBoundingClientRect();
        const below = window.innerHeight - r.bottom;
        const height = Math.min(list.scrollHeight, 300);
        list.style.minWidth = `${Math.max(r.width, 200)}px`;
        list.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - list.offsetWidth - 4))}px`;
        list.style.top = below < height + 8 && r.top > below ? `${r.top - height - 4}px` : `${r.bottom + 4}px`;
    }

    function setActive(i) {
        active = i;
        items.forEach((el, j) => el.classList.toggle("active", j === i));
        if (i >= 0) items[i]?.scrollIntoView({ block: "nearest" });
    }

    function render() {
        const { top, rest } = ranked(options(), input.value);
        list.innerHTML = "";
        items = [];
        const add = (o, dim) => {
            const row = document.createElement("div");
            row.className = "combo-item" + (dim ? " dim" : "") + (o.value === input.value ? " current" : "");
            row.setAttribute("role", "option");
            const v = document.createElement("span");
            v.className = "combo-value";
            v.textContent = o.value;
            row.append(v);
            if (o.note) {
                const n = document.createElement("span");
                n.className = "combo-note";
                n.textContent = o.note;
                row.append(n);
            }
            row.addEventListener("mousedown", (e) => { e.preventDefault(); pick(o.value); });
            list.append(row);
            items.push(row);
        };
        top.forEach((o) => add(o, false));
        if (top.length && rest.length) list.append(Object.assign(document.createElement("div"), { className: "combo-sep" }));
        rest.forEach((o) => add(o, !!top.length));
        if (!items.length) {
            list.append(Object.assign(document.createElement("div"), { className: "combo-empty", textContent: emptyText }));
            if (!emptyText) { close(); return; }
        }
        setActive(-1);
        place();
    }

    function open() {
        if (list) { render(); return; }
        list = document.createElement("div");
        list.className = "combo-list";
        list.setAttribute("role", "listbox");
        document.body.append(list);
        input.setAttribute("aria-expanded", "true");
        render();
        window.addEventListener("scroll", place, true);
        window.addEventListener("resize", place);
    }

    function close() {
        if (!list) return;
        list.remove();
        list = null;
        items = [];
        input.setAttribute("aria-expanded", "false");
        window.removeEventListener("scroll", place, true);
        window.removeEventListener("resize", place);
    }

    // A pick fires "input" for the page's listeners - the field's own "input" handler must not take it for typing and
    // open the list again (it did until 28.11.2026: the list stayed open after every pick, covering the next key row).
    let picking = false;

    function pick(value) {
        input.value = value;
        close();
        picking = true;
        try {
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        } finally {
            picking = false;
        }
    }

    input.addEventListener("mousedown", () => { if (document.activeElement === input) (list ? close : open)(); });
    input.addEventListener("focus", () => setTimeout(() => { if (document.activeElement === input) open(); }, 0));
    input.addEventListener("input", () => { if (picking) return; if (list) render(); else open(); });
    input.addEventListener("blur", () => close());
    input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!list) { open(); return; }
            setActive(Math.min(items.length - 1, active + 1));
        } else if (e.key === "ArrowUp" && list) {
            e.preventDefault();
            setActive(Math.max(0, active - 1));
        } else if (e.key === "Enter" && list && active >= 0) {
            e.preventDefault();
            pick(items[active].querySelector(".combo-value").textContent);
        } else if (e.key === "Escape" && list) {
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    });
    return { open, close, refresh: () => { if (list) render(); } };
}
