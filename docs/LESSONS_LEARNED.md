# Problems met on the way, and what suits what

OpenKeyTranslate was built from March to December 2026 as an engineering thesis project. This page collects the
problems that took the most work: what was seen, what caused it and what helped. It is meant for anyone who builds a
similar tool, runs the app from the source, or wonders why the code does something in a roundabout way.

Elsewhere: [`CHANGELOG.md`](../CHANGELOG.md) lists what changed in each version,
[`setup/pip_install_instruction.txt`](../setup/pip_install_instruction.txt) is the installation step by step, and the
[code documentation](https://weed050.github.io/OpenKeyTranslate/) describes the modules.

**How far this reaches.** The pages were English black-and-white manga and some webtoons, translated into Polish. The
times were measured on ordinary home computers and only show the scale. Other pages, languages and computers can
behave differently. PaddleOCR was the only OCR engine used, so nothing here compares it with others.

| Tested on Windows 10, Python 3.12 | Processor only | NVIDIA GTX 1050 Ti (4 GB) |
|---|---|---|
| PaddlePaddle | 3.3.0 | 3.0.0, the CUDA 11.8 build |
| PaddleOCR / PaddleX | 3.3.0 / 3.3.13 | the same |
| PyTorch | 2.14.0, processor build | the same |
| OpenCV | opencv-contrib-python 4.10.0.84 | the same |

Contents: [What suits what](#what-suits-what) · [What does not go together](#what-does-not-go-together) ·
[PaddleOCR: installing and crashes](#paddleocr-installing-and-crashes) ·
[PaddleOCR: reading](#paddleocr-reading) · [Tall pages](#tall-pages-webtoons) ·
[Lines into bubbles](#lines-into-bubbles) · [Cleaning](#cleaning-the-page) · [Lettering](#lettering) ·
[Cloud models](#translation-with-cloud-models) · [Local model](#a-model-on-your-own-computer) ·
[Memory and glossary](#correction-memory-and-glossary) · [Windows app](#the-windows-app) ·
[Pages, server, keys, tests](#pages-local-server-keys-tests) · [Timeline](#timeline) · [Still open](#still-open)

---

## What suits what

| Job | What worked here | Watch out for |
|---|---|---|
| Finding text, with an NVIDIA card | PP-OCRv5 *server* detection | needs a Paddle build (CUDA version) that supports the card |
| Finding text, without a card | PP-OCRv5 *mobile* detection | *server* took 93 s or more for a page, and crashed with Paddle 3.0 |
| Pages up to 2000 px high | reading the whole page at once | slices were no better and cut through letters |
| Webtoon strips | slices of about 1200 px, cut in blank bands | cuts at fixed places go through the text |
| Text in a white bubble | erasing only the letters, painting with the bubble's own colour | erasing the whole box smears the outline |
| Text on regular dots (screentone) | repeating the dot pattern | AI inpainting blurs the dots |
| Text over a drawing, a gradient, bricks | AI inpainting (big-LaMa) on an area marked by hand | in white boxes it invents texture |
| English to Polish on a free plan | Gemini Flash models | daily limits, and models that are overloaded or withdrawn |
| Translating without internet | a local model, for short pages | 4 GB of card memory is too little for longer pages |
| Names and invented words | the glossary | endings: Polish inflects names too |
| Lines that come back almost the same | correction memory: similar lines go into the prompt as examples | a similarity score alone also picks lines on the same topic |
| A window for a local web app | pywebview with WebView2, a few MB | a window is not a browser tab, see [below](#the-windows-app) |
| An exe | PyInstaller: a folder, processor only | one file would unpack about 2 GB at every start |

## What does not go together

| These two | What happens | What to do |
|---|---|---|
| Paddle 3.3 and oneDNN (speed-up for processors) | `ConvertPirAttribute2RuntimeAttribute not support` | leave oneDNN off, as it is by default in the app |
| Paddle 3.0 on a processor and *server* detection | a crash on images taller than about 1300 px | *mobile* detection |
| Paddle (CUDA build) imported before PyTorch | `WinError 127 ... shm.dll` | import PyTorch first |
| `opencv-python` and `opencv-contrib-python` | both write the same `cv2` folder, one breaks the other | install only one |
| PaddleX and an exe made with PyInstaller | it looks for its dependencies in the metadata of the packages and refuses to start | copy the metadata of every package into the exe |
| The OCR and a local model on one small graphics card | they share its memory, so less of the model fits | run the OCR on the processor |
| A thinking budget and a thinking level in one Gemini request | error 400 | the budget for Gemini 2.5, the level for 3 and newer |
| AI inpainting and white boxes or plain paper | invented texture and shadows of letters | fill with the colour of the ground |

---

## PaddleOCR: installing and crashes

In short: PaddleOCR reads level printed lines well, on your own computer and for free, also without a graphics card.
The work is in installing it, in unusual lettering, and in everything that comes after the lines are read.

- **The program disappears without a Python error** (exit code `-1073741819`, `0xC0000005`). The crash is inside a
  native library (Paddle, OpenCV, PyTorch), so `try / except` never sees it. What helped: a self-test that runs every
  step in its own process and names the one that crashed - `python scripts\ocr_selftest.py` in `backend`, or
  `OpenKeyTranslate.exe --ocr-selftest`. Python's `faulthandler` also writes the place of the crash to
  `logs/crash.log`.
- **The *server* detection model on a processor.** With Paddle 3.0 it crashed on images taller than about 1300 px. With
  Paddle 3.3 it worked, but one page of 1612 px took 93 s in one measurement and 979 s in another. The *mobile* model
  read the same page in 19-33 s and crashed with neither version. The app therefore uses *server* on an NVIDIA card and
  *mobile* without one.
- **CUDA packages.** The GTX 1050 Ti runs the CUDA 11.8 build of Paddle 3.0, installed from Paddle's own package index.
  CUDA 12 and 13 packages that had come along took 3 GB, and nothing used them.
- **A computer without a graphics card.** `device='gpu'` written into the code ended the program there. The app now asks
  Paddle whether it was built with CUDA and sees a card, and uses the processor otherwise.
- **Seconds of waiting at every start, more without internet.** PaddleX, the library under PaddleOCR, checks the model
  servers each time the OCR loads. `PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True` switches that off. PaddleX 3.3.13 only
  looks whether the variable holds any text, so even `False` switches it off.
- **A model download without progress that starts from zero after a break.** PaddleX downloads into a temporary folder
  and moves it at the end. It also takes any existing model folder for a complete one. The app now downloads the same
  files itself, continues an unfinished file, and moves the folder into place only when everything is there.
- **No internet at the first start meant the app did not open**, because the OCR was loaded before the server started.
  Now the pages open after about 3 s and the OCR loads behind them (about 12 s on the graphics card).
- **A blue screen is not caused by Python code.** Look at drivers, memory and heat. Fewer processor threads
  (Settings > OCR engine) keep a laptop cooler.

## PaddleOCR: reading

- **Upright pages were turned on their side.** PaddleOCR 3 can first guess which way up the whole image is. On 26
  upright pages it turned 12 of 67 slices: "THIS" came out as "SIHI" and whole lines were lost. The first versions of
  this project drew a marker into the white margin, noticed the turn by it and moved the boxes back. That repaired the
  positions, not the words that were already misread. What helped was switching the step off. A page that really lies
  on its side can be read again with it on.
- **Short words were turned upside down.** The same kind of guess exists for single lines. Lettering that runs up the
  side of a panel needs it, but it also turned "I'M" into "W,1". Both readings had the same score, so the score could
  not tell which one was right. Such a line is now read once more without the guess.
- **Letters stacked one under another** look like a turned line to PaddleOCR, and it read "J3444=". The app cuts the
  letters apart, puts them side by side and reads them as an ordinary line.
- **A box 1-2 px too tight** turned "LANDED" into "LNGEO" (score 0.48). With a little room around it the same line was
  read correctly (1.00). Which line is hit changes with the size of the image, so it looks random.
- **Tilted labels**, for example on a map, were read in part: "THE GREAT" without "FOREST". Cutting a longer strip along
  the line and turning it level gave the whole label.
- **Rejected lines get a second chance, but by the same rule.** A line with a score under 0.85 is read again in one of
  the ways above and counts only if it then passes the same threshold. Missed lines come back and noise stays out.
- **Regular small mistakes** are repaired by simple rules: words broken at the end of a line ("SQUAD- RON", 33 of 376
  bubbles in one project), U read as L ("LNKNOWN"), "!!" read as "ii". A word is changed only when it is not an English
  word and the corrected one is. Stuttering ("TH-THEN") has to stay.
- **Only English.** The recognition model in use knows no other language. Hand-drawn sound effects are mostly not found
  and are typed in by hand (*Add bubble*).
- **To see what happened on a page**, the OCR debug view in the editor (switched on in Settings > Editor) shows which
  lines were kept, read again or dropped, and why.

## Tall pages (webtoons)

- **Older advice about big images is out of date.** Earlier versions of PaddleOCR shrank every image to 960 px, so small
  letters were lost and pages had to be cut into slices. PaddleOCR 3 shrinks an image only above 4000 px. On 26 pages of
  1200-1842 px, reading the whole page was at least as good as 2-3 slices and equally fast. Pages up to 2000 px are now
  read whole.
- **Where to cut a strip.** The best place is a blank band between two panels. Wrongly read words on six long strips:
  10 with slices of about 1000 px cut in blank bands, 16 with the earlier cuts at fixed places, 20 with slices of
  2000 px. The app aims at 1200 px.
- **Lines read twice.** Slices overlap, and the two readings of a line often differ. Choosing the better reading line by
  line mixed both slices and lost words. Now all readings of one place come from the slice that read more of it: the
  result stayed the same on 130 of 140 tall pages and got better on the other 10.

## Lines into bubbles

PaddleOCR returns lines of text, not bubbles. Finding out which lines belong together is a problem of its own.

- **Distance alone goes wrong both ways**: one bubble falls into pieces, or two neighbours become one. The app also looks
  at the white area around the text. Pieces inside the same outline are one bubble.
- **Large letters that touch the outline** cut that white area in two. Lines with almost no gap between them now stay
  together whatever the outline says.
- **Connected balloons** are one white area but two bubbles. The app measures how narrow the area gets between the two
  texts, and keeps them apart when there is a waist.
- **The white area can leak** through a gap in the outline or a light face next to it. Once it reached the neighbouring
  bubble that way, and the cleaning erased the face in between. When a bubble is read again, the lines of other bubbles
  are now covered first, and only lines close to its own text count.
- **A short word at the end of a line** can look like a column of its own ("MY" above "A") and be lost as noise. Two
  columns now count as one text when every word of the smaller one stands right next to a word of the other.
- **Pages already corrected by hand are the best test.** Every change of these rules was run on them, with the final
  bubbles as the right answer. On 181 pages the merges left to do by hand went from 44 to 3 and the splits from 50 to
  39. The rule for connected balloons then took the splits from 51 to 37 on 243 pages, at the cost of one more merge.

## Cleaning the page

- **Do not erase rectangles.** Erasing the box of a line and filling it with OpenCV inpainting (TELEA) left halves of
  thick letters, grey smears and a blurred outline. Now only the letters are erased, and a white bubble is painted with
  its own colour. TELEA is left for text outside white bubbles.
- **Light letters need their own handling**: white text on black, dark letters with a light rim, light letters on a
  coloured ground. Each of them first stayed on the page or came out garbled. Glowing white text on black is still not
  erased cleanly.
- **AI inpainting is good at drawings and bad at empty places.** big-LaMa continues lines, gradients, planks and bricks
  well. On plain paper and in white boxes it invents texture and shadows of letters. For that reason it never runs by
  itself, only on an area marked by hand. It needs no graphics card: 196 MB, about 1-4 s for an area on a processor.
- **Keep the original and a list of what was done.** The clean page is always built again from the original file. A wrong
  bubble can be deleted and the drawing under it comes back exactly. The price was speed: every click also repeated all
  the AI areas of the page. Remembering their results cut that from 10-15 s to under 1 s.

Which tool in the editor for which ground:

| The text is on | Tool |
|---|---|
| a plain bubble, a few traces left | *Clean area* (the ellipse shape for an oval bubble) |
| regular dots, the edge of a black area | *Erase text* |
| speed lines, a detailed drawing, a photo | *Redraw (AI)* |
| plain ground, one small trace | *Fill with background* |

## Lettering

- **Many comic fonts have no Polish letters** (ą, ę, ł). The app checks every font and marks those without them.
- **Text in an oval.** A rectangle inside an oval wastes its widest part. With each line as wide as the bubble is at that
  height, 61 of 164 bubbles got larger text and none got smaller.
- **Line breaks follow the language**: Polish words are divided by the Pyphen dictionary.
- **Moving a text was slow** as long as every change drew the whole page again (0.1-7.6 s). Now each text is a small
  transparent picture over the clean page, and saving a change takes 14-36 ms. The pictures come from the same code as
  the export, so the page looks the same in both.

## Translation with cloud models

As of December 2026 - names, limits and behaviour of these services change often.

- **Choice of model.** The first version used Llama 3.3 70B on Groq, and its Polish was weak. Nearly all translations of
  this project were made by Gemini Flash models.
- **Limits.** Free plans limit requests per minute and per day. The app keeps one ordered list of keys, with services and
  models mixed freely, and goes on to the next one. The error 429 has two meanings: a short pause (as long as the
  server says, or 65 s) or a daily limit (the key rests for an hour). 402 means that a prepaid balance is used up.
- **An overloaded model says so late.** Gemini 3.8 Flash answered 503 ("high demand") or 504 only after 1.5-4 minutes, and
  five keys with that model meant ten minutes of waiting for one page. The app now stops waiting after 120 s and skips
  the other keys with the same model, because the model is slow, not the key.
- **Thinking uses up the answer.** Thinking tokens count against the output limit, so the answer for a dense page came
  back cut off in the middle. Gemini 2.5 takes a thinking budget (0 = off), Gemini 3 and newer a level that cannot be
  switched off completely.
- **Settings can be ignored without a word.** Gemini 3.6 Flash, 3.5 Flash-Lite and newer do not use the temperature.
- **A model name is not a promise.** New Google projects get error 404 for the 2.5 models, and since 1 December 2026
  requests for gemini-2.5-flash are answered by a newer model without any error. To compare results later, save the
  model name the server reports, not the one you asked for.
- **Structured answers.** The JSON mode of Groq only promises valid JSON, the response schema of Gemini also the right
  fields. A single bubble can still come back empty, so it is asked for once more on its own.
- **Capital letters.** About 30% of lines written in capitals came back in ordinary letters. The app sets the case itself
  and leaves units such as "μg" alone.
- **Who is speaking** cannot be read from an English line, and Polish verbs need the speaker's gender. This remains work
  for the translator.
- **Getting a key.** Google AI Studio wants an account confirmed as an adult's. School and work accounts, or accounts
  with no age set, end on a page about the age requirement.

## A model on your own computer

Tested: Bielik 4.5B (Q4_K_M, a 2.9 GB file) in Ollama, GTX 1050 Ti with 4 GB, 16 GB of RAM.

- A quarter of the model did not fit on the card and ran on the processor. The speed was about 11 tokens per second.
- A page with 2 bubbles took about 15 s. A page with 6 bubbles failed on every try: the model began to repeat itself
  inside the JSON until Ollama stopped it (`token repeat limit reached`).
- Specialist words were often wrong, and the model also translated bubbles it had been given only as context.
- Asking again ended the same way, so the app does not repeat the request. It goes on to the next key and says what
  happened. The answers themselves are not patched in code: this is a limit of the hardware.

So a 4 GB card is enough for short pages. A 7-12B model for a card with 8 GB or more should do better, but was not
tested here.

## Correction memory and glossary

- **Similar is not the same.** The embedding model (all-MiniLM-L6-v2) gives about 0.7 to two lines that only share a topic.
  A threshold of 0.80 alone missed most of the useful matches. What worked was 0.67 together with at least 25% shared
  content words. From 0.90 up, no word test is needed.
- **Very short lines** (one or two words) are matched only when they are exactly the same.
- **One memory per project**, so that the voice of one series does not get into another.
- **Names belong in the glossary.** Whether a term was used has to be checked by its stem, because Polish inflects names.
  A missing term is put in by one short extra request.
- **Finding terms in corrections.** Comparing whole words missed most of them, because the same name appears with
  different endings. The new rule reads the change itself. Replayed on all corrections in the order they were made,
  it proposed 5 terms (4 of them right) instead of 3 (1 right).
- **Correcting the English text later** has to reach the memory too. Otherwise the misread line stays there as an example.
- **Automatic scores have a bias.** chrF++ measured against the translator's own final text favours the version that text
  was made from. Readers who compare two versions without knowing which is which do not have this problem.

## The Windows app

- **pywebview with WebView2 instead of Electron**: a few MB, because Windows already has the Edge engine, against about
  150 MB. The work is in the differences from a browser tab: links to other sites, F5, the right-click menu, downloads,
  the colour of the title bar and separate saved preferences. They are handled in `backend/app_window.py`.
- **The exe is a folder, not one file**, because one file would unpack about 2 GB at every start. It is not compressed
  with UPX: antivirus programs flag both more often. It has no code signature, so Windows SmartScreen warns about an
  unknown publisher.
- **The exe reads on the processor only.** A version for NVIDIA cards would be larger than the 2 GB GitHub allows for a
  file of a release, it would depend on the generation of the card, and the build machine has no card to test it on.
- **`Cannot send a request, as the client has been closed`** is huggingface_hub 1.x after a lost connection: it tries again
  with a connection it has already closed. The app loads a model from the disk first (`local_files_only=True`) and asks
  the internet only when it is not there.
- **Two downloads failed when they started together**, because two threads imported the same library for the first time.
  It is now imported once, in the main thread.
- **Small things in Windows**: `os.path.commonpath` raises an error for two drives; a folder name loses a dot or a space
  at its end; a `.bat` needs CRLF line ends; Notepad can add a BOM to a JSON file; a ZIP packed again by another program
  can hold Polish names in the old console encoding.
- **After an update the old look stayed for days**, because the browser engine kept the old styles. The server now sends
  `Cache-Control: no-cache` for the pages.

## Pages, local server, keys, tests

- **A server on 127.0.0.1 is not private by itself.** Any page open in the browser can send requests to it, and with DNS
  rebinding it can read the answers. The app checks the `Host` and `Origin` headers and refuses other sites.
- **API keys cannot be stored as a hash**, because they have to be sent. They are encrypted for the Windows account
  (DPAPI), and go into a backup only sealed with a password.
- **pdoc prints the values of module variables.** The documentation is therefore built with default settings and searched
  for secrets before it is published (`backend/scripts/build_docs.py`).
- **A test once overwrote the real settings.** Tests now work in their own temporary folders, and the last one checks that
  the user's files did not change ([`tests/README.md`](../tests/README.md)).
- **Zoomed in, the left part of the page could not be reached.** `justify-content: center` cuts off what overflows to the
  left. Automatic margins centre the page without that.
- **A page that never started**: a module with a top-level `await` can finish after `DOMContentLoaded`, so a start hung on
  that event does not run.
- **OK / Cancel does not fit a question with three answers.** Buttons that name the action do.

---

## Timeline

| 2026 | |
|---|---|
| March | first commit, a very simple pipeline, the database, scanning of folders |
| April - July | the OCR pipeline: turned boxes, the marker, slices, lines read twice |
| September | correction memory in the prompt, the first working editor, version 0.1.1 |
| 2-5 November | 0.2 - 0.3: Lettering, merge and split, second reading, page orientation off, list of keys, OCR self-test |
| 7-11 November | 0.4 - 0.5: AI redrawing as an add-on, Erase text, memory model loaded from the disk |
| 13-16 November | 0.6: the exe, the app in its own window |
| 22-29 November | 0.7 - 0.7.2: Polish interface, connected balloons, Gemini 3 settings, downloads with pause, local model, Crop page |
| 4 December | 0.7.3: changes after a tester's first run, a start guide with pictures, an uninstaller |
| 17 December | 0.8.0: security review, encrypted keys, automatic tests |
| 24 December | 0.8.1: Lettering rebuilt, editing on the page, pause and cancel for export / import |

## Still open

- Automatic lettering of a bubble with a long tail at its side: the text can stick out towards the tail. It has to be
  placed by hand in Lettering.
- Glowing white text on black is not erased cleanly.
- Colour webtoons and text over detailed art need more work by hand than black-and-white pages with white bubbles.
- The evaluation is small: one translator and a few comics.

Planned at the beginning and not built: a local vision model describing the scene, so that the translation would know who
is speaking; finding the bubbles first and reading each one separately (the page is still read as a whole, and only
doubtful places again); choosing a font similar to the original.
