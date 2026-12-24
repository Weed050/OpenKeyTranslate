
# backend/scripts/check_lang.py

"""
Language files of the interface: rebuilds frontend/lang/en.json (every text the translated pages use, in English)
from the pages, and checks every other file of frontend/lang - plus, with --file, any language file (e.g. one of
<app root>/lang) - against it.

Why a script: the keys of a language file are the English texts themselves, so changing one word of a text in a page
silently turns its translation into an unused entry and the page shows English there. This lists what is missing, what
is no longer used and where a translation broke a {placeholder} or a <0>tag</0>.

Where texts are found (the same rules as frontend/js/i18n.js):
  - frontend/*.html: elements with data-i18n (their content; a child element with only text = <0>its text</0>, one
    with elements inside = <0/>; whitespace runs = one space) and the attributes named in data-i18n-attr
  - frontend/js/*.js that use window.oktI18n or import js/lang.js: _('…'), _h('…'), _el('…'), N_('…') (a constant
    translated later) and _n(count, '…one', '…other') with plain string literals (template literals are reported -
    they cannot be looked up)
  - BACKEND_TEXTS: fixed texts a backend module sends to a page that shows them translated (tr() of js/lang.js) -
    the string values of the named dict keys (e.g. the folder list of Settings > Storage & uninstall)
  - BACKEND_CALLS: sentences with values in them, UiText("Folder not found: {path}", path=…) and the exceptions built
    on it (backend/utils/ui_text.py) - their first argument, in every file of backend/core, routers and services

en.json: {"language": "English", "locale": "en-GB", "strings": {text: text, plural: {"one": …, "other": …}}} in the
order the texts appear (HTML first, then the scripts), so a translator reads them in context.

Usage (no app import, no settings touched):
    python backend/scripts/check_lang.py                  rebuild en.json, report on the other files
    python backend/scripts/check_lang.py --check          change nothing; exit 1 when en.json is stale or a file has problems
    python backend/scripts/check_lang.py --file X.json    also check that file (e.g. %APPDATA%\\OpenKeyTranslate\\lang\\cs.json)
"""

import argparse
import ast
import json
import os
import re
import sys
from html.parser import HTMLParser

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FRONTEND = os.path.join(REPO, "frontend")
LANG_DIR = os.path.join(FRONTEND, "lang")
REFERENCE = os.path.join(LANG_DIR, "en.json")

# backend file -> dict keys whose string values are interface texts (the page translates them with tr())
BACKEND_TEXTS = {
    os.path.join("backend", "services", "storage_service.py"):
        ("title", "what", "keep", "extra_label", "missing", "note", "shared_note"),
}

# calls whose first argument is such a text (a plain string literal; the page fills the {values} in)
BACKEND_CALLS = ("UiText", "BackupError", "BackupPasswordError")
BACKEND_CALL_DIRS = ("core", "routers", "services")

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
PLACEHOLDER_RE = re.compile(r"\{(\w+)\}")
TAG_RE = re.compile(r"<(\d+)>(.*?)</\1>|<(\d+)/>", re.S)
PLURAL_FORMS = ("zero", "one", "two", "few", "many", "other")


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


# ------------------------------------------------------------------ HTML

class Node:
    def __init__(self, tag, attrs):
        self.tag, self.attrs, self.children = tag, dict(attrs), []


class Tree(HTMLParser):
    """A small DOM: elements and text, no comments (i18n.js ignores them too)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root", [])
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Node(tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def _text(node) -> str:
    return "".join(c if isinstance(c, str) else _text(c) for c in node.children)


def key_of(node) -> str:
    """The same key as keyOf() in frontend/js/i18n.js."""
    out, i = [], 0
    for c in node.children:
        if isinstance(c, str):
            out.append(c)
        else:
            has_elements = any(not isinstance(x, str) for x in c.children)
            out.append(f"<{i}/>" if has_elements else f"<{i}>{_text(c)}</{i}>")
            i += 1
    return norm("".join(out))


def html_texts(path: str) -> list[tuple[str, str]]:
    tree = Tree()
    with open(path, encoding="utf-8") as f:
        tree.feed(f.read())
    found = []

    def walk(node):
        for c in node.children:
            if isinstance(c, str):
                continue
            if "data-i18n" in c.attrs:
                key = key_of(c)
                if key:
                    found.append((key, f"{os.path.basename(path)} <{c.tag}>"))
            for name in (c.attrs.get("data-i18n-attr") or "").split():
                value = c.attrs.get(name)
                if value and norm(value):
                    found.append((norm(value), f"{os.path.basename(path)} <{c.tag} {name}>"))
            walk(c)

    walk(tree.root)
    return found


# ------------------------------------------------------------------ JS

ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0"}
CALL_RE = re.compile(r"(?<![\w$.])(_el|_n|_h|N_|_)\(")


def read_literal(src: str, i: int) -> tuple[str | None, int]:
    """A '…' / "…" literal starting at src[i] (after blanks): (value, index after it), or (None, i) when not a literal."""
    while i < len(src) and src[i] in " \t\r\n":
        i += 1
    if i >= len(src) or src[i] not in "'\"":
        return None, i
    quote, i, out = src[i], i + 1, []
    while i < len(src):
        ch = src[i]
        if ch == "\\":
            nxt = src[i + 1]
            if nxt == "u":
                if src[i + 2] == "{":
                    end = src.index("}", i)
                    out.append(chr(int(src[i + 3:end], 16)))
                    i = end + 1
                else:
                    out.append(chr(int(src[i + 2:i + 6], 16)))
                    i += 6
                continue
            if nxt == "x":
                out.append(chr(int(src[i + 2:i + 4], 16)))
                i += 4
                continue
            if nxt == "\n":
                i += 2
                continue
            out.append(ESCAPES.get(nxt, nxt))
            i += 2
            continue
        if ch == quote:
            return "".join(out), i + 1
        if ch == "\n":
            return None, i
        out.append(ch)
        i += 1
    return None, i


def skip_argument(src: str, i: int) -> int:
    """Index of the top-level comma that ends the call argument starting at src[i]."""
    depth = 0
    while i < len(src):
        ch = src[i]
        if ch in "'\"`":
            if ch == "`":
                i = src.index("`", i + 1) + 1
                continue
            _, i = read_literal(src, i)
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                return i
            depth -= 1
        elif ch == "," and depth == 0:
            return i
        i += 1
    return i


def js_texts(path: str) -> tuple[list[tuple[str, object, str]], list[str]]:
    """[(key, value for en.json, where)], [problems]."""
    with open(path, encoding="utf-8") as f:
        src = f.read()
    name = os.path.basename(path)
    found, problems = [], []
    line_starts = [0] + [m.end() for m in re.finditer(r"\n", src)]

    def line_of(pos):
        lo, hi = 0, len(line_starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if line_starts[mid] <= pos:
                lo = mid
            else:
                hi = mid - 1
        return lo + 1

    for m in CALL_RE.finditer(src):
        start = line_starts[line_of(m.start()) - 1]
        stripped = src[start:m.start()].lstrip()
        if stripped.startswith(("//", "*", "/*")):
            continue                                        # an example in a comment
        where = f"{name}:{line_of(m.start())}"
        fn, i = m.group(1), m.end()
        if fn == "_n":
            i = skip_argument(src, i)
            if i >= len(src) or src[i] != ",":
                problems.append(f"{where}: _n() needs (count, one, other)")
                continue
            one, i = read_literal(src, i + 1)
            if one is None:
                problems.append(f"{where}: _n() text is not a plain string literal")
                continue
            while i < len(src) and src[i] in " \t\r\n":
                i += 1
            if i >= len(src) or src[i] != ",":
                problems.append(f"{where}: _n() needs (count, one, other)")
                continue
            other, i = read_literal(src, i + 1)
            if other is None:
                problems.append(f"{where}: _n() text is not a plain string literal")
                continue
            found.append((other, {"one": one, "other": other}, where))
        else:
            text, i = read_literal(src, i)
            if text is None:
                problems.append(f"{where}: {fn}() text is not a plain string literal")
                continue
            found.append((text, text, where))
    return found, problems


# ------------------------------------------------------------------ backend

def backend_texts(rel: str, keys: tuple[str, ...]) -> tuple[list[tuple[str, object, str]], list[str]]:
    """String values of `keys` in the dict literals of a backend file, in source order (ast: '…' '…' joined)."""
    name = os.path.basename(rel)
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        tree = ast.parse(f.read())
    hits, problems = [], []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Dict):
            continue
        for k, v in zip(node.keys, node.values):
            if not (isinstance(k, ast.Constant) and k.value in keys):
                continue
            if isinstance(v, ast.Constant) and isinstance(v.value, str):
                if norm(v.value):
                    hits.append((v.lineno, v.col_offset, v.value))
            else:
                problems.append(f'{name}:{v.lineno}: "{k.value}" is not a plain string - the page cannot translate it')
    hits.sort()
    return [(text, text, f"{name}:{line}") for line, _, text in hits], problems


def backend_calls(rel: str) -> tuple[list[tuple[str, object, str]], list[str]]:
    """The first argument of every BACKEND_CALLS call in a backend file, in source order."""
    name = os.path.basename(rel)
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        tree = ast.parse(f.read())
    hits, problems = [], []
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and node.args
                and getattr(node.func, "id", getattr(node.func, "attr", "")) in BACKEND_CALLS):
            continue
        first = node.args[0]
        if isinstance(first, ast.Constant) and isinstance(first.value, str):
            hits.append((node.lineno, node.col_offset, first.value))
        elif not isinstance(first, ast.Name):                   # a name = the class itself passing its text on
            problems.append(f"{name}:{node.lineno}: the text is not a plain string - the page cannot translate it")
    hits.sort()
    return [(text, text, f"{name}:{line}") for line, _, text in hits], problems


# ------------------------------------------------------------------ checks

def tag_signature(text: str) -> list[str]:
    return sorted(f"{m.group(1) or m.group(3)}{'/' if m.group(3) else ''}" for m in TAG_RE.finditer(text))


def compare(key: str, english, value) -> list[str]:
    """Problems of one translated entry against its English value."""
    problems = []
    forms = value.items() if isinstance(value, dict) else [("", value)]
    eng = english["other"] if isinstance(english, dict) else english
    for form, text in forms:
        if isinstance(value, dict) and form not in PLURAL_FORMS:
            problems.append(f'unknown plural form "{form}"')
            continue
        if not isinstance(text, str) or not text.strip():
            continue
        if set(PLACEHOLDER_RE.findall(text)) - set(PLACEHOLDER_RE.findall(eng)):
            problems.append(f"{form or 'text'}: a {{placeholder}} that the English text does not have")
        if tag_signature(text) != tag_signature(eng):
            problems.append(f"{form or 'text'}: other <0> tags than the English text (it would not be used)")
    if isinstance(value, str) and isinstance(english, dict) and value.strip():
        problems.append("one form for every number (fine if the language does not change the words)")
    return problems


def load_pairs(path: str) -> tuple[dict, list[str]]:
    duplicates = []

    def hook(pairs):
        seen = {}
        for k, v in pairs:
            if k in seen:
                duplicates.append(k)
            seen[k] = v
        return seen

    with open(path, encoding="utf-8-sig") as f:
        data = json.load(f, object_pairs_hook=hook)
    return data, duplicates


def check_file(path: str, reference: dict) -> int:
    name = os.path.relpath(path, REPO) if path.startswith(REPO) else path
    try:
        data, duplicates = load_pairs(path)
    except (OSError, ValueError) as e:
        print(f"\n{name}: cannot be read ({e})")
        return 1
    strings = data.get("strings") if isinstance(data, dict) else None
    if not isinstance(strings, dict):
        print(f'\n{name}: no "strings" object')
        return 1
    missing = [k for k in reference if k not in strings or strings[k] in ("", None)
               or (isinstance(strings[k], dict) and not any(isinstance(v, str) and v.strip() for v in strings[k].values()))]
    unused = [k for k in strings if k not in reference]
    broken = {k: compare(k, reference[k], strings[k]) for k in strings if k in reference}
    broken = {k: v for k, v in broken.items() if v}
    hard = [k for k, v in broken.items() if any("one form for every number" not in p for p in v)]
    print(f"\n{name}: {data.get('language', '?')} ({data.get('locale', '?')}) - "
          f"{len(reference) - len(missing)} of {len(reference)} texts translated")
    for k in duplicates:
        print(f"  DUPLICATE key (the last one wins): {k[:110]}")
    for k in missing:
        print(f"  missing: {k[:110]}")
    for k in unused:
        print(f"  not used by the pages any more: {k[:110]}")
    for k, probs in broken.items():
        for p in probs:
            print(f"  {p}: {k[:90]}")
    return 1 if (duplicates or missing or unused or hard) else 0


def collect() -> tuple[dict, list[str]]:
    texts, problems = [], []
    for name in sorted(os.listdir(FRONTEND)):
        if name.endswith(".html"):
            texts += [(k, k, where) for k, where in html_texts(os.path.join(FRONTEND, name))]
    js_dir = os.path.join(FRONTEND, "js")
    for name in sorted(os.listdir(js_dir)):
        path = os.path.join(js_dir, name)
        if not name.endswith(".js") or name in ("i18n.js", "lang.js"):
            continue
        with open(path, encoding="utf-8") as f:
            src = f.read()
        if "oktI18n" not in src and not re.search(r"""from\s+["']\./lang\.js["']""", src):
            continue
        found, probs = js_texts(path)
        texts += found
        problems += probs
    for rel, keys in BACKEND_TEXTS.items():
        found, probs = backend_texts(rel, keys)
        texts += found
        problems += probs
    for part in BACKEND_CALL_DIRS:
        for folder, dirs, names in os.walk(os.path.join(REPO, "backend", part)):
            dirs.sort()
            for name in sorted(n for n in names if n.endswith(".py")):
                found, probs = backend_calls(os.path.relpath(os.path.join(folder, name), REPO))
                texts += found
                problems += probs
    strings: dict = {}
    for key, value, where in texts:
        if key in strings and strings[key] != value:
            problems.append(f"{where}: the same text is used once with and once without plural forms: {key[:80]}")
        strings.setdefault(key, value)
    return strings, problems


def main() -> int:
    # A Polish Windows console is cp1250: printing a text with "→" crashed the report half-way (UnicodeEncodeError).
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="change nothing; exit 1 when something is out of date")
    ap.add_argument("--file", action="append", default=[], help="also check this language file")
    args = ap.parse_args()

    strings, problems = collect()
    ref = {"language": "English", "locale": "en-GB",
           "note": "The texts of the translated pages, made by backend/scripts/check_lang.py - do not edit by hand. "
                   "A new language is a copy with the values translated (Settings > Appearance > Language > "
                   "New language file makes one with empty values).",
           "strings": strings}
    text = json.dumps(ref, ensure_ascii=False, indent=2) + "\n"
    old = None
    if os.path.isfile(REFERENCE):
        with open(REFERENCE, encoding="utf-8") as f:
            old = f.read()
    status = 0
    print(f"{len(strings)} texts in the translated pages")
    if old != text:
        if args.check:
            print("frontend/lang/en.json is OUT OF DATE - run the script without --check")
            status = 1
        else:
            os.makedirs(LANG_DIR, exist_ok=True)
            with open(REFERENCE, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
            print("frontend/lang/en.json written")
    for p in problems:
        print(f"  PROBLEM {p}")
    status |= 1 if problems else 0
    for name in sorted(os.listdir(LANG_DIR)):
        if name.endswith(".json") and name != "en.json":
            status |= check_file(os.path.join(LANG_DIR, name), strings)
    for path in args.file:
        status |= check_file(os.path.abspath(path), strings)
    return status


if __name__ == "__main__":
    sys.exit(main())
