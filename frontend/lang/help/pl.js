/**
 * @file frontend/lang/help/pl.js
 * @description Polish texts of the in-app Help (js/help.js). Loaded with import() when Help opens and the interface
 * language is "pl". `text` = English short texts of help.js (example captions and labels, group titles, the dialog's
 * own words) -> Polish; `topics(kit)` = {id: {title, html}} - the same topics as help.js, written in Polish with the
 * same helpers (kit.key = a key cap, kit.mark = a marker, kit.tag = a tag, kit.items = a term list, kit.EX = the
 * example pictures with Polish captions). A topic missing here is shown in English.
 *
 * When a topic of help.js changes, change it here too. Polish names of buttons = the ones of frontend/lang/pl.json
 * (CLAUDE.md lists them). Polish texts without gendered forms ("przejrzano", not "przejrzałeś").
 */

export const text = {
    // dialog
    "Help": "Pomoc",
    "Esc or a click outside closes it": "Esc albo klik obok zamyka okno",
    "Close help": "Zamknij pomoc",
    "Close (Esc)": "Zamknij (Esc)",
    "Stage": "Etap",
    "What is done": "Co jest zrobione",
    "How a page gets there": "Jak strona tu trafia",
    "Pipeline order from the top. Failed, queued and running pages count as <i>Not started</i> (their own tag on the tile).":
        "Kolejność etapów od góry. Strony z błędem, w kolejce i w trakcie liczą się jako <i>Nierozpoczęte</i> (mają własny znacznik na kafelku).",
    "no key": "brak klawisza",
    ", also while typing": ", także podczas wpisywania tekstu",
    // groups
    "Start": "Start",
    "How to fix...": "Jak naprawić...",
    "Projects & pages": "Projekty i strony",
    "Editor": "Edytor",
    "Memory & glossary": "Pamięć i glosariusz",
    "Settings & history": "Ustawienia i historia",
    "More": "Więcej",
    // example labels
    "Page + OCR box": "Strona + ramka OCR",
    "Off": "Wył.",
    "On": "Wł.",
    "Page": "Strona",
    "Letters": "Litery",
    "Rectangle": "Prostokąt",
    "Right to left": "Od prawej do lewej",
    "Left to right": "Od lewej do prawej",
    "Page + area": "Strona + obszar",
    "Clean area": "Wyczyść obszar",
    "Fill with background": "Wypełnij tłem",
    "Plain bubble &rarr; automatic / Clean area": "Zwykły dymek &rarr; automatycznie / Wyczyść obszar",
    "Screentone &rarr; Erase text": "Raster &rarr; Wymaż tekst",
    "Black area edge &rarr; Erase text": "Brzeg czarnego pola &rarr; Wymaż tekst",
    "Speed lines, drawing &rarr; Redraw (AI)": "Linie ruchu, rysunek &rarr; Przerysuj (AI)",
    "Read in two pieces": "Odczytany w dwóch kawałkach",
    "After Merge": "Po scaleniu",
    "Before": "Przed",
    "Lined up, equal gaps": "W linii, równe odstępy",
    "Fit height": "Dopasuj wysokość",
    "Fit width": "Dopasuj szerokość",
    // example captions
    "The OCR read two of three lines (blue box). <b>Off</b>: only what it read is erased, the third line stays on the page. <b>On</b>: dark marks left inside the white bubble are erased too - never its outline.":
        "OCR odczytał dwie z trzech linii (niebieska ramka). <b>Wył.</b>: wymazane jest tylko to, co odczytano, trzecia linia zostaje na stronie. <b>Wł.</b>: ciemne ślady w białym dymku też są wymazywane - nigdy jego obrys.",
    "A bubble on a screentone, the text close to its outline. <b>Letters</b> erases only the letters. <b>Rectangle</b> fills the text box - it cuts into the outline and leaves a white patch on the tone.":
        "Dymek na rastrze, tekst blisko obrysu. <b>Litery</b> wymazuje same litery. <b>Prostokąt</b> zamalowuje całą ramkę tekstu - wcina się w obrys i zostawia białą łatę na rastrze.",
    "The same page, numbered for a Japanese manga (right to left: the right bubble first) and for a western comic (left to right). The number = the order the AI reads the bubbles in.":
        "Ta sama strona ponumerowana dla mangi japońskiej (od prawej do lewej: najpierw prawy dymek) i dla komiksu zachodniego (od lewej do prawej). Numer = kolejność, w jakiej AI czyta dymki.",
    "A caption box with leftover specks; the dashed area crosses its border. <b>Clean area</b> removes only the specks - the border stays. <b>Fill with background</b> paints the whole area in the colour around it, so the piece of border inside goes too. <b>Ellipse</b> (Shape) touches only the oval inside the area - its corners are safe.":
        "Ramka narracji z pozostałymi kropkami; przerywany obszar przecina jej krawędź. <b>Wyczyść obszar</b> usuwa tylko kropki - krawędź zostaje. <b>Wypełnij tłem</b> maluje cały obszar kolorem otoczenia, więc znika też kawałek krawędzi w środku. <b>Elipsa</b> (Kształt) rusza tylko owal wewnątrz obszaru - jego rogi są bezpieczne.",
    "The same translation in an oval bubble. <b>Off</b>: the text fits a rectangle inside the oval. <b>On</b>: every line is as wide as the bubble at its height - short lines at the top and bottom, a long one in the middle, so the letters can be bigger.":
        "To samo tłumaczenie w owalnym dymku. <b>Wył.</b>: tekst mieści się w prostokącie wewnątrz owalu. <b>Wł.</b>: każda linia jest tak szeroka jak dymek na swojej wysokości - krótkie linie u góry i na dole, długa w środku, więc litery mogą być większe.",
    "A table of contents: the texts stand where the original ones did, each a little elsewhere. Click the one that stands right, add the others with Shift+click, then <b>Left edges on one line</b> and <b>Equal gaps</b>. The others go to the text picked first; the top and the bottom text stay at their heights.":
        "Spis treści: teksty stoją tam, gdzie były oryginalne, każdy trochę inaczej. Kliknij ten, który stoi dobrze, dodaj pozostałe przez Shift+klik, potem <b>Lewe krawędzie w jednej linii</b> i <b>Równe odstępy</b>. Pozostałe dosuwają się do tekstu zaznaczonego jako pierwszy; najwyższy i najniższy tekst zostają na swojej wysokości.",
    "What is under the letters decides the tool. <b>Plain bubble</b>: the automatic erase almost always works; leftovers - <b>Clean area</b>. <b>Screentone</b> (dots) or the <b>edge of a black area</b>: <b>Erase text</b> - it continues the dots / the edge under the letters. <b>Speed lines, a drawing</b>: <b>Redraw (AI)</b> over the whole area (optional add-on).":
        "Narzędzie wybiera się po tym, co jest pod literami. <b>Zwykły dymek</b>: automatyczne wymazywanie prawie zawsze wystarcza; resztki - <b>Wyczyść obszar</b>. <b>Raster</b> (kropki) albo <b>brzeg czarnego pola</b>: <b>Wymaż tekst</b> - przedłuża kropki / brzeg pod literami. <b>Linie ruchu, rysunek</b>: <b>Przerysuj (AI)</b> na całym obszarze (opcjonalny dodatek).",
    "One text read as two bubbles (two outlines, two numbers). Click one piece, <b>Shift</b>+click the other on the page or in the list, then <b>Merge...</b>: the preview shows the joined text in reading order before anything changes.":
        "Jeden tekst odczytany jako dwa dymki (dwa obrysy, dwa numery). Kliknij jeden kawałek, <b>Shift</b>+klik drugi na stronie albo na liście, potem <b>Scal...</b>: podgląd pokazuje połączony tekst w kolejności czytania, zanim cokolwiek się zmieni.",
    "A webtoon strip in the editor. <b>Fit height</b> (the default) shows all of it - a ribbon too narrow to read. <b>Fit width</b> makes it as wide as the view; scroll down with the mouse wheel.":
        "Pasek webtoonu w edytorze. <b>Dopasuj wysokość</b> (domyślnie) pokazuje go całego - wstążka zbyt wąska, żeby czytać. <b>Dopasuj szerokość</b> rozciąga go na szerokość widoku; w dół przewija kółko myszy.",
    "Stored line: <i>I WON'T LET YOU ESCAPE!</i> A new line right of the threshold gets that correction as an example; one left of it does not. Lower threshold = the green area grows: more examples, also less fitting ones.":
        "Zapisana linia: <i>I WON'T LET YOU ESCAPE!</i> Nowa linia na prawo od progu dostaje tę poprawkę jako przykład, na lewo - nie. Niższy próg = zielony obszar rośnie: więcej przykładów, także mniej pasujących.",
};

export function topics({ key, mark, tag, items, EX }) {
    return {
        "start": {
            title: "Pierwsze kroki",
            html: `
                <p>OpenKeyTranslate tłumaczy strony mangi / webtoonów EN &rarr; PL. OCR, czyszczenie obrazu i skład tekstu
                działają na tym komputerze; do dostawcy tłumaczenia (Twój własny klucz) trafia tylko wyciągnięty tekst.</p>
                <ol class="help-steps">
                    <li><b>Projekty</b>: utwórz projekt z folderu, w którym są foldery rozdziałów.</li>
                    <li><b>Lista stron</b> (klik w projekt): importuj rozdziały, otwórz stronę.</li>
                    <li><b>Uruchom OCR + tłumaczenie</b> na stronie, potem przejdź w edytorze dymek po dymku i popraw tłumaczenia.</li>
                    <li>Każda zapisana poprawka trafia do <b>pamięci poprawek</b> i jest pokazywana AI jako przykład na kolejnych stronach.</li>
                    <li>Przełącz na <b>Skład</b> (przycisk pod obrazem), żeby ustawić tekst tam, gdzie ma być.</li>
                    <li><b>Eksportuj strony</b> z listy stron, gdy rozdział jest gotowy (albo <b>Eksportuj stronę</b> w edytorze).</li>
                </ol>
                <p>Najedź na dowolny przycisk, żeby zobaczyć krótką podpowiedź. ${key("?")} w dowolnym miejscu (poza polem
                tekstowym) otwiera tę pomoc; ${key("Esc")}, przycisk &times; albo klik obok ją zamyka i zostawia wszystko tak, jak było.</p>
                <p>Coś nie wyszło (tekst niewymazany, dymek w kawałkach, brakująca linia, tłumaczenie się nie mieści)? Grupa
                <b>Jak naprawić...</b> po lewej ma na każdy przypadek przepis krok po kroku.</p>
                <p class="text-muted">Po uruchomieniu okno otwiera się po kilku sekundach, a model OCR doczytuje się w tle
                (powiadomienie w lewym dolnym rogu odlicza czas; pierwsze uruchomienie go pobiera, z Wstrzymaj / Wznów).
                W tym czasie działa wszystko poza odczytem stron. Lista projektów ma <b>Pierwsze kroki</b> z pierwszymi krokami.</p>`,
        },
        "local-model": {
            title: "Model lokalny (Ollama)",
            html: `
                <p>Zamiast klucza może tłumaczyć model językowy na tym komputerze: bez klucza, bez limitów, bez internetu, a
                tekst nie opuszcza komputera. Ceną są szybkość i jakość - obie zależą od karty graficznej. Aplikacja rozmawia
                z nim jak z każdym serwerem <b>Zgodnym z OpenAI</b>, więc nie ma dla niego osobnego dostawcy.</p>
                <ol class="help-steps">
                    <li>Zainstaluj <b>Ollamę</b> (ollama.com). Działa w tle (ikona w zasobniku).</li>
                    <li>Pobierz model w terminalu (cmd / PowerShell): <code>ollama pull &lt;nazwa&gt;</code>. Wybierz go według
                        pamięci karty graficznej (VRAM) - plik modelu plus około 1 GB musi się w niej zmieścić:
                        <span class="help-if"><b>4 GB</b> (np. GTX 1050 Ti): model około 4B w Q4, np. polski Bielik 4.5B -
                            <code>ollama pull hf.co/second-state/Bielik-4.5B-v3.0-Instruct-GGUF:Q4_K_M</code> (2,9 GB). Tylko krótkie strony - patrz ograniczenia niżej.</span>
                        <span class="help-if"><b>8 GB lub więcej</b>: model 7-12B w Q4 (plik około 4,5-7 GB) - wyraźnie lepszy.</span>
                        <span class="help-if"><b>Bez karty NVIDIA / AMD</b>: działa na procesorze - minuty na stronę.</span></li>
                    <li><code>ollama list</code> pokazuje dokładną nazwę modelu.</li>
                    <li>Ustawienia &rsaquo; Tłumaczenie i klucze API &rsaquo; <b>+ Dodaj klucz</b>: dostawca <b>Zgodny z OpenAI</b>,
                        adres <i>Ollama (local)</i> z listy (<code>http://localhost:11434/v1</code>), klucz pusty, model = nazwa
                        z <code>ollama list</code> (<b>Modele</b> je wypisuje). Naciśnij <b>Test</b>.</li>
                    <li>Uruchamianie ze źródeł z wersją GPU OCR: Ustawienia &rsaquo; Silnik OCR &rsaquo; <b>CPU</b>, żeby OCR nie
                        zabierał modelowi pamięci karty (aplikacja dla Windows i tak czyta na procesorze).</li>
                </ol>
                ${items([
                    ["Czy mieści się na karcie?", `W trakcie tłumaczenia strony <code>ollama ps</code> w terminalu: PROCESSOR
                        <i>100% GPU</i> = cały model jest na karcie. <i>25%/75% CPU/GPU</i> = część się nie zmieściła i działa
                        na procesorze - kilka razy wolniej.`],
                    ["Kontekst", `Domyślny kontekst Ollamy (4096 tokenów) wystarcza na zwykłą stronę mangi (strona z 6 dymkami
                        to około 1300 tokenów zapytania). Bardzo gęste strony: <code>setx OLLAMA_CONTEXT_LENGTH 8192</code>,
                        potem zamknij Ollamę w zasobniku i uruchom ją ponownie - zajmuje to więcej pamięci karty.`],
                    ["Kolejność kluczy", `Klucz wyżej na liście tłumaczy pierwszy. Klucz w chmurze pod lokalnym przejmuje sam,
                        gdy model lokalny zawiedzie; żeby sprawdzić sam model lokalny, wyłącz pozostałe.`],
                    ["„Model się zapętlił”", `Model powtarzał w kółko to samo, aż Ollama go przerwała. Ponowna próba zwykle
                        kończy się tak samo, więc aplikacja jej nie powtarza - pomaga większy model albo klucz w chmurze,
                        albo wpisanie tłumaczenia samemu.`],
                    ["LM Studio", `Tak samo: wczytaj model, uruchom jego lokalny serwer, adres <i>LM Studio (local)</i>
                        (<code>http://localhost:1234/v1</code>).`],
                ])}
                <h4>Ograniczenia - zmierzone na GTX 1050 Ti (4 GB) z Bielikiem 4.5B Q4_K_M</h4>
                <p>Strona z 2 dymkami: około 15 s. Ćwierć modelu nie zmieściła się na karcie (około 11 tokenów/s). Strona
                z 6 dymkami zapętlała się przy każdej próbie: model zapisywał apostrofy jako <code>\\u0027</code>, a potem
                powtarzał <code>\\u0022</code>. Słownictwo medyczne często było błędne (<i>blood ammonia</i> &rarr; <i>krewna
                moczan</i>), a model tłumaczył każdy dymek, który dostał, także te wysłane tylko jako kontekst. Małe modele
                nie trzymają się pewnie formatu odpowiedzi i wiedzą mniej - darmowe klucze w chmurze tłumaczą lepiej; model
                lokalny to opcja do pracy bez internetu i bez limitów.</p>`,
        },
        "fix-erase": {
            title: "Tekst źle wymazany",
            html: `
                <p>Resztki angielskich liter, biała łata na wzorze, rozmazany rysunek. Narzędzia czyszczenia są na pasku
                narzędzi za „OCR ponownie”: przycisk pokazuje ostatnio użyte narzędzie, strzałka obok - wszystkie. Każde działa
                na obszarze zaznaczonym myszą na stronie.</p>
                ${EX.whichCleanTool}
                <ol class="help-steps">
                    <li>Naciśnij <b>Oryginał</b>, żeby zobaczyć, co było pod tekstem, i jeszcze raz <b>Oryginał</b>, żeby wrócić.</li>
                    <li>Automatyczne wymazywanie rozmazało rysunek (tekst na grafice albo wzorze)? Zaznacz ten dymek i naciśnij
                        <b>Wymazywanie: auto</b> - zmieni się na <b>Wymazywanie: wył.</b> i wrócą oryginalne piksele. Dymek dalej
                        jest tłumaczony i składany.</li>
                    <li>Narzędzie wybierz po tym, co jest pod literami (obrazki wyżej):
                        <span class="help-if">zwykły dymek, resztki albo duchy liter &rarr; <b>Wyczyść obszar</b>;</span>
                        <span class="help-if">raster (kropki), brzeg czarnego albo białego pola &rarr; <b>Wymaż tekst</b>;</span>
                        <span class="help-if">linie ruchu, szczegółowy rysunek, tło jak zdjęcie &rarr; <b>Przerysuj (AI)</b> (instalacja raz w Ustawienia &rsaquo; Dodatki, 196 MB).</span></li>
                    <li>Zaznacz obszar trochę większy niż litery. W owalnym dymku najpierw wybierz <b>Kształt: Elipsa</b> (u góry
                        listy narzędzi), żeby rogi obszaru nie dotknęły obrysu dymka.</li>
                    <li>Obejrzyj wynik (powiększ). Niedobrze? <b>Cofnij czyszczenie</b> zdejmuje ostatni obszar (przy kilku -
                        lista: najedź na pozycję, żeby ją zobaczyć, klik cofa tylko ją). Potem spróbuj następnego narzędzia z kroku 3.
                        <span class="help-if">Wymaż tekst zostawił białe plamy na liniach ruchu &rarr; Cofnij czyszczenie, potem Przerysuj (AI) na tym samym obszarze.</span>
                        <span class="help-if">Przerysuj (AI) zrobił z drobnego rastra gładką szarą plamę &rarr; Cofnij czyszczenie, potem Wymaż tekst.</span></li>
                    <li>Dalej mały ślad? <b>Wypełnij tłem</b> maluje obszar kolorem otoczenia - dobre na jednolitym tle,
                        widoczne na wzorze.</li>
                </ol>
                <p class="text-muted">Twoje obszary zostają po „Odbuduj obraz” i „OCR ponownie”; eksport używa wyczyszczonej
                strony. Wszystko dzieje się na Twoim komputerze - obraz nigdzie nie jest wysyłany.</p>`,
        },
        "fix-bubbles": {
            title: "Dymki w kawałkach albo sklejone",
            html: `
                <p class="help-symptom">Jeden tekst odczytany jako dwa albo więcej dymków</p>
                ${EX.mergePieces}
                <ol class="help-steps">
                    <li>Kliknij pierwszy kawałek (na stronie albo na liście).</li>
                    <li>${key("Shift")}+klik pozostałe kawałki - dostają pomarańczowy pasek.</li>
                    <li><b>Scal...</b> (na pasku, który się pojawi) &rarr; sprawdź połączony tekst i jego kolejność w podglądzie &rarr; Scal.
                        <span class="help-if">Dwaj sąsiedzi na liście: <b>Scal z &uarr;</b> / <b>&darr;</b> w panelu dymka robi to jednym kliknięciem.</span>
                        <span class="help-if">Scalony tekst jest tłumaczony ponownie, gdy pole w oknie jest zaznaczone (domyślnie: Ustawienia &rsaquo; Edytor).</span></li>
                </ol>
                <p class="help-symptom">Dwa dymki odczytane jako jeden</p>
                <ol class="help-steps">
                    <li>Zaznacz dymek, naciśnij <b>Rozdziel...</b>.</li>
                    <li>Kliknij linie, które należą do DRUGIEGO dymka (albo zaznacz je prostokątem).</li>
                    <li>Wybierz, co z tłumaczeniem: podzielić automatycznie, samemu wskazać miejsce cięcia albo przetłumaczyć obie części ponownie.</li>
                </ol>
                <p class="help-symptom">Linia w złym dymku</p>
                <ol class="help-steps">
                    <li><b>Rozdziel...</b> na dymku, który ją ma, kliknij tę linię.</li>
                    <li><b>Przenieś wybrane linie do</b> &rarr; dymek, do którego należy (na stronie z wieloma dymkami najbliższe są na górze listy). Jej część tłumaczenia idzie razem z nią.</li>
                </ol>
                <p class="help-symptom">Dymki w złej kolejności</p>
                <p><b>Przesuń dymek w górę listy / Przesuń dymek w dół listy</b> w panelu dymka albo <b>Kolejność</b> na pasku narzędzi dla całej strony (od prawej do
                lewej dla mangi japońskiej). Kolejność to to, co czyta AI, więc ma znaczenie dla tłumaczenia.</p>`,
        },
        "fix-missed": {
            title: "Brakujący albo źle odczytany tekst",
            html: `
                <p class="help-symptom">Brakuje linii dymka (znacznik ${tag("sprawdź tekst", true)} albo widać to na stronie)</p>
                <ol class="help-steps">
                    <li>Zaznacz dymek, naciśnij <b>OCR dymka ponownie</b> - cały dymek jest czytany jeszcze raz jako jedna całość.</li>
                    <li>Dalej brakuje? <b>Zaznacz obszar i OCR</b> i zaznacz cały dymek: odczytany zostanie dokładnie ten obszar.</li>
                    <li>Okno pokazuje tekst przed i teraz: <b>Zachowaj tłumaczenie</b> albo <b>Przetłumacz ponownie</b>
                        (<b>Przywróć stary tekst</b> cofa ponowny odczyt).</li>
                </ol>
                <p class="help-symptom">Nie znaleziono całego dymka albo podpisu</p>
                <ol class="help-steps">
                    <li><b>Dodaj dymek</b> na pasku narzędzi, zaznacz prostokątem tekst. Zostanie odczytany i przetłumaczony.</li>
                </ol>
                <p class="help-symptom">Efekty dźwiękowe i rysowane napisy (BANG, DOKI...)</p>
                <p>Duże, ręcznie rysowane litery, obrócone albo poprzerywane rysunkiem, nie są dla OCR tekstem - nie widzi ich,
                i to normalne. Wiele tłumaczeń zostawia je bez zmian albo dopisuje obok małe tłumaczenie. Żeby mimo to
                przetłumaczyć taki napis: <b>Dodaj dymek</b> wokół niego; gdy nic nie zostanie odczytane, wpisz tekst i wybierz,
                czym jest: <b>Przetłumacz</b> (tekst angielski, AI go przetłumaczy), <b>Bez tłumaczenia</b> (tłumaczenie
                wpisujesz ręcznie), <b>Tekst po polsku</b> (już gotowe tłumaczenie, rysowane tak, jak wpisane) albo <b>Notka
                tłumacza</b> (własny dodatek - prostokąt zaznacz w pustym miejscu). Dla takiego dymka nic nie jest wymazywane -
                rysowane litery usuń przez <b>Przerysuj (AI)</b>, jeśli mają zniknąć (patrz <b>Tekst źle wymazany</b>).</p>
                <p class="help-symptom">Źle odczytane słowo (L/I, 0/O, brakująca litera)</p>
                <p><b>Edytuj</b> obok tekstu oryginalnego, popraw, potem <b>Zachowaj tłumaczenie</b> albo <b>Przetłumacz ponownie</b>.</p>`,
        },
        "fix-fit": {
            title: "Tłumaczenie się nie mieści",
            html: `
                <ol class="help-steps">
                    <li>Przełącz na <b>Skład</b> (przełącznik pod obrazem) i kliknij pole tekstu dymka.</li>
                    <li><b>Czerwona ramka</b> = tekst się nie mieści. Najpierw spróbuj <b>Dopasuj do dymka</b>: pole staje się
                        całym wnętrzem dymka.</li>
                    <li>Dalej czerwona? Powiększ pole, przeciągając jego rogi albo boki, albo wybierz mniejszy stały rozmiar.
                        <span class="help-if">Ramka do tekstu (w komunikacie w panelu) = pole tak duże, jak potrzebuje tekst.</span></li>
                    <li>Linie źle się łamią? Wstaw własne podziały w <b>Linie</b> (Enter tam, gdzie ma się zacząć nowa linia).</li>
                    <li>Nic nie pomaga: <b>kliknij tekst dwa razy</b> i skróć go - dymek to nie książka.</li>
                </ol>`,
        },
        "fix-translation": {
            title: "Tłumaczenie nie wyszło, puste albo wolne",
            html: `
                ${items([
                    [`<span class="help-danger">(brak tłumaczenia AI)</span>`, `Model nic nie odpowiedział dla tego dymka albo
                        zapytanie się nie udało. <b>Przetłumacz dymek</b> w panelu dymka (jeden dymek) albo <b>Przetłumacz stronę</b>
                        na pasku narzędzi (zapyta, co: dymki z tekstem AI - Twoje poprawki zostają - albo wszystkie).`],
                    ["„Żaden klucz nie przetłumaczył...”", `Ustawienia &rsaquo; Tłumaczenie i klucze API &rsaquo; <b>Test</b> przy każdym kluczu.
                        <i>limit wyczerpany</i>: poczekaj (darmowe klucze mają limit na minutę i na dzień - dzień Google kończy się
                        o 09:00 czasu polskiego) albo dodaj drugi klucz: klucze Groq i Gemini można mieszać, zastępują się nawzajem.
                        <i>odrzucony</i>: klucz został usunięty albo źle wklejony - wklej go jeszcze raz.`],
                    ["Strona trwa długo", `W trakcie strona pokazuje, co się dzieje: odczyt tekstu (jak daleko w dół strony),
                        tłumaczenie (na który klucz czeka), wymazywanie. Darmowy klucz, który wyczerpał limit na minutę,
                        odpoczywa około minuty - w tym czasie używany jest następny włączony klucz. OCR na procesorze trwa 10-60 s
                        na stronę mangi i kilka minut na długi pasek webtoonu (Ustawienia &rsaquo; Silnik OCR: model detekcji
                        mobile jest około 3x szybszy); pierwsza strona po uruchomieniu może trwać dłużej (model OCR doczytuje się w tle).
                        Wolny serwer tłumaczenia (przeciążony model odpowiada dopiero po minutach): pasek nad stroną pokazuje,
                        jak długo już czeka (zapytanie Gemini poddaje się po 2 minutach), i <i>Zatrzymaj</i>.
                        W tym czasie można dalej pracować na stronie - zmienione dymki zachowują Twoją wersję. Gdy się nie
                        uda, powód zostaje na tym pasku, dopóki go nie zamkniesz. Gdy jeden klucz tak na próżno odczekał,
                        pozostałe klucze z TYM SAMYM modelem nie są już próbowane w tym zapytaniu (serwer jest wolny dla
                        modelu, czekałyby tak samo) - klucze z innym modelem tak. „503 high demand” albo „504
                        DEADLINE_EXCEEDED” w logu = przeciążony serwer dostawcy, nie blokada Twojego klucza.`],
                    ["„Model się zapętlił”", `Model lokalny (Ollama) powtarzał w kółko to samo, aż jego serwer przerwał
                        odpowiedź. Ponowna próba zwykle kończy się tak samo: pomaga większy model albo klucz w chmurze
                        (klucz włączony pod lokalnym przejmuje sam). Patrz <b>Model lokalny (Ollama)</b>.`],
                    ["Tłumaczenie jest złe", `Popraw je i zapisz: poprawka trafia do pamięci poprawek, a AI widzi ją później
                        jako przykład przy podobnych liniach. Imię albo termin, który ma być zawsze taki sam: <b>Glosariusz</b>.`],
                    ["Bez internetu", `Internet jest potrzebny tylko do tłumaczenia (i jednorazowo do pobrania modeli przy pierwszym
                        uruchomieniu). Bez niego działają projekty, OCR, czyszczenie, edycja, skład i eksport; tłumaczenie kończy się
                        komunikatem „brak połączenia”, a strona zostaje z wynikiem OCR.`],
                ])}`,
        },
        "fix-tall": {
            title: "Webtoon: bardzo wysokie strony",
            html: `
                ${EX.fitWidth}
                <ol class="help-steps">
                    <li><b>Więcej &#9662;</b> &rsaquo; <b>Dopasuj szerokość</b> (albo przycisk w podpowiedzi, którą edytor pokazuje
                        na pierwszej wysokiej stronie). Edytor dopasowuje szerokość na każdej stronie tego projektu, dopóki nie
                        wybierzesz <b>Dopasuj wysokość</b> albo nie zmienisz powiększenia sam.</li>
                    <li>Kółko myszy = przewijanie w dół strony; ${key("Ctrl")}+kółko = powiększenie w miejscu kursora; przytrzymany
                        środkowy przycisk i przeciąganie = przesuwanie strony, także poza jej krawędź.</li>
                    <li>Wybranie dymka na liście przewija stronę do niego.</li>
                    <li>Notka grupy skanlacyjnej na pierwszym albo ostatnim pasku rozdziału: <b>Więcej &#9662;</b> &rsaquo;
                        <b>Przytnij stronę...</b>, kliknij, gdzie komiks się zaczyna (albo kończy), i utnij wszystko powyżej
                        (albo poniżej) - nie trafi do eksportu i nie będzie tłumaczona.</li>
                </ol>
                <p class="text-muted">OCR czyta wysoką stronę w częściach (postęp w trakcie mówi, którą); widok Debug OCR
                (Ustawienia &rsaquo; Edytor) pokazuje, gdzie ją pocięto.</p>`,
        },
        "markers": {
            title: "Znaczniki na liście dymków",
            html: `
                <p>Znacznik na prawym końcu wiersza mówi, co się stało z tym dymkiem. Jest czytany z pliku strony, więc
                zostaje po odświeżeniu.</p>
                ${items([
                    [`${mark("edited")} Poprawiony`, `Zapisany tekst różni się od szkicu AI. Jest na stronie i trafia też do
                        pamięci poprawek jako przykład „poprawiony” (chyba że jest krótszy niż minimalna liczba słów z Ustawień
                        albo jest duplikatem).`],
                    [`${mark("accepted")} Zaakceptowany`, `Przejście dalej (strzałki, przyciski &larr; / &rarr; albo Zapisz) bez
                        zmiany tekstu AI. Zapisane tylko w pliku strony, jako „przejrzany” do oceny -
                        <b>nic nie trafia do pamięci</b>. Znika, gdy dymek zostanie przetłumaczony ponownie na inny tekst.`],
                    [`${mark("unsaved")} Niezapisany`, `Tekst w tym dymku jest w trakcie pisania i nie jest jeszcze zapisany. Zapisz,
                        ${key("Ctrl")}+${key("Enter")} albo przejście do innego dymka zapisuje. Wyjście ze strony najpierw pyta.`],
                    [`<span class="help-none">brak znacznika</span>`, `Jeszcze nieprzejrzany (albo przetłumaczony od tego czasu ponownie).`],
                ])}
                <p>Nagłówek listy je liczy: ${mark("edited")} poprawione, ${mark("accepted")} zaakceptowane i ile zostało.
                <b>Akceptuj stronę</b> pod obrazem daje znacznik Zaakceptowany wszystkim pozostałym dymkom naraz - patrz
                <b>Etapy stron i przegląd</b>.</p>
                <h4>Znaczniki w wierszu</h4>
                ${items([
                    [tag("sprawdź tekst", true), `Ciemne piksele w dymku nie są pokryte tekstem OCR - może brakować tekstu.
                        Spróbuj <b>OCR dymka ponownie</b> albo <b>Zaznacz obszar i OCR</b>.`],
                    [tag("odczytany ponownie"), `Dymek został odczytany jeszcze raz w całości, bo pierwszy przebieg pominął linie.`],
                    [tag("tekst poprawiony"), `Tekst źródłowy został automatycznie oczyszczony albo poprawiony ręcznie. Najedź, żeby
                        zobaczyć surowy OCR; <b>Użyj surowego OCR</b> przywraca surowy tekst.`],
                    [`<span class="help-none">pominięty (&hellip;)</span>`, `Nie jest tłumaczony (numer strony, symbole albo pominięty
                        ręcznie): oryginalne piksele zostają na stronie. <i>ignorowany tekst</i> = pasuje do Ustawienia &gt; OCR:
                        ignorowany tekst (znak wodny, nazwa strony) - jego litery i tak są wymazywane jak znak wodny;
                        <b>Wymazywanie: wył.</b> je zostawia. <i>ucięte</i> = leży w części strony uciętej przez <b>Przytnij
                        stronę</b>. <b>Nie pomijaj</b> (ten sam przycisk po pominięciu) to cofa.`],
                    [`<span class="help-danger">(brak tłumaczenia AI)</span>`, `Model nic nie zwrócił dla tego dymka. Użyj
                        <b>Przetłumacz dymek</b> albo wpisz własny tekst.`],
                    [tag("notka tłumacza") + " / " + tag("Tekst po polsku"), `Dymek dodany z własnym tekstem (Dodaj dymek, nic
                        nie odczytano): trafia na stronę tak, jak wpisany, nigdy nie jest tłumaczony ani zapisywany w pamięci.`],
                    [`<span class="help-stripe"></span> Pomarańczowy pasek`, `Wybrany do scalenia (${key("Shift")}+klik).`],
                ])}
                <h4>Na obrazie strony</h4>
                <p>Każdy dymek ma obrys ze swoim numerem (kolejność czytania). Zaznaczony dymek jest podświetlony;
                przerywany pomarańczowy obrys oznacza dymek wybrany do scalenia.</p>`,
        },
        "saving": {
            title: "Zapisywanie i pamięć",
            html: `
                ${items([
                    ["Zapisz / Ctrl+Enter", `Wpisuje tekst do strony. Jeśli różni się od szkicu AI, staje się też poprawką w
                        pamięci, używaną później jako przykład przy podobnych liniach. Gdy ten sam termin poprawiono tak samo
                        więcej niż raz, może się pojawić okno „Dodać do glosariusza?”.`],
                    ["Przejście do innego dymka", `Najpierw zapisuje poprawkę (nieudany zapis zostawia na tym dymku). Niezmieniony
                        dymek dostaje znacznik ${mark("accepted")} Zaakceptowany.`],
                    ["Przywróć tekst AI / Cofnij", `Zmieniają tylko pole tekstu (szkic AI / tekst z chwili otwarcia). Nic nie jest
                        zapisywane, dopóki nie zapiszesz albo nie przejdziesz dalej.`],
                    ["Zatwierdź do pamięci", `Widoczne tylko, gdy w Ustawienia &rsaquo; Pamięć jest włączone „Pozwól zatwierdzać
                        niezmienione tłumaczenia”. Zapisuje <b>niezmienione</b> tłumaczenie AI jako przykład „zatwierdzony”. Samo
                        przejście dalej nigdy tego nie robi.`],
                    ["Użyte z pamięci", `Panel pod polem tekstu: które przykłady z pamięci i terminy glosariusza dostało AI dla tego
                        dymka. „otwórz w pamięci &#8599;” otwiera ten wpis na stronie Pamięć w nowej karcie, do edycji albo usunięcia.`],
                ])}
                <p>Błędne wpisy można później poprawić na stronie <b>Pamięć</b> (edycja, usuwanie, znajdź i zamień).</p>`,
        },
        "bubble": {
            title: "Edytor: panel dymka",
            html: items([
                ["Podwójne kliknięcie na stronie", `Otwiera tłumaczenie tego dymka w małym polu od razu na stronie - w Tłumaczeniu i w Składzie, bez przechodzenia do panelu. ${key("Ctrl")}+${key("Enter")} albo klik obok zapisuje, ${key("Esc")} zostawia tekst bez zmian, ${key("Enter")} = nowa linia. To to samo tłumaczenie co w panelu: zmiana liczy się jako Twoja poprawka i tak samo trafia do pamięci.`],
                ["Usuń", "Usuwa dymek ze strony (fałszywe odczyty OCR). Czysty obraz jest odbudowywany bez niego."],
                ["Edytuj (tekst oryginalny)", "Poprawka błędu OCR w angielskim źródle. „Użyj surowego OCR” cofa automatyczne oczyszczenie. Potem okno pokazuje tekst przed i teraz i pyta: <b>Zachowaj tłumaczenie</b> (domyślnie, po prawej) albo <b>Przetłumacz ponownie</b> (żółta notka w panelu przypomina wtedy, że tekst się zmienił; <b>Pasuje</b> ją chowa). „Rób tak za każdym razem” w oknie albo Ustawienia &gt; Edytor wyłącza pytanie. Nieużyta jeszcze poprawka tego dymka w pamięci przechodzi na poprawioną linię angielską, żeby pamięć nie trzymała błędnego odczytu."],
                ["Przetłumacz dymek", "Tłumaczy ponownie tylko ten dymek; sąsiednie idą jako kontekst, pamięć i glosariusz działają. Najpierw pyta, jeśli dymek był poprawiany."],
                ["OCR dymka ponownie", "Czyta jeszcze raz całe wnętrze dymka jako jeden wycinek - znajduje linie pominięte przy odczycie strony. Ten sam tekst = komunikat u góry (tłumaczenie zostaje). Inny tekst = okno z <b>Przed</b> / <b>Teraz</b> (zmienione słowa zaznaczone) i trzema odpowiedziami: <b>Zachowaj tłumaczenie</b> (domyślnie), <b>Przetłumacz ponownie</b> albo <b>Przywróć stary tekst</b> (cofa ponowny odczyt: tekst, ramkę i linie)."],
                ["Zaznacz obszar i OCR", "Obszar rysowany ręcznie, gdy wykryta ramka pomija linię; odczytany zostaje dokładnie ten obszar. Potem to samo okno co przy OCR dymka ponownie."],
                ["Przesuń dymek w górę / w dół listy", "Przesuwa dymek o jedno miejsce w górę / w dół listy dymków - lista to kolejność czytania, więc jest czytany i tłumaczony o jedno miejsce wcześniej / później (zmienia się jego numer, nie miejsce na stronie)."],
                ["Scal z &uarr; / &darr;", `Łączy dymek z sąsiadem na liście. Dowolne dymki: ${key("Shift")}+klik na stronie albo na liście, potem <b>Scal...</b> (najpierw podgląd z kolejnością). Scalony dymek nie jest tłumaczony ponownie, chyba że zaznaczysz to w oknie (domyślnie zaznaczone: Ustawienia &gt; Edytor).`],
                ["Rozdziel...", "OCR skleił dwa dymki (albo etykiety mapy): kliknij na stronie linie nowego dymka - albo zaznacz kilka prostokątem (mały tekst przy małym powiększeniu). Okno pyta, co z tłumaczeniem: <b>Podziel automatycznie</b> (po zdaniach; jedno zdanie: na przecinku albo spójniku, BUT &rarr; ALE - część, której nie dało się czysto podzielić, dostaje znacznik <b>sprawdź tłumaczenie</b>), <b>Wybierz miejsce cięcia</b> (klik w słowo, od którego zaczyna się druga część - bez zapytania, bez znacznika) albo <b>Przetłumacz obie części ponownie</b> (po jednym zapytaniu; części pokazują w tym czasie <i>Tłumaczenie...</i>). Zamiast tego <b>Przenieś wybrane linie do</b> istniejącego dymka: dla linii, którą OCR wstawił do złego dymka - przechodzi tam razem ze swoją częścią tłumaczenia."],
                ["Google &#8599;", "Obok Edytuj: otwiera tekst angielski w Tłumaczu Google w przeglądarce - druga opinia do porównania ze szkicem AI. Wymaga internetu i wysyła tekst do Google; nic nie wraca do aplikacji."],
                ["Kopiuj (ikona)", `Obok Google: kopiuje angielski tekst dymka do schowka - np. żeby przetłumaczyć go samemu w dowolnym czacie AI, gdy żaden klucz nie działa, i wpisać odpowiedź. ${key("Shift")}+klik kopiuje całą stronę: każdy niepominięty dymek, ponumerowany jak na liście.`],
                ["Pomiń / Nie pomijaj", "Pomiń = nie tłumacz tego dymka i przywróć oryginalne piksele (numery stron, śmieci). Pominięty dymek ma w tym miejscu <b>Nie pomijaj</b>: jest znowu tłumaczony, a jego tekst wymazywany."],
                ["Pisownia", "Polskie sprawdzanie pisowni w polu tekstu, wł. / wył."],
                ["Wymazywanie: auto / wył.", "<b>wył.</b> = dymek dalej jest tłumaczony i składany, ale wracają jego ORYGINALNE piksele - na wypadek, gdy automatyczne wymazywanie rozmazało rysunek (tekst na rastrze albo grafice). Litery usuń wtedy narzędziami czyszczenia, najlepiej <b>Wymaż tekst</b>. Panel pokazuje „oryginalne litery zostają”. Ponowne naciśnięcie znów wymazuje litery automatycznie. Zostaje po OCR ponownie dla tego samego tekstu."],
                ["Zapisz, &larr; / &rarr;", "Patrz <b>Zapisywanie i pamięć</b>. Na pierwszym / ostatnim dymku strzałki przechodzą na poprzednią / następną stronę."],
            ]),
        },
        "toolbar": {
            title: "Edytor: pasek narzędzi strony",
            html: items([
                ["&larr; / &rarr;", "Poprzednia / następna strona."],
                ["&raquo;", "Następna strona do przejrzenia: przeskakuje gotowe strony do pierwszej po tej, której tłumaczenie nie jest jeszcze przejrzane (w trybie przeglądu „akceptuj tekst + układ”: nie w pełni przejrzanej). Skrót w Klawiatura i mysz."],
                ["Kopiuj ścieżkę, Otwórz folder, Otwórz JSON, Pokaż plik oryginału", "Pliki strony na dysku (Więcej &#9662;). Pokaż plik oryginału zaznacza zaimportowaną stronę w folderze raw."],
                ["Znajdź i zamień...", "Więcej &#9662; (też na liście stron): zamiana słów w tłumaczeniach KAŻDEJ strony - np. termin, który chcesz zmienić. Całe słowa albo słowo z polskimi końcówkami (każde zachowuje swoją końcówkę). Najpierw podgląd z polem do odznaczenia przy każdym dymku; opcjonalnie to samo w pamięci poprawek. Szkice AI się nie zmieniają, więc zamienione dymki liczą się jako poprawione."],
                ["Usuń stronę", "Usuwa stronę z listy; plik zostaje na dysku (Pokaż wyłączone przywraca ją)."],
                ["Przytnij stronę...", "Więcej &#9662;: ucina ze strony część, która nie jest komiksem - zwykle notkę grupy skanlacyjnej na początku albo końcu rozdziału, doklejoną do pierwszego lub ostatniego paska. Kliknij, gdzie komiks się zaczyna lub kończy, potem <b>Utnij wszystko powyżej</b> albo <b>poniżej</b> (najechanie na opcję zaciemnia to, co odpadnie). Gdy tuż obok kliknięcia (kilka pikseli na ekranie) jest pusty pas, linia przeskakuje do niego, zanim cokolwiek wybierzesz - gruba linia to miejsce cięcia, kropkowana to kliknięcie, a <b>Dokładnie w miejscu kliknięcia</b> w menu wraca do kliknięcia; Shift+klik nigdy nie przesuwa cięcia. Nic nie jest usuwane: edytor pokazuje tę część zacienioną, z przyciskiem <b>Przywróć</b>; eksport ją pomija, a jej dymki są pominięte (<i>ucięte</i>) - nie są tłumaczone. OCR ponownie zachowuje cięcie. Strona, która jest w całości notką: Usuń stronę."],
                ["Przetłumacz stronę", `Samo tłumaczenie, dla całej strony. Okno pyta, co: dymki, które mają jeszcze tekst AI (Twoje poprawki zostają), wszystkie (poprawki nadpisane) albo tylko otwarty dymek. <b>Nie pytaj ponownie</b> w oknie (albo Ustawienia &gt; Edytor) zapamiętuje odpowiedź; ${key("Shift")}+klik i tak pyta. W trakcie można dalej pracować; pasek nad stroną pokazuje czekanie i <i>Zatrzymaj</i>, a inna strona projektu tłumaczona w tle ma swój pasek pod nim. Kliknięte przez pomyłkę? Komunikat po nim, a później Więcej &#9662;, ma <b>Przywróć poprzednie tłumaczenia</b> - dymki zmienione od tego czasu zachowują zmianę (do OCR ponownie tej strony albo ponownego uruchomienia programu).`],
                ["OCR ponownie", "OCR + czyszczenie jeszcze raz dla tej strony. Tłumaczenia dymków, których tekst się nie zmienił, zostają. Pole <b>Cała strona jest obrócona</b> w oknie zaznacz tylko dla skanu leżącego bokiem albo do góry nogami (bokiem tekst na zwykłej stronie tego nie potrzebuje)."],
                ["Podgląd tekstu", "Pokazuje stronę z tłumaczeniem wpisanym w dymki (inaczej czystą stronę). Też w Składzie: wyłączony = czysta strona pod polami tekstu (pola zostają i można je przesuwać) - żeby zobaczyć, co jest pod tekstem; zostaje tak na kolejnych stronach, dopóki go nie włączysz."],
                ["Oryginał", "Pokazuje zamiast tego ORYGINALNĄ stronę z importu (tekst niewymazany) - żeby zobaczyć, jak wyglądała pominięta linia albo resztka po czyszczeniu. Ponownie (albo skrót) wraca; obrysy zostają na miejscu."],
                ["Debug OCR", "Tylko po włączeniu w Ustawienia &gt; Edytor. Rysuje na stronie, co widział OCR: przyjęte odczyty (zielone = pewność 0,95+, bursztynowe = niższa), odczyty z drugiej szansy (fioletowe), odczyty poniżej progu (czerwone, nieużyte), odczyty / linie / dymki usunięte przez późniejszy krok (pomarańczowe: duplikaty, szum, wzorce ignorowania, linie przecięte krawędzią plastra) i cięcia wysokiej strony (niebieskie). Najedź na obrys, żeby zobaczyć tekst i wynik; panel przełącza warstwy i wymienia wszystko, co nieużyte - klik przenosi do pozycji. Strony odczytane przed tą wersją pokazują tylko przyjęte odczyty, dopóki nie zrobisz OCR ponownie."],
                ["Dodaj dymek", `Zaznacz prostokątem tekst pominięty przez OCR; zostanie odczytany, dodany jako nowy dymek i przetłumaczony. ${key("Esc")} anuluje. Gdy OCR nic tam nie odczyta (rysowane efekty dźwiękowe, napisy odręczne, puste miejsce), wpisz tekst i wybierz: <b>Przetłumacz</b>, <b>Bez tłumaczenia</b> (tłumaczenie wpisujesz ręcznie), <b>Tekst po polsku</b> (rysowany tak, jak wpisany) albo <b>Notka tłumacza</b>. Dla wpisanego dymka nic nie jest wymazywane: oryginalny napis usuń przez Wymaż tekst, Wypełnij tłem albo Przerysuj (AI).`],
                ["Kolejność", "Na końcu paska (w wąskim oknie pierwsza przechodzi do drugiego wiersza). Kolejność czytania strony (z góry na dół, od prawej do lewej, od lewej do prawej): wybór od razu przenumerowuje dymki, Cofnij w komunikacie. Dwie ostatnie pozycje stosują ją do całego rozdziału / projektu - „cały projekt” jest też zapamiętywany dla stron przetwarzanych później (strony w tle, nowe rozdziały). Pojedyncze dymki poprawiaj przez Przesuń dymek w górę / w dół listy. OCR ponownie zachowuje kolejność strony."],
                ["Odbuduj obraz", "Tworzy czystą stronę jeszcze raz z oryginalnego obrazu: wymazuje tekst każdego niepominiętego dymka (z linii tekstu zapisanych przez OCR) i nakłada Twoje wyczyszczone obszary. Na wypadek, gdy czysta strona nie pasuje już do dymków - po usunięciu albo pominięciu dymków, po aktualizacji czyszczenia. Bez OCR, bez tłumaczenia, nic innego się nie zmienia. Strony sprzed zapisywania danych linii potrzebują najpierw jednego OCR ponownie."],
                ["Narzędzia czyszczenia / Cofnij czyszczenie", `Zaznacz obszar na tekście albo pozostałym śladzie. Przycisk pamięta ostatnio wybrane narzędzie i pokazuje kształt (&#9645; prostokąt, &#9711; elipsa, &#11040; wielokąt); strzałka obok je wymienia. <b>Kształt</b> u góry listy, dla każdego narzędzia: <b>Prostokąt</b>, <b>Elipsa</b> albo <b>Wielokąt</b> - z Elipsą ruszany jest tylko owal w zaznaczonym prostokącie, a kolor brany tuż za owalem, więc w owalnym albo kolczastym dymku rogi nie zamalowują obrysu. <b>Wielokąta</b> się nie przeciąga: klikaj kolejne rogi (podwójny klik, ${key("Enter")} albo klik w pierwszy róg zamyka kształt, ${key("Backspace")} cofa ostatni róg) - na ukośny pasek ze znakiem wodnym przez rysunek, gdzie prostokąt wokół niego zabrałby tyle samo rysunku. Narzędzia:<br>
                    <b>Wymaż tekst</b> znajduje litery w obszarze (linie OCR, które tam są, albo odczytuje obszar) i wymazuje tylko je, z ich jasną obwódką. Każdą dziurę wypełnia najlepszym znalezionym sposobem: jednolity kolor jest malowany; gdzie litery przecinają brzeg czarnego (albo białego) pola, ten brzeg jest przedłużany prosto pod nimi; regularny raster jest kontynuowany kropka po kropce (linie rysunku w nim też); co zostanie (rysunek), przerysowuje model AI, jeśli jest zainstalowany, w przeciwnym razie wypełnia z otoczenia. Komunikat mówi, czego użyto. Na rastrowym niebie zachowuje raster - Przerysuj (AI) na całym obszarze robi z niego gładką szarą plamę. Przy dużym powiększeniu drobny raster może pokazać delikatne szwy w miejscu liter.<br>
                    <b>Wymaż tekst (AI)</b> (tylko z opcjonalnym modelem): te same litery, ale pod wszystkimi przerysowuje AI - spróbuj, gdy Wymaż tekst zostawił widoczny wzór; drobny raster robi się tam gładszy i szary. Zwykle nie trzeba wybierać: Wymaż tekst sam używa modelu tam, gdzie nic lepszego nie pasuje.<br>
                    <b>Wyczyść obszar</b> usuwa ślady w środku (resztki liter, duchy) - krawędzie ramek i rysunek przecinający brzeg obszaru zostają; <b>Wypełnij tłem</b> maluje cały obszar kolorem otoczenia; <b>Przerysuj (AI)</b> (tylko po instalacji opcjonalnego modelu w Ustawienia &gt; Dodatki) przerysowuje wszystko pod obszarem - na ślady na grafice, których OCR nie umie odczytać; kilka sekund, nigdy nie działa samo.<br>
                    ${key("Esc")} przed puszczeniem przycisku myszy anuluje obszar. Zostają po Odbuduj obraz i OCR ponownie. Cofnij czyszczenie je zdejmuje (wyszarzone, dopóki strona żadnego nie ma); przy jednym najechanie na przycisk pokazuje jego obszar; przy kilku otwiera się lista - najedź na pozycję, żeby zobaczyć jej obszar na stronie (widok jedzie do niego i wraca po zjechaniu z listy), klik cofa tylko ją (${key("Shift")}+klik: wszystkie). Obszar, w którym nic się nie zmieniło (brak tekstu albo litery już wymazane), nie trafia na listę.
                    Które narzędzie do jakiego tła, krok po kroku: <b>Jak naprawić... &rsaquo; Tekst źle wymazany</b>.`],
                ["&minus; / +", `Powiększenie w środku widoku. ${key("Ctrl")}+kółko powiększa w miejscu kursora (punkt pod nim zostaje na miejscu). Po powiększeniu: przytrzymaj środkowy przycisk myszy (kółko) i przeciągaj, żeby przesuwać stronę - także poza jej krawędź, więc dymek z rogu strony może stanąć na środku widoku. Samo kółko zatrzymuje się najpierw na krawędzi strony; następny obrót przewija dalej.`],
                ["Więcej &#9662;", "Dopasuj szerokość / Dopasuj wysokość, Resetuj układ i narzędzia strony: przytnij stronę, kopiuj ścieżkę JSON, otwórz folder, usuń (wyłącz) stronę. Dopasuj szerokość zostaje na kolejnych stronach projektu (paski webtoonu), dopóki nie zmienisz powiększenia sam albo nie wybierzesz Dopasuj wysokość."],
                ["Resetuj układ", "Przywraca domyślne rozmiary paneli."],
                ["Komunikaty", "Krótkie komunikaty pojawiają się u góry, pod tym paskiem. Zostają, dopóki jest nad nimi mysz; &times; zamyka komunikat."],
                ["Przyciski przyciemnione po uruchomieniu", "Model OCR doczytuje się jeszcze w tle (powiadomienie w lewym dolnym rogu). Uruchom OCR, OCR ponownie, Dodaj dymek i OCR dymka działają, gdy będzie gotowy - zwykle po kilkunastu sekundach."],
                ["Następna strona w tle", "Po otwarciu strony następna strona z listy, jeszcze nieodczytana, dostaje w tle OCR i czyszczenie - bez tłumaczenia: to rusza dopiero po jej otwarciu, z poprawkami zrobionymi do tego czasu. Ustawienia &gt; Edytor to wyłącza: lżej dla słabego laptopa, a OCR ponownie na otwartej stronie nie czeka na stronę w tle."],
            ]) + `<h4>Przykład: narzędzia czyszczenia</h4>${EX.cleanTools}`,
        },
        "lettering": {
            title: "Edytor: tryb Skład",
            html: items([
                ["Tłumaczenie | Skład", "Przełącznik pod obrazem, po prawej (skrót w Klawiatura i mysz). Skład pokazuje stronę z tekstem tak, jak zapisze ją eksport; <b>Podgląd tekstu</b> na pasku chowa tekst (pola zostają)."],
                ["Pola tekstu", `Każdy narysowany dymek ma pole. Klik zaznacza; przeciąganie przesuwa - tekst idzie za myszą, a zapisuje się po puszczeniu przycisku (${key("Shift")} podczas przeciągania: tylko równo w poziomie albo w pionie, ${key("Esc")}: z powrotem tam, gdzie był). Rogi zmieniają rozmiar - albo bok (mały kwadrat na jego środku albo dowolne miejsce na nim) przesuwa tylko ten bok (też po obrocie; ${key("Alt")} = równo od środka), uchwyt nad polem obraca (${key("Shift")}: dowolny kąt, inaczej co 5°).`],
                ["Cofanie", `${key("Ctrl")}+${key("Z")} albo strzałka na górze panelu cofa ostatnią zmianę w Składzie, jedną po drugiej - zmiana w kilku tekstach naraz to jeden krok. Kroki są pamiętane do wyjścia ze strony.`],
                ["Kilka tekstów naraz", `${key("Shift")}+klik dodaje tekst (na stronie albo na liście) albo go odejmuje; można też przeciągnąć ramkę po pustym miejscu strony; ${key("Ctrl")}+${key("A")} = wszystkie teksty strony; ${key("Esc")} = znowu jeden. Przeciągnięcie jednego przesuwa wszystkie razem. Wszystko w panelu - rozmiar czcionki, czcionka, wyrównanie, kolor, obrys, krycie, obrót, Dopasuj do dymka, Resetuj dymek - zmienia się wtedy we wszystkich. Wartość, która się między nimi różni, to <i>różne</i>; &minus; / + zmieniają każdy tekst od jego własnego rozmiaru.`],
                ["Ustaw w linii, Równe odstępy", "Przy co najmniej dwóch zaznaczonych tekstach, na górze panelu: lewe krawędzie, środki albo prawe krawędzie w jednej linii (teksty jeden pod drugim: spis treści, lista) albo górne krawędzie, środki lub dolne krawędzie (teksty obok siebie). <b>do tekstu: pierwszego</b> = tekst zaznaczony jako pierwszy stoi, a pozostałe dosuwają się do niego (ma grubszą ramkę); <b>skrajnego</b> = dosuwają się do najdalej wysuniętego. Wybór jest pamiętany. <b>Równe odstępy</b>, przy co najmniej trzech: pierwszy i ostatni zostają, a te pomiędzy dostają taką samą odległość. Liczą się litery, nie ramki."],
                ["Położenie: środek strony", "Dwa przyciski obok <b>Położenie</b> ustawiają tekst (albo wszystkie zaznaczone razem, z zachowaniem odległości) na środku strony: w poziomie albo w pionie."],
                ["Magnes", `Podkowa obok <b>Położenie</b>; na początku włączona. Przeciągany tekst przyciąga się do krawędzi i środka innych tekstów oraz do środka strony, gdy jest blisko; różowa linia pokazuje, do czego się przyciągnął. Klik ją wyłącza (program to pamięta); ${key("Ctrl")} przytrzymany podczas przeciągania = wyłączona tylko na ten ruch. Siatki nie ma: strona komiksu jej nie ma, teksty ustawia się względem innych tekstów.`],
                ["Auto", "Po prawej stronie wiersza: podświetlone = program sam dobiera tę wartość (wnętrze dymka, największy rozmiar, który się mieści, pochylenie oryginału, białe litery na ciemnym polu). Gaśnie po ręcznym ustawieniu; klik oddaje wybór programowi."],
                ["Czcionka", "Dla dymka: klik w czcionkę i wpisanie części nazwy wyszukuje (ostatnio używane na górze; własne dodasz w Ustawienia > Tekst i czcionki), <b>B</b> pogrubienie i <i>I</i> kursywa - udawane, gdy czcionka nie ma pliku pogrubienia / kursywy. Domyślna (Ustawienia) = domyślna czcionka tekstu projektu."],
                ["Linie", "Tekst tak, jak jest rysowany, linia po linii. Enter tam, gdzie ma być własny podział linii - także w środku słowa (efekt dźwiękowy po jednej literze w linii). Przy automatycznym rozmiarze Twoje linie zostają całe, a rozmiar maleje, żeby się zmieściły. Tu zmieniają się tylko podziały; żeby zmienić słowa, kliknij dwa razy tekst na stronie. Zmiana działa po wyjściu z pola. <b>Pionowo</b> = jedna litera w linii, pusta linia między słowami (wysoki wąski dymek, efekt pisany w dół). <b>Auto</b> obok = znów automatyczne łamanie. Podziały, które nie pasują już do zmienionego tłumaczenia, są pomijane."],
                ["Dopasuj do dymka", "Pole tekstu = znowu wnętrze dymka, wyśrodkowane w poziomie i pionie, największy rozmiar, który się mieści. Czcionka, obrys i kąt zostają. W owalnym dymku każda linia jest tak szeroka jak dymek na swojej wysokości (krótkie linie u góry i na dole) - wyłączysz w Ustawienia > Tekst i czcionki."],
                ["Rozmiar czcionki, Wyrównanie, Obrót", "Rozmiar czcionki: Auto = największy, który się mieści, albo stały. Wyrównanie: trzy pierwsze obrazki = do lewej, do środka, do prawej; trzy następne = na górze, w środku, na dole pola (najedź na obrazek, żeby zobaczyć nazwę). Tekst ukośny w oryginale (etykiety map) jest składany pod tym samym kątem (Auto obok obrotu); <b>0°</b> trzyma go poziomo. <b>Resetuj dymek</b> = wszystko znowu automatyczne."],
                ["Litery i obrys", "Litery czarne albo białe; obrys ma zawsze drugi kolor i rośnie z tekstem. Biały obrys w białym dymku jest niewidoczny - jest dla tekstu na grafice. Na ciemnym polu tekstu (biały tekst w czarnych ramkach) litery same są białe (Auto)."],
                ["Krycie", "Jak pełne są litery (i ich obrys): 100% = jak zwykle, mniej = prześwituje rysunek - szept, napis na szybie, głos ducha. 100% przywraca."],
                ["Użyj w całym projekcie", "Czcionka, pogrubienie / kursywa, litery i obrys tego dymka stają się stylem projektu: używa go każdy dymek bez własnego stylu - na każdej stronie, też przetwarzanej później, w podglądzie i eksporcie. Dymki z własnym stylem go zachowują; Resetuj dymek = styl projektu. „usuń” obok <b>Styl projektu</b> wraca do czcionki z Ustawień. „Użyj na całej stronie” daje styl tylko każdemu dymkowi tej strony."],
                ["Jeszcze nieprzejrzana", "Skład otwiera się dopiero, gdy każdy dymek strony jest przejrzany (zaakceptowany albo poprawiony); inaczej komunikat mówi, ile zostało, a „Pokaż” przechodzi do pierwszego. Wpisany tekst jest najpierw zapisywany, a dymek otwarty w panelu liczy się jako zaakceptowany, gdy jest ostatni (jak przy przejściu strzałką)."],
                ["Czerwona ramka", "Tekst się nie mieści - powiększ pole albo zmniejsz czcionkę. <b>Ramka do tekstu</b> (obok czerwonego komunikatu w panelu) robi pole tak duże, jak potrzebuje tekst w tym rozmiarze, wokół tego samego środka."],
                ["Następna strona", "W Składzie strona z nieprzejrzanymi dymkami (bez znacznika poprawiony / zaakceptowany) otwiera się w Tłumaczeniu - najpierw przegląd. W Tłumaczeniu nic nie przełącza się samo."],
                ["Eksportuj stronę", "Zapisuje tę stronę w folderze projektu, podfolder exported - z opcjami ostatniego eksportu z listy stron. Strzałka obok: <b>Inny folder...</b> (systemowe okno folderu; strona trafia do &lt;folder&gt; &rsaquo; projekt &rsaquo; rozdział, jak przy Eksportuj strony) - ostatnio wybrany folder jest proponowany ponownie. „Pokaż plik” w komunikacie zaznacza go w Eksploratorze; „Pokaż eksport” otwiera ostatni wyeksportowany obraz, też z tamtego folderu (albo mówi, że strona nie była jeszcze eksportowana)."],
                ["Akceptuj stronę, Układ sprawdzony, Następna strona: ...", "Przegląd strony na tym samym pasku (w obu trybach) - patrz <b>Etapy stron i przegląd</b>."],
            ]) + `<h4>Przykład: spis treści ustawiony w linii</h4>${EX.lineUp}<h4>Przykład: dopasowanie do kształtu dymka</h4>${EX.bubbleShape}`,
        },
        "keys": {
            title: "Klawiatura i mysz",
            html: `<div class="help-shortcuts"><p class="text-muted">Wczytywanie Twoich skrótów...</p></div>
                <p class="text-muted">Zmienisz je w Ustawienia &gt; Skróty klawiszowe. Stałe:</p>` + items([
                ["Podwójne kliknięcie", "Na dymku albo tekście strony: poprawianie tłumaczenia od razu w tym miejscu."],
                [`${key("Shift")}+klik`, "W Tłumaczeniu: wybór dymków do scalenia z zaznaczonym (na stronie albo na liście). W Składzie: kilka tekstów do wspólnej zmiany. Ponownie = odznaczenie."],
                [key("Esc"), "Przerywa rysowanie obszaru / wybór do scalenia / rozdzielanie / zaznaczenie kilku tekstów w Składzie, zamyka okno albo tę pomoc."],
                [`${key("Ctrl")}+${key("Z")}, ${key("Ctrl")}+${key("A")}`, "W Składzie: cofnięcie ostatniej zmiany tekstów; zaznaczenie wszystkich tekstów strony."],
                [`${key("Ctrl")}+kółko`, "Powiększenie obrazu strony. Samo kółko przewija."],
                ["Przeciąganie krawędzi paneli", "Zmienia rozmiar panelu bocznego i szczegółów dymka (Resetuj układ to cofa)."],
            ]),
        },
        "pages": {
            title: "Lista stron",
            html: items([
                ["Etapy i kolory", "Co znaczy każdy kolor i nazwa etapu: <b>Etapy stron i przegląd</b> (też „?” na końcu legendy)."],
                ["Nazwa projektu i &ctdot;", "Nad listą: nazwa projektu (najedź - folder na dysku) i menu &ctdot;: zmień nazwę (też folderu), archiwizuj / przywróć, otwórz folder, usuń projekt."],
                ["Legenda nad rozdziałami", "Każdy etap z kolorem i liczbą stron. Klik = tylko te strony (ponownie = wszystkie); Ctrl / Shift + klik dodaje albo usuwa etap. To filtr jak Status."],
                ["Karta rozdziału", "Pasek (jeden kolor na etap, szary tor = nierozpoczęte), „przejrzane: x/y” (strony z przejrzanym tłumaczeniem), ostatnia zmiana i pod spodem liczba stron na każdy etap - najedź na liczbę, żeby zobaczyć nazwę. Najedź na kafelek strony, żeby zobaczyć liczby dymków."],
                ["Status &#9663;", "Po prawej stronie paska: pokazuje tylko strony z zaznaczonych etapów (<b>Do przejrzenia</b>, <b>Układ do sprawdzenia</b>). Tylko chowa kafelki na tej liście - paski dalej liczą każdą stronę, a &larr; / &rarr; w edytorze dalej przechodzą przez każdą. <b>Otwórz pierwszą pasującą stronę</b> zaczyna od niej. Ramka wokół Status i Sortuj jest podświetlona, gdy działa filtr albo inna niż domyślna kolejność."],
                ["Sortuj + &uarr; / &darr;", "Po czym sortować rozdziały (numer rozdziału, postęp, udział przejrzanych, ostatnia praca, nazwa); przycisk ze strzałką odwraca kolejność. Lista projektów ma to samo (ostatnio edytowane, nazwa, postęp, utworzone)."],
                ["Wyeksportowane pliki", "Otwiera folder projektu &rsaquo; exported w Eksploratorze (też w menu „&ctdot;” karty projektu)."],
                ["Importuj nowe rozdziały...", "Dodaje foldery rozdziałów do projektu, z podglądem tego, co znaleziono."],
                ["Eksportuj strony...", "Zaznaczone rozdziały (albo wszystkie). Domyślnie <b>Tylko przejrzane</b>; <b>Też szkice AI</b> eksportuje strony z dymkami, których nikt nie sprawdził (najpierw pyta). Z tłumaczeniem, czyste albo oba; PNG albo JPG; do folderu projektu &rsaquo; exported albo innego folderu; opcjonalnie jeden ZIP."],
                ["Skanuj foldery ponownie", "Porównuje foldery na dysku z bazą danych (nowe / brakujące pliki, złe statusy)."],
                ["Do następnej nieprzetworzonej", "Otwiera pierwszą stronę, która czeka albo ma błąd."],
                ["Usuń zaznaczone", "Usuwa zaznaczone rozdziały i ich strony."],
                ["Pokaż wyłączone", "Pokazuje też strony usunięte przez Usuń stronę / Wyłącz stronę."],
                ["Układ, Zwiń / Rozwiń wszystko, filtr", "Jak pokazywane są rozdziały."],
            ]),
        },
        "stages": {
            title: "Etapy stron i przegląd",
            html: `
                <p>Każda strona jest dokładnie w jednym etapie. Nazwy mówią, co jest <b>zrobione</b>; kolory są te same na
                paskach rozdziałów, w legendzie, na kafelkach stron i kartach projektów (nie zależą od koloru motywu, więc
                w każdym motywie dają się odróżnić).</p>
                <div class="help-stages"><p class="text-muted">Wczytywanie...</p></div>
                <h4>Przegląd</h4>
                ${items([
                    ["Dymek po dymku", `Dokładny sposób i domyślny: Zapisz albo przejście dalej bez zmiany daje dymkowi
                        znacznik ${mark("edited")} Poprawiony / ${mark("accepted")} Zaakceptowany. Gdy ma go każdy dymek,
                        strona ma etap <i>Tłumaczenie przejrzane</i>.`],
                    ["Akceptuj stronę (N)", `Pod obrazem. Daje znacznik Zaakceptowany N pozostałym dymkom (ich tekst AI zostaje
                        bez zmian), po pytaniu; Cofnij w komunikacie. Zapisywane jako <i>zaakceptowany ze stroną</i> - historia i
                        ocena odróżniają to od dymka przeczytanego osobno.`],
                    ["Układ sprawdzony", `Pod obrazem. Sprawdzono same dymki: ramki, kolejność czytania, czyszczenie, skład.
                        Tłumaczenie przejrzane + to = <i>W pełni przejrzane</i>. Ponowny klik cofa. OCR ponownie przebudowuje
                        dymki, więc zdejmuje to sprawdzenie.`],
                    ["Następna strona: ...", `Tryb przeglądu, też pod obrazem (zapamiętywany w tej przeglądarce).
                        <b>po prostu przejdź</b> = nic nie jest akceptowane samo (domyślnie). <b>akceptuj tekst</b> = Następna strona
                        (przycisk, skrót albo strzałka za ostatnim dymkiem) najpierw akceptuje pozostałe dymki. <b>akceptuj tekst + układ</b>
                        = dodatkowo oznacza układ jako sprawdzony. Szybki tryb jest pomarańczowy i przy włączeniu raz pyta:
                        jest szybki, ale stronę można przepuścić bez czytania. Następna strona mówi, co zaakceptowano, z Cofnij.`],
                    ["Dymki bez tłumaczenia", "Nigdy nie są akceptowane - strona zostaje <i>Częściowo przetłumaczona</i>, dopóki nie zostaną przetłumaczone (Przetłumacz stronę / Przetłumacz dymek) albo pominięte."],
                ])}
                <h4>Wyeksportowane (opcjonalnie)</h4>
                <p>Domyślnie wyłączone - wyeksportowana strona liczy się jako przejrzana. Status &rsaquo; <b>Pokaż
                „Wyeksportowane” jako etap</b> to włącza: strona jest wyeksportowana, gdy wyeksportowano ją z tłumaczeniem
                (dowolny folder, ZIP albo Eksportuj stronę) po jej ostatniej zmianie; „stary eksport” na kafelku = zmieniona od
                tego czasu. <b>Eksportuj strony</b> bierze domyślnie strony z przejrzanym tłumaczeniem. Strona wyeksportowana
                PRZED przeglądem (tekst AI taki, jaki był) zostaje w swoim etapie - jej kafelek ma <i>&middot; wyeksportowana</i>,
                a karta projektu liczy ją jako „wyeksportowane przed przeglądem”. Eksport, którego plik usunięto (albo którego
                ZIP / folder zniknął), przestaje się liczyć.</p>`,
        },
        "memory": {
            title: "Pamięć (poprawki)",
            html: `
                <p><b>Pamięć poprawek</b> zapamiętuje całe poprawione linie. Gdy nowa linia jest <b>podobna</b> do zapisanej,
                para (angielski &rarr; Twój polski) jest pokazywana AI jako przykład. Pomaga przy stylu i powtarzających się
                zwrotach; dla pojedynczych imion i słów lepszy jest <b>Glosariusz</b>.</p>
                ${items([
                    ["poprawiony / zatwierdzony", "poprawiony = zmieniono tekst AI; zatwierdzony = przyjęty bez zmian przez Zatwierdź do pamięci."],
                    ["Klik we wpis", "Pokazuje szczegóły i gdzie był użyty jako podpowiedź; tam go poprawisz albo usuniesz."],
                    ["Sortowanie", "Klik w nazwę kolumny nad listą (Tłumaczenie, Typ, Użyty, Zapisany) sortuje, ponowny odwraca; po najechaniu pojawia się blada strzałka. Kolejność jest zapamiętywana."],
                    ["Znajdź i zamień", "Zmienia słowo w wielu zapisanych tłumaczeniach naraz (np. imię, które chcesz zmienić). Najpierw podgląd - odznacz, co ma zostać."],
                    ["Eksport / Import JSON", "Kopia albo przeniesienie pamięci projektu."],
                    ["Przelicz wektory pamięci", "Liczy od nowa wektory wyszukiwania wszystkich wpisów (raz, po aktualizacji)."],
                    ["„Nie udało się wczytać modelu pamięci”", "Mały lokalny model, który szuka podobnych linii, się nie wczytał (np. trzeba go było pobrać, a nie było internetu). Tłumaczenie dalej działa, tylko bez pamięci. Link w komunikacie (albo Ustawienia &gt; Pamięć poprawek &gt; Testuj model pamięci) sprawdza, czy już działa, i ponawia wczytanie."],
                ])}`,
        },
        "glossary": {
            title: "Glosariusz (terminy)",
            html: `
                <p><b>Glosariusz</b> to lista stałych tłumaczeń terminów jednego projektu: imiona, miejsca, stopnie, wymyślone
                słowa (WYVERN &rarr; WYWERNA, QUA-TOYNE &rarr; QUA-TOYNE). W przeciwieństwie do pamięci nie zależy od podobieństwa
                całej linii: termin jest używany <b>za każdym razem, gdy pojawia się jego angielskie słowo</b>.</p>
                <h4>Jak termin jest używany</h4>
                <ol class="help-steps">
                    <li><b>Dopasowanie</b> do linii angielskiej: całe słowo, dowolna wielkość liter, też liczba mnoga / dzierżawcza
                        (WYVERNS, WYVERN'S) i podziały linii z OCR (QUA- TOYNE). Gdy terminy się nakładają, wygrywa dłuższy (WYVERN KNIGHTS przed WYVERN).</li>
                    <li><b>W zapytaniu</b>: dopasowane terminy idą do AI razem z linią, z poleceniem, żeby ich użyło i samo je
                        odmieniło po polsku. Dlatego polski termin wpisuj w <b>formie podstawowej</b> (WYWERNA, nie WYWERNY).</li>
                    <li><b>Sprawdzenie po tłumaczeniu</b> (Ustawienia: korekta glosariuszem): gdy terminu brakuje w tłumaczeniu
                        (liczy się każda odmiana), jedno krótkie dodatkowe zapytanie prosi AI o wstawienie go. Poprawka zostaje
                        tylko wtedy, gdy potem brakuje mniej terminów.</li>
                </ol>
                <h4>Dodawanie terminów</h4>
                ${items([
                    ["Dodaj termin", "Wpisz termin angielski i polski w zakładce Glosariusz na stronie Pamięć."],
                    ["Okno „Dodać do glosariusza?”", "Pojawia się w edytorze po zapisie, gdy ta sama zmiana słów AI została zrobiona więcej niż raz (patrz Szukaj propozycji w poprawkach niżej), np. WIWERNY &rarr; WYWERNY dla WYVERN. Pole zawiera polski termin: w razie potrzeby zmień go na formę podstawową przed <b>Dodaj</b> (WYWERNA), model go odmieni. Po <b>Dodaj</b>, gdy przetłumaczone dymki albo wpisy pamięci dalej mają starą formę, pojawia się propozycja jednego Znajdź i zamień z podglądem. <b>Nie termin</b> chowa to słowo na stałe w tym projekcie, &times; = nie teraz (do zamknięcia karty)."],
                    ["Szukaj propozycji w poprawkach", "Lokalnie i szybko: ta sama zmiana słów AI zrobiona w co najmniej 2 poprawkach, przypięta do angielskich słów, do których należy - inaczej zapisane imię (WIWERNY &rarr; WYWERNY dla WYVERN) albo termin tłumaczony za każdym razem po swojemu (DRAGOON &rarr; SMOCZY JEŹDZIEC). Sama zmiana końcówki (odmiana) i słowa funkcyjne się nie liczą, a słowo tłumaczone w innych liniach inaczej nie jest proponowane."],
                    ["Znajdź terminy przez AI", "Jedno zapytanie do dostawcy: czyta Twoje ostatnie poprawki i wypisuje zmiany terminów w formie podstawowej, też terminy przetłumaczone (DRAGOONS &rarr; JEŹDŹCY WYWERN). Terminy, których nie ma w tekście, są odrzucane. Każdy przyjmujesz albo odrzucasz."],
                    ["Eksport / Import JSON", "Kopia albo start nowego projektu (następny tom, spin-off) z terminami starego."],
                ])}
                <h4>Lista</h4>
                ${items([
                    ["Sortowanie", "Klik w nazwę kolumny nad listą (Angielski, Polski, Użyty, Źródło, Dodany) sortuje, ponowny odwraca; po najechaniu pojawia się blada strzałka."],
                    ["Użyty", "W ilu przetłumaczonych dymkach termin zadziałał, czyli został dany AI razem z dymkiem (liczone z historii tłumaczeń). 0&times; = jego angielskie słowo nie pojawiło się w przetłumaczonym dymku od dodania terminu."],
                    ["Pokaż, gdzie zadziałał (N)", "Dokładnie te dymki: rozdział, strona, numer dymka (Otwórz przechodzi tam), linia angielska, co napisało AI i co dymek mówi teraz. Termin jest podświetlony - po angielsku i jego polska forma (też odmieniona) w tłumaczeniach. Dwa wiersze z tym samym tekstem to dwa różne dymki (patrz numery)."],
                    ["Źródło", "Skąd jest termin. <b>wpisany</b> = przez Ciebie w polach wyżej, <b>skan</b> = zaproponowany przez skan poprawek, <b>AI</b> = znaleziony przez Znajdź terminy przez AI, <b>import</b> = z pliku glosariusza - każdą propozycję przyjęto ręcznie; ołówek obok = polski termin zmieniono przed przyjęciem (najedź, żeby zobaczyć propozycję). Terminy dodane przed 11.11.2026: <b>skan / AI</b> (propozycja) albo <b>wpisany / import</b> - aplikacja nie zapisywała, które z dwóch."],
                ])}
                <h4>Glosariusz czy pamięć?</h4>
                ${items([
                    ["Glosariusz", "Jedno słowo albo krótka nazwa, która ma być zawsze tłumaczona tak samo."],
                    ["Pamięć", "Cała linia, Twój styl, żart, zwrot - używana tylko wtedy, gdy nowa linia jest podobna."],
                ])}
                <p class="text-muted">Edytor: panel „Użyte z pamięci” pod polem tekstu wymienia terminy glosariusza, które AI dostało dla tego dymka.</p>`,
        },
        "settings": {
            title: "Ustawienia i historia",
            html: items([
                ["Ustawienia", "Każde pole zapisuje się samo po wyjściu z niego. Sekcja, której nie udało się zapisać (backend nie działa albo wartość do poprawy), jest na pasku <b>Nie zapisano</b> na dole i oznaczona na liście po prawej - klik w nazwę przenosi do niej; przy wyłączonym backendzie zapisuje się sama, gdy tylko odpowie. Wyjście linkiem aplikacji najpierw zapisuje i pyta tylko, gdy się nie uda; F5 albo zamknięcie karty daje pytanie przeglądarki, a odpowiedź „zostań” przewija do tego, co niezapisane. Gdy ustawień w ogóle nie dało się wczytać, ich karty są zablokowane, dopóki backend nie odpowie. Lista po prawej przenosi do sekcji."],
                ["Wygląd", "Schemat kolorów (Systemowy / Jasny / Ciemny), osobne kolory motywu dla wyglądu jasnego i ciemnego, jak mocno barwią powierzchnie oraz kolejność projektów w pasku bocznym (ostatnio edytowane na górze - domyślnie -, według nazwy, najnowsze albo najstarsze na górze). Zapisywane tylko w tej przeglądarce."],
                ["Język", "Ustawienia &gt; Wygląd &gt; <b>Język</b>: język tekstów (English i Polski). Przetłumaczone: lista projektów, lista stron, edytor, Pamięć, Ustawienia, pasek boczny i okna, ta pomoc (po polsku) i strona <i>Wyniki badania</i>; Historia jest jeszcze po angielsku, a komunikaty z backendu (błędy) zostają po angielsku. Nowy język: <b>Dodaj język…</b>, podaj nazwę i kod (cs, de, pt-BR) i <b>Utwórz plik</b> - plik wymienia każdy tekst po angielsku z pustą wartością; uzupełnij wartości (ręcznie albo z czatem - <code>{zmienne}</code> i znaczniki <code>&lt;0&gt;…&lt;/0&gt;</code> zostaw bez zmian), zapisz, wybierz język. Pusta wartość zostaje po angielsku. Plik dla polskiego zaczyna od wbudowanych tłumaczeń, więc można poprawić pojedyncze teksty. Gdy aplikacja ma teksty, których w Twoim pliku nie ma (po aktualizacji, która tłumaczy więcej stron), <b>Dopisz N nowych tekstów do pliku</b> dodaje je (puste); <b>Usuń plik</b> przenosi Twój plik do Kosza. Pliki są w folderze <code>lang</code> danych aplikacji i trafiają do kopii zapasowej; sam wybór jest zapisywany w tej przeglądarce, jak motyw, i działa na strony otwarte po zmianie. Pomoc ma osobny plik na język (frontend/lang/help) - dla nowego języka zostaje po angielsku."],
                ["Tłumaczenie i klucze API", "Jedna lista kluczy, używana od góry: gdy klucz wyczerpie limit albo zawiedzie, przejmuje następny włączony - klucze Groq, Gemini i zgodne z OpenAI można mieszać. Przy kluczu: wł. / wył., kolejność (&#9650; &#9660;), dostawca, model (puste = domyślny dostawcy; <b>Modele</b> pyta serwer, których klucz może używać) i sam klucz, nigdy więcej nie pokazywany w całości. Klucze są zapisywane zaszyfrowane dla Twojego konta Windows (Windows DPAPI): kopia pliku ustawień jest bezużyteczna na innym komputerze albo innym koncie - klucz, którego nie da się tam odczytać, ma dopisek <i>wklej go ponownie</i>. <b>Test</b> tłumaczy jedną linię tylko przez ten klucz i pokazuje wynik w ramce pod nim (działa / limit wyczerpany / odrzucony / brak połączenia). <b>Testuj pulę</b> = dokładnie tak, jak tłumaczona byłaby strona. Pod używanym kluczem: zapytania z dzisiaj, jego limit dzienny i mniej więcej ile zostało, z paskiem - limit podany przez serwer (Groq podaje go w każdej odpowiedzi, Gemini po wyczerpaniu) albo, bez liczby, liczba, przy której skończył się ostatnio. Liczone są tylko zapytania tej aplikacji (nie ten sam klucz używany gdzie indziej), więc to szacunek; dzień Google kończy się o północy czasu pacyficznego (09:00 w Polsce)."],
                ["Zgodne z OpenAI (beta)", "Dowolny serwer z API czatu OpenAI: OpenRouter, Mistral, DeepSeek, OpenAI albo lokalny Ollama / LM Studio (bez klucza). Podaj adres serwera (gotowe w polu, kończy się na /v1) i nazwę modelu. Model na tym komputerze krok po kroku, z tym, czego się spodziewać po słabszej karcie graficznej: <b>Model lokalny (Ollama)</b>. Modele w chmurze zwykle tłumaczą lepiej. Nie sprawdzone z każdym serwerem - problemy zgłaszaj na GitHubie. Zmiana adresu zapisanego klucza prosi o klucz ponownie: klucz nigdy nie jest wysyłany po cichu na nowy adres."],
                ["Eksperyment A/B i klucze", "Obie wersje dymka (z pamięcią i bez) zawsze idą przez ten sam klucz i model. Gdy ten klucz jest w danej chwili zajęty, para jest pomijana zamiast porównywać dwa modele. Czym jest eksperyment: <b>Eksperyment A/B</b>."],
                ["Silnik OCR", "CPU albo GPU, model detekcji tekstu (mobile = około 3x szybszy na CPU), wątki CPU, oneDNN - po ponownym uruchomieniu backendu. Gdy OCR się wysypuje: python scripts/ocr_selftest.py (ostatni raport jest tam pokazany). Wyjaśnienie: <b>Ustawienia: OCR</b>."],
                ["Dodatki", "Opcjonalne pobrania niepotrzebne do tłumaczenia: <b>Przerysuj (AI)</b> (big-LaMa, 196 MB). Instaluj pokazuje pasek postępu i można przerwać; Usuń kasuje model."],
                ["Kopia zapasowa i przeniesienie", "Jeden zip z projektami, bazą, ustawieniami, Twoimi czcionkami i plikami języków; zaznaczane: klucze API, modele, logi, wyniki badania (folder research: replay, metryki pracy) i preferencje tej przeglądarki (skróty, wygląd, przełączniki edytora). Klucze API (i .env) trafiają do zipa zaszyfrowane hasłem wpisanym przy eksporcie (co najmniej 8 znaków, dwa razy); import o nie pyta - <i>Importuj bez kluczy</i> zostawia klucze, które już są. Zapomniane hasło to utrata tylko kluczy: reszta importuje się bez niego. Przebieg badania, który już jest na drugim komputerze, zostaje; importowana kopia trafia obok. Import rozkłada wszystko na drugim komputerze. W trakcie pod paskiem są przyciski <i>Wstrzymaj</i> / <i>Wznów</i> i <i>Anuluj</i>; reszta aplikacji w tym czasie działa, a Ustawienia otwarte ponownie dalej pokazują postęp. Anulowany eksport nie zapisuje zipa, anulowany import niczego nie zmienia; nie da się zatrzymać tylko ostatniej chwili importu, gdy dane trafiają na miejsce. Zamknięcie programu kończy wstrzymany eksport / import - potem zaczyna się go od początku. <i>Przenosiny na inny komputer - co sprawdzić</i> (rozwiń tam): pracuj na jednym komputerze naraz (import zastępuje, nic nie jest scalane), ta sama wersja aplikacji, ustawienie GPU, czcionki Windows."],
                ["Miejsce na dysku i odinstalowanie", "Każdy folder aplikacji z rozmiarem: Twoja praca (projekty, baza, ustawienia - tylko pokazywane, nigdy nie usuwane z aplikacji), cache modeli, dodatki, logi, stare kopie pliku ustawień, dane odłożone przez import, program. <b>Sprawdź rozmiary</b> je liczy; <b>Foldery i rozmiary</b> zwija całą listę, tytuł grupy - jedną grupę. Cache i logi można tam usunąć (modele pobiorą się przy następnym uruchomieniu). <i>Odinstalowanie</i> wymienia foldery do ręcznego usunięcia po zamknięciu aplikacji."],
                ["Skróty klawiszowe", "Zapisywane w tej przeglądarce. Pełna kopia zapasowa je zabiera, gdy jej pole preferencji przeglądarki jest zaznaczone (domyślnie); <b>Eksportuj…</b> / <b>Importuj…</b> tutaj przenoszą same skróty, np. do innej przeglądarki (klawisz, który tam koliduje, zostaje domyślny)."],
                ["Log aplikacji", "Ustawienia &gt; O programie &gt; <b>Pokaż ostatnie</b> (potem <b>Ukryj log</b>): ostatnie linie dzisiejszego logu, najnowsze na górze. Każda linia ma poziom: INFO (zwykła praca, też notatki bibliotek i zapytania stron), WARNING (biblioteka ostrzega, nic się nie zepsuło) i ERROR (coś się nie udało) - <i>Tylko błędy</i> pokazuje same te ostatnie."],
                ["Co nowego", "Ustawienia &gt; O programie, obok wersji: zmiany w każdej wersji, najnowsza rozwinięta (klik w wersję ją rozwija)."],
                ["Pasek boczny", "Logo / nazwa i <b>Projekty</b> nad listą prowadzą do strony startowej. Przy wielu projektach lista przewija się osobno i dostaje pole <i>Znajdź projekt</i>. Najedź na projekt: jego menu <b>&ctdot;</b> zmienia nazwę (też folderu), archiwizuje / przywraca, otwiera folder albo usuwa projekt - to samo menu jest na karcie projektu i obok nazwy na jego liście stron. Kolejność listy: Ustawienia &gt; Wygląd (domyślnie na górze projekt edytowany ostatnio)."],
                ["Uruchamianie aplikacji", "Okno otwiera się po kilku sekundach; model OCR doczytuje się w tle (powiadomienie w lewym dolnym rogu odlicza czas). W tym czasie działa wszystko poza odczytem stron - te przyciski są przyciemnione. Pierwsze uruchomienie raz pobiera model OCR (~30 MB na procesorze, ~110 MB z kartą NVIDIA) i model pamięci poprawek (~90 MB): powiadomienie pokazuje megabajty, prędkość i pozostały czas, ma <b>Wstrzymaj</b> / <b>Wznów</b> - pobrana część zostaje, także po ponownym uruchomieniu. Bez internetu (albo gdy zapora blokuje huggingface.co) mówi to i ma <b>Spróbuj ponownie</b>. Lista projektów pokazuje <b>Pierwsze kroki</b>: kroki pierwszego uruchomienia, odhaczane same (<i>Pomiń przewodnik</i> je chowa, link obok tytułu przywraca). Bez klucza do tłumaczenia strony są i tak odczytywane i czyszczone; tłumaczenie czeka na dodanie klucza, a przyciski tłumaczenia mówią, gdzie go dodać. Internetu potrzebuje tylko tłumaczenie (i to pierwsze pobranie). Gdy brakuje Microsoft Edge WebView2 Runtime, program otwiera się w przeglądarce zamiast w oknie - powiadomienie to mówi i podaje link do pobrania. Ustawienia &gt; O programie &gt; <b>Utwórz skrót na pulpicie</b> dodaje skrót do aplikacji na pulpit."],
                ["Historia", "Co przetłumaczyło AI: kiedy, gdzie (rozdział, strona, dymek - Otwórz przechodzi tam), jakie dostało podpowiedzi (przykłady z pamięci, glosariusz) i co dymek mówi teraz (poprawiony / zaakceptowany / zaakceptowany ze stroną / nieprzejrzany). Nazwy kolumn zostają na górze przy przewijaniu. Przykład z pamięci pokazuje EN i Twój PL; przy poprawionym zaznaczona jest zmiana względem tekstu AI (przekreślone = zastąpiony tekst AI). Filtry: zmienione przez Ciebie, nieprzejrzane, rozdział, szukaj. <i>Widok badania</i> dodaje kolumny A/B eksperymentu z pamięcią, <i>Model</i> (+ klucz) i <i>Temperaturę</i> wywołania („uzupełnione” = logi sprzed 07.11.2026, wartość wpisana później) oraz podsumowanie: jak często pamięć pomogła przy danym rozmiarze pamięci, i link <i>Wyniki badania</i> (replay przykładów, czytany z folderu research). <b>Kolumny</b> pokazuje albo chowa kolumny - widok zwykły i badania mają osobne zestawy. Tylko do odczytu."],
                ["Historia: sortowanie", "Klik w Czas, Gdzie, Źródło, W dymku teraz, Podpowiedzi, Model albo Temperatura; ponownie = odwrotnie. Przy czasie wiersze są grupowane po dniach, przy Gdzie po rozdziałach (potem strona, potem dymek) - klik w wiersz grupy ją zwija, <b>Zwiń wszystko</b> zwija wszystkie. Liczba wierszy naraz (50 / 100 / 250 / wszystkie) mówi tylko, ile jest rysowanych jednocześnie: filtry, sortowanie i podsumowanie zawsze używają całej historii."],
                ["Strona Pamięć", "Klik w nazwę kolumny (Tłumaczenie, Typ, Użyty, Zapisany; w zakładce Glosariusz Angielski, Polski, Użyty, Źródło, Dodany) sortuje, ponowny odwraca. Długie listy pokazują 200 wpisów, potem Pokaż więcej."],
            ]),
        },
        "settings-memory": {
            title: "Ustawienia: pamięć poprawek",
            html: `
                <p>Pamięć zapisuje pary <i>linia angielska &rarr; Twój polski</i> z poprawionych dymków. Gdy nowa linia jest
                wystarczająco podobna, do N takich par idzie z nią do AI jako przykłady („tłumacz tak”). Do dostawcy trafia
                tylko tekst.</p>
                <p><b>Używaj pamięci poprawek</b> (na górze karty) wyłącza ją całą: bez przykładów z poprawek, poprawki
                zapisane w tym czasie do niej nie trafiają (późniejsze włączenie ich nie przywróci), ale model pamięci
                (~90 MB, ok. 0,5 GB RAM) nie jest pobierany ani wczytywany - dla słabszego komputera. Glosariusz działa dalej.</p>
                ${EX.threshold}
                ${items([
                    ["Próg podobieństwa", `Jak podobna musi być zapisana linia (0-1). Przykład: zapisana <i>„I WON'T LET YOU ESCAPE!”</i>;
                        nowa <i>„I WON'T LET YOU GET AWAY!”</i> ma 0,77 i jest używana przy 0,67; <i>„WHERE IS THE ESCAPE POD?”</i>
                        ma 0,43 i nie jest (zmierzone modelem aplikacji). Niżej = więcej przykładów, także mniej pasujących.`],
                    ["Maks. podpowiedzi z pamięci na dymek", "Ile najbardziej podobnych par idzie z jednym dymkiem (1-3). Więcej = dłuższe zapytanie i większa szansa na mylący przykład."],
                    ["Minimalna liczba słów w tłumaczeniu", `Poprawka krótsza niż to nie jest zapisywana (dla linii dłuższych niż limit krótkiej frazy).
                        „TAK.” albo „CO?!” mówi niewiele jako przykład całego zdania.`],
                    ["Limit krótkiej frazy", `Linie o tylu słowach albo mniej (<i>„WHAT?!”</i>, <i>„HMPH”</i>, efekty dźwiękowe) są dopasowywane tylko
                        po identycznym tekście, nie po podobieństwie - podobieństwo dwóch słów to szum.`],
                    ["Wspólne słowa treści", `Podobna linia musi też mieć ten udział wspólnych prawdziwych słów (nie „the”, „a”, „is”),
                        chyba że podobieństwo to 0,90 albo więcej. Zatrzymuje dopasowania „ten sam temat, inna linia”: <i>„MY LEG HURTS!”</i> i
                        <i>„YOUR ARM IS BLEEDING!”</i> obie mówią o ranach, ale nie mają wspólnego słowa, więc przy 25 jedna nigdy nie jest przykładem dla drugiej.`],
                    ["Pozwól zatwierdzać niezmienione tłumaczenia", `Zwykle zapisywane są tylko <b>zmienione</b> tłumaczenia. Z tym włączonym
                        edytor pokazuje <b>Zatwierdź do pamięci</b>: zapisuje bez zmian tłumaczenie AI uznane za idealne. Domyślnie wyłączone - AI
                        uczyłoby się wtedy z własnego tekstu, a badanie mierzy wpływ TWOICH poprawek.`],
                    ["Eksperyment A/B", "Patrz <b>Eksperyment A/B</b> - przełącznik badawczy, domyślnie wyłączony."],
                    ["Korekta glosariuszem", "Po tłumaczeniu sprawdzany jest każdy termin glosariusza; dymek, w którym go brakuje, dostaje jedno krótkie dodatkowe zapytanie, które tylko wstawia termin."],
                    ["Proponuj terminy glosariusza", "Po zapisaniu poprawki słowo poprawione tak samo co najmniej dwa razy jest proponowane do glosariusza."],
                    ["Zachowaj WIELKIE LITERY", "Linia angielska pisana WIELKIMI LITERAMI dostaje polskie tłumaczenie WIELKIMI LITERAMI (liternictwo mangi)."],
                    ["Ten sam tekst na stronie", "Dymki jednej strony z identycznym tekstem (np. sześć razy „HAH”) idą do AI raz - pozostałe dostają to samo tłumaczenie."],
                ])}`,
        },
        "ab": {
            title: "Eksperyment A/B",
            html: `
                <p><b>Eksperyment A/B</b> porównuje dwie wersje tego samego, które różnią się tylko jednym szczegółem. Tutaj: czy
                pamięć poprawek poprawia tłumaczenie?</p>
                ${items([
                    ["Wersja testowa (B)", "Dymek jest tłumaczony Z przykładami z pamięci - to tłumaczenie widzisz i poprawiasz."],
                    ["Wersja kontrolna (A)", `Ten sam dymek, to samo zapytanie, ten sam klucz i model - tylko BEZ przykładów z pamięci.
                        Tłumaczona w tle, nigdy nie pokazywana w dymku, tylko zapisywana w logu.`],
                    ["Co jest porównywane", `Twój tekst końcowy z obiema: jeśli jest bliższy wersji z pamięcią, pamięć pomogła.
                        Historia &gt; Widok badania pokazuje obie obok siebie i podsumowanie.`],
                    ["Tylko dymki z dopasowaniem", "Dymek bez podobnego wpisu w pamięci nie ma czego porównać - jest tłumaczony raz, jak zwykle."],
                    ["Koszt", "Jedno zapytanie więcej na każdy dopasowany dymek (darmowe klucze szybciej dochodzą do limitu). <b>Częstość próbkowania</b> 0,3 = robi to tylko mniej więcej co trzecia strona."],
                    ["Wyłączony", `W samym tłumaczeniu nic się nie zmienia - znikają tylko zapytania kontrolne. Częstość próbkowania zostaje
                        taka, jak ustawiona, i działa znowu po ponownym włączeniu eksperymentu. Domyślnie wyłączony w nowych instalacjach.`],
                ])}
                <p class="text-muted">Służy badaniu tego programu (czy pamięć pomaga?) - zwykły użytkownik może go zostawić wyłączonego.</p>`,
        },
        "settings-ocr": {
            title: "Ustawienia: OCR",
            html: `
                <p><b>OCR</b> (optyczne rozpoznawanie znaków) zamienia obraz strony na tekst. OpenKeyTranslate używa PaddleOCR na
                tym komputerze w dwóch krokach: <b>detekcja</b> znajduje prostokąty linii tekstu, <b>rozpoznawanie</b> czyta litery
                w nich. Potem aplikacja grupuje linie w dymki, czyści tekst i wymazuje go z obrazu.</p>
                <h4>Silnik OCR</h4>
                ${items([
                    ["Urządzenie", "Automatyczne = karta graficzna (NVIDIA, wersja Paddle z CUDA), gdy jest, inaczej procesor. GPU jest kilka razy szybsze."],
                    ["Model detekcji tekstu", `<b>Server</b>: pewniej znajduje małe, blade i ukośne linie, potrzebuje więcej pamięci i jest około
                        3x wolniejszy na procesorze. <b>Mobile</b>: szybszy i lżejszy, częściej pomija mały tekst. Automatyczny = server na GPU,
                        mobile na CPU. Na laptopie też można wybrać Server dla dokładności - strona trwa wtedy dłużej.`],
                    ["Wątki CPU", "Ile rdzeni procesora może użyć OCR (0 = ile zechce). 2-4 utrzymuje laptopa w używalności i chłodniejszego."],
                    ["oneDNN", "Przyspieszenie Intel na procesorze; tylko z Paddle 3.0 (3.3 się z nim wysypuje)."],
                    ["Test", `Gdy backend wysypuje się przy OCR, <code>python scripts/ocr_selftest.py</code> (w folderze backend) sprawdza każdy
                        krok w osobnym procesie i mówi, który zawodzi i co zmienić. W wersji exe: <code>OpenKeyTranslate.exe --ocr-selftest</code>.`],
                    ["Ładowanie w tle", "Model OCR wczytuje się po uruchomieniu w tle; powiadomienie w lewym dolnym rogu pokazuje postęp i czas, który został (liczony z poprzednich uruchomień). Przy pierwszym uruchomieniu model jest pobierany (internet potrzebny raz)."],
                ])}
                <h4>Obsługa dymków (przykłady)</h4>
                ${items([
                    ["Czyść tekst OCR", `Łączy słowa przecięte na końcu linii: <i>„SQUAD- RON”</i> &rarr; <i>„SQUADRON”</i>, poprawia pomyłki L/U:
                        <i>„LNIT”</i> &rarr; <i>„UNIT”</i>. Jąkanie typu <i>„TH-THEN”</i> zostaje. Surowy odczyt jest zachowany („Użyj surowego OCR”).`],
                    ["Same liczby / same symbole", `<i>„23”</i> (numer strony), <i>„9:55”</i>, <i>„?!”</i>, <i>„...”</i> nie idą do AI, a ich
                        piksele zostają - po polsku czyta się je tak samo.`],
                    ["Wymazuj tekst pominięty przez OCR", `Biały dymek, w którym OCR odczytał 3 z 4 linii: ciemne litery pozostałe w białym
                        polu dymka też są wymazywane (nigdy jego obrys, nigdy poza dymkiem).`],
                    ["Naprawiaj pocięte dymki", `Jeden dymek odczytany jako dwa kawałki jest scalany; dymek, w którym znaleziono tylko połowę linii,
                        jest czytany ponownie w całości.`],
                    ["Sposób czyszczenia", "<b>Litery</b> wymazuje kształty liter i maluje białe dymki ich własnym kolorem; <b>Prostokąt</b> wypełnia całą ramkę tekstu (stara metoda, bardziej rozmazuje)."],
                    ["Kolejność dymków", "Który dymek jest pierwszy dla Ciebie i dla AI: od prawej do lewej dla mangi japońskiej, od lewej do prawej dla komiksów zachodnich."],
                    ["Szukaj dymków, których OCR nie znalazł", `Eksperymentalne: po zwykłym przebiegu białe zamknięte obszary ze śladami wielkości liter,
                        których nie pokrywa żaden odczyt, są czytane osobno - np. malutki dymek <i>„Huh?”</i>. Może też złapać efekt dźwiękowy
                        narysowany w białym polu; taki dymek usuń w edytorze.`],
                    ["Wykrywaj obrót całej strony", "Tylko dla skanów leżących bokiem albo do góry nogami. Na zwykłych stronach błędnie obracał niektóre paski i psuł je, więc jest wyłączony; jedna strona może go użyć z OCR ponownie."],
                ])}
                <h4>Przykłady: wymazywanie i kolejność</h4>
                ${EX.missedText}
                ${EX.cleaningMethod}
                ${EX.bubbleOrder}
                <h4>Ignorowany tekst</h4>
                <p>Linie tekstu, które są na wielu stronach, ale nie należą do historii - adres strony, znak wodny, podziękowania -
                można odrzucić przed tłumaczeniem. Każda linia pola to <b>wyrażenie regularne</b>: wzorzec opisujący tekst.
                Można też wpisać zwykłe słowa; pasują wszędzie, gdzie występują. Wielkość liter nie ma znaczenia.</p>
                <p>Taki tekst nie jest tłumaczony, ale zostaje na liście dymków jako <i>pominięty (ignorowany tekst)</i>, a jego
                litery są wymazywane jak znak wodny. Gdy to go rozmazuje (duże ozdobne litery), wybierz go i naciśnij
                <b>Wymazywanie: wył.</b> - zostaje oryginał; <b>Nie pomijaj</b> jednak go przetłumaczy. Całą notkę nad albo pod
                komiksem lepiej uciąć: <b>Więcej &#9662;</b> &rsaquo; <b>Przytnij stronę...</b>. (Strony odczytane przed
                28.11.2026 pokażą te dymki po OCR ponownie.)</p>
                ${items([
                    ["<code>mangasite</code>", "odrzuca każdy dymek zawierający „mangasite” (MANGASITE.COM, read at Mangasite...)."],
                    ["<code>\\b[\\w-]+\\.(?:com|net|org|gg|io)\\b</code>", "słowo, kropka i com / net / org / gg / io = dowolny adres internetowy."],
                    ["<code>^\\W*\\d+\\W*$</code>", "CAŁY dymek to liczba (^ = początek, $ = koniec, \\d+ = cyfry, \\W* = wszystko poza literami)."],
                    ["<code>translated by</code>", "podziękowania grupy skanlacyjnej."],
                ])}
                <p>Przyciski <b>Gotowe wzorce</b> (<b>+</b> dodaje wzorzec, drugi klik na <b>&check;</b> go usuwa)
                i pole <b>Wypróbuj</b>: od razu mówi, czy dymek z tym tekstem zostałby odrzucony i przez którą linię. Dla jednego
                projektu: wzorzec ze znakiem wodnym projektu nie szkodzi innym projektom - tam po prostu nigdy nie pasuje.
                Znaki ze znaczeniem we wzorcach: <code>. ? * + ( ) [ ] { } ^ $ | \\</code> - <code>\\</code> przed znakiem
                oznacza sam znak (<code>\\?</code>).</p>`,
        },
    };
}
