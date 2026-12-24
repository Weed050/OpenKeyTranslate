
# packaging/guide/make_screens.py

"""
Takes the pictures of the illustrated start guide (instrukcja_uruchomienia.html -> img/): the real app, driven step by
step in a headless browser - first start, a key, a project, OCR + translation, a correction, cleaning, Lettering,
export, the optional AI model (install, Redraw (AI), remove) and a keyboard shortcut.

Why a script and not screenshots by hand: the interface changes with every release and the pictures must change with
it; one command takes them all again, always on the same made-up comic and with the same clicks.

Nothing of the user's is touched or shown:
  - the backend (shots_backend.py) runs with APPDATA / LOCALAPPDATA in a temporary folder - its own settings.json,
    database, projects and logs, removed at the end;
  - translation is a pretend service (no key, no internet), the key in the pictures is made up;
  - the comic is drawn by comic_pages.py (the guide is public - never pages of a real comic);
  - the Redraw (AI) model is COPIED read-only from --lama (default: the usual place of an installed one) into the
    temporary folder; "Remove" deletes only that copy. Without the file the AI pictures are skipped;
  - folder paths in the pictures are replaced by neutral ones (no user name);
  - the desktop shortcut button is only pointed at, never pressed (it would create a real shortcut);
  - the AI examples (ai_* pictures: bricks, planks, a screen grid, a halftone) run the app's model call in a separate
    process in docs mode (OKT_DOCS_BUILD=1, APPDATA in the temporary folder), the model file only read.
The OCR and memory models are read from their usual caches (already downloaded by the app).

Usage (Windows, Edge / Chrome / Brave, the backend's venv):
    python packaging/guide/make_screens.py [--keep] [--lama <big-lama.pt>]
Then: python packaging/guide/build_pdf.py, and commit img/ + the PDF.
"""

import argparse
import asyncio
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

import websockets
from PIL import Image, ImageChops, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import comic_pages  # noqa: E402
from build_pdf import find_browser  # noqa: E402

WIDTH, HEIGHT = 1440, 900
# made-up key for the Settings screenshot; split so the secret scan (pre-commit / gitleaks) does not take it for a key
FAKE_KEY = "AIza" + "Sy-PRZYKLAD-nie-prawdziwy-klucz-0000"
SHOWN_HOME = r"C:\Users\Ola"                 # what the pictures show instead of the temporary folder
SHOWN_COMIC = r"D:\Komiksy"

# the corner notice of a first start (models being downloaded) - GET /system/setup answered by the browser
FIRST_START_SETUP = {
    "ocr": {"state": "loading", "elapsed": 14, "files": {"state": "downloading", "done": 21_500_000,
            "total": 31_000_000, "speed": 2_400_000, "seconds_left": 4, "steps": 2, "step": 1}},
    "memory": {"on": True, "state": "loading", "files": {"state": "downloading", "done": 18_000_000,
               "total": 90_000_000, "speed": 1_600_000, "seconds_left": 45}},
    "translation": {"on": True, "usable_keys": 0, "keys": 0},
}

MARK_CSS = """
.okt-guide-mark { position: fixed; z-index: 2147483646; pointer-events: none; border: 3px solid #f0560f;
  border-radius: 9px; box-shadow: 0 0 0 2px rgba(255,255,255,.9), 0 0 0 6px rgba(240,86,15,.25); }
.okt-guide-num { position: fixed; z-index: 2147483647; pointer-events: none; width: 26px; height: 26px;
  border-radius: 13px; background: #f0560f; color: #fff; font: 700 15px/26px "Segoe UI", sans-serif;
  text-align: center; box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(0,0,0,.3); }
"""


def q(selector: str, text: str | None = None) -> str:
    """JS expression: the first VISIBLE element matching `selector` (and whose text matches the regex `text`)."""
    return (f"([...document.querySelectorAll({json.dumps(selector)})].find(e => e.getClientRects().length"
            f" && (!{json.dumps(text)} || new RegExp({json.dumps(text or '')}).test(e.textContent))))")


class Browser:
    """A small DevTools Protocol client for one tab."""

    def __init__(self, ws, out: str, temp: str):
        self.ws, self.out, self.n, self.pending, self.handlers = ws, out, 0, {}, {}
        self.reps = [[temp + "\\Roaming", SHOWN_HOME + "\\AppData\\Roaming"],
                     [temp.replace("\\", "/") + "/Roaming", SHOWN_HOME.replace("\\", "/") + "/AppData/Roaming"],
                     [temp + "\\comic", SHOWN_COMIC], [temp.replace("\\", "/") + "/comic", SHOWN_COMIC.replace("\\", "/")],
                     [temp, SHOWN_HOME + "\\AppData\\Local\\Temp"]]
        self.errors = []

    async def reader(self):
        async for msg in self.ws:
            m = json.loads(msg)
            if m.get("id") in self.pending:
                self.pending.pop(m["id"]).set_result(m)
            elif m.get("method") in self.handlers:
                asyncio.create_task(self.handlers[m["method"]](m["params"]))
            elif m.get("method") == "Runtime.exceptionThrown":
                self.errors.append(m["params"]["exceptionDetails"].get("exception", {}).get("description", "?")[:300])

    async def send(self, method, **params):
        self.n += 1
        fut = asyncio.get_event_loop().create_future()
        self.pending[self.n] = fut
        await self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        r = await asyncio.wait_for(fut, 120)
        if "error" in r:
            raise RuntimeError(f"{method}: {r['error']}")
        return r.get("result", {})

    async def js(self, expr: str):
        r = await self.send("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True)
        if r.get("exceptionDetails"):
            raise RuntimeError(f"JS failed: {expr[:120]} -> {r['exceptionDetails'].get('exception', {}).get('description')}")
        return r.get("result", {}).get("value")

    async def go(self, url: str, ready: str | None = None, timeout: float = 30):
        await self.send("Page.navigate", url=url)
        await asyncio.sleep(0.8)
        if ready:
            await self.wait(ready, timeout, what=url)
        await asyncio.sleep(0.6)

    async def wait(self, expr: str, timeout: float = 30, what: str = ""):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if await self.js(f"!!({expr})"):
                    return
            except RuntimeError:
                pass
            await asyncio.sleep(0.25)
        raise TimeoutError(f"waited {timeout} s for {what or expr[:160]}")

    async def rect(self, expr: str, scroll: bool = True) -> dict:
        r = await self.js(f"""(() => {{ const e = {expr}; if (!e) return null;
            {"e.scrollIntoView({block: 'nearest', inline: 'nearest'});" if scroll else ""}
            const r = e.getBoundingClientRect(); return {{x: r.x, y: r.y, w: r.width, h: r.height}}; }})()""")
        if not r:
            raise RuntimeError(f"no element: {expr[:160]}")
        return r

    async def click(self, expr: str, wait: float = 0.6):
        r = await self.rect(expr)
        x, y = r["x"] + r["w"] / 2, r["y"] + r["h"] / 2
        await self.send("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y)
        for kind in ("mousePressed", "mouseReleased"):
            await self.send("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", clickCount=1)
        await asyncio.sleep(wait)

    async def key(self, key: str, code: str, keycode: int, modifiers: int = 0, wait: float = 0.5):
        for kind in ("keyDown", "keyUp"):
            await self.send("Input.dispatchKeyEvent", type=kind, key=key, code=code, windowsVirtualKeyCode=keycode,
                            modifiers=modifiers, text=key if kind == "keyDown" and len(key) == 1 else "")
        await asyncio.sleep(wait)

    async def type(self, expr: str, text: str):
        await self.click(expr, 0.2)
        await self.js(f"(() => {{ const e = {expr}; e.select && e.select(); return true; }})()")
        await self.send("Input.insertText", text=text)
        await asyncio.sleep(0.3)

    async def drag(self, a, b, release: bool = True):
        await self.send("Input.dispatchMouseEvent", type="mouseMoved", x=a[0], y=a[1])
        await self.send("Input.dispatchMouseEvent", type="mousePressed", x=a[0], y=a[1], button="left", clickCount=1)
        for i in range(1, 9):
            await self.send("Input.dispatchMouseEvent", type="mouseMoved", button="left",
                            x=a[0] + (b[0] - a[0]) * i / 8, y=a[1] + (b[1] - a[1]) * i / 8)
            await asyncio.sleep(0.03)
        if release:
            await self.send("Input.dispatchMouseEvent", type="mouseReleased", x=b[0], y=b[1], button="left", clickCount=1)

    async def page_point(self, x: float, y: float):
        """Viewport point of pixel (x, y) of the page image in the editor."""
        return await self.js(f"""(() => {{ const img = document.getElementById('pageImage');
            const r = img.getBoundingClientRect(); const s = r.width / img.naturalWidth;
            return [r.x + {x} * s, r.y + {y} * s]; }})()""")

    async def page_rect(self, x0, y0, x1, y1) -> dict:
        a, b = await self.page_point(x0, y0), await self.page_point(x1, y1)
        return {"x": a[0], "y": a[1], "w": b[0] - a[0], "h": b[1] - a[1]}

    async def mark(self, *targets, badge="corner"):
        """
        Orange frames (numbered when more than one) around elements (JS expressions) or rects. Every element is
        scrolled into view first and all are measured after that - a frame measured before the next one's scroll was
        drawn beside its element. badge: "corner" (top left) or "left" (left of the frame, vertically centred - for
        stacked form fields, where the corner badge covers the field's label); a list = one per target.
        """
        await self.js(f"""(() => {{ if (!document.getElementById('okt-guide-css')) {{
            const s = document.createElement('style'); s.id = 'okt-guide-css'; s.textContent = {json.dumps(MARK_CSS)};
            document.head.appendChild(s); }} return true; }})()""")
        # the neutral paths first: a long temporary path next to "Select folder..." squeezed the button to two lines,
        # and shot() masking it later moved the button out of its frame
        await self.mask()
        for t in targets:
            if not isinstance(t, dict):
                await self.rect(t)
        await asyncio.sleep(0.2)
        rects = [t if isinstance(t, dict) else await self.rect(t, scroll=False) for t in targets]
        sides = badge if isinstance(badge, list) else [badge] * len(targets)
        for i, (r, side) in enumerate(zip(rects, sides), 1):
            num = str(i) if len(targets) > 1 else ""
            at = ("{left: (r.x - p - 34) + 'px', top: (r.y + r.h / 2 - 13) + 'px'}" if side == "left"
                  else "{left: (r.x - p - 15) + 'px', top: (r.y - p - 15) + 'px'}")
            await self.js(f"""(() => {{ const p = 5, r = {json.dumps(r)};
                const d = document.createElement('div'); d.className = 'okt-guide-mark';
                Object.assign(d.style, {{left: (r.x - p) + 'px', top: (r.y - p) + 'px', width: (r.w + 2 * p) + 'px',
                                        height: (r.h + 2 * p) + 'px'}});
                document.body.appendChild(d);
                if ({json.dumps(num)}) {{ const c = document.createElement('div'); c.className = 'okt-guide-num';
                    c.textContent = {json.dumps(num)};
                    Object.assign(c.style, {at});
                    document.body.appendChild(c); }}
                return true; }})()""")

    async def unmark(self):
        await self.js("document.querySelectorAll('.okt-guide-mark, .okt-guide-num').forEach(e => e.remove()); true")

    async def mask(self):
        """Neutral folder paths instead of the temporary folder (with the user name) in texts and fields."""
        await self.js(f"""(() => {{ const reps = {json.dumps(self.reps)};
            const fix = (t) => reps.reduce((s, [a, b]) => s.split(a).join(b), t);
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
            while ((n = w.nextNode())) {{ const t = fix(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }}
            document.querySelectorAll('input, textarea, [title]').forEach(e => {{
                if ('value' in e && typeof e.value === 'string') {{ const v = fix(e.value); if (v !== e.value) e.value = v; }}
                if (e.title) e.title = fix(e.title); }});
            return true; }})()""")

    async def shot(self, name: str, clip=None, pad: int = 10, scale: float = 1, unmark: bool = True):
        """Screenshot -> img/<name>.png; clip = element expressions / rects whose union is kept (+ pad)."""
        await self.mask()
        params = {"format": "png"}
        if clip:
            rects = [c if isinstance(c, dict) else await self.rect(c, scroll=False) for c in clip]
            rects += await self.js("[...document.querySelectorAll('.okt-guide-num')].map(e => { "
                                   "const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; })")
            x0 = max(0, min(r["x"] for r in rects) - pad)
            y0 = max(0, min(r["y"] for r in rects) - pad)
            x1 = min(WIDTH, max(r["x"] + r["w"] for r in rects) + pad)
            y1 = min(HEIGHT, max(r["y"] + r["h"] for r in rects) + pad)
            params["clip"] = {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0, "scale": scale}
        await asyncio.sleep(0.2)
        r = await self.send("Page.captureScreenshot", **params)
        path = os.path.join(self.out, name + ".png")
        with open(path, "wb") as f:
            f.write(base64.b64decode(r["data"]))
        print(f"  {name}.png")
        if unmark:
            await self.unmark()

    async def toast(self) -> str:
        return await self.js("[...document.querySelectorAll('.save-toast')].map(t => t.textContent.replace(/\\s+/g, ' ')"
                             ".trim()).join(' | ')") or ""


def http_json(url: str):
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.load(r)


async def walk(b: Browser, base: str, api: str, workspace: str, stages: str, lama: bool):
    app = base + "/app/"

    print("1. first start")
    await b.go(app + "index.html", q(".lang-first button", "Polski"))
    await b.mark(q(".lang-first button", "Polski"))
    # the dialog with some of the dimmed window around it: the whole window made the dialog's text too small to read
    await b.shot("01_jezyk", clip=["document.querySelector('.lang-first-box')"], pad=70, scale=2)
    await b.click(q(".lang-first button", "Polski"), 2)

    async def fake_setup(p):
        if "/system/setup" in p["request"]["url"]:
            body = base64.b64encode(json.dumps(FIRST_START_SETUP).encode()).decode()
            await b.send("Fetch.fulfillRequest", requestId=p["requestId"], responseCode=200,
                         responseHeaders=[{"name": "Content-Type", "value": "application/json"}], body=body)
        else:
            await b.send("Fetch.continueRequest", requestId=p["requestId"])
    b.handlers["Fetch.requestPaused"] = fake_setup
    await b.send("Fetch.enable", patterns=[{"urlPattern": "*/system/setup*"}])
    await b.go(app + "index.html", q(".ocr-notice"))
    await asyncio.sleep(1.5)
    await b.mark(q(".ocr-notice"))
    await b.shot("02_pierwsze_kroki")
    await b.send("Fetch.disable")

    print("2. translation key")
    await b.go(app + "settings.html#translation", q("#keyList .key-row"))
    await b.js(f"""(() => {{ const s = {q('#keyList .key-provider')}; s.value = 'gemini';
        s.dispatchEvent(new Event('change', {{bubbles: true}})); return true; }})()""")
    await asyncio.sleep(0.6)
    await b.type(q("#keyList .key-label"), "Gemini")
    await b.type(q("#keyList .key-secret"), FAKE_KEY)
    await b.key("Tab", "Tab", 9, wait=1.5)
    await b.click(q("#keyList .key-row button", "^Test$"))
    await b.wait(q("#keyList .key-result", "✓"), 20, "Test result")
    await b.js("document.getElementById('translation').scrollIntoView({block: 'start'}); true")
    await asyncio.sleep(0.4)
    await b.mark(q("#keyList .key-provider"), q("#keyList .key-secret"), q("#keyList .key-row button", "^Test$"),
                 q("#keyList .key-result"), badge=["corner", "corner", "corner", "left"])
    await b.shot("03_klucz", clip=[q("#translation .key-heading"), q("#keyList"), q("#addKeyBtn")], pad=16)

    print("3. project")
    await b.go(app + "index.html", q("#selectFolderBtn"))
    await b.click("document.getElementById('selectFolderBtn')", 2)
    await b.wait("document.getElementById('projectName').value", 15, "the suggested name")
    await b.js("document.getElementById('newProject').scrollIntoView({block: 'center'}); true")
    await asyncio.sleep(0.4)
    await b.mark("document.getElementById('selectFolderBtn')", "document.getElementById('projectName')",
                 "document.getElementById('importBtn')", badge="left")
    await b.shot("04_nowy_projekt", clip=["document.getElementById('newProject')"], pad=22)
    await b.click("document.getElementById('importBtn')", 2)
    await b.wait(q(".project-card, .card", "Lighthouse"), 20, "the project card")
    await b.go(app + "index.html", q("a, button", "^Otwórz$"))
    await b.mark(q("a, button", "^Otwórz$"))
    await b.shot("05_projekty")

    print("4. page list")
    await b.click(q("a, button", "^Otwórz$"), 2)
    await b.wait(q(".page-picker-chapter summary"), 20, "the chapter list")
    await b.click(q(".page-picker-chapter summary"), 1.2)
    await b.wait(q(".page-picker-row a"), 10, "the page tiles")
    await b.mark(q(".page-picker-row"))
    await b.shot("06_lista_stron", clip=[{"x": 0, "y": 0, "w": WIDTH, "h": 520}], pad=0)

    print("5. OCR + translation")
    for _ in range(240):                                 # the OCR model loads in the background
        if http_json(api + "/system/ocr").get("state") == "ready":
            break
        await asyncio.sleep(0.5)
    await b.click(q(".page-picker-row a"), 2.5)
    await b.wait(q("#processBtn"), 20, "Run OCR + translation")
    await b.mark("document.getElementById('processBtn')")
    await b.shot("07_uruchom", clip=["document.getElementById('processPrompt')"], pad=24)
    await b.click("document.getElementById('processBtn')", 0.2)
    await b.wait(q("#processProgress", "%|OCR"), 20, "the run card")
    await asyncio.sleep(0.9)
    await b.shot("08_postep", clip=["document.getElementById('processPrompt')"], pad=0)
    await b.wait("document.querySelectorAll('#bubbleList .bubble-row').length >= 5", 120, "the bubbles")
    await asyncio.sleep(0.8)
    if await b.js("!!document.getElementById('keysTip')"):          # shown once, on the first page opened
        await b.shot("10_klawiatura", clip=["document.getElementById('keysTip')"], pad=8)
        await b.click(q("#keysTip button", "Rozumiem"), 0.5)
    run_bar = q("#pageRunBar", "\\S")
    await b.wait(run_bar, 30, "the translation bar")
    await asyncio.sleep(0.3)
    await b.mark("document.getElementById('pageRunBar')")
    await b.shot("09_tlumaczenie_w_tle")
    await b.wait(f"!{run_bar} && {q('#bubbleList .bubble-row', 'GDZIE')}", 60, "the translations")
    await asyncio.sleep(1)
    await b.js("document.querySelectorAll('.save-toast button').forEach(x => x.click()); true")
    await asyncio.sleep(0.6)
    shutil.copyfile(os.path.join(workspace, "processed", "Chapter_1", "ocr_page_001_inpainted.png"),
                    os.path.join(stages, "after_ocr.png"))

    print("6. correction")
    await b.click(q("#bubbleList .bubble-row", "GDZIE"), 1)
    await b.type("document.getElementById('translationInput')", "DOKĄD TERAZ IDZIEMY?")
    await b.js("document.getElementById('translationInput').scrollIntoView({block: 'center'}); true")
    await asyncio.sleep(0.4)
    await b.mark(q("#bubbleList .bubble-row", "GDZIE"), "document.getElementById('translationInput')",
                 "document.getElementById('saveBtn')")
    await b.shot("12_poprawka")
    await b.click("document.getElementById('saveBtn')", 1.5)
    print("    saved:", await b.toast())

    print("7. skip the sign")
    await b.click(q("#bubbleList .bubble-row", "MAPY"), 1)
    await b.js("document.getElementById('skipBtn').scrollIntoView({block: 'center'}); true")
    await b.mark(q("#bubbleList .bubble-row", "MAPY"), "document.getElementById('skipBtn')")
    await b.shot("13_pomin")
    await b.click("document.getElementById('skipBtn')", 0.8)
    await b.click(q(".choice-dialog button", "^Pomiń$"), 3)

    print("8. clean a leftover")
    await b.click("document.getElementById('cleanToolMenuBtn')", 0.8)
    await b.wait(q("#cleanToolMenu"), 5, "the clean tools")
    await b.mark(q("#cleanToolMenu button[data-tool=clean]"))
    await b.shot("14_narzedzia_czyszczenia", clip=["document.getElementById('cleanToolMenu')",
                                                     "document.getElementById('cleanAreaBtn')"], pad=12)
    await b.click(q("#cleanToolMenu button[data-tool=clean]"), 0.6)
    box = await b.page_rect(30, 904, 450, 1040)
    a, z = await b.page_point(282, 950), await b.page_point(331, 984)
    await b.drag(a, z, release=False)
    await asyncio.sleep(0.4)
    await b.shot("15_wyczysc_rysowanie", clip=[box], pad=0, scale=2)
    await b.send("Input.dispatchMouseEvent", type="mouseReleased", x=z[0], y=z[1], button="left", clickCount=1)
    await b.wait(q(".save-toast", "Wyczyść obszar|nic"), 40, "the clean")
    print("    clean:", await b.toast())
    await asyncio.sleep(1)
    shutil.copyfile(os.path.join(workspace, "processed", "Chapter_1", "ocr_page_001_inpainted.png"),
                    os.path.join(stages, "after_clean.png"))
    before, after = (Image.open(os.path.join(stages, f"after_{x}.png")).convert("RGB") for x in ("ocr", "clean"))
    if not ImageChops.difference(before, after).getbbox():
        raise RuntimeError("the clean changed nothing: no dots of the caption were left on the page, so pictures 15 "
                           "and k2 would show nothing (comic_pages.py, night)")
    await b.js("document.querySelectorAll('.save-toast button').forEach(x => x.click()); true")

    print("9. accept, Lettering, export")
    await b.mark("document.getElementById('acceptPageBtn')")
    await b.shot("16_akceptuj")
    await b.click("document.getElementById('acceptPageBtn')", 1.5)
    if await b.js(f"!!{q('.choice-dialog button')}"):
        await b.click(q(".choice-dialog button.primary, .choice-dialog button", "Akceptuj"), 1.5)
    await b.click(q("#modeBar button", "^Skład$"), 3)
    await b.click(q("#bubbleList .bubble-row", "DOKĄD"), 1.5)
    await b.mark(q("#modeBar button", "^Skład$"), "document.getElementById('letterSize').closest('.lettering-row')")
    await b.shot("17_sklad")
    bubble_two = await b.page_rect(24, 464, 440, 880)
    await b.shot("17a_sklad_za_duzy", clip=[bubble_two], pad=0, scale=1.5)
    await b.type("document.getElementById('letterSize')", "24")
    await b.key("Tab", "Tab", 9, wait=3)
    await b.shot("17b_sklad_mniejszy", clip=[bubble_two], pad=0, scale=1.5)
    await b.click("document.getElementById('exportPageBtn')", 1)
    await b.wait(q(".save-toast", "\\\\|/|eksport|Eksport"), 30, "the export message")
    await asyncio.sleep(0.5)
    await b.mask()
    await b.shot("18_eksport", clip=[q(".save-toast")], pad=10)
    exported = [os.path.join(dp, f) for dp, _, fs in os.walk(os.path.join(workspace, "exported")) for f in fs]
    if exported:
        shutil.copyfile(sorted(exported)[0], os.path.join(stages, "exported" + os.path.splitext(exported[0])[1]))

    if lama:
        print("10. the AI model: install")
        await b.go(app + "settings.html#addons", q("#lamaInstallBtn"))
        await b.js("document.getElementById('addons').scrollIntoView({block: 'start'}); true")
        await asyncio.sleep(0.4)
        await b.mark("document.getElementById('lamaInstallBtn')")
        await b.shot("19_dodatki", clip=["document.getElementById('addons')"], pad=6)
        await b.click("document.getElementById('lamaInstallBtn')", 0.8)
        if await b.js(f"!!{q('.choice-dialog button')}"):
            await b.click(q(".choice-dialog button", "Zainstaluj|Pobierz|OK"), 0.8)
        await asyncio.sleep(2.5)
        await b.shot("20_lama_pobieranie", clip=["document.getElementById('addons')"], pad=6)
        await b.wait(q("#lamaRemoveBtn"), 120, "the installed model")
        await asyncio.sleep(0.5)
        await b.shot("21_lama_gotowe", clip=["document.getElementById('addons')"], pad=6)

        print("11. Redraw (AI)")
        await b.go(app + "editor.html?project=1&page=1", q("#cleanToolMenuBtn"))
        await asyncio.sleep(1)
        await b.click("document.getElementById('cleanToolMenuBtn')", 0.8)
        await b.mark(q("#cleanToolMenu button[data-tool=redraw]"))
        await b.shot("22_menu_ai", clip=["document.getElementById('cleanToolMenu')",
                                         "document.getElementById('cleanAreaBtn')"], pad=12)
        await b.click(q("#cleanToolMenu button[data-tool=redraw]"), 0.6)
        night = await b.page_rect(24, 904, 876, 1326)
        a, z = await b.page_point(84, 1036), await b.page_point(598, 1266)
        await b.drag(a, z, release=False)
        await asyncio.sleep(0.4)
        await b.shot("23_przerysuj_rysowanie", clip=[night], pad=0, scale=1.5)
        await b.send("Input.dispatchMouseEvent", type="mouseReleased", x=z[0], y=z[1], button="left", clickCount=1)
        await b.wait(q(".save-toast", "Przerysuj|gotowe|nic"), 180, "Redraw (AI)")
        print("    redraw:", await b.toast())
        await asyncio.sleep(2)
        shutil.copyfile(os.path.join(workspace, "processed", "Chapter_1", "ocr_page_001_inpainted.png"),
                        os.path.join(stages, "after_ai.png"))
        # the Polish sound effect in place of the redrawn one: bigger and bold (Lettering), then export again
        await b.js("document.querySelectorAll('.save-toast button').forEach(x => x.click()); true")
        await b.click(q("#bubbleList .bubble-row", "SZUU"), 1.5)
        await b.type("document.getElementById('letterSize')", "110")
        await b.key("Tab", "Tab", 9, wait=2.5)
        await b.click(q("#bubbleDetail button[data-act=bold], button[data-act=bold]"), 3)
        night = await b.page_rect(24, 904, 876, 1326)          # again: the page may have moved in the view
        await b.shot("23b_przerysuj_sklad", clip=[night], pad=0, scale=1.5)
        for f in os.listdir(stages):
            if f.startswith("exported"):
                os.remove(os.path.join(stages, f))
        await b.click("document.getElementById('exportPageBtn')", 1)
        await b.wait(q(".save-toast", "Eksport"), 30, "the second export")
        await asyncio.sleep(1)
        exported = [os.path.join(dp, f) for dp, _, fs in os.walk(os.path.join(workspace, "exported")) for f in fs]
        if exported:
            shutil.copyfile(sorted(exported)[0], os.path.join(stages, "exported" + os.path.splitext(exported[0])[1]))

        print("12. the AI model: remove")
        await b.go(app + "settings.html#addons", q("#lamaRemoveBtn"))
        await b.js("document.getElementById('addons').scrollIntoView({block: 'start'}); true")
        await asyncio.sleep(0.4)
        await b.click("document.getElementById('lamaRemoveBtn')", 0.8)
        await b.wait(q(".choice-dialog"), 5, "the remove question")
        await b.shot("24_lama_usun", clip=[q(".choice-dialog")], pad=10)
        await b.click(q(".choice-dialog button", "^Usuń$"), 2)
        await b.wait(q("#lamaInstallBtn"), 20, "the model removed")

    print("13. keyboard shortcut")
    await b.go(app + "settings.html#shortcuts", q("#shortcutList .shortcut-row"))
    row = q("#shortcutList .shortcut-row", "Wyczyść obszar")
    await b.js(f"{row}.scrollIntoView({{block: 'center'}}); true")
    await asyncio.sleep(0.3)
    await b.click(f"{row}.querySelector('[data-change]')", 0.5)
    await b.mark(row)
    above = f"{row}.previousElementSibling"
    await b.shot("25_skrot_zmien", clip=[row, above], pad=12)
    await b.key("e", "KeyE", 69, wait=0.8)
    await b.mark(row)
    await b.shot("26_skrot_gotowy", clip=[row, above], pad=12)

    print("14. desktop shortcut (pointed at, not pressed)")
    await b.go(app + "settings.html#about", q("#desktopShortcutBtn"))
    await b.js("document.getElementById('desktopShortcutBtn').scrollIntoView({block: 'center'}); true")
    await asyncio.sleep(0.4)
    await b.mark("document.getElementById('desktopShortcutBtn')")
    await b.shot("27_skrot_pulpit", clip=["document.getElementById('desktopShortcutBtn').closest('.card')"], pad=6)

    if b.errors:
        print("page errors:", *b.errors, sep="\n  ")


def comic_pictures(comic_page: str, stages: str, out: str) -> None:
    """Before / after pictures of the made-up page itself (sharper than a screenshot of the editor)."""
    def load(name):
        path = os.path.join(stages, name)
        return Image.open(path).convert("RGB") if os.path.isfile(path) else None

    def pair(left, right, box, name, width=980):
        if left is None or right is None:
            return
        strip([left.crop(box), right.crop(box)], os.path.join(out, name + ".png"), width)

    raw = Image.open(comic_page).convert("RGB")
    ocr, clean, ai = load("after_ocr.png"), load("after_clean.png"), load("after_ai.png")
    exported = next((load(n) for n in os.listdir(stages) if n.startswith("exported")), None)
    pair(raw, ocr, (0, 0, raw.width, raw.height), "k1_ocr_przed_po", width=760)
    pair(ocr, clean, (40, 920, 460, 1010), "k2_wyczysc_przed_po")
    pair(clean, ai, (24, 904, 876, 1326), "k3_przerysuj_przed_po")
    if exported is not None:
        pair(raw, exported.resize(raw.size), (0, 0, raw.width, raw.height), "k4_gotowa_strona", width=760)


def strip(images: list, path: str, width: int = 980) -> None:
    """Pictures side by side with an orange arrow between the first and the second (before -> after)."""
    gap = 28
    w, h = images[0].width, images[0].height
    img = Image.new("RGB", (w * len(images) + gap * (len(images) - 1), h), "white")
    for i, part in enumerate(images):
        img.paste(part, (i * (w + gap), 0))
    d = ImageDraw.Draw(img)
    mx, my = w + gap // 2, h // 2
    d.polygon([(mx - 8, my - 12), (mx + 9, my), (mx - 8, my + 12)], fill=(240, 86, 15))
    if img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    img.save(path, optimize=True)
    print(f"  {os.path.basename(path)}")


def ai_gallery(lama_path: str, out: str) -> None:
    """
    What the AI add-on can do, on made-up backgrounds (comic_pages.ai_samples): the app's own model call
    (services/lama_service.redraw - the same one Redraw (AI) and Erase text (AI) end in) on the whole area or on the
    letters only. Run in its own process with OKT_DOCS_BUILD=1 (main()), so nothing of the app's data is read.
    """
    import cv2
    import numpy as np
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), "backend"))
    from services import lama_service
    lama_service.model_path = lambda: lama_path         # read only (torch.jit.load)
    lama_service.installed = lambda: True
    for sample in comic_pages.ai_samples():
        before = cv2.cvtColor(np.array(sample["image"]), cv2.COLOR_RGB2BGR)
        x1, y1, x2, y2 = sample["box"]
        # the letters + 3 px, about what Erase text (AI) takes from the OCR lines and the letter shapes
        letters = cv2.dilate(sample["letters"].astype(np.uint8), np.ones((7, 7), np.uint8))[y1:y2, x1:x2] > 0
        after = [lama_service.redraw(before.copy(), sample["box"], None if tool == "redraw" else letters)
                 for tool in sample["tools"]]
        strip([Image.fromarray(cv2.cvtColor(x, cv2.COLOR_BGR2RGB)) for x in [before, *after]],
              os.path.join(out, sample["name"] + ".png"))


def run_ai_gallery(lama_path: str, out: str, temp: str) -> None:
    env = {k: v for k, v in os.environ.items() if k != "OKT_SETTINGS_FILE"}
    env.update(OKT_DOCS_BUILD="1", APPDATA=os.path.join(temp, "gallery"), LOCALAPPDATA=os.path.join(temp, "gallery"),
               PYTHONIOENCODING="utf-8")
    os.makedirs(env["APPDATA"], exist_ok=True)
    subprocess.run([sys.executable, os.path.abspath(__file__), "--gallery-only", "--lama", lama_path, "--out", out],
                   env=env, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", default=os.path.join(HERE, "img"))
    parser.add_argument("--gallery-only", action="store_true",
                        help="only the AI add-on examples (needs OKT_DOCS_BUILD=1; main() starts it like that)")
    parser.add_argument("--lama", default=os.path.join(os.environ.get("APPDATA", ""), "OpenKeyTranslate", "models",
                                                       "lama", "big-lama.pt"),
                        help="an installed big-lama.pt to copy (read only); missing = no AI pictures")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--cdp-port", type=int, default=9350)
    parser.add_argument("--keep", action="store_true", help="keep the temporary folder (to look at the data)")
    args = parser.parse_args()
    if args.gallery_only:
        if os.environ.get("OKT_DOCS_BUILD") != "1":
            print("--gallery-only runs with OKT_DOCS_BUILD=1 (the app's settings are not read then).")
            return 1
        ai_gallery(args.lama, args.out)
        return 0

    program = find_browser()
    if not program:
        print("No Edge, Chrome or Brave found - install one of them.")
        return 1
    lama = os.path.isfile(args.lama)
    if not lama:
        print(f"No AI model at {args.lama} - the Redraw (AI) pictures are skipped.")
    os.makedirs(args.out, exist_ok=True)

    temp = tempfile.mkdtemp(prefix="okt_guide_")
    backend = browser = log = None
    try:
        comic = comic_pages.write_series(os.path.join(temp, "comic"))
        stages = os.path.join(temp, "stages")
        os.makedirs(stages)
        env = {k: v for k, v in os.environ.items() if k not in ("OKT_SETTINGS_FILE", "OKT_DOCS_BUILD")}
        env.update(APPDATA=os.path.join(temp, "Roaming"), LOCALAPPDATA=os.path.join(temp, "Local"),
                   PYTHONIOENCODING="utf-8")
        for var in ("APPDATA", "LOCALAPPDATA"):
            os.makedirs(env[var])
        log = open(os.path.join(temp, "backend.log"), "w", encoding="utf-8")
        backend = subprocess.Popen([sys.executable, os.path.join(HERE, "shots_backend.py"), "--port", str(args.port),
                                    "--comic", comic, "--lama", args.lama if lama else "", "--delay", "4"],
                                   env=env, stdout=log, stderr=subprocess.STDOUT)
        api = f"http://127.0.0.1:{args.port}"
        for _ in range(240):
            try:
                http_json(api + "/system/ocr")
                break
            except OSError:
                if backend.poll() is not None:
                    print("The backend stopped - see", os.path.join(temp, "backend.log"))
                    return 1
                time.sleep(0.5)

        browser = subprocess.Popen([program, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--lang=pl-PL",
                                    f"--remote-debugging-port={args.cdp_port}",
                                    f"--user-data-dir={os.path.join(temp, 'profile')}", f"--window-size={WIDTH},{HEIGHT}",
                                    "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                tab = next(t for t in http_json(f"http://127.0.0.1:{args.cdp_port}/json") if t["type"] == "page")
                break
            except (OSError, StopIteration):
                time.sleep(0.3)

        workspace = os.path.join(temp, "Roaming", "OpenKeyTranslate", "projects_workspace", "Lighthouse")

        async def run():
            async with websockets.connect(tab["webSocketDebuggerUrl"], max_size=100_000_000) as ws:
                b = Browser(ws, args.out, temp)
                reader = asyncio.create_task(b.reader())
                for domain in ("Page.enable", "Runtime.enable"):
                    await b.send(domain)
                await b.send("Emulation.setDeviceMetricsOverride", width=WIDTH, height=HEIGHT, deviceScaleFactor=1,
                             mobile=False)
                try:
                    await walk(b, api, api, workspace, stages, lama)
                finally:
                    reader.cancel()
        asyncio.run(run())
        comic_pictures(os.path.join(comic, "Chapter_1", "001.png"), stages, args.out)
        if lama:
            run_ai_gallery(args.lama, args.out, temp)
        return 0
    finally:
        for proc in (browser, backend):
            if proc and proc.poll() is None:
                proc.kill()
                proc.wait(timeout=20)
        if log:
            log.close()                 # an open backend.log kept the temp folder from being removed
        if args.keep:
            print("kept:", temp)
        else:
            time.sleep(1)
            shutil.rmtree(temp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
