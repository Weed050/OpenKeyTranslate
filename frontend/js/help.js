/**
 * @file frontend/js/help.js
 * @description In-app Help: one modal dialog explaining the markers, buttons and shortcuts of every page. Loaded as a
 * deferred CLASSIC script on every page (with css/help.css), so it works the same on module and non-module pages.
 *
 * Why a dialog and not a separate page: it opens over whatever you are doing and closes with Esc, the x button or a
 * click outside it - nothing on the page changes (no navigation, the open bubble and its unsaved text stay as they
 * were). The tooltips (title="...") stay the quick per-button hint; this is the place that explains how things fit
 * together (what a marker means, what goes into the memory, which button to use when).
 *
 * Entry points: "Help" in the sidebar footer, the "?" key (when not typing), and window.oktHelp.open(topicId) - the
 * editor's bubble list header has a "?" that opens the "markers" topic. Without a topic it opens the one that fits
 * the current page / view.
 *
 * The topics are grouped by the part of the app (GROUPS = folding groups in the list on the left; the group of the
 * open topic unfolds). Inside a topic everything is shown (a per-line "more" was tried and dropped - too fiddly).
 * Examples are SYNTHETIC drawings (inline SVG made here) - never pages of a real comic.
 *
 * Other languages (since 22.11.2026): the texts here are long HTML, so they are not keys of frontend/lang/<code>.json
 * like the rest of the interface. A language has its own content file instead: frontend/lang/help/<code>.js (an ES
 * module, loaded with import() when Help opens in that language): `text` = English short texts (example captions and
 * labels, group titles, the dialog's own words) -> translation, and `topics(kit)` = {id: {title, html}} built with the
 * same helpers (kit: key, mark, tag, items, EX = the examples with translated captions). A topic it lacks stays
 * English. When a topic here changes, change it in frontend/lang/help/pl.js too.
 */
(function () {
    let pack = null;                       // frontend/lang/help/<code>.js of the interface language (null = English)
    /** A short English text of this file in the interface language (example captions, labels, the dialog's words). */
    const L = (s) => (pack && pack.text && pack.text[s]) || s;
    const mark = (kind) => `<span class="status-mark ${kind}"></span>`;
    const tag = (text, warn) => `<span class="help-tag${warn ? " warn" : ""}">${text}</span>`;
    const key = (k) => `<kbd>${k}</kbd>`;
    const items = (rows) => `<dl class="help-list">${rows.map(([term, text]) => `<dt>${term}</dt><dd>${text}</dd>`).join("")}</dl>`;

    /* ---------- synthetic before / after pictures (a white "page" with black ink - the same in both themes) ---------- */
    const INK = "#1d1d1f";
    const svg = (body, w = 120, h = 90) =>
        `<svg class="help-ex-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`;
    const txt = (x, y, s, size = 8.5) =>
        `<text x="${x}" y="${y}" font-size="${size}" font-family="Arial, sans-serif" font-weight="700" fill="${INK}" text-anchor="middle">${s}</text>`;
    const txtLeft = (x, y, s, size = 9) => txt(x, y, s, size).replace("middle", "start");
    const oval = (cx = 60, cy = 45, rx = 46, ry = 32, fill = "#fff") =>
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${INK}" stroke-width="2"/>`;
    const tone = `<defs><pattern id="hx-tone" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="0.9" fill="#777"/></pattern></defs>
        <rect width="120" height="90" fill="url(#hx-tone)"/>`;
    const dashed = (x, y, w, h, colour = "#2f7de1") =>
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${colour}" stroke-width="1.4" stroke-dasharray="3 2"/>`;
    /** lettering over a busy background: a white rim keeps it readable (as on real pages) */
    const txtRim = (x, y, s, size = 10, fill = INK, rim = "#fff") =>
        `<text x="${x}" y="${y}" font-size="${size}" font-family="Arial, sans-serif" font-weight="700" fill="${fill}" stroke="${rim}" stroke-width="2.4" paint-order="stroke" text-anchor="middle">${s}</text>`;
    const speedLines = `<defs><pattern id="hx-speed" width="5" height="90" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><rect width="1.2" height="90" fill="#555"/></pattern></defs>
        <rect width="120" height="90" fill="url(#hx-speed)"/>`;
    /** panels: [{label, svg}] side by side; arrow = "before -> after" (else a plain comparison) */
    const example = (caption, panels, arrow = false) => `
        <figure class="help-example">
            <div class="help-ex-row">${panels.map((p) => `<div class="help-ex-panel">${p.svg}<span>${L(p.label)}</span></div>`)
                .join(arrow ? '<span class="help-ex-arrow">&rarr;</span>' : "")}</div>
            <figcaption>${L(caption)}</figcaption>
        </figure>`;

    // built again once a language file is loaded (the captions go through L)
    const buildExamples = () => ({
        // Settings > OCR: "Also erase text the OCR missed inside white bubbles"
        missedText: example("The OCR read two of three lines (blue box). <b>Off</b>: only what it read is erased, the third line stays on the page. <b>On</b>: dark marks left inside the white bubble are erased too - never its outline.", [
            { label: "Page + OCR box", svg: svg(oval() + txt(60, 36, "WAIT FOR") + txt(60, 48, "ME, I'M") + txt(60, 60, "COMING!") + dashed(28, 28, 64, 23)) },
            { label: "Off", svg: svg(oval() + txt(60, 60, "COMING!")) },
            { label: "On", svg: svg(oval()) },
        ]),
        // Settings > OCR: cleaning method Letters / Rectangle
        cleaningMethod: example("A bubble on a screentone, the text close to its outline. <b>Letters</b> erases only the letters. <b>Rectangle</b> fills the text box - it cuts into the outline and leaves a white patch on the tone.", [
            { label: "Page", svg: svg(tone + oval(60, 45, 40, 30) + txt(60, 40, "HEY, LISTEN", 9) + txt(60, 53, "TO ME!!", 9)) },
            { label: "Letters", svg: svg(tone + oval(60, 45, 40, 30)) },
            { label: "Rectangle", svg: svg(tone + oval(60, 45, 40, 30) + `<rect x="22" y="31" width="76" height="27" fill="#fff"/>`) },
        ]),
        // Settings > OCR: bubble order
        bubbleOrder: example("The same page, numbered for a Japanese manga (right to left: the right bubble first) and for a western comic (left to right). The number = the order the AI reads the bubbles in.", [
            { label: "Right to left", svg: svg(oval(30, 26, 22, 14) + oval(90, 22, 22, 14) + oval(60, 66, 30, 15)
                + txt(90, 25, "1", 10) + txt(30, 29, "2", 10) + txt(60, 69, "3", 10)) },
            { label: "Left to right", svg: svg(oval(30, 26, 22, 14) + oval(90, 22, 22, 14) + oval(60, 66, 30, 15)
                + txt(30, 29, "1", 10) + txt(90, 25, "2", 10) + txt(60, 69, "3", 10)) },
        ]),
        // Editor toolbar: clean tools on a box border
        cleanTools: example("A caption box with leftover specks; the dashed area crosses its border. <b>Clean area</b> removes only the specks - the border stays. <b>Fill with background</b> paints the whole area in the colour around it, so the piece of border inside goes too. <b>Ellipse</b> (Shape) touches only the oval inside the area - its corners are safe.", [
            { label: "Page + area", svg: svg(`<rect x="14" y="22" width="92" height="50" fill="#fff" stroke="${INK}" stroke-width="2"/>`
                + `<circle cx="40" cy="30" r="1.6" fill="${INK}"/><circle cx="52" cy="28" r="1.3" fill="${INK}"/><rect x="62" y="27" width="5" height="2" fill="${INK}"/>`
                + dashed(32, 14, 44, 22, "#e0752f")) },
            { label: "Clean area", svg: svg(`<rect x="14" y="22" width="92" height="50" fill="#fff" stroke="${INK}" stroke-width="2"/>`) },
            { label: "Fill with background", svg: svg(`<rect x="14" y="22" width="92" height="50" fill="#fff" stroke="${INK}" stroke-width="2"/><rect x="32" y="14" width="44" height="22" fill="#fff"/>`) },
        ]),
        // Lettering / Settings > Text & fonts: follow the bubble's shape
        bubbleShape: example("The same translation in an oval bubble. <b>Off</b>: the text fits a rectangle inside the oval. <b>On</b>: every line is as wide as the bubble at its height - short lines at the top and bottom, a long one in the middle, so the letters can be bigger.", [
            { label: "Off", svg: svg(oval(60, 45, 50, 36) + txt(60, 35, "NIE SĄDZIŁEM,", 7) + txt(60, 44, "ŻE JESZCZE", 7) + txt(60, 53, "WRÓCISZ!", 7)) },
            { label: "On", svg: svg(oval(60, 45, 50, 36) + txt(60, 33, "NIE", 9.5) + txt(60, 46, "SĄDZIŁEM, ŻE", 9.5) + txt(60, 59, "WRÓCISZ!", 9.5)) },
        ]),
        // Lettering > several texts: a table of contents before / after "Left edges on one line" + "Equal gaps"
        lineUp: example("A table of contents: the texts stand where the original ones did, each a little elsewhere. Click the one that stands right, add the others with Shift+click, then <b>Left edges on one line</b> and <b>Equal gaps</b>. The others go to the text picked first; the top and the bottom text stay at their heights.", [
            { label: "Before", svg: svg(txtLeft(16, 20, "1. POWRÓT") + txtLeft(24, 38, "2. LATARNIA") + txtLeft(12, 62, "3. SZTORM") + txtLeft(20, 78, "4. ŚWIT")) },
            { label: "Lined up, equal gaps", svg: svg(`<path d="M10.5 4V86" stroke="#e0218a" stroke-width="1"/>` + txtLeft(12, 20, "1. POWRÓT") + txtLeft(12, 39.3, "2. LATARNIA") + txtLeft(12, 58.7, "3. SZTORM") + txtLeft(12, 78, "4. ŚWIT")) },
        ], true),
        // How to fix > text not erased well: which clean tool for which background
        whichCleanTool: example("What is under the letters decides the tool. <b>Plain bubble</b>: the automatic erase almost always works; leftovers - <b>Clean area</b>. <b>Screentone</b> (dots) or the <b>edge of a black area</b>: <b>Erase text</b> - it continues the dots / the edge under the letters. <b>Speed lines, a drawing</b>: <b>Redraw (AI)</b> over the whole area (optional add-on).", [
            { label: "Plain bubble &rarr; automatic / Clean area", svg: svg(oval() + txt(60, 42, "HEY, YOU!", 10) + txt(60, 55, "WAIT!", 10)) },
            { label: "Screentone &rarr; Erase text", svg: svg(tone + txtRim(60, 42, "SUDDENLY,") + txtRim(60, 55, "SILENCE...")) },
            { label: "Black area edge &rarr; Erase text", svg: svg(`<rect x="0" y="0" width="58" height="90" fill="${INK}"/>`
                + txtRim(60, 42, "THE NEXT", 10, "#fff", INK) + txtRim(60, 55, "MORNING", 10, "#fff", INK)) },
            { label: "Speed lines, drawing &rarr; Redraw (AI)", svg: svg(speedLines + txtRim(60, 42, "PHASE 01", 11) + txtRim(60, 56, "LANDING", 11)) },
        ]),
        // How to fix > bubbles in pieces: two outlines over one text -> Shift+click + Merge
        mergePieces: example("One text read as two bubbles (two outlines, two numbers). Click one piece, <b>Shift</b>+click the other on the page or in the list, then <b>Merge...</b>: the preview shows the joined text in reading order before anything changes.", [
            { label: "Read in two pieces", svg: svg(txt(28, 42, "THE", 10) + txt(76, 42, "DREAM WAS", 10) + txt(28, 56, "SO", 10) + txt(76, 56, "WORN OUT,", 10)
                + dashed(12, 31, 32, 30) + dashed(46, 31, 62, 30)
                + `<text x="14" y="29" font-size="7" font-family="Arial" fill="#2f7de1">2</text><text x="48" y="29" font-size="7" font-family="Arial" fill="#2f7de1">1</text>`) },
            { label: "After Merge", svg: svg(txt(28, 42, "THE", 10) + txt(76, 42, "DREAM WAS", 10) + txt(28, 56, "SO", 10) + txt(76, 56, "WORN OUT,", 10)
                + dashed(10, 31, 100, 30, "#2f9e5a") + `<text x="12" y="29" font-size="7" font-family="Arial" fill="#2f9e5a">1</text>`) },
        ], true),
        // How to fix > tall pages: the same strip fitted to the height and to the width
        fitWidth: example("A webtoon strip in the editor. <b>Fit height</b> (the default) shows all of it - a ribbon too narrow to read. <b>Fit width</b> makes it as wide as the view; scroll down with the mouse wheel.", [
            { label: "Fit height", svg: svg(`<rect width="120" height="90" fill="#e9e9ee"/><rect x="56" y="4" width="8" height="82" fill="#fff" stroke="#999" stroke-width="0.6"/>`
                + [12, 30, 52, 70].map((y) => `<rect x="57.5" y="${y}" width="5" height="1.6" fill="${INK}"/>`).join("")) },
            { label: "Fit width", svg: svg(`<rect width="120" height="90" fill="#e9e9ee"/><rect x="12" y="0" width="96" height="90" fill="#fff" stroke="#999" stroke-width="0.6"/>`
                + oval(60, 30, 34, 16) + txt(60, 33, "WHERE AM I?", 8) + oval(60, 70, 30, 14) + txt(60, 73, "...A DREAM?", 8)) },
        ], true),
        // Settings > correction memory: the similarity threshold as a scale
        threshold: `<figure class="help-example">${svg(`
            <line x1="10" y1="40" x2="230" y2="40" stroke="#999" stroke-width="2"/>
            ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${10 + v * 220}" y1="36" x2="${10 + v * 220}" y2="44" stroke="#999"/>${txt(10 + v * 220, 56, v, 7)}`).join("")}
            <rect x="${10 + 0.67 * 220}" y="22" width="${0.33 * 220}" height="36" fill="#2f9e5a" opacity=".12"/>
            <line x1="${10 + 0.67 * 220}" y1="18" x2="${10 + 0.67 * 220}" y2="62" stroke="#2f9e5a" stroke-width="2" stroke-dasharray="3 2"/>
            ${txt(10 + 0.67 * 220, 14, "threshold 0.67", 7)}
            <circle cx="${10 + 0.43 * 220}" cy="40" r="4" fill="#999"/>${txt(10 + 0.43 * 220, 74, "0.43: WHERE IS THE ESCAPE POD?", 6.5)}
            <circle cx="${10 + 0.77 * 220}" cy="40" r="4" fill="#2f9e5a"/>${txt(10 + 0.77 * 220, 84, "0.77: I WON'T LET YOU GET AWAY!", 6.5)}
            `, 240, 92)}<figcaption>${L("Stored line: <i>I WON'T LET YOU ESCAPE!</i> A new line right of the threshold gets that correction as an example; one left of it does not. Lower threshold = the green area grows: more examples, also less fitting ones.")}</figcaption></figure>`,
    });
    let EXAMPLES = buildExamples();

    /* Topic groups = the parts of the app, in the list on the left (a group folds; the group of the open topic is open) */
    const GROUPS = [
        { title: "Start", topics: ["start", "local-model", "keys"] },
        { title: "How to fix...", topics: ["fix-erase", "fix-bubbles", "fix-missed", "fix-fit", "fix-translation", "fix-tall"] },
        { title: "Projects & pages", topics: ["pages", "stages"] },
        { title: "Editor", topics: ["markers", "bubble", "toolbar", "lettering", "saving"] },
        { title: "Memory & glossary", topics: ["memory", "glossary"] },
        { title: "Settings & history", topics: ["settings", "settings-memory", "ab", "settings-ocr"] },
    ];

    const TOPICS = [
        {
            id: "start", title: "Getting started",
            html: `
                <p>OpenKeyTranslate translates manga / webtoon pages EN &rarr; PL. OCR, cleaning the image and typesetting
                run on this computer; only the extracted text is sent to the translation provider (your own key).</p>
                <ol class="help-steps">
                    <li><b>Projects</b>: create a project from a folder with the chapter folders.</li>
                    <li><b>Pages list</b> (click a project): import chapters, open a page.</li>
                    <li><b>Run OCR + translation</b> on the page, then go through the bubbles one by one in the editor and fix the translations.</li>
                    <li>Every fix you save goes into the <b>correction memory</b> and is shown to the AI as an example on later pages.</li>
                    <li>Switch to <b>Lettering</b> (button under the image) to place the text where you want it.</li>
                    <li><b>Export pages</b> from the pages list when a chapter is done (or <b>Export page</b> in the editor).</li>
                </ol>
                <p>Hover any button for a short tooltip. Press ${key("?")} anywhere (outside a text field) to open this help;
                ${key("Esc")}, the &times; button or a click outside closes it and leaves everything as it was.</p>
                <p>Something did not come out right (text not erased, a bubble in pieces, a line missing, the translation
                does not fit)? The group <b>How to fix...</b> on the left has a recipe for each, step by step.</p>
                <p class="text-muted">After a start the window opens in a few seconds and the OCR model keeps loading in the
                background (a notice in the bottom-left corner counts down; the first start downloads it, with Pause / Resume).
                Meanwhile everything works except reading pages. The project list has <b>Getting started</b> with the first steps.</p>`,
        },
        {
            id: "local-model", title: "Local model (Ollama)",
            html: `
                <p>Instead of a key, a language model can translate on this computer: no key, no limits, no internet, and
                the text never leaves the computer. The price is speed and quality - both depend on the graphics card.
                The app talks to it like to any <b>OpenAI-compatible</b> server, so there is no separate provider for it.</p>
                <ol class="help-steps">
                    <li>Install <b>Ollama</b> (ollama.com). It runs in the background (an icon in the tray).</li>
                    <li>Download a model in a terminal (cmd / PowerShell): <code>ollama pull &lt;name&gt;</code>. Pick it by the
                        memory of the graphics card (VRAM) - the model file plus about 1 GB must fit there:
                        <span class="help-if"><b>4 GB</b> (e.g. GTX 1050 Ti): a model of about 4B in Q4, e.g. the Polish Bielik 4.5B -
                            <code>ollama pull hf.co/second-state/Bielik-4.5B-v3.0-Instruct-GGUF:Q4_K_M</code> (2.9 GB). Short pages only - see the limits below.</span>
                        <span class="help-if"><b>8 GB or more</b>: a 7-12B model in Q4 (a file of about 4.5-7 GB) - clearly better.</span>
                        <span class="help-if"><b>No NVIDIA / AMD card</b>: it runs on the processor - minutes per page.</span></li>
                    <li><code>ollama list</code> shows the exact name of the model.</li>
                    <li>Settings &rsaquo; Translation &amp; API keys &rsaquo; <b>+ Add key</b>: provider <b>OpenAI-compatible</b>,
                        address <i>Ollama (local)</i> from the list (<code>http://localhost:11434/v1</code>), key empty, model =
                        the name from <code>ollama list</code> (<b>Models</b> lists them). Press <b>Test</b>.</li>
                    <li>Running from source with the GPU build of the OCR: Settings &rsaquo; OCR engine &rsaquo; <b>CPU</b>, so the
                        OCR does not take the card's memory from the model (the Windows app reads on the processor anyway).</li>
                </ol>
                ${items([
                    ["Does it fit on the card?", `While a page is translated, <code>ollama ps</code> in a terminal: PROCESSOR
                        <i>100% GPU</i> = the whole model is on the card. <i>25%/75% CPU/GPU</i> = part of it did not fit and runs
                        on the processor - several times slower.`],
                    ["Context", `Ollama's default context (4096 tokens) is enough for a usual manga page (a page with 6 bubbles
                        is about 1,300 tokens of request). Very dense pages: <code>setx OLLAMA_CONTEXT_LENGTH 8192</code>, then
                        quit Ollama in the tray and start it again - it takes more of the card's memory.`],
                    ["Key order", `A key higher in the list translates first. A cloud key below the local one takes over by
                        itself when the local model fails; to try the local model alone, switch the others off.`],
                    ["\"The model got stuck\"", `The model kept repeating itself until Ollama cut it off. Trying again usually
                        ends the same way, so the app does not retry it - a bigger model or a cloud key helps, or type the
                        translation in yourself.`],
                    ["LM Studio", `The same way: load a model, start its local server, address <i>LM Studio (local)</i>
                        (<code>http://localhost:1234/v1</code>).`],
                ])}
                <h4>Limits - measured on a GTX 1050 Ti (4 GB) with Bielik 4.5B Q4_K_M</h4>
                <p>A page with 2 bubbles: about 15 s. A quarter of the model did not fit on the card (about 11 tokens/s). A
                page with 6 bubbles got stuck on every try: the model wrote apostrophes as <code>\\u0027</code> and then repeated
                <code>\\u0022</code>. Medical words were often wrong (<i>blood ammonia</i> &rarr; <i>krewna moczan</i>), and the
                model translated every bubble it was given, also the ones sent only as context. Small models do not keep the
                answer format reliably and know less - the free cloud keys translate better; a local model is the option
                for working offline and without limits.</p>`,
        },
        {
            id: "fix-erase", title: "Text not erased well",
            html: `
                <p>Leftovers of the English letters, a white patch on a pattern, a smeared drawing. The cleaning tools sit in
                the toolbar after Re-OCR: the button shows the tool used last, the arrow next to it lists all of them. Each
                one works on an area you drag over the page.</p>
                ${EXAMPLES.whichCleanTool}
                <ol class="help-steps">
                    <li>Press <b>Original</b> to see what was under the text, then <b>Original</b> again to come back.</li>
                    <li>Was the drawing smeared by the automatic erase (text over artwork or a pattern)? Select that bubble and
                        press <b>Erase: auto</b> - it becomes <b>Erase: off</b> and the original pixels come back. The bubble
                        is still translated and lettered.</li>
                    <li>Pick the tool by what is under the letters (the pictures above):
                        <span class="help-if">plain bubble, leftovers or ghosts &rarr; <b>Clean area</b>;</span>
                        <span class="help-if">screentone (dots), the edge of a black or white area &rarr; <b>Erase text</b>;</span>
                        <span class="help-if">speed lines, a detailed drawing, a photo-like background &rarr; <b>Redraw (AI)</b> (install it once in Settings &rsaquo; Add-ons, 196 MB).</span></li>
                    <li>Drag the area a bit larger than the letters. In an oval bubble choose <b>Shape: Ellipse</b> first (top
                        of the tool list), so the corners of the area do not touch the bubble's outline.</li>
                    <li>Look at the result (zoom in). Not good? <b>Undo clean</b> takes the last area back (with several, a
                        list: point at one to see it, click to undo just that one). Then try the next tool from step 3.
                        <span class="help-if">Erase text left white spots on speed lines &rarr; Undo clean, then Redraw (AI) over the same area.</span>
                        <span class="help-if">Redraw (AI) made a fine screentone a smooth grey patch &rarr; Undo clean, then Erase text.</span></li>
                    <li>Still a small trace? <b>Fill with background</b> paints the area in the colour around it - fine on a
                        plain background, visible on a pattern.</li>
                </ol>
                <p class="text-muted">Your areas are kept by Rebuild image and Re-OCR; Export uses the cleaned page. All of
                this happens on your computer - the image is never sent anywhere.</p>`,
        },
        {
            id: "fix-bubbles", title: "Bubbles in pieces or glued together",
            html: `
                <p class="help-symptom">One text read as two or more bubbles</p>
                ${EXAMPLES.mergePieces}
                <ol class="help-steps">
                    <li>Click the first piece (on the page or in the list).</li>
                    <li>${key("Shift")}+click the other pieces - they get an orange stripe.</li>
                    <li><b>Merge...</b> (in the bar that appears) &rarr; check the joined text and its order in the preview &rarr; Merge.
                        <span class="help-if">Two neighbours in the list: <b>Merge with &uarr;</b> / <b>&darr;</b> in the bubble panel does it in one click.</span>
                        <span class="help-if">The merged text is translated again when the box in the dialog is ticked (default: Settings &rsaquo; Editor).</span></li>
                </ol>
                <p class="help-symptom">Two bubbles read as one</p>
                <ol class="help-steps">
                    <li>Select the bubble, press <b>Split...</b>.</li>
                    <li>Click the lines that belong to the OTHER bubble (or drag a box around them).</li>
                    <li>Choose what happens to the translation: divide it automatically, choose the cut yourself, or translate both parts again.</li>
                </ol>
                <p class="help-symptom">A line in the wrong bubble</p>
                <ol class="help-steps">
                    <li><b>Split...</b> on the bubble that has it, click that line.</li>
                    <li><b>Move the picked lines to</b> &rarr; the bubble it belongs to (on a page with many bubbles the nearest ones are at the top of the list). Its part of the translation goes with it.</li>
                </ol>
                <p class="help-symptom">Bubbles in the wrong order</p>
                <p><b>Move bubble up the list / Move bubble down the list</b> in the bubble panel, or <b>Order</b> in the toolbar for the whole page (right to
                left for Japanese manga). The order is what the AI reads, so it matters for the translation.</p>`,
        },
        {
            id: "fix-missed", title: "Text missing or read wrong",
            html: `
                <p class="help-symptom">A line of a bubble is missing (tag ${tag("check text", true)} or you see it on the page)</p>
                <ol class="help-steps">
                    <li>Select the bubble, press <b>Re-OCR bubble</b> - the whole bubble is read again as one piece.</li>
                    <li>Still missing? <b>Set area &amp; re-OCR</b> and drag over the whole bubble: exactly that area is read.</li>
                    <li>The dialog shows the text before and now: <b>Keep the translation</b> or <b>Translate again</b>
                        (<b>Put the old text back</b> undoes the re-read).</li>
                </ol>
                <p class="help-symptom">A whole bubble or caption was not found</p>
                <ol class="help-steps">
                    <li><b>Add bubble</b> in the toolbar, drag a rectangle around the text. It is read and translated.</li>
                </ol>
                <p class="help-symptom">Sound effects and drawn lettering (BANG, DOKI...)</p>
                <p>Big hand-drawn letters, rotated or broken by the artwork, are not text for the OCR - it does not see them,
                and that is normal. Many translations leave them as they are or put a small translation next to them. To
                translate one anyway: <b>Add bubble</b> around it; when nothing is read you type the text and choose what
                it is: <b>Translate it</b> (the English text, the AI translates it), <b>No translation</b> (you type the
                translation yourself), <b>Polish text</b> (already the translation, drawn as typed) or <b>Translator's
                note</b> (your own addition - drag the rectangle over an empty spot). Nothing is erased for such a bubble -
                remove the drawn letters with <b>Redraw (AI)</b> if you want them gone (see <b>Text not erased well</b>).</p>
                <p class="help-symptom">A word read wrong (L/I, 0/O, a missing letter)</p>
                <p><b>Edit</b> next to the original text, fix it, then <b>Keep the translation</b> or <b>Translate again</b>.</p>`,
        },
        {
            id: "fix-fit", title: "The translation does not fit",
            html: `
                <ol class="help-steps">
                    <li>Switch to <b>Lettering</b> (the switch under the image) and click the bubble's text box.</li>
                    <li>A <b>red box</b> = the text does not fit. Try first <b>Fit to bubble</b>: the box becomes the whole
                        inside of the bubble.</li>
                    <li>Still red? Drag the box's corners or sides bigger, or pick a smaller fixed size.
                        <span class="help-if">Box to the text (in the message in the panel) = the box as big as the text needs.</span></li>
                    <li>Lines break badly? Put your own breaks in <b>Lines</b> (Enter where a new line should start).</li>
                    <li>Nothing helps: <b>double-click</b> the text and shorten it - a bubble is not a book.</li>
                </ol>`,
        },
        {
            id: "fix-translation", title: "Translation failed, empty or slow",
            html: `
                ${items([
                    [`<span class="help-danger">(no AI translation)</span>`, `The model answered nothing for this bubble or the
                        request failed. <b>Translate bubble</b> in the bubble panel (one bubble) or <b>Translate page</b> in the
                        toolbar (it asks what: the bubbles with the AI text - your edits are kept - or all of them).`],
                    ["\"No key could translate...\"", `Settings &rsaquo; Translation &amp; API keys &rsaquo; <b>Test</b> next to each key.
                        <i>limit reached</i>: wait (free keys have a limit per minute and per day - Google's day ends at 09:00
                        in Poland) or add a second key: Groq and Gemini keys can be mixed and take over from each other.
                        <i>rejected</i>: the key was deleted or mistyped - paste it again.`],
                    ["A page takes long", `While it runs, the page shows what is going on: reading the text (with how far down
                        the page), translating (which key it waits for), erasing. A free key that hit its per-minute limit
                        rests about a minute - the next key switched on is used meanwhile. OCR on a processor takes 10-60 s
                        for a manga page and a few minutes for a long webtoon strip (Settings &rsaquo; OCR engine: the
                        mobile detection model is about 3x faster); the first page after a start can take longer.
                        A slow translation server (an overloaded model answers only after minutes): the bar above the
                        page shows how long it has waited (a Gemini request gives up after 2 minutes) and <i>Stop</i>.
                        You can go on working on the page meanwhile - bubbles you change keep your version. If it fails,
                        the reason stays in that bar until you close it. After one key waited in vain like that, your other
                        keys with the SAME model are not tried for that request (the server is slow for the model, they
                        would only wait too) - keys with another model are. "503 high demand" or "504 DEADLINE_EXCEEDED"
                        in the log = the provider's server is overloaded, not a ban of your key.`],
                    ["\"The model got stuck repeating itself\"", `A local model (Ollama) repeated itself until its server cut
                        the answer off. Trying again usually ends the same way: a bigger model or a cloud key helps (a key
                        switched on below the local one takes over by itself). See <b>Local model (Ollama)</b>.`],
                    ["The translation is wrong", `Fix it and save: the fix goes into the correction memory and the AI sees it
                        as an example on similar lines later. A name or term that must always be the same: the
                        <b>Glossary</b>.`],
                    ["No internet", `Only translation needs internet (and, once, the download of the models on the first
                        start). Without it projects, OCR, cleaning, editing, lettering and export work; a translation ends with
                        "no connection" and the page keeps its OCR result.`],
                ])}`,
        },
        {
            id: "fix-tall", title: "Webtoon: very tall pages",
            html: `
                ${EXAMPLES.fitWidth}
                <ol class="help-steps">
                    <li><b>More &#9662;</b> &rsaquo; <b>Fit width</b> (or the button in the tip the editor shows on the first
                        tall page). The editor keeps fitting the width on every page of this project until you choose
                        <b>Fit height</b> or zoom yourself.</li>
                    <li>Mouse wheel = scroll down the page; ${key("Ctrl")}+wheel = zoom at the mouse pointer; hold the
                        middle button and drag = move the page, also past its edge.</li>
                    <li>Picking a bubble in the list scrolls the page to it.</li>
                    <li>A scanlation notice on the first or last strip of a chapter: <b>More &#9662;</b> &rsaquo;
                        <b>Crop page...</b>, click where the comic starts (or ends) and cut everything above (or below) -
                        left out of the export, not translated.</li>
                </ol>
                <p class="text-muted">The OCR reads a tall page in parts (the progress while it runs says which part); the
                OCR debug view (Settings &rsaquo; Editor) shows where it was cut.</p>`,
        },
        {
            id: "markers", title: "Bubble list markers",
            html: `
                <p>The marker at the right end of a row tells you what happened to that bubble. It is read from the page
                file, so it is still there after a reload.</p>
                ${items([
                    [`${mark("edited")} Edited`, `Your saved text differs from the AI draft. It is in the page, and it is
                        also stored in the correction memory as a "corrected" example (unless it is shorter than the
                        minimum word count in Settings, or a duplicate).`],
                    [`${mark("accepted")} Accepted`, `You moved on (arrow keys, the &larr; / &rarr; buttons, or Save) without
                        changing the AI text. Recorded in the page file only, as "reviewed" for the evaluation -
                        <b>nothing goes to the memory</b>. Gone again when the bubble is retranslated to a different text.`],
                    [`${mark("unsaved")} Unsaved`, `You are typing in this bubble and it is not saved yet. Save,
                        ${key("Ctrl")}+${key("Enter")} or moving to another bubble saves it. Leaving the page asks first.`],
                    [`<span class="help-none">no marker</span>`, `Not looked at yet (or retranslated since).`],
                ])}
                <p>The list header counts them: ${mark("edited")} edited, ${mark("accepted")} accepted, and how many are left.
                <b>Accept page</b> under the image gives the Accepted marker to every bubble left at once - see
                <b>Page stages &amp; review</b>.</p>
                <h4>Tags in a row</h4>
                ${items([
                    [tag("check text", true), `Dark pixels inside the bubble are not covered by the OCR text - some text may be
                        missing. Try <b>Re-OCR bubble</b> or <b>Set area &amp; re-OCR</b>.`],
                    [tag("re-read"), `The bubble was read again as a whole because the first pass missed lines.`],
                    [tag("text fixed"), `The source text was cleaned up automatically or edited by you. Hover it for the raw OCR;
                        <b>Use raw OCR</b> puts the raw text back.`],
                    [`<span class="help-none">skipped (&hellip;)</span>`, `Not translated (page number, symbols, or skipped by you):
                        the original pixels stay on the page. <i>ignored text</i> = it matches Settings &gt; OCR: ignored text
                        (a watermark, a site name) - its letters are still erased like a watermark; <b>Erase: off</b> keeps
                        them. <i>cut off</i> = it lies in the part of the page removed with <b>Crop page</b>.
                        <b>Unskip</b> (the same button, once skipped) undoes it.`],
                    [`<span class="help-danger">(no AI translation)</span>`, `The model returned nothing for this bubble. Use
                        <b>Translate bubble</b> or type your own text.`],
                    [tag("translator's note") + " / " + tag("Polish text"), `A bubble you added with your own text (Add bubble,
                        nothing read): it goes onto the page as typed, it is never translated and not stored in the memory.`],
                    [`<span class="help-stripe"></span> Orange stripe`, `Picked for merging (${key("Shift")}+click).`],
                ])}
                <h4>On the page image</h4>
                <p>Every bubble has an outline with its number (the reading order). The selected bubble is highlighted;
                a dashed orange outline marks a bubble picked for merging.</p>`,
        },
        {
            id: "saving", title: "Saving & memory",
            html: `
                ${items([
                    ["Save / Ctrl+Enter", `Writes the text into the page. If it differs from the AI draft it also becomes a
                        memory correction, used as an example for similar lines later. If you fixed the same term the same
                        way more than once, an "Add to glossary?" box may pop up.`],
                    ["Moving to another bubble", `Saves your edit first (a failed save keeps you on the bubble). An unchanged
                        bubble becomes ${mark("accepted")} Accepted.`],
                    ["Reset to AI / Undo", `Only change the text box (AI draft / the text it had when opened). Nothing is
                        saved until you save or move on.`],
                    ["Approve to memory", `Only shown when Settings &rsaquo; Memory &rsaquo; "Allow approving unchanged
                        translations" is on. Stores an <b>unchanged</b> AI translation as an "approved" example. Moving on
                        never does that.`],
                    ["Used from memory", `The panel under the text box: which memory examples and glossary terms the AI got
                        for this bubble. "open in memory &#8599;" opens that entry on the Memory page in a new tab, to edit or
                        delete it.`],
                ])}
                <p>Wrong entries can be fixed later on the <b>Memory</b> page (edit, delete, find &amp; replace).</p>`,
        },
        {
            id: "bubble", title: "Editor: bubble panel",
            html: items([
                ["Double-click on the page", `Opens the translation of that bubble in a small field right on the page - in Translate and in Lettering, without going to the panel. ${key("Ctrl")}+${key("Enter")} or a click beside it saves, ${key("Esc")} leaves the text as it was, ${key("Enter")} = a new line. It is the same translation as in the panel: the change counts as your correction and goes to the memory the same way.`],
                ["Delete", "Removes the bubble from the page (OCR false positives). The clean image is rebuilt without it."],
                ["Edit (original text)", "Fix an OCR mistake in the English source. Use raw OCR undoes the automatic cleanup. Afterwards a dialog shows the text before and now and asks: <b>Keep the translation</b> (the default, on the right) or <b>Translate again</b> (a yellow note in the panel then reminds you that the text changed; <b>It fits</b> hides it). \"Do this every time\" in the dialog, or Settings &gt; Editor, stops the question. A memory correction of this bubble that was not used yet moves to the fixed English line, so the memory does not keep the misread one."],
                ["Translate bubble", "Translates only this bubble again; its neighbours are sent as context, memory and glossary apply. Asks first if you edited it."],
                ["Re-OCR bubble", "Reads the whole bubble interior again as one crop - finds lines the page pass missed. Same text = a message at the top (the translation is kept). A different text = a dialog with <b>Before</b> / <b>Now</b> (changed words marked) and three answers: <b>Keep the translation</b> (the default), <b>Translate again</b>, or <b>Put the old text back</b> (undoes the re-read: text, box and lines)."],
                ["Set area &amp; re-OCR", "Draw the area yourself when the detected box misses a line; exactly that area is read. The same dialog as Re-OCR bubble afterwards."],
                ["Move bubble up / down the list", "Moves the bubble one place up / down the bubble list - the list is the reading order, so it is read and translated one place earlier / later (its number changes, not its place on the page)."],
                ["Merge with &uarr; / &darr;", `Joins the bubble with its neighbour in the list. Any bubbles: ${key("Shift")}+click them on the page or in the list, then <b>Merge...</b> (preview with the order first). The merged bubble is not translated again unless you tick it in the dialog (ticked by default: Settings &gt; Editor).`],
                ["Split...", "The OCR glued two bubbles (or map labels) together: click the lines of the new bubble on the page - or drag a box around several of them (small text at a low zoom). The dialog asks what happens to the translation: <b>Divide automatically</b> (by sentences; one sentence: at a comma or conjunction, BUT &rarr; ALE - a part that could not be divided cleanly is tagged <b>check translation</b>), <b>Choose where to cut</b> (click the word the second part starts with - no request, no tag) or <b>Translate both parts again</b> (one request each; the parts show <i>Translating...</i> meanwhile). <b>Move the picked lines to</b> an existing bubble instead: for a line the OCR put into the wrong bubble - it goes there with its part of the translation."],
                ["Google &#8599;", "Next to Edit: opens the English text in Google Translate in your browser - a second opinion to compare with the AI draft. Needs internet and sends the text to Google; nothing comes back into the app."],
                ["Copy (icon)", `Next to Google: copies the English text of the bubble to the clipboard - e.g. to translate it yourself in any AI chat when no key works, then type the answer in. ${key("Shift")}+click copies the whole page: every bubble that is not skipped, numbered like the list.`],
                ["Skip / Unskip", "Skip = do not translate this bubble and put the original pixels back (page numbers, junk). A skipped bubble shows <b>Unskip</b> in the same place: it is translated again and its text erased."],
                ["Spellcheck", "Polish spellcheck in the text box, on / off."],
                ["Erase: auto / off", "<b>off</b> = the bubble stays translated and lettered, but its ORIGINAL pixels come back - for when the automatic erase smeared the drawing (text over screentone or artwork). Then remove the letters yourself with the clean tools, best <b>Erase text</b>. The panel shows \"original letters kept\". Pressing it again erases the letters automatically again. Kept by Re-OCR for the same text."],
                ["Save, &larr; / &rarr;", "See <b>Saving &amp; memory</b>. At the first / last bubble the arrows go to the previous / next page."],
            ]),
        },
        {
            id: "toolbar", title: "Editor: page toolbar",
            html: items([
                ["&larr; / &rarr;", "Previous / next page."],
                ["&raquo;", "Next page to review: jumps over pages that are done to the first one after this page whose translation is not reviewed yet (with the review mode \"accept text + layout\": not fully reviewed). Shortcut in Keyboard &amp; mouse."],
                ["Copy path, Open folder, Open JSON, Show original file", "The page's files on disk (More &#9662;). Show original file selects the imported page in the raw folder."],
                ["Find &amp; replace...", "More &#9662; (also on the pages list): replace words in the translations of EVERY page - e.g. a term you changed your mind about. Whole words, or a word with its Polish endings (each keeps its ending). Preview with a tick per bubble first; optionally the same in the correction memory. The AI drafts are not changed, so replaced bubbles count as edited."],
                ["Delete page", "Removes the page from the list; the file stays on disk (Show excluded brings it back)."],
                ["Crop page...", "More &#9662;: cuts a part of the page that is not the comic off - typically the scanlation group's notice at the start or end of a chapter, glued to the first or last strip. Click where the comic starts or ends, then <b>Cut off everything above</b> or <b>below</b> (pointing at one shades what goes). When a plain gap is right next to the click (a few pixels on the screen), the line jumps into it before you choose - the thick line is where the page is cut, a dotted one marks your click, and <b>Exactly where I clicked</b> in the menu takes the click instead; Shift+click never moves it. Nothing is deleted: the editor keeps the part shaded, with <b>Take back</b> on it; the export leaves it out, and its bubbles are skipped (<i>cut off</i>) - not translated. Re-OCR keeps the cut. A page that is all notice: Delete page."],
                ["Translate page", `Translation only, for the whole page. A window asks what: the bubbles that still have the AI text (your edits are kept), all of them (edits overwritten) or only the open bubble. <b>Don't ask again</b> in it (or Settings &gt; Editor) remembers the answer; ${key("Shift")}+click asks anyway. While it runs you can keep working; the bar above the page shows the wait and <i>Stop</i>, and another page of the project translated in the background has its own bar under it. Started by mistake? The message after it, and More &#9662; later, has <b>Bring back the previous translations</b> - bubbles you changed since keep your change (until Re-OCR of the page or a restart of the app).`],
                ["Re-OCR", "OCR + cleaning again for this page. Translations of bubbles whose text did not change are kept. Tick <b>The whole page is rotated</b> in its dialog only for a scan lying sideways or upside down (sideways text inside a normal page does not need it)."],
                ["Preview text", "Shows the page with the translation typeset into the bubbles (the clean page otherwise). Also in Lettering: off there = the clean page under the text boxes (they stay and can be moved) - to see what is under the text; kept for the next pages until you switch it on again."],
                ["Original", "Shows the ORIGINAL page as imported (text not erased) instead - to see what a missed line or a cleaning leftover looked like. Again (or its shortcut) goes back; the outlines stay in place."],
                ["OCR debug", "Only when switched on in Settings &gt; Editor. Draws what the OCR saw over the page: kept readings (green = confidence 0.95+, amber = lower), second-chance readings (purple), readings under the threshold (red, not used), readings / lines / bubbles removed by a later step (orange: duplicates, noise, ignore patterns, lines cut by a slice edge) and the slice cuts of a tall page (blue). Hover a box outline for its text and score; the panel switches layers and lists everything not used - click an entry to jump to it. Pages read before this version show only the kept readings until a Re-OCR."],
                ["Add bubble", `Draw a rectangle over text the OCR missed; it is read, added as a new bubble and translated. ${key("Esc")} cancels. Where the OCR reads nothing (drawn sound effects, hand lettering, an empty spot) you type the text and choose: <b>Translate it</b>, <b>No translation</b> (you type the translation), <b>Polish text</b> (drawn as typed) or <b>Translator's note</b>. Nothing is erased for a typed bubble: remove the original lettering with Erase text, Fill with background or Redraw (AI).`],
                ["Order", "At the end of the toolbar (the first thing to move to a second row in a narrow window). Reading order of the page (top to bottom, right to left, left to right): picking one renumbers the bubbles at once, Undo in the message. The last two entries use it for the whole chapter / project - \"whole project\" is also remembered for pages processed later (prefetched pages, new chapters). Fix single bubbles with Move bubble up / down the list. Re-OCR keeps the page's order."],
                ["Rebuild image", "Makes the clean page again from the original image: erases the text of every bubble that is not skipped (from the text lines saved by the OCR) and applies your cleaned areas. For when the clean page does not match the bubbles any more - after deleting or skipping bubbles, or after an update of the cleaning. No OCR, no translation, nothing else changes. Pages from before line data was saved need one Re-OCR first."],
                ["Clean tools / Undo clean", `Drag an area over text or a leftover trace. The button keeps the last tool you picked and shows the shape (&#9645; rectangle, &#9711; ellipse, &#11040; polygon); the arrow next to it lists them. <b>Shape</b> at the top of that list, for every tool: <b>Rectangle</b>, <b>Ellipse</b> or <b>Polygon</b> - with Ellipse only the oval inside the dragged box is touched and its colour is taken right outside the oval, so in an oval or spiky bubble the corners do not paint over the outline. <b>Polygon</b> is not dragged: click its corners one by one (double-click, ${key("Enter")} or a click on the first corner closes it, ${key("Backspace")} takes the last corner back) - for a slanted watermark band across a drawing, where a rectangle around it would take as much of the drawing. The tools:<br>
                    <b>Erase text</b> finds the letters in the area (the OCR lines there, or it reads the area) and erases only them, with their light outline. Each hole is filled the best way found: a plain colour is painted; where the letters cross the edge of a black (or white) area, that edge is carried on straight under them; a regular screentone is continued dot by dot (the lines of a drawing in it too); what is left (a drawing) is redrawn by the AI model when installed, else filled from around. The message says what was used. Over a raster sky this keeps the raster - Redraw (AI) on the whole area makes it a smooth grey patch. At a high zoom a fine screentone may show faint seams where the letters were.<br>
                    <b>Erase text (AI)</b> (only with the optional model): the same letters, but the AI redraws under all of them - try it when Erase text left a visible pattern; a fine screentone becomes a smoother grey there. You normally do not need to choose: Erase text already uses the model where nothing better fits.<br>
                    <b>Clean area</b> removes the marks inside (letter remains, ghosts) - box borders and drawing crossing its edge stay; <b>Fill with background</b> paints the whole area with the colour around it; <b>Redraw (AI)</b> (only after installing the optional model in Settings &gt; Add-ons) redraws everything under the area - for marks the OCR cannot read on artwork; a few seconds, never used by itself.<br>
                    ${key("Esc")} before you let go of the mouse button cancels the area. Kept by Rebuild image and Re-OCR. Undo clean removes it (dimmed while the page has none); with one, pointing at the button shows its area; with several, a list opens - point at an entry to see its area on the page (the view goes to it and back when you leave the list), click to undo just that one (${key("Shift")}+click: all). An area where nothing changed (no text found, or the letters were erased already) is not added to the list.
                    Which tool for which background, step by step: <b>How to fix... &rsaquo; Text not erased well</b>.`],
                ["&minus; / +", `Zoom at the middle of the view. ${key("Ctrl")}+scroll zooms at the mouse pointer (the spot under it stays there). Zoomed in: hold the middle mouse button (the wheel) and drag to move the page around - also past its edge, so a bubble in the corner of the page can stand in the middle of the view. The wheel stops at the edge of the page first; turn it again to go further.`],
                ["More &#9662;", "Fit width / Fit height, Reset layout, and the page tools: crop the page, copy the JSON path, open the folder, delete (exclude) the page. Fit width is kept for the next pages of the project (webtoon strips) until you zoom yourself or pick Fit height."],
                ["Reset layout", "Puts the panel sizes back to default."],
                ["Messages", "Short messages appear at the top, under this toolbar. They stay while the mouse is over them; &times; closes one."],
                ["Dimmed buttons after a start", "The OCR model is still loading in the background (the notice in the bottom-left corner). Run OCR, Re-OCR, Add bubble and the bubble re-reads work once it is ready - usually after a dozen seconds."],
                ["Next page in the background", "When a page opens, the next page of the list that is not read yet gets its OCR and cleaning in the background - not the translation: that runs when you open the page, with the corrections made until then. Settings &gt; Editor switches this off: lighter for a slow laptop, and Re-OCR on the open page does not wait for the page in the background."],
            ]) + `<h4>Example: the clean tools</h4>${EXAMPLES.cleanTools}`,
        },
        {
            id: "lettering", title: "Editor: Lettering mode",
            html: items([
                ["Translate | Lettering", "The switch under the image, on the right (shortcut in Keyboard &amp; mouse). Lettering shows the page with the text, as an export writes it; <b>Preview text</b> in the toolbar hides the text (the boxes stay)."],
                ["Text boxes", `Every drawn bubble has a box. Click one to select it; drag to move - the text goes with the mouse and is saved when you let go (${key("Shift")} while dragging: straight across or straight down only, ${key("Esc")}: back where it was). Corners resize - or a side (the small square in its middle, or anywhere along it) to move only that side (also when turned; hold ${key("Alt")} to grow evenly from the centre), the knob above it turns it (${key("Shift")}: free angle, otherwise 5° steps).`],
                ["Undo", `${key("Ctrl")}+${key("Z")} or the arrow at the top of the panel takes back the last lettering change, one after another - a change made in several texts at once is one step. The steps are kept until you leave the page.`],
                ["Several texts at once", `${key("Shift")}+click adds a text (on the page or in the list) or takes it out again; or drag a rectangle over an empty part of the page; ${key("Ctrl")}+${key("A")} = all texts of the page; ${key("Esc")} = back to one. Drag one of them and all move together. Everything in the panel - font size, font, alignment, colour, outline, opacity, rotation, Fit to bubble, Reset - then changes in all of them. A value that differs between them shows as <i>mixed</i>; &minus; / + change each text from its own size.`],
                ["Line up, Equal gaps", "With two or more texts picked, at the top of the panel: left edges, middles or right edges on one line (texts one under another: a table of contents, a list), or top edges, middles or bottom edges (texts side by side). <b>to the text: picked first</b> = that one stays where it is and the others go to it (it has the thicker frame); <b>outermost</b> = they go to the one that sticks out the most. The choice is remembered. <b>Equal gaps</b>, with three or more: the first and the last stay, the ones between get the same distance. What counts are the letters, not the boxes."],
                ["Position: middle of the page", "The two buttons next to <b>Position</b> put the text (or all picked ones together, their distances kept) on the middle of the page: left - right, or up - down."],
                ["Magnet", `The horseshoe next to <b>Position</b>; on at first. A dragged text catches the edges and the middle of the other texts and the middle of the page when it comes close; a pink line shows what it caught. A click switches it off (remembered); ${key("Ctrl")} held while dragging = off just for this move. There is no grid: a comic page has none, texts belong next to other texts.`],
                ["Auto", "On the right of a row: lit up = the app chooses this value itself (the inside of the bubble, the largest size that fits, the slant of the original, white letters on a dark area). It goes out when you set the value yourself; a click gives it back to the app."],
                ["Font", "Per bubble: click the font and type a part of its name to search (recently used ones on top; add your own in Settings > Text &amp; fonts), <b>B</b> bold and <i>I</i> italic - imitated when the font has no bold / italic file. Default (Settings) = the default font of the project text."],
                ["Lines", "The text as it is drawn, line by line. Press Enter where you want a line break of your own - also inside a word (a sound effect one letter per line). With an automatic font size your lines stay whole and the size shrinks to fit. Only the breaks can change here; to change the words, double-click the text on the page. The change is applied when you leave the field. <b>Vertical</b> = one letter per line, an empty line between words (a tall narrow bubble, a sound effect written downwards). <b>Auto</b> next to it = automatic wrap again. Breaks that no longer match an edited translation are ignored."],
                ["Fit to bubble", "Text area = the inside of the bubble again, centred horizontally and vertically, largest size that fits. Font, outline and angle stay. In an oval bubble every line is as wide as the bubble at its height (short lines at the top and bottom) - switch off in Settings > Text &amp; fonts."],
                ["Font size, Align, Rotation", "Font size: Auto = the largest that fits, or a fixed one. Align: the first three pictures = left, centre, right; the other three = at the top, in the middle, at the bottom of the box (point at a picture for its name). Text that was diagonal in the original (map labels) is lettered along the same slant (Auto next to the rotation); <b>0°</b> keeps it level. <b>Reset bubble</b> = everything automatic again."],
                ["Letters &amp; outline", "Black or white letters; the outline is always the other colour and grows with the text. A white outline in a white bubble is invisible - it is for text over artwork. On a dark text area (white text on black boxes) the letters are white by themselves (Auto)."],
                ["Opacity", "How solid the letters (and their outline) are: 100% = as usual, lower = the drawing shows through - for a whisper, a sign on glass, a ghost's voice. 100% puts it back."],
                ["Use in whole project", "Font, bold / italic, letters and outline of this bubble become the project's style: every bubble without a style of its own uses it - on every page, also pages processed later, the preview and exports. Bubbles you styled yourself keep their style; Reset bubble = the project style. \"remove\" next to <b>Project style</b> goes back to the Settings font. \"Use on whole page\" gives the style to every bubble of this page only."],
                ["Not reviewed yet", "Lettering opens only when every bubble of the page is reviewed (accepted or edited); otherwise the message says how many are left and \"Show it\" jumps to the first. Typed text is saved first, and the bubble open in the panel counts as accepted when it is the only one left (as when you move on with the arrow)."],
                ["Red box", "The text does not fit - make the box bigger or the font smaller. <b>Box to the text</b> (next to the red message in the panel) makes the box as big as the text needs at this size, around the same middle."],
                ["Next page", "In Lettering, a page with bubbles not reviewed yet (no edited / accepted marker) opens in Translate - reviewing comes first. In Translate nothing switches by itself."],
                ["Export page", "Writes this page into the project folder, sub-folder exported - with the options of the last export on the pages list. The arrow next to it: <b>Another folder...</b> (the system folder dialog; the page goes into &lt;folder&gt; &rsaquo; project &rsaquo; chapter, as Export pages does) - the last folder picked there is offered again. \"Show file\" in the message selects it in Explorer; \"View export\" opens the last exported image, also from that other folder (or says the page has not been exported yet)."],
                ["Accept page, Layout checked, Next page: ...", "The page review controls in the same bar (both modes) - see <b>Page stages &amp; review</b>."],
            ]) + `<h4>Example: a table of contents lined up</h4>${EXAMPLES.lineUp}<h4>Example: follow the bubble's shape</h4>${EXAMPLES.bubbleShape}`,
        },
        {
            id: "keys", title: "Keyboard & mouse",
            html: `<div class="help-shortcuts"><p class="text-muted">Loading your shortcuts...</p></div>
                <p class="text-muted">Change them in Settings &gt; Keyboard shortcuts. Fixed:</p>` + items([
                ["Double-click", "On a bubble or a text of the page: edit its translation right there."],
                [`${key("Shift")}+click`, "In Translate: pick bubbles to merge into the selected one (page or list). In Lettering: several texts to change at once. Again to un-pick."],
                [key("Esc"), "Cancel drawing an area / merge picks / split / several texts in Lettering, close a dialog or this help."],
                [`${key("Ctrl")}+${key("Z")}, ${key("Ctrl")}+${key("A")}`, "In Lettering: undo the last change of the texts; pick all texts of the page."],
                [`${key("Ctrl")}+scroll`, "Zoom the page image. Plain scroll pans."],
                ["Drag the panel edges", "Resize the side panel and the bubble detail (Reset layout undoes it)."],
            ]),
        },
        {
            id: "pages", title: "Pages list",
            html: items([
                ["Stages &amp; colours", "What every colour and stage name means: <b>Page stages &amp; review</b> (also the \"?\" at the end of the legend)."],
                ["Project name and &ctdot;", "Above the list: the project's name (point at it: its folder on disk) and the &ctdot; menu: rename (the folder too), archive / restore, open the folder, delete the project."],
                ["Legend over the chapters", "Every stage with its colour and page count. Click one = only those pages (again = all); Ctrl / Shift + click adds or removes a stage. It is a filter like Status."],
                ["Chapter card", "The bar (one colour per stage, the grey track = not started), \"x/y reviewed\" (pages whose translation is reviewed), the last change, and one number per stage under it - hover a number for its name. Hover a page tile for its bubble counts."],
                ["Status &#9663;", "On the right of the toolbar: shows only the pages in the ticked stages (<b>Still to review</b>, <b>Layout to check</b>). It only hides tiles in this list - the bars still count every page and &larr; / &rarr; in the editor still go through every page. <b>Open first matching page</b> starts there. The box around Status and Sort is outlined while a filter or a non-default order is on."],
                ["Sort + &uarr; / &darr;", "Pick what to sort the chapters by (chapter number, progress, share reviewed, last worked on, name); the arrow button reverses the order. The project list has the same (last worked on, name, progress, created)."],
                ["Exported files", "Opens the project folder &rsaquo; exported in Explorer (also in the \"&ctdot;\" menu of a project card)."],
                ["Import new chapters...", "Adds chapter folders to the project, with a preview of what is found."],
                ["Export pages...", "Ticked chapters (or all). <b>Reviewed by you only</b> is the default; <b>Also AI drafts</b> exports pages with bubbles nobody has checked (it asks first). With the translation, clean or both; PNG or JPG; into the project folder &rsaquo; exported or another folder; optionally one ZIP."],
                ["Rescan folders", "Compares the folders on disk with the database (new / missing files, wrong statuses)."],
                ["Go to next unprocessed", "Opens the first page that is pending or failed."],
                ["Delete selected", "Deletes the ticked chapters and their pages."],
                ["Show excluded", "Also lists pages removed with Delete page / Exclude page."],
                ["Layout, Collapse / Expand all, filter", "How the chapters are shown."],
            ]),
        },
        {
            id: "stages", title: "Page stages & review",
            html: `
                <p>Every page is in exactly one stage. The names say what is <b>done</b>; the colours are the same on the
                chapter bars, the legend, the page tiles and the project cards (they do not follow the theme colour, so
                they stay apart in every theme).</p>
                <div class="help-stages"><p class="text-muted">Loading...</p></div>
                <h4>Reviewing</h4>
                ${items([
                    ["Bubble by bubble", `The careful way and the default: Save, or moving on from a bubble without a change,
                        gives it the ${mark("edited")} Edited / ${mark("accepted")} Accepted marker. When every bubble has one, the
                        page is <i>Translation reviewed</i>.`],
                    ["Accept page (N)", `Under the image. Gives the Accepted marker to the N bubbles left (their AI text stays
                        as it is), after a question; Undo in the message. Recorded as <i>accepted with the page</i> - the
                        history and the evaluation can tell it from a bubble you read on its own.`],
                    ["Layout checked", `Under the image. You checked the bubbles themselves: boxes, reading order, cleaning,
                        lettering. Translation reviewed + this = <i>Fully reviewed</i>. Click again to take it back. A Re-OCR
                        rebuilds the bubbles, so it removes the check.`],
                    ["Next page: ...", `The review mode, also under the image (remembered in this browser).
                        <b>just go</b> = nothing is accepted by itself (default). <b>accept text</b> = Next page (button,
                        shortcut, or the arrow past the last bubble) first accepts the bubbles left. <b>accept text + layout</b>
                        = also marks the layout as checked. A fast mode is shown in orange and asks once when switched on:
                        it is quick, but a page can be waved through unread. The next page says what was accepted, with Undo.`],
                    ["Bubbles without a translation", "Are never accepted - the page stays <i>Partly translated</i> until they are translated (Translate page / Translate bubble) or skipped."],
                ])}
                <h4>Exported (optional)</h4>
                <p>Off by default - an exported page counts as reviewed. Status &rsaquo; <b>Show &ldquo;Exported&rdquo; as a
                stage</b> turns it on: a page is exported when it was exported with the translation (any folder, ZIP or
                Export page) after its last change; \"export old\" on a tile = changed since. <b>Export pages</b> takes
                pages whose translation is reviewed by default. A page exported BEFORE its review (AI text as it was)
                keeps its stage - its tile says <i>&middot; exported</i> and the project card counts it as
                \"exported before the review\". An export whose file you deleted (or whose ZIP / folder is gone) no
                longer counts.</p>`,
        },
        {
            id: "memory", title: "Memory (corrections)",
            html: `
                <p>The <b>correction memory</b> remembers whole lines you fixed. When a new line is <b>similar</b> to a stored
                one, the pair (English &rarr; your Polish) is shown to the AI as an example. It helps with style and
                recurring phrases; for single names and words use the <b>Glossary</b> instead.</p>
                ${items([
                    ["corrected / approved", "corrected = you changed the AI text; approved = you accepted it unchanged with Approve to memory."],
                    ["Click an entry", "Shows the details and where it was used as a hint; edit or delete it there."],
                    ["Sorting", "Click a column name above the list (Translation, Type, Used, Saved) to sort by it, again to reverse; a faint arrow appears on hover. The order is remembered."],
                    ["Find &amp; replace", "Changes a word in many stored translations at once (e.g. a name you changed your mind about). Preview first, untick what should stay."],
                    ["Export / Import JSON", "Backup or move the memory of a project."],
                    ["Re-embed memory", "Recomputes the search vectors of all entries (once, after an update)."],
                    ["\"Memory model failed to load\"", "The small local model that finds similar lines didn't load (e.g. it had to be downloaded and there was no internet). Translation still works, only without memory. The link in the message (or Settings &gt; Correction memory &gt; Test memory model) checks whether it works now and retries the load."],
                ])}`,
        },
        {
            id: "glossary", title: "Glossary (terms)",
            html: `
                <p>The <b>glossary</b> is a list of fixed term translations of one project: names, places, ranks, invented
                words (WYVERN &rarr; WYWERNA, QUA-TOYNE &rarr; QUA-TOYNE). Unlike the memory it does not depend on the
                whole line being similar: a term is used <b>every time its English word appears</b>.</p>
                <h4>How a term is used</h4>
                <ol class="help-steps">
                    <li><b>Matching</b> the English line: whole word, any case, also plural / possessive (WYVERNS, WYVERN'S)
                        and OCR line breaks (QUA- TOYNE). When terms overlap, the longer one wins (WYVERN KNIGHTS over WYVERN).</li>
                    <li><b>In the request</b>: the matched terms go to the AI with the line, and it is told to use them and
                        inflect them in Polish itself. So write the Polish term in its <b>base form</b> (WYWERNA, not WYWERNY).</li>
                    <li><b>Check after translating</b> (Settings: glossary post-edit): if a term is missing from the translation
                        (any inflected form counts), one more short request asks the AI to put it in. The fix is kept only
                        when fewer terms are missing afterwards.</li>
                </ol>
                <h4>Adding terms</h4>
                ${items([
                    ["Add term", "Type the English and the Polish term on the Glossary tab of the Memory page."],
                    ["&ldquo;Add to glossary?&rdquo; box", "Appears in the editor after a save when you made the same change of the AI's words more than once (see Scan corrections below), e.g. WIWERNY &rarr; WYWERNY for WYVERN. The field holds the Polish term: change it to the base form before <b>Add</b> if needed (WYWERNA), the model inflects it. After <b>Add</b>, when translated bubbles or memory entries still use the old form, you are offered one Find &amp; replace with a preview. <b>Not a term</b> hides that word for good in this project, &times; = not now (until the tab is closed)."],
                    ["Scan corrections for suggestions", "Local and fast: the same change of the AI's words made in at least 2 corrections, tied to the English words it belongs to - a re-spelled name (WIWERNY &rarr; WYWERNY for WYVERN) or a term you translate your own way every time (DRAGOON &rarr; SMOCZY JEŹDZIEC). A change of ending only (declining a word) and grammar words do not count, and a word you translate differently in other lines is not offered."],
                    ["Find terms with AI", "One request to the provider: it reads your latest corrections and lists the term changes in base form, also translated terms (DRAGOONS &rarr; JEŹDŹCY WYWERN). Terms that do not occur in the text are dropped. You accept or reject each one."],
                    ["Export / Import JSON", "Backup, or start a new project (next volume, spin-off) with the terms of an old one."],
                ])}
                <h4>The list</h4>
                ${items([
                    ["Sorting", "Click a column name above the list (English, Polish, Used, Source, Added) to sort by it, again to reverse; a faint arrow appears on hover."],
                    ["Used", "In how many translated bubbles the term fired, i.e. was given to the AI with the bubble (counted from the translation history). 0&times; = its English word has not appeared in a translated bubble since the term was added."],
                    ["Show where it fired (N)", "Exactly those bubbles: chapter, page, bubble number (Open jumps there), the English line, what the AI wrote and what the bubble says now. The term is highlighted - in English and its Polish form (also inflected) in the translations. Two rows with the same text are two different bubbles (see their numbers)."],
                    ["Source", "Where the term came from. <b>typed</b> = by you in the fields above, <b>scan</b> = suggested by the scan of your corrections, <b>AI</b> = found by Find terms with AI, <b>import</b> = from a glossary file - every suggestion was accepted by you; a pencil next to it = you changed the proposed Polish term before accepting (point at it to see the proposal). Terms added before 11.11.2026: <b>scan / AI</b> (a suggestion) or <b>typed / import</b> - the app did not note which of the two."],
                ])}
                <h4>Glossary or memory - which one?</h4>
                ${items([
                    ["Glossary", "One word or a short name that must always be translated the same way."],
                    ["Memory", "A whole line, your style, a joke, a phrase - used only when a new line is similar."],
                ])}
                <p class="text-muted">Editor: the &ldquo;Used from memory&rdquo; panel under the text box lists the glossary terms the AI got for that bubble.</p>`,
        },
        {
            id: "settings", title: "Settings & history",
            html: items([
                ["Settings", "Every field saves itself when you leave it. A section that could not be saved (backend not running, or a value to fix) is listed in the <b>Not saved</b> bar at the bottom and marked in the list on the right - click its name to go there; with the backend off it is saved by itself as soon as it answers. Leaving through a link of the app saves first and asks only if that fails; F5 or closing the tab gets the browser's own question, and answering \"stay\" scrolls to what is not saved. If the settings could not be loaded at all, their cards stay locked until the backend answers. The list on the right jumps to a section."],
                ["Appearance", "Color scheme (System / Light / Dark), separate theme colors for the light and the dark look, how strongly they tint the surfaces, and the order of the projects in the sidebar (last worked on first - the default -, by name, newest or oldest first). Stored in this browser only."],
                ["Language", "Settings &gt; Appearance &gt; <b>Language</b>: the language of the texts (English and Polski). Translated: the project list, the page list, the editor, Memory, Settings, the sidebar and dialogs, these Help texts (Polski) and the <i>Study results</i> page; History is still English, and messages that come from the backend (errors) stay English. Help has its own file per language (frontend/lang/help) - a new language file covers the rest of the interface, Help then stays English. A new language: <b>Add a language…</b>, give its name and code (cs, de, pt-BR) and <b>Create file</b> - the file lists every text in English with an empty value; fill the values in (by hand or with a chat - keep <code>{placeholders}</code> and the tags <code>&lt;0&gt;…&lt;/0&gt;</code> as they are), save, pick the language. An empty value stays English. A file for Polski starts with the built-in translations, so single texts can be fixed. When the app has texts your file has no line for (after an update that translates more pages), <b>Add N new texts to the file</b> puts them in (empty); <b>Delete file</b> moves your file to the Recycle Bin. The files live in the <code>lang</code> folder of the app data and go into the Backup; the choice itself is kept in this browser, like the theme, and applies to pages opened after the change."],
                ["Translation &amp; API keys", "One list of keys, used from the top: when a key hits its limit or fails, the next one switched on takes over - Groq, Gemini and OpenAI-compatible keys can be mixed. Per key: on / off, order (&#9650; &#9660;), provider, model (empty = the provider default; <b>Models</b> asks the server which ones the key can use) and the key itself, never shown again in full. The keys are saved encrypted for your Windows account (Windows DPAPI): a copy of the settings file is useless on another computer or under another user - a key that cannot be read there says <i>paste it again</i>. <b>Test</b> translates one line through that key only and shows the result in a box under it (works / limit reached / rejected / no connection). <b>Test the pool</b> = exactly as a page would be translated. Under a key that was used: requests made today, its daily limit and about how many are left, with a bar - the limit as the server named it (Groq says it with every answer, Gemini when its quota is used up) or, without a number, the count where it ran out last time. Only this app's requests are counted (not the same key used elsewhere), so it is an estimate; Google's day ends at midnight Pacific time (09:00 in Poland)."],
                ["OpenAI-compatible (beta)", "Any server with the OpenAI chat API: OpenRouter, Mistral, DeepSeek, OpenAI, or a local Ollama / LM Studio (no key needed). Give the server address (presets in the field, it ends with /v1) and a model name. A model on this computer, step by step, with what to expect from a small graphics card: <b>Local model (Ollama)</b>. Cloud models usually translate better. Not tested with every server - report problems on GitHub. Changing the address of a saved key asks for the key again: a key is never sent to a new address silently."],
                ["A/B experiment and keys", "Both versions of a bubble (with and without memory) always go through the same key and model. If that key is busy at that moment, the pair is skipped instead of comparing two models. What the experiment is: <b>A/B experiment</b>."],
                ["OCR engine", "CPU or GPU, the text detection model (mobile = about 3x faster on a CPU), CPU threads, oneDNN - after a restart of the backend. If the OCR crashes: python scripts/ocr_selftest.py (its last report is shown there). Explained: <b>Settings: OCR</b>."],
                ["Add-ons", "Optional downloads that are not needed for translating: <b>Redraw (AI)</b> (big-LaMa, 196 MB). Install shows a progress bar and can be cancelled; Remove deletes it again."],
                ["Backup &amp; moving", "One zip with the projects, database, settings, your fonts and your language files; ticked: API keys, models, logs, the study results (research folder: replay, work metrics) and this browser's preferences (shortcuts, appearance, editor switches). The API keys (and .env) go in encrypted with a password you type at the export (at least 8 characters, twice); the import asks for it - <i>Import without the keys</i> keeps the keys already there. A forgotten password only loses the keys: the rest imports without it. A study run already on the other computer is kept; the imported copy goes next to it. Import puts everything in place on the other computer. <i>Pause</i> / <i>Resume</i> and <i>Cancel</i> show under the bar while it runs; the rest of the app works meanwhile, and Settings opened again still shows it. A cancelled export writes no zip, a cancelled import changes nothing; only the last moment of an import, when the data is put in place, cannot be stopped. Closing the program ends a paused one - it then starts from the beginning. <i>Moving to another computer - what to check</i> (unfold it there): work on one computer at a time (import replaces, nothing is merged), the same app version, GPU setting, Windows fonts."],
                ["Storage &amp; uninstall", "Every folder the app uses with its size: your work (projects, database, settings - only shown, never deleted from the app), model caches, add-ons, logs, old copies of the settings file, data set aside by an import, the program. <b>Check sizes</b> counts them; <b>Folders and sizes</b> folds the whole list, a group title folds one group. Caches and logs can be deleted there (models are downloaded again on the next start). <i>Uninstalling</i> lists the folders to delete by hand after closing the app."],
                ["Keyboard shortcuts", "Kept in this browser. The full Backup takes them when its box for browser preferences is ticked (the default); <b>Export…</b> / <b>Import…</b> here move only the shortcuts, e.g. to another browser (a key that collides there stays at its default)."],
                ["Application log", "Settings &gt; About &gt; <b>View recent</b> (then <b>Hide log</b>): the last lines of today's log, newest at the top. Each line has its level: INFO (normal work, also the libraries' notes and the page requests), WARNING (a library warns, nothing failed) and ERROR (something failed) - <i>Errors only</i> shows just those."],
                ["What's new", "Settings &gt; About, next to the version: the changes of every version, the newest one unfolded (click a version to unfold it)."],
                ["Sidebar", "The logo / name and <b>Projects</b> above the list go to the start page. With many projects the list scrolls on its own and gets a <i>Find a project</i> field. Point at a project: its <b>&ctdot;</b> menu renames it (its folder too), archives / restores it, opens its folder or deletes it - the same menu is on the project card and next to the name on its pages list. The order of the list: Settings &gt; Appearance (by default the project last worked on is on top)."],
                ["Starting the app", "The window opens after a few seconds; the OCR model keeps loading in the background (a notice in the bottom-left corner counts down). Meanwhile everything works except reading pages - those buttons are dimmed. The first start downloads the OCR model (~30 MB on a processor, ~110 MB with an NVIDIA card) and the correction-memory model (~90 MB), once: the notice shows the megabytes, the speed and the time left, with <b>Pause</b> / <b>Resume</b> - what is downloaded stays, also over a restart. Without internet (or with a firewall blocking huggingface.co) it says so and has <b>Try again</b>. The project list shows <b>Getting started</b>: the steps of the first start, ticked off by themselves (<i>Skip the guide</i> hides it; the link next to the title brings it back). Without a translation key pages are still read and cleaned; the translation waits until a key is added, and the translate buttons say where to add it. Only translation (and that first download) needs internet. The app opens in the browser instead of its window when the Microsoft Edge WebView2 Runtime is missing - a notice says so, with the download link. Settings &gt; About &gt; <b>Create desktop shortcut</b> puts a shortcut to the app on the desktop."],
                ["History", "What the AI translated: when, where (chapter, page, bubble - Open jumps there), the hints it got (memory examples, glossary) and what the bubble says now (edited / accepted / accepted with page / not reviewed). The column names stay on top while you scroll. A memory example shows EN and your PL; for a corrected one the change from the AI text is marked (struck out = the AI text you replaced). Filters: changed by you, not reviewed, chapter, search. <i>Research view</i> adds the A/B columns of the memory experiment, <i>Model</i> (+ key) and <i>Temperature</i> of the call (\"filled in\" = logs from before 07.11.2026, value entered afterwards), and the summary: how often the memory helped at each memory size, plus the link <i>Study results</i> (the replay of examples, read from the research folder). <b>Columns</b> shows or hides columns - the normal and the research view keep their own set. Read only."],
                ["History: sorting", "Click Time, Where, Source, In the bubble now, Hints, Model or Temperature; again = reverse. By time the rows are grouped by day, by Where by chapter (then page, then bubble) - click a group row to fold it, <b>Fold all</b> for all. Rows at a time (50 / 100 / 250 / all) only says how many are drawn at once: the filters, sorting and the summary always use the whole history."],
                ["Memory page", "Click a column name (Translation, Type, Used, Saved; on the Glossary tab English, Polish, Used, Source, Added) to sort, again to reverse. Long lists show 200 entries, then Show more."],
            ]),
        },
        {
            id: "settings-memory", title: "Settings: correction memory",
            html: `
                <p>The memory stores pairs <i>English line &rarr; your Polish</i> from the bubbles you corrected. When a new line is
                similar enough, up to N such pairs are sent to the AI with it as examples ("translate like this"). Only the
                text goes to the provider.</p>
                <p><b>Use the correction memory</b> (at the top of the card) switches it off as a whole: no examples from your
                corrections, corrections saved meanwhile are not remembered (switching it on later does not bring them back),
                but the memory model (~90 MB, about 0.5 GB of RAM) is not downloaded or loaded - for a weak computer. The
                glossary keeps working.</p>
                ${EXAMPLES.threshold}
                ${items([
                    ["Similarity threshold", `How alike a stored line must be (0-1). Example: stored <i>"I WON'T LET YOU ESCAPE!"</i>;
                        new <i>"I WON'T LET YOU GET AWAY!"</i> scores 0.77 and is used at 0.67; <i>"WHERE IS THE ESCAPE POD?"</i>
                        scores 0.43 and is not (measured with the app's model). Lower = more examples, also less fitting ones.`],
                    ["Max memory hints per bubble", "How many of the most similar pairs go with one bubble (1-3). More = a longer request and more chance of a misleading example."],
                    ["Minimum words in the translation", `A correction shorter than this is not stored (for lines longer than the short-phrase limit).
                        "TAK." or "CO?!" says little as an example of a whole sentence.`],
                    ["Short phrase limit", `Lines of this many words or fewer (<i>"WHAT?!"</i>, <i>"HMPH"</i>, sound effects) are matched only by
                        the same text, not by similarity - similarity of two words is noise.`],
                    ["Content-word overlap", `A similar line must also share this share of real words (not "the", "a", "is"),
                        unless it is 0.90 similar or more. Stops "same topic, different line" matches: <i>"MY LEG HURTS!"</i> and
                        <i>"YOUR ARM IS BLEEDING!"</i> are both about wounds but share no word, so at 25 one is never an example for the other.`],
                    ["Allow approving unchanged translations", `Normally only translations you <b>changed</b> are stored. With this on, the editor
                        shows <b>Approve to memory</b>: it stores an AI translation you think is perfect, unchanged. Off by default - the AI
                        would then learn from its own text, and the study measures the effect of YOUR corrections.`],
                    ["A/B experiment", "See <b>A/B experiment</b> - a research switch, off by default."],
                    ["Glossary post-edit", "After translating, every glossary term is checked; a bubble that misses one gets one short extra request that only puts the term in."],
                    ["Suggest glossary terms", "After you save a correction, a word you fixed the same way at least twice is offered for the glossary."],
                    ["Keep ALL-CAPS", "An ALL-CAPS English line gets an ALL-CAPS Polish translation (manga lettering)."],
                    ["The same text on a page", "Bubbles of one page with the identical text (say six times \"HAH\") go to the AI once - the others get the same translation."],
                ])}`,
        },
        {
            id: "ab", title: "A/B experiment",
            html: `
                <p>An <b>A/B experiment</b> compares two versions of the same thing that differ in one detail only. Here: does the
                correction memory make the translation better?</p>
                ${items([
                    ["Test version (B)", "The bubble is translated WITH the memory examples - this is the translation you see and edit."],
                    ["Control version (A)", `The same bubble, the same request, the same key and model - only WITHOUT the memory examples.
                        It is translated in the background, never shown in the bubble, only logged.`],
                    ["What is compared", `Your final text against both: if it is closer to the version with memory, the memory helped.
                        History &gt; Research view shows both side by side and the summary.`],
                    ["Only bubbles with a match", "A bubble without a similar memory entry has nothing to compare - it is translated once, as usual."],
                    ["Cost", "One more request for each matched bubble (free keys reach their limit sooner). <b>Sample rate</b> 0.3 = only about every third page does it."],
                    ["Off", `Nothing changes in the translation itself - only the control requests stop. The sample rate stays as you set it
                        and is used again when you switch the experiment back on. Off by default for new installations.`],
                ])}
                <p class="text-muted">It is for the study of this program (does the memory help?) - a normal user can leave it off.</p>`,
        },
        {
            id: "settings-ocr", title: "Settings: OCR",
            html: `
                <p><b>OCR</b> (optical character recognition) turns the page image into text. OpenKeyTranslate uses PaddleOCR on
                this computer in two steps: <b>detection</b> finds the rectangles where text lines are, <b>recognition</b> reads
                the letters inside them. Then the app groups the lines into bubbles, cleans the text and erases it from the image.</p>
                <h4>OCR engine</h4>
                ${items([
                    ["Device", "Automatic = the graphics card (NVIDIA, CUDA build of Paddle) when there is one, else the processor. The GPU is several times faster."],
                    ["Text detection model", `<b>Server</b>: finds small, faint and slanted lines more reliably, needs more memory and is about
                        3x slower on a processor. <b>Mobile</b>: faster and lighter, misses more small text. Automatic = server on a GPU,
                        mobile on a CPU. On a laptop you can still pick Server for accuracy - a page then takes longer.`],
                    ["CPU threads", "How many processor cores the OCR may use (0 = all it wants). 2-4 keeps a laptop usable and cooler."],
                    ["oneDNN", "Intel acceleration on the processor; only with Paddle 3.0 (3.3 fails with it)."],
                    ["Self-test", `If the backend crashes during OCR, <code>python scripts/ocr_selftest.py</code> (in the backend folder) tests every
                        step in a separate process and says which one fails and what to change. In the exe: <code>OpenKeyTranslate.exe --ocr-selftest</code>.`],
                    ["Loading in the background", "The OCR model loads in the background after a start; the notice in the bottom-left corner shows the progress and the time left (from the previous starts). The first start downloads the model (internet needed once)."],
                ])}
                <h4>Bubble handling (examples)</h4>
                ${items([
                    ["Clean OCR text", `Joins words cut at the end of a line: <i>"SQUAD- RON"</i> &rarr; <i>"SQUADRON"</i>, fixes L/U mix-ups:
                        <i>"LNIT"</i> &rarr; <i>"UNIT"</i>. Stutters like <i>"TH-THEN"</i> stay. The raw reading is kept ("Use raw OCR").`],
                    ["Only numbers / only symbols", `<i>"23"</i> (page number), <i>"9:55"</i>, <i>"?!"</i>, <i>"..."</i> are not sent to the AI and
                        their pixels stay - they read the same in Polish.`],
                    ["Erase text the OCR missed", `A white bubble where the OCR read 3 of 4 lines: the dark letters left inside the
                        bubble's white area are erased too (never its outline, never outside the bubble).`],
                    ["Fix cut-up bubbles", `One speech bubble read as two pieces is merged; a bubble with only half of its lines found is read
                        again as a whole.`],
                    ["Cleaning method", "<b>Letters</b> erases the letter shapes and paints white bubbles with their own colour; <b>Rectangle</b> fills the whole text box (older, smears more)."],
                    ["Bubble order", "Which bubble comes first for you and for the AI: right to left for Japanese manga, left to right for western comics."],
                    ["Look for bubbles the OCR did not find", `Experimental: after the normal pass, white closed areas with letter-sized marks no
                        reading covers are read on their own - e.g. a tiny <i>"Huh?"</i> bubble. It can also pick up a sound effect drawn
                        in a white area; delete such a bubble in the editor.`],
                    ["Detect whole-page rotation", "Only for scans lying sideways or upside down. On normal pages it wrongly turned some strips and garbled them, so it is off; one page can use it from Re-OCR."],
                ])}
                <h4>Examples: erasing and order</h4>
                ${EXAMPLES.missedText}
                ${EXAMPLES.cleaningMethod}
                ${EXAMPLES.bubbleOrder}
                <h4>Ignored text</h4>
                <p>Lines of text that are on many pages but are not part of the story - a site address, a watermark, credits - can be
                dropped before translation. Each line of the box is a <b>regular expression</b>: a pattern that describes text.
                You can also type plain words; they match wherever they appear. Upper / lower case does not matter.</p>
                <p>Such text is not translated, but it stays in the bubble list as <i>skipped (ignored text)</i> and its
                letters are erased like a watermark. When that smears it (big styled lettering), select it and press
                <b>Erase: off</b> - the original stays; <b>Unskip</b> translates it after all. A whole notice above or below the
                comic is better cut off: <b>More &#9662;</b> &rsaquo; <b>Crop page...</b>. (Pages read before 28.11.2026 show
                these bubbles after a Re-OCR.)</p>
                ${items([
                    ["<code>mangasite</code>", "drops every bubble containing \"mangasite\" (MANGASITE.COM, read at Mangasite...)."],
                    ["<code>\\b[\\w-]+\\.(?:com|net|org|gg|io)\\b</code>", "a word, a dot and com / net / org / gg / io = any web address."],
                    ["<code>^\\W*\\d+\\W*$</code>", "the WHOLE bubble is a number (^ = start, $ = end, \\d+ = digits, \\W* = anything but letters)."],
                    ["<code>translated by</code>", "credits of a scanlation group."],
                ])}
                <p>Use the <b>Ready patterns</b> buttons (<b>+</b> adds one, a second click on <b>&check;</b> takes it out again)
                and the <b>Try it</b> field: it says at once whether a bubble with that text would be dropped, and because of which line. For one project
                only: a pattern with the project's own watermark is harmless in other projects - it just never matches there.
                Characters with a meaning in patterns: <code>. ? * + ( ) [ ] { } ^ $ | \\</code> - put <code>\\</code> before one to
                mean the character itself (<code>\\?</code>).</p>`,
        },
    ];

    let dialog = null;

    function defaultTopic() {
        const page = location.pathname.split("/").pop() || "index.html";
        if (page === "editor.html") {
            return document.getElementById("editorLayout")?.classList.contains("hidden") ? "pages" : "markers";
        }
        return { "memory.html": "memory", "settings.html": "settings", "logs.html": "settings" }[page] || "start";
    }

    function build() {
        dialog = document.createElement("dialog");
        dialog.className = "help-dialog";
        dialog.setAttribute("aria-label", L("Help"));
        dialog.innerHTML = `
            <div class="help-frame">
                <div class="help-head">
                    <h2>${L("Help")}</h2>
                    <span class="text-muted help-hint">${L("Esc or a click outside closes it")}</span>
                    <button type="button" class="icon-btn help-close" aria-label="${L("Close help")}" title="${L("Close (Esc)")}">&times;</button>
                </div>
                <div class="help-body">
                    <nav class="help-nav">${navHtml()}</nav>
                    <div class="help-content" tabindex="-1"></div>
                </div>
            </div>`;
        dialog.querySelector(".help-close").addEventListener("click", () => dialog.close());
        dialog.querySelector(".help-nav").addEventListener("click", (e) => {
            const btn = e.target.closest("[data-topic]");
            if (btn) show(btn.dataset.topic);
        });
        // a click on the backdrop lands on the <dialog> itself (the frame fills the visible box)
        dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
        document.body.appendChild(dialog);
    }

    /** A topic in the interface language: the language file's version when it has one, else the English one. */
    const topicOf = (t) => (pack && pack.topics && pack.topics[t.id] ? { ...t, ...pack.topics[t.id] } : t);

    function navHtml() {
        const byId = new Map(TOPICS.map((t) => [t.id, topicOf(t)]));
        const listed = new Set(GROUPS.flatMap((g) => g.topics));
        const groups = [...GROUPS];
        const rest = TOPICS.filter((t) => !listed.has(t.id)).map((t) => t.id);   // a topic added without a group
        if (rest.length) groups.push({ title: "More", topics: rest });
        return groups.map((g) => `<details class="help-group" data-group="${g.title}">
            <summary>${L(g.title)}</summary>
            ${g.topics.filter((id) => byId.has(id)).map((id) => `<button type="button" data-topic="${id}">${byId.get(id).title}</button>`).join("")}
        </details>`).join("");
    }

    function show(topicId) {
        const topic = topicOf(TOPICS.find((t) => t.id === topicId) || TOPICS[0]);
        dialog.querySelectorAll("[data-topic]").forEach((b) => b.classList.toggle("active", b.dataset.topic === topic.id));
        // the group of the open topic unfolds; the others keep what the user did with them
        dialog.querySelectorAll(".help-group").forEach((g) => {
            if (g.querySelector(`[data-topic="${topic.id}"]`)) g.open = true;
        });
        const content = dialog.querySelector(".help-content");
        const group = GROUPS.find((g) => g.topics.includes(topic.id));
        content.innerHTML = `<div class="help-topic-head">${group ? `<span class="help-crumb">${L(group.title)}</span>` : ""}<h3>${topic.title}</h3></div>${topic.html}`;
        content.scrollTop = 0;
        const list = content.querySelector(".help-shortcuts");
        if (list) shortcutsReady.then((m) => { if (m) list.innerHTML = shortcutItems(m); });
        const stages = content.querySelector(".help-stages");
        if (stages) stagesReady.then((m) => { if (m) stages.innerHTML = stageTable(m); });
    }

    /* stage names / colours / meanings come from js/stages.js - the same list the pages list uses */
    const stagesReady = import("./stages.js").catch(() => null);

    function stageTable(m) {
        return `<table class="help-stage-table"><thead><tr><th></th><th>${L("Stage")}</th><th>${L("What is done")}</th><th>${L("How a page gets there")}</th></tr></thead>
            <tbody>${[...m.STAGE_GROUPS].reverse().map((g) => `<tr>
                <td><i class="dot stage-${g.id}"></i></td><td><b>${g.label}</b></td><td>${g.tip}</td><td class="text-muted">${g.how}</td>
            </tr>`).join("")}</tbody></table>
            <p class="text-muted">${L("Pipeline order from the top. Failed, queued and running pages count as <i>Not started</i> (their own tag on the tile).")}</p>`;
    }

    /* the user's current keyboard shortcuts (js/shortcuts.js; a classic script can still import() a module) */
    const shortcutsReady = import("./shortcuts.js").catch(() => null);
    let shortcuts = null;
    shortcutsReady.then((m) => { shortcuts = m; });

    function shortcutItems(m) {
        const bindings = m.currentBindings();
        const t = window.oktI18n ? window.oktI18n.t : (s) => s;     // labels and scopes are keys of the language file
        return items(m.ACTIONS.map((a) => [
            bindings[a.id] ? m.formatCombo(bindings[a.id]).split(" + ").map((p) => key(p)).join("+") : `<span class="text-muted">${L("no key")}</span>`,
            // " · scope": the scope names can have their own brackets ("Editor (both modes)")
            `${t(a.label)} <span class="text-muted">&middot; ${t(m.SCOPES[a.scope]).toLowerCase()}${a.whileTyping ? L(", also while typing") : ""}</span>`,
        ]));
    }

    /** The content file of the interface language (frontend/lang/help/<code>.js), loaded once; none = English. */
    let packLoad = null;
    function loadPack() {
        packLoad ||= (async () => {
            try { await window.oktI18n?.ready; } catch { /* English */ }
            const code = window.oktI18n?.code;
            if (!code || code === "en") return;
            try {
                const m = await import(`../lang/help/${code}.js`);
                pack = { text: m.text || {} };
                EXAMPLES = buildExamples();                          // captions through L now
                pack.topics = typeof m.topics === "function" ? m.topics({ key, mark, tag, items, EX: EXAMPLES }) : {};
            } catch (e) {
                pack = null;                                         // no Help file for this language: English
                console.info(`[HELP] no help texts for "${code}" - English`, e?.message || "");
            }
        })();
        return packLoad;
    }

    async function open(topicId) {
        await loadPack();
        if (!dialog) build();
        show(topicId || defaultTopic());
        if (!dialog.open) dialog.showModal();
        dialog.querySelector(".help-content").focus({ preventScroll: true });
    }

    function addSidebarButton() {
        const footer = document.querySelector(".sidebar-footer");
        if (!footer || document.getElementById("helpBtn")) return;
        const btn = document.createElement("button");
        btn.id = "helpBtn";
        btn.type = "button";
        btn.className = "sidebar-link sidebar-button";
        const label = () => {
            const _ = window.oktI18n ? window.oktI18n.t : (s) => s;
            btn.title = _("What the markers, buttons and shortcuts do (?)");
            btn.textContent = _("Help");
        };
        label();
        window.oktI18n?.ready.then(label);     // the language file may come in after the button is made
        btn.addEventListener("click", () => open());
        footer.appendChild(btn);
    }

    document.addEventListener("keydown", (e) => {
        const t = e.target;
        const typing = !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
        const wanted = shortcuts
            ? shortcuts.actionFor(e, { typing, scopes: ["global"] }) === "help"
            : e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing;     // module not loaded yet: the default
        if (!wanted) return;
        if (document.querySelector("dialog[open]:not(.help-dialog)")) return;   // another dialog is in charge
        e.preventDefault();
        open();
    });

    window.oktHelp = { open };
    // after theme.js has added its sidebar button (also on DOMContentLoaded), so Help comes last in the footer
    if (document.readyState === "complete") addSidebarButton();
    else document.addEventListener("DOMContentLoaded", addSidebarButton);
})();
