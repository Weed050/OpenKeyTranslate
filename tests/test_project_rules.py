
# tests/test_project_rules.py

"""
Rules of the project itself, checked over the WHOLE code base on every run - so they keep working whatever is changed,
and a new file / setting / route / page is covered without touching this file.

Each test names a rule; a failure lists every place that breaks it. When a rule itself changes, change the test on
purpose (that is the point: no rule silently stops holding). Nothing here imports the app - only files are read.
"""

import ast
import os
import re
import subprocess
import sys
import unittest

import okt_test_env as env

SKIP_DIRS = {".venv", "__pycache__", ".git", ".idea", "node_modules", "build", "dist", ".claude", "docs"}


def files(root: str, exts: tuple) -> list[str]:
    out = []
    for d, dirs, names in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        out += [os.path.join(d, n) for n in names if n.endswith(exts)]
    return sorted(out)


def read(path: str) -> str:
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def rel(path: str) -> str:
    return os.path.relpath(path, env.REPO).replace("\\", "/")


PY_FILES = files(env.BACKEND, (".py",)) + files(os.path.join(env.REPO, "packaging"), (".py",)) + \
    files(os.path.join(env.REPO, "tests"), (".py",))
JS_FILES = [p for p in files(env.FRONTEND, (".js",)) if os.sep + "lang" + os.sep not in p]
HTML_FILES = files(env.FRONTEND, (".html",))


def strip_js_comments(src: str) -> str:
    """JS without // and /* */ comments (strings are kept; good enough for the patterns below). Lines stay in place."""
    src = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), src, flags=re.S)
    return re.sub(r"(^|[^:\\\"'`])//[^\n]*", r"\1", src, flags=re.M)


def template_path(src: str, start: int) -> str:
    """The URL path of a template literal from `start` up to its end: ${...} parts (with any brackets) are kept whole."""
    out, i = [], start
    while i < len(src):
        if src.startswith("${", i):
            depth, j = 1, i + 2
            while j < len(src) and depth:
                depth += {"{": 1, "}": -1}.get(src[j], 0)
                j += 1
            out.append(src[i:j])
            i = j
            continue
        if src[i] in "`\"' \t\r\n)":
            break
        out.append(src[i])
        i += 1
    return "".join(out)


def placeholders_to_x(path: str) -> str:
    """'/pages/${id}/render?x=${y}' -> '/pages/X/render' (nested ${...} included)."""
    out, i = [], 0
    while i < len(path):
        if path.startswith("${", i):
            depth, j = 1, i + 2
            while j < len(path) and depth:
                depth += {"{": 1, "}": -1}.get(path[j], 0)
                j += 1
            out.append("X")
            i = j
        else:
            out.append(path[i])
            i += 1
    return re.sub(r"X+", "X", "".join(out)).split("?")[0]


class PythonCode(unittest.TestCase):

    def test_every_python_file_compiles(self):
        bad = []
        for p in PY_FILES:
            try:
                compile(read(p), p, "exec")
            except SyntaxError as e:
                bad.append(f"{rel(p)}:{e.lineno}: {e.msg}")
        self.assertEqual(bad, [], "syntax errors")

    def test_imports_between_project_modules_resolve(self):
        """`from services.x import y` must name something services/x.py still defines (renames / deletions)."""
        modules = {}
        for p in files(env.BACKEND, (".py",)):
            name = os.path.relpath(p, env.BACKEND)[:-3].replace(os.sep, ".")
            modules[name[:-9] if name.endswith(".__init__") else name] = p
        defined_cache = {}

        def defined(mod):
            if mod not in defined_cache:
                names = set()
                for n in ast.walk(ast.parse(read(modules[mod]))):
                    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        names.add(n.name)
                    elif isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
                        for t in (n.targets if isinstance(n, ast.Assign) else [n.target]):
                            names |= {x.id for x in ast.walk(t) if isinstance(x, ast.Name)}
                    elif isinstance(n, ast.ImportFrom):
                        names |= {a.asname or a.name for a in n.names}
                    elif isinstance(n, ast.Import):
                        names |= {(a.asname or a.name).split(".")[0] for a in n.names}
                names |= {m[len(mod) + 1:].split(".")[0] for m in modules if m.startswith(mod + ".")}
                defined_cache[mod] = names
            return defined_cache[mod]

        bad = []
        for p in files(env.BACKEND, (".py",)):
            for n in ast.walk(ast.parse(read(p))):
                if isinstance(n, ast.ImportFrom) and n.level == 0 and n.module in modules:
                    bad += [f"{rel(p)}:{n.lineno}: from {n.module} import {a.name}"
                            for a in n.names if a.name != "*" and a.name not in defined(n.module)]
        self.assertEqual(bad, [], "imports of names that no longer exist")

    def test_python_files_start_with_their_path(self):
        """Header rule of the repo: '# backend/<path>.py' within the first lines (a pasted excerpt says where it is from)."""
        bad = []
        for p in PY_FILES:
            head = read(p).lstrip("﻿").splitlines()[:4]
            if not any(re.fullmatch(r"#\s*" + re.escape(rel(p)), h.strip()) for h in head):
                bad.append(rel(p))
        self.assertEqual(bad, [], "files without the '# <path>' header line")

    def test_python_files_explain_themselves(self):
        """A module docstring (why the file exists) BEFORE the imports: a string after them is no docstring - Python,
        pdoc (docs/) and editors do not see it."""
        bad = [rel(p) for p in PY_FILES if not ast.get_docstring(ast.parse(read(p)))]
        self.assertEqual(bad, [], "files without a module docstring at the top")

    def test_http_errors_are_in_english(self):
        """HTTPException texts stay English; the pages translate the ones users meet (js/api.js KNOWN_DETAILS)."""
        polish = re.compile(r"[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]")
        bad = []
        for p in files(os.path.join(env.BACKEND), (".py",)):
            for n in ast.walk(ast.parse(read(p))):
                if isinstance(n, ast.Call) and getattr(n.func, "id", getattr(n.func, "attr", "")) == "HTTPException":
                    texts = [c.value for c in ast.walk(n) if isinstance(c, ast.Constant) and isinstance(c.value, str)]
                    if any(polish.search(t) for t in texts):
                        bad.append(f"{rel(p)}:{n.lineno}")
        self.assertEqual(bad, [], "HTTPException with Polish text")


class Settings(unittest.TestCase):
    """Every setting in DEFAULT_SETTINGS does something, and every setting the code reads exists."""

    # Settings kept on purpose although nothing reads them (empty since 15.12.2026: the three old slicing settings
    # ocr_slice_h_ratio / ocr_overlap_ratio / ocr_iou_thresh were removed). A new entry needs a reason next to it.
    KNOWN_UNUSED: set = set()

    @classmethod
    def setUpClass(cls):
        cls.cfg_path = os.path.join(env.BACKEND, "core", "config.py")
        cls.cfg = read(cls.cfg_path)
        tree = ast.parse(cls.cfg)
        node = next(n for n in tree.body if isinstance(n, ast.Assign)
                    and any(getattr(t, "id", "") == "DEFAULT_SETTINGS" for t in n.targets))
        cls.keys = [k.value for k in node.value.keys if isinstance(k, ast.Constant)]
        cls.block = (node.lineno, node.end_lineno)
        # constants of config.py that only copy a setting: X = settings.get("key")
        cls.const_of = {}
        for n in tree.body:
            if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name):
                m = re.match(r"settings\.get\(\s*['\"](\w+)['\"]", ast.get_source_segment(cls.cfg, n.value) or "")
                if m:
                    cls.const_of.setdefault(m.group(1), []).append(n.targets[0].id)
        cls.code = {p: read(p) for p in files(env.BACKEND, (".py",)) + JS_FILES + HTML_FILES if p != cls.cfg_path}

    def _used(self, key: str) -> bool:
        word = re.compile(r"(?<![\w-])" + re.escape(key) + r"(?![\w-])")
        lines = self.cfg.splitlines()
        for i, line in enumerate(lines, 1):
            in_block = self.block[0] <= i <= self.block[1]
            if not in_block and word.search(line) and not re.match(r"\s*[A-Z_0-9]+\s*=\s*settings\.get\(", line):
                return True
        if any(word.search(t) for t in self.code.values()):
            return True
        for const in self.const_of.get(key, []):
            c = re.compile(r"\b" + const + r"\b")
            if len(c.findall(self.cfg)) > 1 or any(c.search(t) for t in self.code.values()):
                return True
        return False

    def test_every_default_setting_is_used(self):
        unused = sorted(k for k in self.keys if not self._used(k))
        self.assertEqual(sorted(set(unused) - self.KNOWN_UNUSED), [], "settings nothing reads (dead config)")
        self.assertEqual(sorted(self.KNOWN_UNUSED - set(unused)), [],
                         "KNOWN_UNUSED lists a setting that is used again or gone - take it off the list")

    def test_settings_the_code_reads_exist(self):
        """get_setting('x') must name a default or a key the app writes itself (a typo returns None forever)."""
        written = set()
        for t in self.code.values():
            written |= set(re.findall(r"\[\s*['\"](\w+)['\"]\s*\]\s*=", t))
        bad = []
        for p, t in self.code.items():
            if p.endswith(".py"):
                for m in re.finditer(r"get_setting\(\s*['\"](\w+)['\"]", t):
                    if m.group(1) not in self.keys and m.group(1) not in written:
                        bad.append(f"{rel(p)}: get_setting('{m.group(1)}')")
        self.assertEqual(bad, [], "settings read but never defined or written")


class Frontend(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.js = {p: read(p) for p in JS_FILES}
        cls.html = {p: read(p) for p in HTML_FILES}

    def test_pages_call_existing_api_routes(self):
        """Every API address the pages use exists in a router (a renamed / removed route breaks a button silently)."""
        routes = []
        for p in files(os.path.join(env.BACKEND, "routers"), (".py",)):
            t = read(p)
            m = re.search(r"APIRouter\(\s*prefix\s*=\s*['\"]([^'\"]*)['\"]", t)
            prefix = m.group(1) if m else ""
            for dm in re.finditer(r"@router\.(get|post|patch|put|delete)\(\s*['\"]([^'\"]*)['\"]", t):
                routes.append((dm.group(1).upper(), prefix + dm.group(2)))
        prefixes = sorted({r[1].split("/")[1] for r in routes if r[1].count("/") >= 1})
        self.assertTrue(routes, "no routes found - did the routers move?")

        def pattern(path):
            out = ""
            for part in re.split(r"(\{[^}]+\})", path):
                if part.startswith("{"):
                    out += r".+" if part.endswith(":path}") else r"[^/]+"
                else:
                    out += re.escape(part)
            return re.compile("^" + out + "$")
        compiled = [(m, pattern(p)) for m, p in routes]

        alternatives = "|".join(map(re.escape, prefixes))
        call = re.compile(r"request\(\s*([`\"'])(/(?:%s)\b.*?)\1(.{0,160})" % alternatives)
        url = re.compile(r"\$\{API_BASE\}(?=/(?:%s)\b)" % alternatives)
        bad, seen = [], 0
        for p, src in self.js.items():
            src = strip_js_comments(src)
            found = [(m.group(2), m.group(3)) for m in call.finditer(src)]
            found += [(template_path(src, m.end()), "") for m in url.finditer(src)]
            for raw, rest in found:
                seen += 1
                path = placeholders_to_x(raw)
                mm = re.search(r"method:\s*[\"'](\w+)[\"']", rest.split("request(")[0])
                method = mm.group(1).upper() if mm else None
                ok = [m for m, rx in compiled if rx.match(path)]
                if not ok and path.endswith("X"):
                    # "/pages/${id}/render${download ? '?download=true' : ''}": the last placeholder may be the query
                    base = path[:-1]
                    ok = [m for m, rx in compiled for c in {base, base.rstrip("/"), base.rstrip("/") + "/"} if rx.match(c)]
                if not ok or (method and method not in ok and not (method == "GET" and "HEAD" in ok)):
                    bad.append(f"{rel(p)}: {method or 'GET?'} {raw}")
        self.assertGreater(seen, 50, "the call patterns found too few API calls - js/api.js changed shape?")
        self.assertEqual(bad, [], "pages call API addresses that no router has")

    def test_no_browser_confirm_or_alert(self):
        """The app's own dialogs (js/dialogs.js askOk / notify) instead of confirm() / alert()."""
        bad = []
        for p, src in self.js.items():
            code = strip_js_comments(src)
            for m in re.finditer(r"(?<![\w.$])(?:window\.)?(confirm|alert)\s*\(", code):
                bad.append(f"{rel(p)}:{code[:m.start()].count(chr(10)) + 1}: {m.group(1)}()")
        self.assertEqual(bad, [], "browser confirm() / alert() calls")

    def test_page_modules_do_not_wait_for_domcontentloaded(self):
        """A module importing js/lang.js runs after the language file - possibly after DOMContentLoaded (lang.js)."""
        bad = []
        for p, src in self.js.items():
            code = strip_js_comments(src)
            if not re.search(r"from\s+[\"']\./lang\.js[\"']", code):
                continue
            for m in re.finditer(r"addEventListener\(\s*[\"']DOMContentLoaded", code):
                before = code[max(0, m.start() - 200):m.start()]
                if "readyState" not in before:
                    bad.append(f"{rel(p)}:{code[:m.start()].count(chr(10)) + 1}")
        self.assertEqual(bad, [], "DOMContentLoaded in a lang.js module (use ready.then)")

    def test_html_escapers_escape_quotes(self):
        """Every esc / escapeHtml / escHtml helper must escape \" too - its result goes into attribute values."""
        bad = []
        for p, src in self.js.items():
            for m in re.finditer(r"(?:function\s+(esc|escapeHtml|escHtml|escAttr)\s*\([^)]*\)\s*\{(.*?)\n\}"
                                 r"|(?:const|let)\s+(esc|escapeHtml|escHtml|escAttr)\s*=\s*(.*?);\s*$)", src, re.S | re.M):
                name, body = m.group(1) or m.group(3), m.group(2) or m.group(4)
                if "&quot;" not in body and "escHtml(" not in body:
                    bad.append(f"{rel(p)}:{src[:m.start()].count(chr(10)) + 1}: {name}")
        self.assertEqual(bad, [], "HTML escape helpers that leave \" as it is")

    def test_interface_texts_are_translated(self):
        """backend/scripts/check_lang.py --check: every text of the pages has its Polish entry, none is stale."""
        r = subprocess.run([env.backend_python(), os.path.join(env.BACKEND, "scripts", "check_lang.py"), "--check"],
                           cwd=env.REPO, env=env.child_env(OKT_DOCS_BUILD="1", PYTHONIOENCODING="utf-8"),
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300)
        self.assertEqual(r.returncode, 0, "check_lang.py --check failed:\n" + (r.stdout + r.stderr)[-3000:])


def string_constants(path: str) -> set[str]:
    return {n.value for n in ast.walk(ast.parse(read(path))) if isinstance(n, ast.Constant) and isinstance(n.value, str)}


class BackendTextsInThePages(unittest.TestCase):
    """
    The pages show some English sentences of the backend in the interface language by looking them up letter for
    letter. A text changed on one side only would quietly come back in English - or as a bare code.
    """

    @classmethod
    def setUpClass(cls):
        cls.settings_js = read(os.path.join(env.FRONTEND, "js", "settings.js"))
        cls.backup = ast.parse(read(os.path.join(env.BACKEND, "services", "backup_service.py")))

    def test_refusals_the_pages_translate_exist(self):
        """js/api.js KNOWN_DETAILS / SHOWN_DETAILS: every text is still one of the backend's."""
        src = read(os.path.join(env.FRONTEND, "js", "api.js"))
        literal = r'"((?:[^"\\\n]|\\.)*)"'
        known = re.search(r"const KNOWN_DETAILS = \{(.*?)\n\};", src, re.S)
        self.assertIsNotNone(known, "KNOWN_DETAILS not found - js/api.js changed shape?")
        texts = re.findall(r"^\s*" + literal + r":", known.group(1), re.M) + re.findall(r"^N_\(" + literal + r"\);", src, re.M)
        self.assertGreater(len(texts), 40, "too few texts found - js/api.js changed shape?")
        backend = set()
        for folder in ("core", "routers", "services", "utils"):
            for p in files(os.path.join(env.BACKEND, folder), (".py",)):
                backend |= string_constants(p)
        gone = [t for t in (ast.literal_eval(f'"{t}"') for t in texts) if t not in backend]
        self.assertEqual(gone, [], "texts of js/api.js that the backend no longer sends")

    def test_every_note_of_an_import_has_its_text(self):
        """backup_service.NOTES -> backupNote() of js/settings.js."""
        notes = next(n.value for n in self.backup.body if isinstance(n, ast.Assign) and n.targets[0].id == "NOTES")
        codes = {k.value for k in notes.keys}
        body = re.search(r"function backupNote\(.*?\n\}", self.settings_js, re.S).group(0)
        self.assertEqual(set(re.findall(r'case "(\w+)"', body)), codes)

    def test_every_step_of_an_export_or_import_has_its_text(self):
        """job["step"] = "..." -> BACKUP_STEPS of js/settings.js."""
        steps = {"starting"}
        for n in ast.walk(self.backup):
            if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Subscript) \
                    and getattr(n.targets[0].slice, "value", None) == "step":
                steps.add(n.value.value)
        body = re.search(r"const BACKUP_STEPS = \{(.*?)\n\};", self.settings_js, re.S).group(1)
        self.assertEqual(set(re.findall(r'^\s*"([^"]+)":', body, re.M)), steps)


class RepositoryFiles(unittest.TestCase):

    def _tracked(self) -> list[str]:
        try:
            out = subprocess.run(["git", "ls-files", "-z"], cwd=env.REPO, capture_output=True, timeout=60).stdout
            names = [n for n in out.decode("utf-8", "replace").split("\0") if n]
        except (OSError, subprocess.SubprocessError):
            names = []
        if not names:                               # no git: everything outside the ignored folders
            names = [rel(p) for p in files(env.REPO, ("",))]
        return names

    def test_bat_files_have_crlf(self):
        """cmd.exe misreads .bat lines with LF only (.gitattributes: *.bat eol=crlf)."""
        bad = []
        for name in self._tracked():
            if name.lower().endswith(".bat"):
                with open(os.path.join(env.REPO, name), "rb") as f:
                    data = f.read()
                if data.count(b"\n") != data.count(b"\r\n"):
                    bad.append(name)
        self.assertEqual(bad, [], ".bat files with LF line ends")

    def test_no_api_keys_in_repository_files(self):
        """The patterns of .githooks/pre-commit over every tracked file (matches shown masked only)."""
        sys.path.insert(0, os.path.join(env.BACKEND, "scripts"))
        try:
            from build_docs import KEY_PATTERN, _mask
        finally:
            sys.path.pop(0)
        bad = []
        for name in self._tracked():
            path = os.path.join(env.REPO, name)
            if not os.path.isfile(path) or os.path.getsize(path) > 20_000_000:
                continue
            try:
                with open(path, encoding="utf-8") as f:
                    text = f.read()
            except (UnicodeDecodeError, OSError):
                continue
            bad += [f"{name}: {_mask(m.group(0))}" for m in KEY_PATTERN.finditer(text)]
        self.assertEqual(bad, [], "API-key-like strings in tracked files")


if __name__ == "__main__":
    unittest.main()
