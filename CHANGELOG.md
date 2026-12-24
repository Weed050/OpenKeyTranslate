# Changelog

All notable changes to OpenKeyTranslate. Versions follow `APP_VERSION` in `backend/core/config.py`.

## [0.8.1] - 2026-12-24

Lettering rebuilt (a panel that stays still, several texts at once, line up, magnet, undo), a text edited right on the
page, and exports / imports of all data that can be paused or cancelled.

### Added
- **Double-click a text on the page to edit it right there**, in Translate and in Lettering. Ctrl+Enter or a click
  beside it saves, Esc leaves it as it was. It is the same translation as in the side panel, so the change is a
  correction like any other.
- **Pause, resume and cancel for the export / import of all data** (Settings > Backup). The buttons show under the
  progress bar, and Settings opened again still follows a running one. A cancelled export writes no zip and leaves
  an older one of that name as it was; a cancelled import changes nothing. Only the last moment of an import, when
  the data is put in place, cannot be stopped. A paused one ends when the program is closed.
- **Several texts at once in Lettering**: Shift+click them on the page or in the list, draw a rectangle around them,
  or press Ctrl+A. Size, font, colour, outline, alignment, rotation and opacity then change for all of them, and
  dragging one moves them all.
- **Line up, Equal gaps, Middle of the page** for the selected texts (a table of contents, credits). The texts go to
  the one selected first, which stays where it is, or to the one that sticks out the most - your choice is remembered.
  Text size and line breaks stay as they are.
- **Magnet**: a dragged text catches on the edges and the middle of the other texts and on the middle of the page, and
  a line shows what it caught on. A button switches it off for good, holding Ctrl for a moment.
- **Undo in Lettering** (Ctrl+Z, or the button in the panel), also for a change of several texts or of the whole page.
- **Auto** next to a setting of Lettering brings back only that one (size, colour, rotation, ...).
- **What was hard and what suits what**: `docs/LESSONS_LEARNED.md` in the repository collects the problems met while
  building the app (PaddleOCR, erasing text, translation models, the exe), their causes and what helped. The Polish
  README is written anew.

### Changed
- **The page can be moved past its edge** (drag with the middle mouse button), so a bubble in a corner can stand in the
  middle of the view. The mouse wheel stops at the edge of the page first.
- **Messages no longer cover an open menu.** In the editor they show at the bottom of the page view, and move away from
  menus, windows and the panel's buttons. A hint about what to draw or click on the page goes at the first click there.
- **Dragging a text in Lettering follows the cursor.** The page used to be drawn again for every step. Now only the
  text moves and it is saved when you let go; Esc puts it back. Resizing, turning and opacity show at once too.
- **The Lettering panel stays still.** Its rows no longer jump when the size, the text or a message changes, at any
  width of the panel. Align and Vertical are icons in one row, with their names in the tooltips.
- While an export or import runs or is paused, the data folder cannot be moved and what an import unpacks cannot be
  deleted in Storage.
- An import looks once more right before it replaces the data whether pages are being processed, or projects were
  added meanwhile.
- The progress of an export / import moves inside a large file too.

### Fixed
- **Messages that stayed English in another interface language**: results and errors of an export / import, a
  chapter import and Rescan folders, notices about the OCR and memory models, key tests, the data folder, storage, and
  the refusals of the editor (an area too small, no text found, ...).
- **Merging bubbles no longer doubles words.** A line that two of them had read (one was read again over its
  neighbour) went into the merged text twice.
- **A page with nothing to translate** no longer offers *Translate now* or reports a failed translation.
- An export or import that runs out of disk space says so.
- **Editor**: the *Fit to bubble* label no longer sticks out of its button, and *Edit* is no longer cut in a narrow
  panel.
- **The page no longer changes its size by itself**: *Original* / *Preview text* keep the zoom, and a page opened in
  Lettering no longer shows larger at first and then shrinks. *Fit height* goes by the size the window has at that
  moment.

## [0.8.0] - 2026-12-17

A security review (API keys, the app's local server) and a round of editor and Settings fixes. The source code now
has automatic tests.

### Changed
- **API keys are saved encrypted for your Windows account** (Windows DPAPI). A copy of settings.json (a .bak, a
  synced folder, a file sent along with a question) no longer holds a usable key. A key saved on another computer or
  Windows account is never sent: its row says *cannot be read on this Windows account - paste it again*. Keys of an
  older version are encrypted at the first start, the copies next to settings.json too.
- **A backup holds the API keys and .env only sealed with a password** you choose. It is typed twice at export and
  asked at import, and a wrong password changes nothing. Without *Include API keys and .env* the zip has no keys and
  the import keeps this computer's own. Older backups with plain keys still import.
- **The app's server answers only the app's own pages.** Before, any website open in a browser could send it requests
  (reset the settings, start a retranslation, open a folder dialog on the screen), and a DNS rebinding trick could
  even read its answers. The user-font address serves font files only.
- **Translate bubble on several bubbles in a row**: each waits for its turn instead of the second being refused (the
  server translates one request of a page at a time).
- **Language files (Settings > Appearance)**: *Add N new texts to the file* shows only when the file has no line for
  some texts. It used to show for texts not translated yet and then found nothing missing. A chosen language whose
  file was deleted falls back to English instead of *no such file any more*. Edits of a file show after F5.
- **Moving to another computer - what to check** in Settings > Backup (it was about a PC and a laptop only).
- **backend/.env is no longer needed**: the OCR's settings are defaults in the code, and the file only overrides
  them. The exe also no longer checks the model servers every time the OCR loads. The source version skipped that
  check only by accident: PaddleX read the "False" in .env as a yes.
- **The app stays responsive** while a project is imported or a project / chapter deleted, and while the health check
  waits for a slow DNS. They used to stop every other request until they finished.

### Added
- **Back** - the first button of the editor's page toolbar. It saves the open bubble and opens the page list with
  this page's chapter unfolded.
- **An emptied original becomes a translator's note or Polish text.** Saving an empty original asks which. The
  bubble is then drawn as typed, never translated or put into the correction memory, and Re-OCR keeps it. *Use raw
  OCR* makes it a bubble with an original again.
- **Order of the projects in the sidebar** (Settings > Appearance): last worked on first (the default), by name,
  newest or oldest first. The sidebar used to list the projects in the order they were added, so the project you
  work on could be the last of a long list.
- **The next page in the background can be switched off** (Settings > Editor). When a page opens, the next page is
  read and cleaned in the background (not translated - that waits until you open it); off = nothing runs until you
  open it. Lighter for a slow laptop, and Re-OCR on the open page no longer waits for the page in the background.
- **Delete file** for an interface language file (Settings > Appearance; to the Recycle Bin).
- **Start the uninstall** in Settings > Storage & uninstall: the uninstall window opens, waits until the app is
  closed and then shows its usual list. Nothing moves before that list is confirmed.
- **OCR from the terminal**: `backend/scripts/ocr_cli.py` reads an image, a page or a chapter (`--page`,
  `--chapter`). It only reads the database and writes into its own folder. The old `test_main.py` wrote into the
  project's folder (a page's corrections lost) and logged translations into the study tables.
- **Automatic tests** of the source code (`tests/`, ~30 s): rules of the code, security, the API, backups and
  properties of the text and layout functions. They run on temporary data and never touch the user's files.

### Fixed
- **A backup that was unpacked, changed and zipped again imports**:
  - Polish letters in folder names are read right after Windows *Send to > Compressed folder* or 7-Zip
    ("Rozdział" became "Rozdzia│" and the folders no longer matched the database);
  - a zipped folder instead of its files gets a message saying how to zip it;
  - files saved by Notepad (with a BOM) are read;
  - a broken settings.json or a file that is not a database is refused BEFORE the current data is moved aside.
- **The Study results page** no longer stretches the window: hidden screen-reader texts caused a second scrollbar,
  an empty area and a sidebar that moved up.
- **The backup password fields**: a browser no longer offers to generate and remember a password, which is needed
  on the other computer.
- **Quotes in texts** (a glossary suggestion, a memory entry) no longer cut the text in an edit field.
- **Long project / chapter names** no longer end in a dot or a space. Windows drops it from the folder name, so the
  name no longer matched the folder.
- **Two imports in the same second** each keep the previous data in their own folder. The second used to overwrite
  the first's copy of the database.
- **A new project on the Projects page** (Sort: Last worked on) no longer sinks below every older one before its
  first page is read: it counts from its creation.
- **The exe's `--smoke-test`** no longer crashes after all its checks passed.
- Code that nothing used is removed (three OCR settings with no effect among it).

## [0.7.3] - 2026-12-04

Polish after a tester's first run.

### Changed
- **No direct link to Google AI Studio any more.** For a Gemini key the app now says: type *Google AI Studio API
  key* into a search engine, sign in, *Get API key* - the link sent people whose Google account is not confirmed as
  an adult's (a school / work account, or no age set) to a page about the age requirement, and they did not know why.
  Settings (quick start + a note about that page), Getting started, the start guide PDF and the "key rejected"
  message say so.
- **The first start asks the language** (Polski / English, the system's language first) before anything else; it
  can be changed later in Settings > Appearance.
- **Run OCR + translation explains its steps** (what reading, erasing and saving do; only the text goes to the AI
  service), and the page opens as soon as it is read and cleaned: **the translation runs after that, with the page
  usable** - the clean tools are no longer blocked while it waits. Re-OCR does the same; drafts it carried over are
  not translated again.
- **A failed or stopped translation is not started again by itself.** Back + Forward after an overloaded server or a
  Stop used to send the same request again; the page now says when the last try failed and why, with *Translate
  now*.
- **The corner notice of the model download / loading can be made small** (the – button): a small pill with the
  percentage stays for the session, a click opens it again. It no longer covers the sidebar.
- **Getting started can be found again**: a *Getting started 4/6* link in the sidebar of every page while the guide
  is on, and a *← Back to Getting started* bar on the page a step's button opened - on the key step it notices when
  a key works and says the next step.
- **Undo clean list: pointing at an entry brings its area into view** (the view glides there and back when the
  pointer leaves the list); before, an area off screen was outlined where nobody could see it.
- **Bubble list: the arrow keys keep the selected bubble in view**, with the next one visible below it.
- Export (a page in the editor, pages from the page list): the message says the folder, with *Copy path* and *Show
  file* / *Open folder*.
- **The start guide is a step-by-step guide with pictures** (20 pages, Polish): first start, a key (a made-up one in
  the pictures), a project, the first page from OCR to export, the AI clean add-on (install, what Redraw (AI) does,
  remove), keyboard shortcuts, uninstall. The pictures are the real app on a made-up comic page
  (`packaging/guide/make_screens.py`). In the zip it is called **"INSTRUKCJA (zacznij tutaj).pdf"**, and README.txt
  starts by pointing to it - testers read README.txt (short English notes) instead of the guide.
- **The window's title bar follows the app's theme** (dark app = dark title bar, also on a light Windows; on
  Windows 11 in the page's own colours). The last theme is remembered, so the bar is right from the start.
- **History in Polish** (and any interface language): filters, columns, the summary, the Research view.
- The notices at the top of the pages (no usable key, server not reachable, WebView2 missing / not starting) are in
  the interface language. On a fresh install "No usable translation key" no longer comes twice (once more as an
  empty key row).
- The progress card of a page run says all its steps in the interface language (two were still English).

### Added
- **Uninstall OpenKeyTranslate.bat** in the program folder (from the source code: `python launcher.py
  --uninstall`): lists everything the app keeps on the computer with sizes - projects and the database listed but not
  marked - and moves what stays marked to the **Recycle Bin** (Restore there brings it back), the program folder last.
  Settings > Storage & uninstall says the same.
- **Bring back the previous translations** after *Retranslate page* (in its message, and later in More ▾): a
  retranslation clicked by mistake can be taken back; bubbles changed since keep the change. Until Re-OCR of the page
  or a restart of the app.
- **Polygon clean areas show their keys** in a bar at the bottom of the page: corners so far, Enter / double-click /
  first corner closes, Backspace takes a corner back, Esc cancels.
- **A one-time keyboard tip in the editor** (arrows = previous / next bubble, Ctrl+arrows = page, …) with a link to
  Settings > Keyboard shortcuts.
- Settings: an **"Advanced"** note on Correction memory, OCR engine and OCR: bubble handling - the defaults suit most
  comics.

### Fixed
- **A clean area that changes nothing is not added to Undo clean** (Erase text over letters erased already, Fill
  with background on a plain colour); the message says so. Erase text where no text is found says what to use
  instead.
- Settings > keys: the "Not usable yet" line under a key disappears as soon as the key is pasted (it stayed until the
  page was opened again), and it says "no API key" (in Polish it said "no keyboard key" - the same English text as in
  the shortcut list).
- New project: the message after *Create project* is in the interface language.

## [0.7.2] - 2026-11-29

### Changed
- **Crop page: the line shows where the page will really be cut.** A click first asks where the cut goes; when a
  plain gap is right next to the click, the line jumps into it BEFORE you choose (a dotted line keeps your click, the
  menu says the cut moved up / down and offers *Exactly where I clicked*), and the page is cut at the line you saw.
  The gap is looked for only a few pixels on the screen around the click (16 px at the current zoom - a zoomed-in
  click is taken as it is, a zoomed-out one may still land in the gutter), a black gutter followed by a white one is
  two gaps (not one), and a long gap is cut at its edge next to the click, not in its middle. Before, the cut could
  move ~50 image pixels (68 px on the screen at 141%) into the middle of a dark band above the click, and the shading
  in the menu showed the clicked row, not the real one.
- **Move bubble up the list / Move bubble down the list** (Polish: *Przesuń dymek w górę / w dół listy*) instead of
  *Move up* / *Move down* (*Wyżej* / *Niżej*) in the bubble panel - the buttons change the bubble's place in the
  bubble list = the reading order (its number), not its place on the page.
- **The page toolbar no longer rearranges itself.** *Undo clean* is always there (dimmed while the page has no
  cleaned area) and as wide as its longest label, and the clean tool button is as wide as its longest tool name - on
  a narrow window the toolbar always wraps at the same button. Before, *Original* jumped between the first and the
  second row from page to page (with "Undo clean (2) ▾" or another tool picked).
- A page tile whose stage is long ("translation reviewed · export old") puts it under the page name instead of
  running out of the tile.

### Added
- **Copy button next to the original text** of a bubble (the icon next to *Google*): copies the English text to the
  clipboard - e.g. to translate it yourself in any AI chat when no key works. Shift+click copies the whole page (every
  bubble that is not skipped, numbered like the list).
- **Polygon shape for the clean tools** (the arrow next to the clean tool > *Shape*): click the corners of the area
  one by one - double-click, Enter or a click on the first corner closes it, Backspace takes the last corner back,
  Esc cancels. For a slanted watermark band across a drawing, where any rectangle around it took as much of the
  drawing as of the band. Works with every tool (Erase text takes the text lines inside the polygon).
- **Undo clean with one cleaned area shows it** when you point at the button (with several, the list already did).
- Settings > OCR: ignored text has a ready pattern for **"Read it on our site" notices** ("YOU CAN READ THE CHAPTER
  ON: …", "READ AT …", "PLEASE READ THIS SERIES ON OUR WEBSITE") - also when the OCR reads the dot of the address as
  a comma ("EN-THUNDERSCANS,COM"), which the site-address pattern does not catch.

### Fixed
- **Erase text erases light letters on a coloured or textured ground.** White letters on a red banner with a fine
  grid, glowing letters on a dark grid: the letter finder works on gray levels and took the ground BETWEEN the letters
  (the red gaps, the strip above the text) - those were erased and the letters stayed, garbled. Light letters whose
  colour the ground around the line does not have are now added (with their glow on a dark ground), and a hole whose
  surroundings are lighter on one side (a glow, a gradient) is no longer painted one flat colour. Of 6,350 OCR lines
  in the test projects, 20 get a different mask - all light text on colour / grey; existing cleaned areas rebuild the
  same except one ("PRODUCED BY" on a dark grid).
- **Esc while dragging a clean area / Add bubble area cancels it.** Before, the area was cleaned (or read) anyway
  when the mouse button was released.
- **Text in the overlap of two slices of a tall page is no longer cut up.** The two slices often read a line
  differently ("BY KIM BANGHOON" in one, "BY" + "BANGHOON" in the other), and each pair of readings was decided on
  its own by score - words of both slices got mixed and some were lost ("KIM", "&", "IF I HAD", "TIP I'VE"); a gap
  where a word was lost split "WRITTEN & ILLUSTRATED BY KIM BANGHOON" into two bubbles side by side. Now all the
  readings of one place are taken from the slice that read more of it. Pages read before keep their bubbles until a
  Re-OCR.
- "!!" read as "ii" by the OCR ("Shoot ii") is put right: a word made only of lowercase i / | and ! becomes
  exclamation marks (the raw reading stays under *Use raw OCR*). Uppercase II (WORLD WAR II) and a lone i are not
  touched.
- The model list of an API key (Settings > Translation & API keys) closes after a model is picked - it opened again
  at once and covered the next key's row.
- **Fill with background / Clean area drawn over a Redraw (AI) or Erase text area now works.** The clean areas are
  done in the order they were drawn: a fill painted over the leftovers of an AI redraw stays on top and takes its
  colour from what is around it now. Before, every fill / clean was painted first and the earlier AI redraw went over
  it again - the fill seemed to do nothing, or to "work like the AI". A fill / clean that touches no such earlier area
  is done exactly as before. (Three pages in the test projects had this; they change when their image is rebuilt.)
- **Cleaning a page with AI areas is no longer slow on every click.** Each clean-tool change rebuilds the page from
  the original, and every Redraw (AI) / Erase text (AI) area of the page was redrawn by the model again - seconds for
  each Fill / Clean / Undo clean. The model's results are now remembered while the app runs: an AI area whose
  surroundings did not change is put back at once (test pages: 10-15 s -> under 1 s).

## [0.7.1] - 2026-11-28

### Added
- **First start: the model download shows its progress and can be paused.** The OCR model (~30 MB on a processor,
  ~110 MB with an NVIDIA card) and the correction-memory model (~90 MB) are now downloaded by the app itself, file by
  file, from the same place (huggingface.co): the notice in the bottom-left corner shows the megabytes, the part (1 of
  4), the speed and the time left, with **Pause** / **Resume**. What is downloaded stays on disk - Resume, a lost
  connection and even closing the app continue from there (before: "downloading, 1:20 so far" with no progress, and an
  interrupted download started again from zero). An error says what to do: no connection / firewall / proxy, full
  disk, server error - with **Try again**. If huggingface.co cannot be reached, PaddleOCR still tries its other mirrors.
- **Getting started** on the project list: the first-start steps (language, models, translation key, first project,
  first page, review + export), each ticked off by what the app sees, the next one open with what to do and a button
  to the place where it is done. *Skip the guide* hides it; a link next to the title brings it back.
- **No translation key yet = pages are read, translation waits.** Running a page without a usable key reads and
  cleans it and leaves the translation for later (translated when the page is opened after a key is added) instead
  of ending in "no key could translate"; the page card says so, and *Retranslate page / bubble* explain where to add
  a key. A retranslation without keys gets a clear message (before: an error 500).
- **Switch the correction memory off** (Settings > Correction memory > *Use the correction memory*), after a question
  that lists what is lost: no hints from corrections, corrections saved meanwhile are not remembered; its model is
  then neither downloaded nor loaded (~90 MB disk, about 0.5 GB RAM) - for weak computers. The glossary keeps working.
- **No WebView2 = a notice in the browser.** When the app window cannot open (Microsoft Edge WebView2 Runtime
  missing, or WebView2 not starting) the app falls back to the browser as before, and now says why there, with a link
  to the free runtime (before: only in the console, which the exe hides).
- Help and the start guide (PDF): first start, the "from the source" part rewritten step by step for NVIDIA cards
  only.
- **Local model (Ollama), step by step** - a new Help topic (Start group, also linked from the Quick start of
  Settings > Translation & API keys), the start guide and the README: install, pick a model by the graphics card's
  memory, add it as an OpenAI-compatible key, check with `ollama ps` that it fits on the card, the context length, and
  the limits measured on a GTX 1050 (4 GB) with Bielik 4.5B Q4_K_M (short pages ~15 s, longer pages loop, specialist
  words wrong).
- **Study: what the "Add to glossary?" box offers is recorded.** Every term the box shows after a save is written to
  the database (new table `glossary_suggestion_logs`) with what was done with it and when: *Add* (with the term as
  stored - also when its form was changed first), *Not a term*, × (not now), or still open when the next save
  replaced the box; a box left by going to another page keeps no answer. Before, only the accepted terms were known,
  so the share of proposals that are right - and after which fix of a term they come - could not be measured. The box
  itself works as before; the record stays on this computer (in the database, so also in the Backup), and each row
  names the rule that made the proposal, so a later change of the rule can be told apart.
- **Crop page** (editor, More ▾ > *Crop page...*): a scanlation group's notice glued to the first or last strip of a
  chapter ("WARNING! ... read on our website", credits) can be cut off. Click where the comic starts or ends, then
  *Cut off everything above* / *below* (pointing at one shades what goes); the cut moves into a plain gap close by
  (Shift+click: exactly there). Nothing is deleted: the editor keeps the part shaded with *Take back*, exports (also
  the clean images) leave it out, and its bubbles are skipped ("cut off") - not translated, not counted as work left.
  Re-OCR keeps the cut.
- **Text from the ignore list is listed** (Settings > OCR: ignored text): it is still not translated and still erased
  like a watermark, but it now stays in the bubble list as *skipped (ignored text)*. Before, it vanished while its
  letters were erased - a scanlation notice came out smeared with no bubble to see why. *Erase: off* on it puts the
  original back, *Unskip* translates it after all. Pages read before show it after a Re-OCR.

### Changed
- **An overloaded model is not waited for once per key.** When a key waited in vain for a slow server error (Gemini
  3.8 Flash on 28.11.2026: "504 DEADLINE_EXCEEDED" after 2 minutes, "This model is currently experiencing high
  demand"), the other keys with the same model are skipped for that request - the server is slow for the model, not
  for one key; five such keys meant ten minutes of waiting for one page. Keys with another model are still tried; the
  message names the keys that were not tried.

### Fixed
- **A local model that gets stuck repeating itself** (Ollama: "token repeat limit reached") is no longer retried
  three times with the same request (~1.5 min of waiting for the same failure): the next key in the list is tried at
  once, and the editor says what happened ("the model got stuck repeating itself - a bigger model or a cloud key
  helps") instead of "the server is overloaded". *Test* in Settings says it too.
- **A local model too slow for a page** (no answer within 10 minutes) is reported as that, not as "is Ollama
  running?", and not retried twice more (up to 30 minutes of waiting).
- **The "..." of a project in the sidebar**: pressing it moved it half its height down (at the end of the list it
  was cut off and looked empty); a long project name without spaces ran under it and out of the sidebar (it now
  wraps); a second click on the same "..." closes the menu, and the "..." stays visible while its menu is open.
- **Re-OCR of a page with a typed bubble failed** ("Pipeline failed: 'box_coords'") - a translator's note, Polish
  text or a bubble with typed English text on the page made every Re-OCR of it fail since 0.7.0.
- **"Erase: off" was lost by Re-OCR**: the original letters were kept by that run, but the next rebuild of the image
  erased them again.

## [0.7.0] - 2026-11-22

### Added
- **Study results page** (History > Research view > *Study results*): the results of the replay of examples (the
  thesis study) - average chrF++ per variant, differences with 95% intervals, per-bubble balance, similarity bins,
  bubble explorer, API requests, raw rows. It reads the `research` folder by itself (every `replay_...` run is a
  project tab; *Reload* after the script has added results); files from elsewhere can still be dropped onto the page.
  The page was first made as a standalone file; it now uses the app's theme and palette.
- **Language of the texts** (Settings > Appearance > *Language*): English or Polski for now. Translated so far: the
  project list, the page list (with its export / add chapters / find & replace dialogs), the page editor (toolbar,
  bubble list and panel, Lettering, merge / split, clean tools, OCR debug view, messages), Memory (corrections and
  glossary), Settings (every card, the key rows and their test results, the keyboard shortcut names, the palette
  names, the folder list of Storage & uninstall), the sidebar, the confirmation dialogs, the stage names and the Study results page (written in Polish before, now in English with a
  Polish translation); History and the texts of Help follow, and messages that come from the backend (errors) stay English. Texts are kept in language files (`frontend/lang/<code>.json`: English text -> translation), so a new
  language needs no programming: *Add a language…* makes a file with every text and an empty value next to it, you
  fill the values in (by hand or with a chat), and pick the language. Your files are in the `lang` folder of the app
  data, go into the Backup and are listed in Storage & uninstall; a file for Polski can fix single built-in texts.
  After an update that translates more pages, *Add missing texts* puts the new ones into your file. Numbers and dates
  on a translated page follow the language (0,67 in Polish, 0.67 in English; in English the dates keep the system's
  format).
- **Backup includes the study results** (Settings > Backup, ticked by default): the `research` folder (replay runs
  with the full page texts, work metrics). Moving to another computer used to leave it behind. On import a run that
  is already there is kept, and the imported copy is put next to it (`<name>_imported_<time>`), so two runs are never
  mixed. Settings > Storage & uninstall lists the folder too.
- **Blind comparison by readers for the thesis study** (`backend/scripts/pairwise_eval.py`, no API): chrF++ against
  the user's final text favours the variant that kept the app's draft, so people check it directly. `build` picks
  bubbles where two replay variants differ in words (default A0 = no examples vs A2 = nearest examples, 120 pairs
  from all given projects) and writes one HTML file for the reader. The file opens offline in any browser and shows
  the page around the bubble, the English text with the bubbles before and after it, and the two Polish versions as
  A and B in random order. The reader rates them on 5 steps (with "about the same" and "can't judge"), can mark
  what decided it (meaning, natural Polish, language error, name, tone, "the picture / who speaks", too long), and
  starts with 3 practice pairs. One column that fills the window: the rating buttons sit at the bottom and the texts
  right above them, in the same place on every pair; the page crop takes the room left at the top, at its own
  proportions and never enlarged past its pixels (*Enlarge* or Z shows it big). Every button shows its key (1-5,
  0, Enter or Space = next, ←, Z), so a reader can pick with the mouse and confirm with the keyboard. The words in
  which A and B differ get a light mark, the same on both sides (where to look, not which is better); a reader who
  finds it distracting turns it off with *Podświetlenie* in the header, and the results note answers given without
  it. Light or dark follows the system, *Motyw* in the header picks one. The comic's
  all-capitals text is shown in ordinary letters (sentence starts, names guessed from the pack, never guessed on one
  side only of a marked difference); *Wielkie litery* in the header shows it as written, and the results note
  answers given that way. Every reader gets the same file and types a code at the start
  (P01, P02... - only the person running the study knows who is who). Progress stays in that browser under that
  code, so several people can rate on one computer and a reader who comes back continues; *Download results* saves
  `results_<code>_<pack>.json`, and a results file can be loaded back on another computer. About 10% of the pairs
  come back with the sides swapped, and 4 control pairs have one deliberately damaged side. `score` reads the
  results files (two files of one code are merged, the newer answer of each pair wins) and reports: the preference
  with a 95% interval and a sign test, per project, split by whether one side is the final text; self-consistency,
  position bias, controls, time and reasons; agreement between readers; how often chrF++ picks the readers' side.
  One pack per comic (`--name`); `score` finds the pack by itself when there is only one. `refresh` puts the
  current reader's page around an already built pack (the same pairs, sides and pack id), so a fix of the page
  reaches readers who already started without losing their progress. The reader's file holds
  the comic's text and page crops: give it only to the readers, never publish it.

### Changed
- **"Add to glossary?" after a save finds more real terms and fewer wrong ones.** It used to count a fix only for a
  name spelled like the English word, and only when the Polish words were exactly the same each time (WIWERNY ->
  WYWERNY and WIWERNA -> WYWERNA were two different fixes); QUA-TOYNE -> QUA-TOYN was dropped as "only an ending",
  and a translated term (DRAGOON -> SMOCZY JEŹDZIEC) was never found. Now the fix is read from your edit itself and
  tied to the English words it belongs to; a changed ending alone (declining a word), grammar words, and a word you
  translate differently in other lines do not count. Replayed on the corrections of all projects in time order, every
  suggestion judged only on the corrections that came after it: before 3 suggestions (1 right), now 5 (4 right, 1 the
  user later translated otherwise), and 13 later fixes instead of 5 that the glossary entry would have saved. The
  same check is behind Memory > Glossary > *Scan corrections*.
- The box itself: the Polish term is an editable field (put the base form before *Add*; the proposal is kept in
  `proposed_term`); after *Add*, when translated bubbles or memory entries still use the old form, one Find & replace
  with a preview is offered for both; *Not a term* is saved in the project (`project_prefs.json`), not in the browser,
  so the app window, the browser and another PC no longer ask again. Terms added from the box are stored with
  `origin: "edit"` (they were "scan", the same as the Scan button); the Source column of the glossary shows them as
  *editor*.
- **Connected balloons are no longer read as one bubble.** Two lobes of one white area (a balloon joined to the next
  one, two balloons whose outlines touch or overlap) were glued into one bubble, because the step that joins pieces of
  one balloon saw a single interior; the translation was then typeset across both lobes and the bubble had to be split
  by hand (The Legendary Mechanic ch1 p1: four such balloons on one page). The app now measures how narrow the white
  area gets between the two texts and keeps them apart when it narrows to a waist. On the 243 reviewed pages of all
  projects (their final bubbles as the reference) the bubbles to split by hand go from 51 to 37, and to merge from
  4 to 5 (two captions in one panel that had been merged by hand). Applies to pages OCR'd from now on (or *Re-OCR*).
- **Split > Move the picked lines to**: on a page with many bubbles the list starts with the 5 bubbles nearest to the
  picked lines, then all bubbles in page order (a long webtoon page has 25+ bubbles).
- **The zoom percentage in the editor is now the size against the image's own pixels** (100% = actual size). It was
  relative to "fit height", so a webtoon strip fitted to the width read "2915%".
- **Gemini 3 and newer: thinking level setting** (Settings > Translation & API keys > *Gemini 3+ thinking level*:
  Minimal / Low / Medium / High / model default; default Minimal). The thinking budget only works for Gemini 2.5, so
  3.6 Flash (the default model for new installs) thought at its default Medium on every page: slower, and thinking
  tokens count against *Max output tokens*, so a dense page could come back cut off. Minimal is the closest to the
  budget 0 used so far; models without it (Pro, 3.8 Flash, Gemini 4) get Low. A level a model refuses is reported as
  such for that key instead of a raw 400.
- **Temperature is no longer sent to Gemini 3.6 Flash, 3.5 Flash-Lite and newer Gemini models**: they ignore it
  (Google: a later generation will reject it with an error). History shows such translations as *ignored* in the
  Temperature column.
- Logged per translation (History, `injection_json`): `thinking_level` (the level sent to Gemini 3+, empty = none
  sent), `thinking_budget` (when a 2.5 budget was sent) and `temperature_ignored` (the model that answered does not
  use the temperature - the logged value is the setting). The replay script writes the same fields to
  `requests.jsonl`. Earlier rows have none of them: Gemini 3 rows from before this change ran at the model's default
  thinking level.

- **A translation server that is overloaded no longer keeps a page waiting for minutes, and says so.** Gemini 3.8
  Flash answered 503 "high demand" only after 1.5-4 minutes per try, and the app tried three times; the editor then
  said only "No key could translate - key_dlapn_new: server error". Now a Gemini request gives up after 120 s, a slow
  failure is not repeated on the same key, and the message says in your language that the server of that model is
  overloaded - the provider's problem, not your key - and what to do (try later, or a key with another model). The
  other reasons (daily quota, rate limit, no connection, rejected key, no credits) are worded the same way. The run
  card shows what the translation waits for ("server overloaded (503) - trying again in 3 s") in your language.
- **Stop waiting for a translation**: *Skip translation* on the "Run OCR + translation" card (the page opens with the
  text read by the OCR, *Retranslate* translates it later), and *Stop* in the bar above the page while the page (or
  one bubble) is translated - *Retranslate*, an opened page translated with the latest corrections, the translation
  step of *Re-OCR*. The stop works within a quarter of a second, also in the middle of a request (its late answer is
  dropped).
- **A bar above the page while it is translated, and after it failed.** It says what the translation waits for and
  for how long ("waiting for the answer - key X, gemini-3.8-flash - 0:43 of max. 2:00"), whether you can go on
  working meanwhile, and has *Stop*. A failed translation stays there with the reason and *Retranslate* until you
  close it - it used to be a message that went away after 9 s, also while you were busy erasing, or a dialog.
- **Retranslate of the whole page shows "Translating..." on the bubbles it sends** (as a single bubble's Retranslate
  and the parts of a split did), and the button shows how long it runs and what it waits for.
- **You can go on working on a page while it is translated.** The result is written into the page as it is when the
  answer comes: an *Erase text*, a saved translation, an edited source text or a merge made meanwhile stays (before,
  the retranslation wrote back the copy of the page it read at the start, so a slow server could undo minutes of
  work); a bubble you changed meanwhile keeps your version. A second translation of the same page, a single bubble's
  *Retranslate* or a *Re-OCR* is refused while one runs (its buttons wait, with the reason), and saving the page from
  two places at once can no longer lose one of the changes.
- **A page reloaded (F5) while it is translated follows the translation** instead of showing "no AI translation"
  while the app still waits: the bubbles show "Translating...", the bar shows the wait, and how it ended is reported
  (also when it ended while the page was closed - once).
- An opened page that is translated with the latest corrections (the next page prepared in the background) can be
  used meanwhile - selecting bubbles waited for the translation before.
- **Back-to-top button on the project list** (the same as on the page list); a little more space around the title
  of the page list.
- **Model field of a key: a list of every model, not only the one typed.** The browser's list filtered by what was
  already in the field, so a key set to gemini-3.5-flash-lite listed only that one model. The list now shows all of
  them, the ones matching the typed text first; the provider default and models other keys use are marked. The same
  list for the default models of Groq and Gemini.
- **Key usage details are a proper panel** (hover or keyboard focus on the usage line): requests per day as a small
  chart with the day's limit, the last time a limit was reached, and the models the key was used with before - after
  a model change the line starts from 0 (limits are per model), and the earlier requests looked lost.
- **New project**: a *+ New project* button next to the title jumps to the form (it is below the list of projects).
  The folder is picked first; the name is proposed from the folders: a picked chapter folder
  (`.../Give My Regards to Black Jack/official_vol2/chapter8`) gives "Give My Regards to Black Jack" instead of
  "chapter8", with the other names (series + volume, the volume, the folder itself) in a list under the field, and a
  line says what the import will make of the folder (one chapter / how many chapter folders).
- **The page list shows the project's name as its title** (under a small "Pages"), selectable to copy; the folder
  path on hover.
- **Rename and archive a project.** The "..." of a project card (and a "..." that shows up next to a project in the
  sidebar when the mouse is over it) has *Rename…* (the project folder on disk is renamed too; refused while a page
  of the project is being processed or translated, or when the name is taken), *Archive* / *Restore from the
  archive* (archived projects are listed apart: in a folded *Archived* group at the bottom of the project list and
  under *Archived* in the sidebar - nothing on disk changes), *Open folder* and *Delete project…*. The same menu sits
  next to the project's name on its page list. The title *Projects* of the project list reloads it, and *+ New
  project* sits level with it.
- **Retranslate says what it translates.** The toolbar button is *Retranslate page*, the one in the bubble panel
  *Retranslate bubble*. The page button asks each time, with this page's numbers: the bubbles that still have the AI
  text (your edited ones stay), all of them (edits overwritten), or only the open bubble. *Don't ask again* in that
  window (or Settings > Editor) remembers the answer; Shift+click asks anyway.
- **Other pages translating in the background are shown.** A translation keeps going when you move to another page;
  the editor of that page now shows it under the page's own bar ("In the background: Chapter_8 / page_001.jpg -
  translation 0:43", *Go to page*, *Stop*) and how it ended. Before nothing showed it until you went back.
- **Add bubble: you choose what the typed text is.** One button as before: drag a rectangle, the text is read and
  translated. When nothing is read there (hand lettering, a drawn sound effect, an empty spot), you type the text and
  pick: *Translate it* (the English text, the AI translates it), *No translation* (the English text is kept, you type
  the translation), *Polish text* (already the translation) or *Translator's note* (your own addition). Polish text and
  notes go onto the page as you type them (not in capitals), are never translated nor stored in the memory, and are
  placed and styled in Lettering like any bubble. Bubbles you typed in (also the English ones) now survive a *Re-OCR*
  of the page - they were lost before.
- **The same text in several bubbles of a page is translated once** ("HAH" six times = one entry of the request); the
  others get the same translation.
- **The app is ready sooner: the OCR model loads in the background.** The window opened only after the OCR model had
  loaded (and on a first start without internet the app did not start at all, though only the OCR needs that
  download). Now projects, editing, Lettering and translation work at once; a notice in the bottom-left corner shows
  the loading with the time left (from the previous starts), the buttons that read pages are dimmed until it is ready,
  and a failed download says so with *Try again*. The start window shows the logo with a short animation.
- **Desktop shortcut**: Settings > About > *Create desktop shortcut*, and the file `Create desktop shortcut.bat` in the
  folder of the exe (a ready-made shortcut cannot be shipped in the zip - it would point at the build machine's
  folder).
- **Help in Polish** (all topics, the example pictures' captions and the keyboard shortcut list), and Help explains
  the new buttons (Translate page / bubble, Add bubble, Opacity, the project menu, the start, working offline).
- **A step-by-step start guide** (PDF, Polish) in the zip of the exe: download, unpack, SmartScreen, desktop shortcut,
  key, project folder, first page, troubleshooting.
- **Lettering: opacity of the letters** (*Opacity*, 5-100% per bubble; the outline goes with them) - the drawing
  shows through, in the preview and in every export.
- **When the program is not running, the pages say so.** A bar at the top tells that OpenKeyTranslate is not
  answering and how to start it again (with *Reload the page*), and an editor page shows that instead of "Couldn't
  load this page: Failed to fetch" next to *Run OCR + translation*. The bar goes away by itself once the program
  answers again.
- Clearer Polish names: keyboard shortcuts (Lettering: larger / smaller font, reset the bubble's layout; "also works
  in text fields" with an explanation instead of "also while typing"), the usage chart of a key, the rectangle
  cleaning method; the logs are explained where they are offered (Backup, About, Storage), and the advice of the OCR
  self-test is shown in the page's language.

### Fixed
- Library warnings in the log (google-genai's "[ WARNING] ... automatic function calling") were filed as errors in
  errors.log; they are warnings now.
- **White text on a black ground was erased only in pieces.** The letter mask looked for dark letters, so on a
  black caption box it took the holes of A / R / O for letters: those letters lost bits, the others stayed, a line
  without such letters was erased as a whole rectangle. Light letters on a plain dark ground are now recognised and
  erased as letters, a glow around them too. White letters with a black outline on a screentone and dark letters
  with a white outline keep the old way. Of all 279 processed pages of the existing projects 6 change: the black
  caption box, white text on a dark gradient (Black Jack ch1 p11, now clean) and scanlator credit pages; glowing
  white text on black (Eternally Regressing Knight ch0 p7) is still not clean - two lines now leave dark letter shapes
  instead of half-erased white ones. Applies when a page is processed or its image rebuilt.
- **"μg/dL" in an all-capitals line became "ΜG/DL"** (the capital Greek mu, which reads as a Latin M): the micro sign
  keeps its case when a translation is put in capitals.
- **The key usage details in Settings were see-through on a switched-off key** (the dimmed row dimmed them too).
- **A message in the editor vanished 1.5 s after the mouse passed over it**, however long it was meant to stay.
- **After an update the app could keep using an old stylesheet or script** for days: the files had no caching rule,
  so the browser (and the app window) guessed how long they stay fresh. They are now checked every time (an
  unchanged file answers "not modified"). Files cached before this version may still be used once - reload with
  Ctrl+F5 after updating.
- **The key usage counts of the replay script disappeared from Settings.** The script and the running app each kept
  the file in memory and saved it whole, so the app's next request wrote its old copy over the script's counts. The
  file is now read again whenever the other one changed it.
- **Settings > Backup could not export to another drive.** With the app data on C: (the default) and the backup saved
  to D: or a USB stick, the export stopped at once with "ValueError: Paths don't have the same drive". The check that
  keeps the backup out of the projects folder now treats another drive as "outside", and it ignores the case of the
  letters. Deleting a project whose folder is on another drive and importing a backup had the same check and the same
  fix.

## [0.6.1] - 2026-11-16

### Added
- **The app opens in its own window**, not in a browser tab. The window uses Microsoft Edge WebView2, which Windows
  already has, so the download grows by a few MB rather than the ~150 MB of an Electron app. The window appears at
  once with a "Starting..." page and switches to the app when it is ready. Closing it stops the app. When started
  with a double-click, the black console is hidden; the log is in `logs` as always.
  - Links to other sites (Google Translate, key pages, fonts, GitHub) open in your browser. The app's own pages that
    used to open in a new tab (memory entry, Find & replace, View export) open in a second app window.
  - File exports ask where to save. F5, Ctrl+F, Ctrl+wheel zoom and the right-click menu (copy / paste, spell check)
    work as in a browser.
  - A second start brings the open window to the front.
  - Saved preferences (shortcuts, appearance, editor) belong to the window, separate from the browser's. Settings >
    Backup carries them over. Their folder (`%LOCALAPPDATA%\OpenKeyTranslate\WebView2`) is listed in Settings >
    Storage & uninstall.
  - `--browser` opens the app in the browser as before. Without the WebView2 runtime, the browser is used
    automatically and the reason is printed. `--console` keeps the log window visible.
  - The build's smoke test also opens the window and checks that the projects page loads.

## [0.6.0] - 2026-11-13

### Added
- **The model that really answered is logged.** Gemini, Groq and OpenAI-compatible servers report which model
  produced the reply; it goes to the translation log as `served_model` (in `injection_json`). Google re-routes requests
  for a shut-down model to a newer one without any error (gemini-2.5-flash from 01.12.2026) - before, the log would
  name the old model for text written by another. The backend log says it once when the two differ.
- Replay script: an answer from another model than the one asked for is not kept and the run stops.
- **No credits left (402).** Prepaid keys with a spent balance (Gemini Prepay, OpenRouter) say so instead of a
  generic rejection; the replay script stops on it.
- `backend/scripts/work_metrics.py` (thesis, part B - how much work the tool leaves): from the reviewed pages only,
  no API: bubbles accepted unchanged / edited, character and word edit rate and HTER of the AI draft against the final
  text, characters saved, the user's manual operations per page by kind. Numbers only, written outside the repository.

- **Windows app.** `OpenKeyTranslate.exe` in a folder (no Python needed): starts the server, opens the browser, the
  console window shows the log and closing it stops the app. Built only by GitHub Actions from the public source
  (`.github/workflows/build-windows.yml`, `packaging/okt.spec`), started by hand (Run workflow; a push never builds),
  checked by a smoke test inside the built app, with a signed build provenance attestation and SHA-256 checksums.
  CPU only; models are downloaded on the first start.
- **What a page run is doing.** "Run OCR + translation" shows its steps while it runs - opening the image, reading
  the text (how far down a tall page), translating (which key it waits for, a retry, a key resting after its limit),
  erasing, saving - with a bar and the time. The same for a page processing in the background; Re-OCR shows its step
  on its button. The screen of a page not processed yet is a card with the page itself.
- **Help: How to fix...** Step-by-step recipes with pictures: text not erased well (which clean tool for which
  background), bubbles in pieces or glued together, text missing or read wrong (also sound effects), the translation
  does not fit, translation failed or slow, very tall pages.
- **Tall pages (webtoon strips):** a one-time tip shows Fit width (with "Don't show this again"); Fit width is kept for
  the next pages of the project, and the zoom limit grows with the page's height.
- **No second web server needed.** The backend serves the pages itself at `http://127.0.0.1:8000/app/`;
  `python launcher.py` starts it and opens the browser (another port when 8000 is taken by a different program;
  a second start only opens the browser). VS Code Live Server keeps working.
- OCR self-test inside the Windows app: `OpenKeyTranslate.exe --ocr-selftest`.

### Changed
- Gemini: default model for NEW installs is gemini-3.6-flash; suggested models are the current free-tier ones
  (3.6 / 3.8 Flash, 3.5 / 3.1 Flash-Lite, 2.5 Flash-Lite). Existing settings and keys keep their model.

### Fixed
- **OCR: short words at the line ends split off.** A short word at the end (or start) of two lines in a row
  ("...THAT MY" over "...BE A", "THE DREAM WAS" over "SO WORN OUT,") was taken for a column of its own: "MY" became a
  bubble of its own and a lone "A" was dropped as noise. Two such columns now stay one text when every word of the
  smaller one sits on a row of the other, a word space away. Checked on all 240 processed pages: only these two pages
  change.
- **OCR: a line of the neighbouring bubble read twice.** When a half-detected bubble was read again, the rectangle
  could graze the text of the bubble next to it (a white area shared by two bubbles) and that line was added to the
  first bubble as well: "BUT THE" stood in two bubbles, was translated twice and the first bubble's area grew over
  the second. A reading that sits on a line of another bubble is now dropped.
- The "Couldn't load projects" / "Settings could not be loaded" notes no longer tell the Windows app's user to run
  `python main.py`: opened from the app (`/app/`) they say the app is not running and how to start it again.

## [0.5.0] - 2026-11-11

### Added
- **Lettering: your own line breaks.** New **Lines** field in the Lettering panel: the text as it is drawn, line by
  line. Enter = a line break of your own, also inside a word (a sound effect lettered one letter per line). With an
  automatic font size your lines stay whole and the size shrinks to fit them. Only the breaks can change there - the
  words are edited in Translate, so the translation, its "edited" marker and the correction memory are not touched.
  **Auto** goes back to the automatic wrap; breaks that no longer match an edited translation are ignored.
- **Add bubble where the OCR reads nothing** (drawn sound effects, hand lettering): instead of "No text was found"
  the editor asks for the text and adds the bubble without OCR. Nothing is erased for such a bubble - remove the
  original lettering with Fill with background / Redraw (AI).
- **Glossary: where a term came from.** The Source column shows it for every term: **typed** (by you), **scan**
  (repeated fix found in your corrections), **AI** (Find terms with AI), **import**; a pencil marks a suggestion
  whose Polish term you changed before accepting (the proposal is in the tooltip). Terms added before this version:
  **scan / AI** or **typed / import** - the app did not note which of the two.
- **Clean tools: Erase text.** Draw a rectangle over text and only its LETTERS are erased (with their light
  outline): the OCR lines in the area (also of a skipped bubble), or the area is read when there are none. Letters
  glued to a fine screentone are found too. The holes are filled by what is around them: one plain colour - painted;
  a regular screentone - the dots are continued (Black Jack, Chapter 2 page 1: the raster sky stays a raster sky,
  in a fraction of a second; Redraw (AI) over the whole rectangle made it a smooth grey patch); a drawing - redrawn
  by the optional AI model, without it filled from around. Where the letters cross the edge of a black (or white)
  area, that part is painted with its colour and the edge is carried on straight under the letters (Black Jack,
  Chapter 3 page 2: "The" over the edge of a dark room); in a screentone each pixel takes the repeat that matches its
  surroundings, so the lines of a drawing in it go on instead of breaking into dashes. The message says what was
  used (background colour / screentone continued / AI model / filled from around). What the automatic erase changed
  inside the area is replaced too. Nothing outside the area changes.
- **Clean tools: Erase text (AI)** (only with the optional model): the same letters, all redrawn by the model - for
  when Erase text left a visible pattern. Erase text itself already uses the model where nothing better fits.
- **Clean tools menu**: the shape (rectangle / ellipse) is at the top of the list and the button always shows it
  (▭ / ◯); Erase text comes first.
- **Export page into another folder**: the arrow next to Export page (editor) - the system folder dialog, the page
  goes into <folder>/<project>/<chapter>/ as with Export pages; the last folder is offered again. View export finds it
  there too.
- **Settings: how much of each key is used** - under a key: requests made today, its daily limit and about how many
  are left, with a bar. The limit is the server's own number (Groq sends it with every answer, Gemini names it when
  its quota is used up) or, without one, the count where the quota ran out last time. Only this app's requests are
  counted (the same key used elsewhere is not seen); Google's day ends at midnight Pacific time (09:00 in Poland).
- **Lettering: sides of a text box** can be dragged (a small square in the middle of each side, or anywhere along
  it) - only that side moves; before, only the corners resized. **Lines: Vertical** = one letter per line, an empty
  line between words; the "Auto" button of the Lines field is now called **Reset**. **Box to the text** next to
  "The text does not fit" makes the box as big as the text needs at its size.
- **Editor: zoom and pan** - Ctrl+scroll zooms at the mouse pointer (the buttons at the middle); holding the middle
  mouse button and dragging moves the page.
- **Lettering: Preview text can be switched off** - the clean page under the text boxes (before, Lettering always
  showed the text). Kept for the next pages until switched on.
- **Bubble panel: Erase: auto / off.** Off = the bubble stays translated and lettered, but its original pixels come
  back (the automatic erase smeared the drawing) - then clean that spot yourself, e.g. with Erase text. Before, the
  only way to get the original pixels back was Skip, which also dropped the translation from the page.
- **Bubble panel: Google ↗** next to Edit opens the English text in Google Translate in the browser - a second
  opinion to compare (no key; the text goes to Google only on that click, nothing comes back into the app).

### Fixed
- **Zoomed in, the left part of the page could not be reached** - the view was centred so that a page wider than it
  overflowed to the left, out of the scroll range (also with the middle-button scroll). Now the whole page scrolls.
- **The view jumped to the bubble** when a page had just been OCR'd / translated (and on far jumps): it glides there now,
  without the browser's smooth scroll that a redraw used to stop half-way.
- **Re-OCR bubble took text from the next bubble and erased part of a drawing**: the bubble's inside can leak through
  a light drawing (a white face) into the next bubble; the read then got half of its text ("THERE'S NO MEAI THE REASON
  ..."), the bubble's box spanned the face and the cleaning erased half of it (Black Jack, Chapter 3 page 7). The
  text of other bubbles is now blanked before reading, and only lines joined to the bubble's own text are kept (a line
  the box missed sits next to the others). A rectangle you draw (Set area & re-OCR) is still read as it is.
- **Backend console flooded** with the same "[BUBBLE GUARD]" / "[BUBBLE OVERFLOW]" lines on every Lettering change:
  each one is printed once (again after 10 minutes if it stays).
- **Skip / Unskip**: the button of a skipped bubble ("Translate this") is now called **Unskip**.
- **Erase text over a black area next to a screentone** carried the black on into the tone in streaks and bit into
  the black edge (Black Jack, official, Chapter 3 page 2) - see Erase text above.
- **Exports**: an export whose file was deleted (or whose ZIP / folder is gone) no longer counts as exported. A page
  exported before its review (AI text as it was) keeps its stage, but with "Exported" shown its tile says
  "· exported" and the project card counts "n exported before the review" - before, such an export was nowhere.
- **Retranslate reported "Bubble retranslated" while the bubble came back empty** (and wiped the text it had). The
  model sometimes answers without an entry for the bubble; it is now asked once more, alone, through the same key.
  If it still returns nothing, the old text stays and the editor says so. Not a content filter: a blocked answer is
  an error, and the same sentence had been translated in the page batch a minute before.
- **The view did not go to the bubble**: a page opened zoomed in stayed at its top-left corner although the first
  bubble was selected (also after OCR + translation finished on an open page); the view now moves to the selected
  bubble - or, with none selected, to the first one to translate - as soon as the image is there. A far jump is
  instant (a smooth scroll across a page at 700% stopped half-way). **Zooming keeps the middle of the view** in
  place instead of the top-left corner.
- **Split of two bubbles standing side by side**: the new parts follow the page's reading order (right-to-left: the
  right one first) - before, the part whose first line sat a few pixels higher came first.
- **Glossary suggestions**: the Polish term field grows with its text (a long term scrolled inside 180 px).
- **OCR: a bubble cut into pieces when its lettering touches the outline.** Large lettering (Black Jack) reaches the
  outline on both sides; the letters then wall the bubble's inside off, and the line plus everything under it became
  a separate bubble ("BUT TRAFFIC" / "ACCIDENTS ARE DIFFERENT.", "MR." / "USHIDA!"). Lines stacked with (almost) no
  gap now stay together (`bubble_refine.TIGHT_GAP_LINES`). Checked against the user's own corrections on the 181
  reviewed pages: manual merges needed 35 -> 0 (Black Jack), 3 -> 0 (Black Jack, official), 6 -> 3 (Nihonkoku).
- **OCR: a tall bubble swallowed the next bubble below it.** The allowed gap grew with the bubble's height; a line
  now never joins a bubble more than 3 line heights below it (`merge_boxes.MAX_GAP_LINES`).
- **OCR: a diagram / a sum read as one bubble** ("FIRST VISIT CHARGE 250 POINTS + COMING AT NIGHT ... = TOTAL"):
  it is split at lines made only of +, =, || or arrows; the signs become skipped bubbles and stay on the page as
  drawn. Manual splits needed on the 181 pages: 50 -> 39 together with the gap limit.
- **Gemini rate limits**: a 429 now tells per-minute from DAILY quota (quotaId ...PerDay...) and how long to wait
  (retryDelay). A key rests exactly that long (a spent daily quota: 1 hour, not a new try every minute), the message
  says which one it was - no raw JSON. The research replay script sleeps only until the first key is usable again,
  stops at once when every daily quota is spent ("run tomorrow after 09:00") and stops cleanly on Ctrl+C.
- **Gemini 404 on a new key**: Google keeps the 2.5 models only for projects that used them before; a key from a new
  account got "Model 'gemini-2.5-flash' not found - pick one from Models" (Models still lists it). The message now
  says the model is not available to new Google projects and to type a newer one.
- **Settings with the backend off**: a section that could not be saved is listed in a **Not saved** bar at the
  bottom (click = go there) and marked in the section list; it is saved by itself once the backend answers. Leaving
  through a link of the app saves first and asks in the app's own dialog only if that fails; after the browser's own
  question (F5, closing the tab) "stay" scrolls to it. Settings that could not be loaded lock their cards - saving
  them would have written the page's placeholders and an empty key list over the real settings.

## [0.4.1] - 2026-11-08

### Added
- **Clean tools group** in the editor: the Clean area button keeps the last tool you picked, the arrow next to it
  lists them - **Clean area**, **Fill with background** (the whole rectangle in the most common colour around it) and
  **Redraw (AI)**. The tool is stored with the area (page JSON `cleanups[].mode`, absent = Clean area), so Rebuild
  image repeats it; Undo clean shows which tool made each area.
- **Redraw (AI)** - optional: **Settings > Add-ons** > Install downloads big-LaMa once (196 MB, MD5 checked, runs
  locally on the CPU, a few seconds per area) into `<app root>/models/lama`, with a progress bar and **Cancel**;
  **Remove** (or Storage & uninstall) deletes it again. It is used ONLY on a rectangle drawn with it: tested on real
  pages, it redraws artwork and gradients under text far better than the flat fill / TELEA, but invents texture and
  text ghosts in white boxes and on paper.
- **Ellipse** shape for the clean tools (Shape at the bottom of the clean tools list; the button shows ◯): only the
  oval inside the dragged box is touched, and Fill takes its colour right outside the oval. In an oval or spiky bubble
  the corners of a rectangle reached the outline or the art behind it - Fill then painted the whole area in that
  colour. Page JSON `cleanups[].shape: "ellipse"` (absent = rectangle).
- **Our own question dialog** (`js/dialogs.js`) instead of the browser's OK / Cancel where three answers are needed:
  after **Re-OCR bubble / Set area & re-OCR** with a different text it shows **Before / Now** (changed words marked) and
  offers **Translate again**, **Keep the translation** or **Put the old text back** (undoes the re-read: text, box and
  text lines - `POST /pages/{id}/bubbles/{bid}/reocr/undo`, only right after it). The same text = a short message.
  After **editing the original text** by hand: Translate again / Keep the translation, with "do this every time"
  (Settings > Editor: ask / translate / keep). A kept translation gets a note in the panel ("the original text changed
  after this translation" + Translate again / It fits) - for the session. Before: "Retranslate this bubble now?" with
  OK / Cancel, where Cancel looked like it cancelled the re-read.
- Settings: **"?"** next to Correction memory, OCR engine, OCR: bubble handling and Ignored text opens new Help topics
  with examples (**Settings: correction memory**, **A/B experiment**, **Settings: OCR**); short explanations under the
  less obvious switches (Approve to memory, A/B, server vs mobile detection, look for missed bubbles).
- OCR: ignored text - **ready patterns** to add with one click (site addresses, www links, Discord / Patreon, scanlation
  credits, number-only bubbles) and a **Try it** field that says whether a sample text would be dropped and by which line.
- Keyboard shortcuts **Export… / Import…** (a small JSON file - only the shortcuts, e.g. for another browser); an
  imported key that collides stays at its default. The full Backup takes them too (see below).
- Settings > About: **What's new** shows this changelog; the settings file path only after **Show path**, plus Show in Explorer.
- Pages keep their scroll position over a reload and Back / Forward (Settings, History, Memory, Projects; also with a
  `#section` left in the address by a section link; the place is kept as "this element, this far from the top" and put
  back while the page fills in - on Settings a pixel position drifted down card by card as the cards above loaded) - they scroll
  inside the main panel and fill their lists after a fetch, so the browser's own restoring never worked.
- **Every OK / Cancel and message box is the app's own window now** (`dialogs.askOk` / `dialogs.notify` instead of the
  browser's `confirm()` / `alert()`, 86 places): themed, the OK button says what it does ("Delete", "Replace the current
  data", "Sort"...), deleting is red, Esc / a click outside = Cancel. Changing the workspace folder asks with three
  answers (Move the data / Only switch / close) - with OK / Cancel, "Cancel" used to mean "switch without moving".
- **Help**: the topics are grouped by the part of the app (Start, Projects & pages, Editor, Memory & glossary, Settings &
  history), the groups fold (the group of the open topic unfolds). **Synthetic before / after pictures** (drawn by the
  app, no real comic pages, centred in the topic): erasing text the OCR missed,
  Letters vs Rectangle cleaning, bubble order, the clean tools on a box border, following the bubble's shape, the
  memory similarity threshold.
- Backup: **Include keyboard shortcuts and this browser's preferences** (on by default) - the page sends its
  `localStorage` "okt-*" entries with the export (`browser/prefs.json` in the zip, manifest `has_browser_prefs`) and the
  import writes them into the browser it runs in. A folded **"Moving between a PC and a laptop - what to check"** note
  (one computer at a time - import replaces, the same app version, GPU setting, Windows fonts, keys, models).
- Sidebar: the logo / name and a **Projects** label above the list go to the start page; with many projects the list
  scrolls on its own (the footer with Settings and Help stays in view) and from 9 projects on gets a **Find a project** field.

### Changed
- Editor messages: at the top under the toolbar instead of small at the bottom, larger, stay as long as it takes to read
  them (longer text = longer), not while the mouse is over them, with **×**. "Re-OCR: the same text" was gone before it
  could be read.
- After a re-read / an edit of the original text with a translation, **Keep the translation** is the default answer
  (right, highlighted) and **Translate again** is next to it - as merging does not translate again by default.
- Settings: the ready ignore patterns are switches (a second click takes the line out again); the tester says "a bubble
  with this text would be dropped - because of the line ..." instead of "Dropped - matches: ...". **What's new**: "you
  have version X", one fold per version (only the newest open), space between the points. **View recent** log turns
  into **Hide log**. Storage & uninstall: the whole list folds too (**Folders and sizes**). The "On this page" list no
  longer shows the "?" of the help buttons. A/B switch laid out like the other switches (its sample rate indented under
  it) - the frame put the input off the column and the bold "without" got extra gaps; a note under a row no longer
  touches the row's line. Your fonts: from 7 fonts on only 5 are shown, the rest behind **Show all N fonts**.
- Application log: lines are logged with their real level. Everything the libraries wrote to stderr was "ERROR" (uvicorn
  requests, Paddle's green "Creating model", Python warnings, progress bars) - errors.log and "Errors only" were full of
  them. Now: uvicorn's own level, warnings = WARNING, colour codes read and removed; unknown stderr text stays ERROR.
  **View recent** shows the newest entry at the top (a multi-line entry keeps its own order).
- Notices in the top right corner (health banner): a long path without spaces pushed the **×** out of the box, so such a
  notice could not be closed; the text now wraps, many notices scroll, and from 3 notices on **Dismiss all**.
- Setup: `req_gtx_1050ti_OKT.txt` no longer lists the CUDA 12 / 13 `nvidia-*` packages - nothing used them (Paddle 3.0
  loads the CUDA 11 ones, torch is the CPU build); about 3 GB less in the environment.
- **A/B experiment off by default** for new installations (it costs a second request per matched bubble). Existing
  settings files keep their value. While it is off the sample rate is greyed out but kept.
- Backup: **your fonts** are always in the zip now (before they were missing - Lettering styles that name them fell back
  to the default font on the new computer); "Include downloaded models" also takes installed add-ons (big-LaMa).
- Storage & uninstall: groups fold (remembered), each with its total; "not there" says what it means (not installed /
  not downloaded yet / none); the LaMa entry says LaMa.

### Research data
- `manual_ops` `cleanup_add` events carry `mode` ("fill" / "redraw") when another tool than Clean area was used, and
  `shape: "ellipse"` for an ellipse (new detail keys; the op keeps its meaning).
- New `manual_ops` op **`reocr_undo`**: the user undid a bubble re-read right after it ("Put the old text back"). The
  `reocr_bubble` event before it stays in the list.
- Memory: when a bubble's ORIGINAL text changes (typed, re-read, re-read undone), its memory rows saved with the old text
  and not used yet (`reuse_count` 0) get the new source + embedding (`memory_service.follow_source_edit`; matched by page +
  bubble + old text, because a page Re-OCR renumbers bubbles). Before, the pair "misread English -> Polish" stayed and
  the next save of the bubble added a second row. Used rows never change. `created_at` is not touched.

### Fixed
- Tests / docs build (`OKT_DOCS_BUILD`): `load_settings()` returned defaults, but `save_settings()` still wrote the
  user's REAL settings.json - a backup-import test replaced it with test defaults (workspace in Temp, no keys, A/B
  off). In this mode the settings file is now a throwaway one in the temp folder, and writing the real one is refused.
- Dark (and light) theme: a pressed toolbar button (Original, Preview text, OCR debug, Clean area / Fill while drawing,
  Add bubble) looked empty - the accent text colour stayed but the transparent toolbar background won over the accent
  background. Pressed = accent background again.
- Redraw (AI) download: progress moved only per 1 MB (on a slow line it looked stuck at 0 MB), a connection that hung
  waited 60 s per read; now 64 KB steps, "Connecting…" while nothing arrived, an error after 30 s without data, Cancel.
  Sizes are binary MB everywhere (the button said 196 MB, the page text 205 MB for the same file).
- Storage & uninstall: deleting something could make the total GROW - the program folder (.venv, ~59,000 files) was
  counted only for 6 s, so its size depended on how warm the disk cache was. Counting with `os.scandir` takes 0.4 s
  and is exact; a total that is still cut off says "≥".
- Text erasing: dark letters with a light outline on a coloured or dark ground (titles, captions, sound effects over
  artwork) left white blobs where the text was - only the dark letters were erased and the outline was spread into
  them. The light rim is now erased too when the ground around it is not light (`inpainting._light_rim`); text in white
  bubbles and on paper is unchanged (checked on 106 pages of a B/W manga: one page changed, same result). Pages
  already processed: **Rebuild image** after a backend restart.
- Projects and pages lists: the "Sort" label sat higher than the chosen entry, and the select arrow touched the
  direction button.
- Clean area over a box border or artwork: the whole rectangle used to be filled from its surroundings, which erased
  the border and smeared it into a dark blot. Now only the marks inside the rectangle are removed (darker or lighter
  than its background); straight lines and drawing that cross its edge stay. A rectangle with a plain border all
  round is painted whole as before (checked on all 14 saved areas: only the two smeared ones changed).
- Merge (also **Merge with ↑ / ↓**): "Translate the merged bubble again" is off by default; Settings > Editor can
  make it ticked by default. Ticking it in the dialog counts for that one merge.
- Editor toolbar: the reading-order select moved to the end, so it is the first to wrap to a 2nd row - an
  **Undo clean** button showing up no longer pushes Preview text and Original down.

### Changed (History, keys)
- History: **Columns** menu - show / hide any column; the normal and the research view keep separate sets.
  New **Model** column (model + API key; the key badge moved there from the memory-injected cell). Model and
  **Temperature** (renamed from "Temp.") are shown in the research view by default, hidden in the normal one.
  Temperatures entered afterwards read "0.4 / filled in" instead of "0.4*".
- History research summary: plainer titles and explanations ("Does the memory help more often as it grows?",
  "What if the similarity threshold were different?").
- Settings > keys: the Model field shows the effective default model in full (grey italic) instead of a cut-off
  "default: gemini-2.5-flas".

## [0.4.0] - 2026-11-07

### Research data - read before comparing with older logs
- `injection_json.temperature` on every log row (shown and A/B counterfactual alike; a new key, nothing old changes
  meaning): the sampling temperature of the call. The 446 older rows (2026-10-28 .. 11-05) were filled in afterwards
  with 0.4 (the setting they ran at, per the user) by `scripts/backfill_log_temperature.py` and carry
  `temperature_backfilled: "2026-11-07"` - filled in, not logged by the call.
- History: **Temp.** column (sortable; `0.4*` = filled in afterwards), also in the request details.
- Page JSON: `manual_ops: [{op, at, bubble?, ...}]` = what the user fixed by hand on the page (merge, split,
  move_lines, reocr_bubble, add_bubble, delete_bubble, edit_source, skip / unskip, reorder, retranslate_bubble,
  cleanup_add / undo / clear, layout, layout_reset, layout_bulk, reocr_page), kept through Re-OCR. Lettering calls on
  the same bubble within 60 s count as one adjustment (`n` = requests), one click that styles many bubbles as one
  `layout_bulk`. Translation edits are not listed (they are measured as edit distance), nor page review or a whole-page
  retranslation. Pages processed earlier have no list - a missing list is "not recorded", not zero.

### Added
- **`scripts/replay_examples.py`** (thesis, part A): translates reviewed pages again at temperature 0 in variants
  that differ only in the memory examples (A0 none, A0b none again = noise floor, A1 3 random, A2 3 nearest without
  threshold, A3 3 biggest corrections), each page seeing only corrections made before its first translation; `score`
  compares with the final translations (chrF++ / TER, paired bootstrap CI, Wilcoxon, split by nearest similarity).
  Reads the database read-only, writes to `<app root>/research/` (full texts - never commit), resumable, waits out
  rate limits. Scoring needs `setup/requirements_research.txt` (sacrebleu).
- **Settings > Correction memory > Test memory model** (`POST /system/embedder/test`, state: `GET /system/embedder`):
  loads the model if needed (= retries a failed load) and checks that similar lines score above unrelated ones. The
  "memory model failed to load" banner links to it (opening Settings at `#memory` runs the test) and a passing test
  removes the banner row.

### Fixed
- "Correction memory model failed to load (RuntimeError: Cannot send a request, as the client has been closed.)" with a
  flaky or missing connection, although the model was on disk: it is now loaded from disk first (`local_files_only`,
  no network at all - offline the load no longer waits ~30 s and then fails); huggingface.co is only asked when it
  isn't there yet. Cause: a
  bug in huggingface_hub 1.x - after a connection error it closes its shared HTTP client and retries on the closed one,
  so the offline fallback to the cache never ran. Offline without the model the message now says so plainly.

## [0.3.1] - 2026-11-05

### Research data - read before comparing with older logs
- `injection_json.memory_probe` on **every** translated bubble (a new key; nothing old changes meaning): `size` =
  memory entries of the project at that moment, `threshold` / `lexical_min` / `strong`, `lane`, `candidates`, `best` =
  the highest cosine also **below** the threshold, `best_overlap`, `hit`. About 170 bytes per bubble, never sent to the
  model. History > Research view: hit rate by memory size and "if the threshold were 0.50 ... 0.90" (older logs:
  memory size estimated from the entries' `created_at`).
- Memory: entries know their bubble (`Correction.page_id` / `bubble_id`, added by the automatic migration). Saving the
  **same bubble again** updates its own entry while memory has not used it yet (`reuse_count` 0, `created_at` = last
  save); going back to the AI text removes it. Before, every changed save added a row (one bubble -> WIWERNY and
  WYWERNY). Old duplicates stay in the database.
- A bubble can carry `bulk_edits: [{at, find, replace}]` = translation changed by the project-wide Find & replace, not
  in the editor. `ai_translation` is untouched, so such a bubble counts as "edited".

### Added
- **Find & replace in translations** of the whole project (editor More menu, pages list): preview with a diff and a
  checkbox per bubble, whole words or "word + endings", a warning for bubbles not reviewed yet, optionally the same in
  memory.
- **Project preferences** (`<project>/project_prefs.json`, `GET/PATCH /projects/{id}/prefs`): the bubble order and the
  Lettering style are kept for pages processed later (also by the background prefetch).
- Lettering **"Use in whole project"**: font / B / I / letters / outline for every bubble without its own style, also in
  the preview, export and new pages; "Project style: ... remove". Replaces "Style carries over" (localStorage).
- Lettering **font search**: type a part of the name, arrows + Enter; system fonts shown in their own face.
- **White letters by themselves** on a dark area (`auto_color`); "Black" overrides it.
- Editor **Original** button (shortcut O) = the raw page instead of the cleaned one; More > "Show original file"
  (`GET /pages/{id}/original`).
- **Undo clean (n) ▾**: a list of the clean-ups, hover shows the area, a click undoes only that one
  (`DELETE /pages/{id}/cleanups?index=n`).
- **Split**: select lines by dragging a rectangle; the translation can be split automatically, **cut by hand** (click
  the word that starts the second part) or translated again; bubbles being translated show a pulsing "Translating...".
- History: the Hints column sorts (memory / glossary first), counts in the filter ("With memory - 8").

### Fixed
- "Right to left" + "Use this order for the whole project" was lost on pages OCR'd later (the prefetch used the global
  setting).
- Switching to Lettering at the last bubble: the typed text is saved first and the open bubble counts as accepted.
- OCR: a level line turned 180° by the text-line orientation classifier ("I'M SORRY" -> "W,1 SORRY") is read again
  without it; refine no longer merges blocks more than 3.5 line heights apart; a lone "?" / "!!" in the soft
  tolerance zone of the threshold is kept.
- "Find terms with AI" (Memory / Glossary) shows one readable sentence instead of the provider's raw JSON (rate limit /
  no connection / rejected key per key); the raw text goes to the log.
- "View export" for a page not exported yet: a message with "Export now" instead of a blank tab.
- Lettering: the number of the selected box sits above it (it covered the text and the corner handle); the drag hint
  moved to the panel (the mode bar jumped when switching modes).
- The Save / arrows bar stays at the bottom of a short detail panel; the other buttons scroll under it.
- Sort selects (project page, pages list): the arrow sits right after the text (`field-sizing`, Chrome / Edge).
- Log noise: asyncio `ConnectionResetError [WinError 10054]` on Windows is no longer printed.

## [0.3.0] - 2026-11-04

### Research data - read before comparing with older logs
- The A/B counterfactual (same payload without memory) is now sent **pinned to the key - and so the model - of the
  shown translation**. Before, a rate limit could move it to another key or provider. A busy pinned key skips the pair
  (`injection_json.ab = "failed"`). `key_label` keeps its meaning; with several providers `model_used` tells them apart.
- A bubble can carry `confirmed_via: "page"` = accepted together with the whole page ("Accept page" / the
  "Next page: accept ..." mode), possibly without being read on its own. Without the field = accepted one by one as
  before. `confirmed_at` / `confirmed_translation` are unchanged.

### Added
- **Key pool** (Settings > Translation & API keys): one ordered list of keys across Groq, Gemini and
  **OpenAI-compatible** servers (beta: OpenRouter, Mistral, DeepSeek, OpenAI, local Ollama / LM Studio - no key needed
  there). Per key: on / off, order, provider, model (suggestions + "Models" asks the server), **Test** with a result box
  (works / rejected / rate limit / no connection + a hint), and "Test the pool". Rotation: rate limit -> 65 s pause,
  rejected key -> 10 min, server unreachable -> keys on other hosts. Old settings keep working unchanged.
- **OCR debug view** in the editor (switch in Settings > Editor): over the page, what OCR kept (by confidence), what the
  second reading rescued, readings under the threshold, what later steps removed and why (duplicate, noise, ignore
  pattern, line cut at a slice edge), and the slice cuts of tall strips; layer panel + "Not used" list. Full data for
  pages OCR'd from this version on (`ocr_debug` in the page JSON, `GET /pages/{id}/ocr-debug`).
- **Settings > Storage & uninstall**: every folder of the app with its size and an Open button; deletes only what comes
  back by itself or is a spare copy (model caches, logs, old settings copies, import leftovers - never projects, the
  database or settings); uninstall steps with the folders to remove.
- **Page review**: "Accept page", "Layout checked", a review mode ("Next page: ...") in the mode bar with Undo on the
  next page, and » next to the page arrows = the next page still to review.
- **Page stages** everywhere from one rule (`services/page_progress.py`): Not started -> OCR done -> partly translated
  -> Translated (AI) -> Translation reviewed -> Fully reviewed -> exported; exports to another folder or a ZIP are
  remembered too (`<project>/export_log.json`). Fixed stage colours per light / dark theme.
- Pages list: the legend is a quick filter, a **Status** filter (hides tiles only, bars count everything, "Open first
  matching page"), sort field + direction; tiles are built when a chapter is opened. Project cards: stage bar and sort.
- Bulk export skips pages not fully reviewed by default (exporting AI drafts is a conscious choice, with a warning).
- **History**: sort by clicking a column name (Time / Where / Source / In the bubble now), rows grouped by day or
  chapter (fold a group, "Fold all"), rows drawn in chunks (50 / 100 / 250 / all - filters and the summary still use
  everything), the filter bar and the column names stick to the top, "accepted with the page" status.
- **Memory / Glossary**: sort by column names, long lists in chunks ("Show more"); glossary **Used** = translated
  bubbles where the term was given to the AI, with "Show where it fired".
- Logo and window icon (`frontend/img/`, `backend/scripts/make_icon.py`).
- Help: key pool, OpenAI-compatible, A/B and keys, Storage & uninstall, OCR debug, page review, sorting.

### Fixed
- OCR self-test: on a PC with `paddlepaddle-gpu` a CPU-only run no longer advises installing the CPU Paddle (it would
  replace the GPU build).
- **OCR on a computer without a GPU**: the default detection model on the CPU is now "mobile" (`ocr_det_model`:
  auto = server on the GPU, mobile on the CPU). Measured on a 1612 px page: server 979 s with Paddle 3.3 CPU and an
  access violation with Paddle 3.0 CPU; mobile 19 s with both. The CPU flags of `ocr_runtime` are applied for every
  CPU run (before: only when `ocr_device` was forced to "cpu").
- **Lettering switch** uses the same rule as opening a page: not processed / not every bubble reviewed = it stays in
  Translate and says why (before: the view switched and the bubbles disappeared).
- **Outline**: grows with the text size (2 / 4 px only on small text); the panel explains that a white outline is
  invisible in a white bubble.
- Setup: one OpenCV package in the requirement files (both overwrote `cv2`), UTF-8 files, a new
  `setup/pip_install_instruction.txt` (no more hand edits of `ocr_pipeline.py`).

### Added
- `backend/scripts/ocr_selftest.py`: OpenCV, Paddle, torch + Paddle and the OCR model step by step, each in its own
  process - names the step that crashes and what to change; report in `logs/ocr_selftest.json`.
- Native crashes are written to `logs/crash.log` (faulthandler); the next start shows a health warning.
- Settings > **OCR engine**: device, detection model, CPU threads, oneDNN, what the running OCR uses, the last
  self-test report.
- Lettering: **shape fit** for oval bubbles (each line as wide as the bubble at its height; used only when the text
  gets larger; `typesetting_shape_fit`, on by default) - 61 of 164 bubbles of chapter 1 got a larger size, none a
  smaller one. **White letters** (black outline). **Style carries over** to the next bubbles (font, B / I, letters,
  outline) and "Use on whole page".
- Pages list: the **stage** of each page (no translation / AI draft / reviewed / exported, "export old") and a
  stage bar per chapter; "← Projects"; **Exported files** (also in the project card menu); the export message opens
  the folder / selects the file; "View export" in the editor.
- **Translation history** (was "Logs"): date, chapter / page / bubble with an "Open" link into the editor, what the
  bubble says now (diff against the AI text), filters (changed by you, not reviewed, chapter, search). The A/B columns
  and the experiment summary are under "Research view". Logged fields unchanged (display only).

### Changed
- Light themes: their own tint factors (strong tints the panels too; before it was barely visible).

## [0.2.1] - 2026-11-03

### Added
- **Project list redesign**: one card per project with a three-colour progress bar (reviewed by you / processed by
  the system only / not processed; `GET /projects/{id}/progress`), Resume / Open / Export buttons and the rare actions
  (copy path, open folder, delete) in a "..." menu.
- **Fonts**: Settings > Text & fonts lists the user's fonts (`<app root>/fonts`, upload / remove) and the system fonts,
  marks fonts without Polish letters, and picks the default font by family name. Lettering mode can pick a font per
  bubble (recently used first) with **bold** / *italic* (imitated when the family has no such file).
- **Lettering**: vertical alignment (top / middle / bottom), "Fit to bubble", Alt + corner resizes evenly from the
  centre.
- **Move lines to another bubble** from the Split dialog, with their part of the translation (no new request).
- **Bubble order**: picking an order sorts the page at once (Undo in the message), can be applied to the whole
  chapter / project, is stored per page and kept by Re-OCR.
- Settings > Translation & API keys has a quick start (where to get a free key); the "no API key" banner links there.
- Help: separate Glossary chapter; arrows (previous / next page) on pages that are not processed yet.

### Changed
- Split: a one-sentence translation is cut at a comma or conjunction that matches the next source piece
  (BUT -> ALE) instead of staying whole in the first part.
- Bubble panel: every button keeps its place (disabled where it does not apply, e.g. on a skipped bubble); the
  arrows sit at the bottom of the panel also when no bubble is open.
- Editor toolbar: the main tools first, view and page tools in a "More" menu; the toolbar wraps instead of hiding
  buttons off-screen.
- Memory and Glossary pages use the same centred column as Settings.

## [0.2.0] - 2026-11-02

### Added
- **Lettering mode** in the editor (`Translate | Lettering` switch under the image): drag, resize and rotate the text
  box of each bubble, and set font size, alignment, angle and outline per bubble. Layouts are kept by Re-OCR and
  dropped on merge/split. Typesetting was refactored into plan / draw steps, so bubbles without a custom layout render
  pixel-identically to before.
- **Merge any bubbles**: Shift+click on the page or in the list, a preview dialog with order arrows (default order
  follows the `bubble_order` setting). A merged bubble loses its "accepted" stamp.
- **Split a bubble without a new translation request**: choose where the lines break, preview, and the existing
  translation is divided accordingly (by sentences, else proportionally; otherwise the bubble is flagged
  "check translation").
- **Manual image clean-up**: "Clean area" / "Undo clean" in the editor; kept by Rebuild image and Re-OCR.
- **Bulk page export** on the project page: translated / clean / both, PNG or JPG, optional ZIP and target folder.
- **OCR rescue** (`utils/ocr_rescue.py`): a second reading for lines that were detected but rejected - stacked vertical
  letters, boxes cut too tight, and tilted lines (e.g. map labels). Uses the same acceptance test as normal OCR.
- **Keyboard shortcuts** with a Settings card for custom keybindings (collision-checked) and an in-app **Help**
  dialog (sidebar "Help" or `?`).
- **Bubble markers** in the list: edited / accepted / unsaved, with a legend and header counters; warning before
  leaving the page with unsaved text.
- **Appearance settings**: light/dark scheme, 12 colour palettes per scheme, surface tint (off / subtle / strong).
  The Settings page got a wider layout with a sticky table of contents.

### Changed
- Page rotation detection (PaddleOCR document orientation) is **off by default** (`ocr_detect_page_rotation`); it
  wrongly rotated about one slice in five on upright pages. It can be enabled per page in the Re-OCR dialog.
- Slicing: pages up to `ocr_slice_max_h` are read in one pass; taller pages are cut along blank bands.
- Re-OCR keeps the "accepted" stamp (`confirmed_*`) of bubbles whose text did not change.
- "Used from memory" matches logs by the bubble's current text and marks stale entries.
- The glossary suggestion popup has a "not now" button (remembered per project).
- Memory page: find & replace is a toolbar button with its own panel.
- Bubbles that share an outline now get their own text areas.

### Fixed
- Text lines touching the bubble outline were split off into separate bubbles.
- Duplicate bubbles created by re-reading text of connected bubbles.
- Tilted text was merged with level lines into one bubble; tilted lines are now lettered along their slant.
- Inpainting left ink and pale traces: glyph detection scales with line height, dot chains and letter holes are
  handled, light "ghost" pixels near erased text are filled with the bubble colour, text on plain paper gets a flat
  fill (screentone is not flattened).

### Notes
- Only OCR, image and UI behaviour changed. Logged A/B fields (`hints_json`, `injection_json`, `memory_lane`) keep
  their meaning, so earlier study data stays comparable.
- Existing pages need **Re-OCR** or **Rebuild image** to benefit from the OCR and inpainting fixes.
- Not yet covered: other manga styles (the pipeline assumes white bubbles on B/W pages); generated `docs/` were not
  rebuilt for this release.

## [0.1.1]

Previous state of the repository: glyph inpainting, settings moved to the app data folder, find & replace in
memory, manual bubble edits, terminology post-edit, light mode, backup service.
