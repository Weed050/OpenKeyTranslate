# Tests

Automatic checks of the backend, the frontend's code and the repository rules. They use only the Python standard
library (`unittest`) and the backend's own packages - nothing extra to install - and need no network, no browser,
no API key and no OCR model.

## Run

From the repository folder, with the backend's virtual environment:

```
backend\.venv\Scripts\python.exe -m unittest discover -s tests
```

About 40-50 seconds; `-v` lists every test. One file only:
`backend\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_api.py" -v`.
A failure prints which rule broke and for what input (random cases use a fixed seed, so it repeats).

## Your data is never touched

`okt_test_env.py` is imported first by every test file. Before any app code runs it points `APPDATA`,
`LOCALAPPDATA` and `OKT_SETTINGS_FILE` at a new temporary folder, so the run gets its own empty settings, database,
projects and logs, and that folder is deleted at the end. It also refuses to load `backend/.env`, and `OKT_ENV_FILE`
sends the `.env` of a backup with the API keys (read into the zip, written back by an import) to the temporary
folder too - on 15.12.2026 a backup test still reached the real `backend/.env`.
The real `settings.json` (API keys), its `.bak` copies, `legacy_settings.json*.bak`, `.env` and `.env.bak` are never
opened: their size and modification time are noted at the start and compared at the end - by
`test_zz_user_files_untouched.py` in a full run, and by a `!!!` warning at the end of any run (one test file too).
Test pictures are drawn by the tests themselves - never pages of a real comic.

## What is checked

| File | What must stay true |
|---|---|
| `test_project_rules.py` | Every `.py` compiles, starts with its `# <path>` line and a module docstring; imports between modules resolve; every default setting is used and every setting read exists; HTTP errors in English; every API call in the pages names an existing route and method; the backend sentences the pages translate (refusals, import notes, export / import steps) still exist there; no `confirm()` / `alert()`, no `DOMContentLoaded` start in page modules; HTML escapers escape quotes; interface texts translated (`check_lang.py`); `.bat` files have CRLF; no API key in any tracked file |
| `test_security.py` | Only this computer's own pages and programs are answered (`core/local_guard.py`: Host header, requests sent by other sites); names and paths from a request stay in their folder (research files, language files, fonts, backup archives); keys are masked in messages and on the Settings page; a stored key comes back only through `secret_store.reveal` (no piece of it in the stored value, never the same value twice), what cannot be decrypted is `None`, never an error; a backup's sealed keys open only with their password (a changed byte = wrong password, a broken file = a clear error, the real cost stays at least 2^17) |
| `test_api.py` | The guard and CORS are installed in `main.py`; keys never come back from the API or reach a log, and never follow a change of provider / server address; an encrypted value is never accepted from outside (API, backup); keys are encrypted on disk, the copies next to settings.json too, and a key from another Windows account asks to be pasted again; a backup carries keys and `.env` only sealed with a password (wrong password = nothing changed, no password = this computer's keys stay), older backups with plain keys still import; every import keeps the previous data in its own folder; an unknown id gets a 4xx, never a 500 and never an action; import -> pages -> delete on a made-up chapter leaves the source folder as it was; a taken project name never deletes that project's files |
| `test_backup_zip.py` | A backup zip that was unpacked, changed and zipped again is read right or refused with a clear message, and a refused import leaves the data as it was |
| `test_backup_jobs.py` | Export / import of all data paused and cancelled at every place where it can be stopped: a cancelled export leaves no unfinished file and keeps an older backup of that name, a cancelled import changes nothing, a paused one ends like any other; nothing is accepted once the import puts the data in place |
| `test_lettering.py` | The pictures of the texts laid over the clean page look like the exported page; a moved text keeps its picture; what is remembered between two requests is never out of date; one change is quick, a tall turned text too; a change of several texts is saved whole or not at all and is one entry in the page's log; a preview writes nothing; "Auto" and undo bring the earlier look back |
| `test_bubbles.py` | Merged bubbles hold every line of the page once, also when two of them had read the same line; pieces that share nothing are joined as they are; the merge preview promises what the merge does; a page with nothing to translate does not ask for a translation |
| `test_text_and_layout.py` | OCR text clean-up never changes real words and makes its documented repairs; ignore-list bubbles go back in page order; chapter labels are safe folder names; glossary terms count in any Polish ending; a page cut never leaves an empty page and skips only what it cuts; lettering said to fit really fits and keeps every letter; every OCR word lands in exactly one line and one bubble, and far-apart texts are never one bubble |
| `test_zz_user_files_untouched.py` | Runs last: the user's own files are as they were |

## Writing a test

- Start the file with `import okt_test_env as env` (before anything from `backend/`).
- Test what must stay true, not today's exact output: a rule or a property checked on many inputs survives a rewrite
  that keeps the behaviour; a copied output breaks on every harmless change.
- Lists of known exceptions (`KNOWN_UNUSED` settings, `NOTHING_TO_DO` routes) fail both ways: a new case must be
  added on purpose, and an entry that no longer applies must be removed.
- Never call what opens a window, goes to the internet or writes outside the temporary folder (see `SKIP_GET` in
  `test_api.py`). Never start the app's lifespan: it loads, and on a first start downloads, the OCR and memory models.
