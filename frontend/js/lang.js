/**
 * @file frontend/js/lang.js
 * @description The text functions of the page MODULES: `import { _, _n, _el, _h, ready } from "./lang.js";`
 *
 * Why a module of its own: js/i18n.js (a classic script in the <head>) fetches the language file, and a module that
 * builds texts must not run before it is in - some texts sit in module constants (stage names, link labels), which are
 * evaluated once, when the module loads. The top-level await below makes every module that imports this one (and
 * every module importing those) wait for the file, so a module can simply write _('Text') anywhere.
 *
 * Because of that wait, a page module may run AFTER DOMContentLoaded: its start-up code goes into ready.then(...)
 * instead of a DOMContentLoaded listener (which would never fire). The DOM is complete by then - js/i18n.js resolves
 * `ready` once the document is parsed.
 *
 *   _('Saved {n} files', {n})          the translation (English when there is none), {name} filled in
 *   _n(count, '{n} file', '{n} files') plural forms of the language ({n} = count)
 *   _el('See <0>this</0>', [link])     nodes for el.append(...) - a text with elements inside
 *   _h('Text {code}', {code: '<code>x</code>'})   for innerHTML: the TRANSLATION is escaped, the params are put in as
 *                                      they are (HTML built by the code - escape user data yourself)
 * Texts must be plain string literals - backend/scripts/check_lang.py finds them by these calls.
 */

const I = window.oktI18n;
if (I) await I.ready;

const fill = (text, params) => (params
    ? text.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m))
    : text);

/** HTML-escape a text (for innerHTML / attribute values). */
export const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const _ = I ? I.t : fill;
export const _n = I ? I.tn : (n, one, other, params) => fill(n === 1 ? one : other, { n, ...params });
export const _el = I ? I.nodes : (key, els) => [key, ...els];
export const ready = I ? I.ready : Promise.resolve();

/**
 * The translation of a text held in a VARIABLE - one written elsewhere as a plain literal: N_('…') in a module that
 * cannot import this one (js/shortcuts.js, js/theme.js), or a fixed text the backend sends that check_lang.py collects
 * from its source (BACKEND_TEXTS, BACKEND_CALLS there). _() itself takes literals only, so that check_lang.py can find every text.
 */
export const tr = (text, params) => _(String(text ?? ""), params);

/**
 * A backend sentence with values in it (backend/utils/ui_text.py: {message, text, args}) in the interface language;
 * `fallback` (an English text) when there is none - an answer of an older backend, or a library's own error.
 */
export const trDetail = (detail, fallback = "") =>
    (detail && typeof detail.text === "string" ? tr(detail.text, detail.args) : String(detail?.message || fallback || ""));

/** The translation escaped for innerHTML, then the params put in as HTML. */
export function _h(key, params) {
    return fill(escHtml(_(key)), params);
}

/**
 * Locale for toLocaleString / Intl: the chosen language's, or undefined (= the browser's own, as before languages
 * existed) while the interface is English.
 */
export const locale = () => (I && I.code !== I.SOURCE.code ? I.locale : undefined);
