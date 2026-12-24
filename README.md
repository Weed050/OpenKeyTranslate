# OpenKeyTranslate

A **Human-in-the-Loop (HITL)** manga / webtoon translation tool (English → Polish), built as an engineering thesis
project. The program does the tedious work (reading the text, cleaning the page, putting the translation back), the
translator decides, and the corrections go to the model as examples for similar lines on the next pages.

> 🇵🇱 [Polska wersja](./README-pl.md)

**Status: working prototype, version 0.8.1** (see [`CHANGELOG.md`](./CHANGELOG.md)). More than 240 pages of several
comics have been translated and reviewed with it. It is still a thesis project: expect rough edges.

---

## What it does

1. **OCR (local)** - PaddleOCR (PP-OCRv5, GPU or CPU) reads the English text; lines are grouped into bubbles in reading
   order. Long webtoon strips are cut along blank bands. A second, careful reading rescues lines the first pass
   rejected (stacked vertical letters, boxes cut too tight, tilted map labels).
2. **Cleaning (local)** - only the letters are erased (glyph mask), white bubbles are filled with their own colour,
   text on plain paper with the paper colour, everything else from its surroundings (OpenCV TELEA). What is left is
   cleaned by hand on an area you draw (rectangle, ellipse, polygon): *Clean area*, *Erase text* (continues a regular
   screentone), *Fill with background* and, as an optional add-on, *Redraw (AI)* (big-LaMa, 196 MB, runs on the CPU).
3. **Translation (cloud, your own key)** - the text of the whole page goes to an LLM in one request (neighbouring
   bubbles are context). One ordered list of keys - Groq, Gemini or any OpenAI-compatible server (OpenRouter,
   Mistral, DeepSeek, or a local Ollama / LM Studio; beta), mixed freely - with automatic rotation on rate limits.
   **Only text leaves the computer - never the page images.**
4. **Review in the editor** - page + bubble list + bubble panel. Edit (also by a double-click on the page), accept,
   retranslate one bubble, re-read a bubble, draw a missed one, write your own Polish text or a translator's note,
   merge (Shift+click) / split / move lines between bubbles, skip page numbers and noise, find & replace in the whole
   project.
5. **Lettering** - a second editor mode: move, resize and rotate the texts, one or several at once, line them up, undo.
   Font per bubble (your own fonts or system fonts, bold / italic), alignment, outline. Tilted original text is
   lettered along its slant.
6. **Export** - one page from the editor, or whole chapters from the project page: translated / clean / both,
   PNG or JPG, loose files or ZIP. *Crop page* leaves out a notice glued to the top or bottom of a strip.
7. **Correction memory + glossary** - every correction is stored and embedded (all-MiniLM-L6-v2). For a similar new
   line, the EN → PL pair goes into the prompt as an example; short repeated lines use an exact lane. Glossary terms
   (names, invented words) are given to the model whenever they appear, and a missing term triggers a short
   post-editing request. "Find terms with AI" proposes terms from your corrections. The memory can be switched off.
8. **Measurement (optional, off by default)** - a memory-assisted translation gets a twin request with the identical
   payload minus the memory (zero-shot), sent through the same key and model. The History page (Research view) shows
   both, what was injected and how it compares with your final version - the data for the thesis question: *does the
   correction loop measurably improve the translation?*

The interface is in English and Polish. Another language can be added with a file (Settings > Appearance).

The memory design follows Moslem (2024), *Language Modelling Approaches to Adaptive Machine Translation*
(PhD thesis, DCU, [arXiv:2401.14559](https://arxiv.org/abs/2401.14559)): similar approved translations and glossary
terms in the prompt instead of fine-tuning, plus term post-editing. OKT applies it to Polish, comics with OCR text and
a live correction loop.

---

## Design pillars

- **Privacy and copyright first.** Everything that touches the page image runs locally. Only extracted text is sent
  to the translation API.
- **BYOK (Bring Your Own Key).** No bundled or paid translation service: paste your own (free tier is enough) Groq or
  Gemini key in Settings > Translation & API keys - or point it at a local model (Ollama / LM Studio).
- **Modest hardware.** Developed on a GTX 1050 Ti; runs on CPU too (slower OCR).
- **The human stays in charge.** AI output is a draft; nothing is "final" until you accept or correct it, and the
  project list shows what you have reviewed versus what was only processed by the system.

---

## Quick start

**Windows app (CPU):** download the zip from [Releases](https://github.com/Weed050/OpenKeyTranslate/releases), unzip,
run `OpenKeyTranslate.exe` - the app opens in its own window (Microsoft Edge WebView2, part of Windows; without it the
browser is used). The first start asks for the language and downloads the models (about 120 MB, can be paused);
*Getting started* on the project list shows the next steps. A guide with pictures, in Polish, is in the zip
(`INSTRUKCJA (zacznij tutaj).pdf`) and [here](./packaging/guide/OpenKeyTranslate_instrukcja.pdf).

Every release is built by GitHub Actions from this source
([`build-windows.yml`](./.github/workflows/build-windows.yml), [`packaging/okt.spec`](./packaging/okt.spec)) and carries
a signed build provenance record; check a download with
`gh attestation verify <zip> --repo Weed050/OpenKeyTranslate` or against `SHA256SUMS.txt`. The exe is not
code-signed, so Windows SmartScreen shows an unknown publisher (details in
[`packaging/RELEASE_NOTES.md`](./packaging/RELEASE_NOTES.md)).

**From the source (Windows, Python 3.12):**

```bash
git clone https://github.com/Weed050/OpenKeyTranslate.git
cd OpenKeyTranslate/backend
python -m venv .venv
.venv\Scripts\activate

# without an NVIDIA card
pip install torch==2.14.0 --index-url https://download.pytorch.org/whl/cpu
pip install -r ../setup/requirements_cpu_only.txt

# or: with an NVIDIA card (CUDA 11.8, tested on a GTX 1050 Ti)
pip install paddlepaddle-gpu==3.0.0 -i https://www.paddlepaddle.org.cn/packages/stable/cu118/
pip install -r ../setup/req_gtx_1050ti_OKT.txt

python launcher.py      # the app in its own window (--browser: in the browser)
```

`python main.py` starts only the server (pages at `http://127.0.0.1:8000/app/`); a separate web server such as VS
Code Live Server still works too. More about the packages, and what to do when the OCR crashes:
[`setup/pip_install_instruction.txt`](./setup/pip_install_instruction.txt).

1. **Settings > Translation & API keys**: follow the Quick start box (free key from Groq or Google AI Studio, paste,
   Test).
2. **Projects**: create a project from a folder with one sub-folder per chapter.
3. Open the project, process pages, review them in the editor, switch to Lettering, export.

**A local model instead of a key (optional).** No key, no limits, no internet - the text never leaves the computer.
There is no separate provider for it: Ollama and LM Studio speak the OpenAI chat API.

1. Install [Ollama](https://ollama.com) and download a model that fits the graphics card's memory (the file plus about
   1 GB): `ollama pull <model>`, e.g. for a 4 GB card the Polish Bielik 4.5B in Q4:
   `ollama pull hf.co/second-state/Bielik-4.5B-v3.0-Instruct-GGUF:Q4_K_M` (2.9 GB, a community quantisation).
2. Settings > Translation & API keys > **+ Add key**: provider **OpenAI-compatible**, address *Ollama (local)*
   (`http://localhost:11434/v1`), key empty, model = the name from `ollama list` > **Test**.
3. From the source with the GPU build of the OCR: Settings > OCR engine > CPU, so the OCR leaves the card to the model.

Measured on a GTX 1050 Ti (4 GB) with that model: a short page (2 bubbles) in about 15 s, but longer pages often fail
(the model gets stuck repeating itself - the app reports it and does not retry) and specialist words come out wrong.
A card with 8 GB or more has room for a 7-12B model, which should do better (not tested here); the free cloud keys
translate better. Step by step, with the checks (`ollama ps`, context length): in-app Help > **Local model (Ollama)**.

User data (database, projects, fonts, settings, logs) lives in `%APPDATA%\OpenKeyTranslate`, outside the repository.
Settings > Backup & moving packs it into one ZIP for another computer (API keys only when you seal them with a
password; an export or import can be paused and cancelled). Settings > Storage & uninstall shows every folder with its
size and starts the uninstall.

---

## Known limitations

- Heuristics are tuned on black-and-white manga with white bubbles; colour webtoons, gradients and text over detailed
  art need more work by hand.
- Text over artwork is filled from its surroundings, without re-creating the drawing. *Redraw (AI)* does better there,
  but only on an area you mark: in white boxes and on plain paper it invents texture.
- The OCR model reads English only; Korean / Japanese raws would need another recognition model, source language and
  multilingual memory embeddings.
- The speaker's gender (Polish verb endings) is not inferred from the image.
- The evaluation sample is small: one translator and a few comics.
- The Windows app is CPU-only, about 20 s per page (GPU: from the source).
- A local model is limited by the graphics card: what fits in 4 GB (a ~4B model in Q4) translates short pages only and
  misses specialist vocabulary. That is a hardware limit, not something the app can fix.

What caused the most trouble while building it (PaddleOCR, erasing text, translation models, the exe), what helped and
what suits what: [`docs/LESSONS_LEARNED.md`](./docs/LESSONS_LEARNED.md).

---

## Documentation & repository

- [`CHANGELOG.md`](./CHANGELOG.md) - what changed in each version.
- [`docs/LESSONS_LEARNED.md`](./docs/LESSONS_LEARNED.md) - problems met on the way, their causes and what helped.
- [Start guide with pictures](./packaging/guide/OpenKeyTranslate_instrukcja.pdf) (PDF, in Polish).
- **[API & code documentation (GitHub Pages)](https://weed050.github.io/OpenKeyTranslate/)** - generated with pdoc
  through `backend/scripts/build_docs.py` (never plain `pdoc`: the script scans for secrets first).
- [`tests/README.md`](./tests/README.md) - the automatic tests and how to run them.
- `.githooks/pre-commit` blocks secrets and forbidden files - enable it with `git config core.hooksPath .githooks`.

## Tech stack

- **Backend:** Python 3.12, FastAPI, SQLite (SQLAlchemy)
- **Vision:** PaddleOCR 3 (PP-OCRv5), OpenCV, Pillow; optional big-LaMa (PyTorch)
- **Memory:** sentence-transformers (all-MiniLM-L6-v2)
- **Translation:** Groq / Gemini / OpenAI-compatible APIs (BYOK, httpx)
- **Frontend:** HTML, CSS, vanilla JavaScript modules (no build step)
- **Windows app:** pywebview (WebView2), PyInstaller

## License

Apache License 2.0 - see [`LICENSE`](./LICENSE).
