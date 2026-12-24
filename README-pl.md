# OpenKeyTranslate

Program do tłumaczenia mangi i webtoonów z angielskiego na polski. Żmudną część robi komputer: czyta tekst ze strony,
usuwa go z obrazu, tłumaczy i wstawia polską wersję na miejsce. Decyduje człowiek, a jego poprawki podpowiadają
modelowi, jak tłumaczyć następne strony (Human-in-the-Loop). To projekt pracy inżynierskiej.

> 🇬🇧 [English version](./README.md)

**Stan: działający prototyp** (wersje i zmiany: [`CHANGELOG.md`](./CHANGELOG.md), po angielsku). Powstało w nim ponad
240 przetłumaczonych i sprawdzonych stron kilku komiksów. Nie wszystko jest dopracowane.

---

## Co potrafi

1. **Czyta tekst (na twoim komputerze).** PaddleOCR (PP-OCRv5) działa na karcie NVIDIA albo na procesorze. Program składa
   odczytane linie w dymki i ustawia je w kolejności czytania. Długie paski webtoonów tnie w pustych miejscach, żeby nie
   przeciąć liter. Linie odrzucone za pierwszym razem czyta jeszcze raz: litery ustawione jedna pod drugą, ramki
   przycięte za ciasno, skośne napisy na mapach.
2. **Czyści stronę (na twoim komputerze).** Wymazuje same litery, a nie cały prostokąt. Biały dymek maluje jego własnym
   kolorem, a tło pod tekstem na rysunku uzupełnia z otoczenia (OpenCV TELEA). Resztki usuwasz ręcznie na zaznaczonym
   obszarze (prostokąt, elipsa, wielokąt): *Wyczyść obszar*, *Wymaż tekst* (przedłuża regularny raster), *Wypełnij tłem*
   i *Przerysuj (AI)* - ten ostatni wymaga dodatku big-LaMa (196 MB, działa na procesorze).
3. **Tłumaczy (w chmurze, twoim kluczem).** Tekst całej strony idzie do modelu w jednym zapytaniu, więc model widzi też
   sąsiednie dymki. Klucze tworzą jedną listę: Groq, Gemini albo serwer zgodny z OpenAI (OpenRouter, Mistral, DeepSeek,
   lokalna Ollama lub LM Studio). Gdy jeden dojdzie do limitu, program bierze następny. **Komputer opuszcza tylko tekst,
   nigdy obrazy stron.**
4. **Pozwala wszystko poprawić.** W edytorze widać stronę, listę jej dymków i szczegóły zaznaczonego. Tłumaczenie poprawisz
   też dwuklikiem na stronie, a pojedynczy dymek przetłumaczysz ponownie. Dymki można scalać, rozdzielać, czytać
   ponownie, dodawać i pomijać, wpisać własny polski tekst albo notkę tłumacza, a wybrane słowo zamienić w całym
   projekcie.
5. **Składa tekst.** W trybie *Skład* przesuwasz, powiększasz i obracasz teksty, pojedynczo albo kilka naraz, ustawiasz je
   w linii i cofasz zmiany. Każdy dymek może mieć własną czcionkę (twoją albo systemową), wyrównanie i obrys. Skośne
   napisy zostają skośne.
6. **Eksportuje.** Jedną stronę z edytora albo całe rozdziały: z tekstem, same czyste strony albo jedno i drugie, w PNG
   lub JPG, jako pliki lub ZIP. *Przytnij stronę* pomija ogłoszenie doklejone na początku lub końcu paska.
7. **Pamięta poprawki.** Każda poprawka trafia do pamięci. Przy podobnej linii model dostaje ją jako przykład: angielski
   tekst i jego polska wersja. Nazwy i wymyślone słowa trzyma glosariusz. Gdy model pominie termin, program prosi go
   o dopisanie. *Znajdź terminy przez AI* podpowiada wpisy na podstawie poprawek. Pamięć można wyłączyć.
8. **Mierzy, co daje pamięć (opcja, domyślnie wyłączona).** To samo zapytanie idzie wtedy drugi raz bez podpowiedzi
   z pamięci, tym samym kluczem i do tego samego modelu. *Historia* (Widok badania) pokazuje obie wersje obok tekstu
   końcowego. To dane do pytania z pracy: *czy takie podpowiedzi naprawdę poprawiają tłumaczenie?*

Interfejs jest po polsku i po angielsku. Kolejny język można dodać plikiem (Ustawienia > Wygląd).

Pamięć korzysta z pomysłów z rozprawy doktorskiej: Moslem (2024), *Language Modelling Approaches to Adaptive Machine
Translation* ([arXiv:2401.14559](https://arxiv.org/abs/2401.14559)). Modelu się nie trenuje, tylko dokłada do zapytania
podobne zatwierdzone tłumaczenia i terminy.

---

## Założenia

- **Prywatność i prawa autorskie.** Obrazami stron zajmuje się tylko twój komputer. Do tłumaczenia wychodzi sam tekst.
- **Własny klucz (BYOK).** Program nie ma wbudowanej ani płatnej usługi tłumaczenia. Wystarczy darmowy klucz Groq albo
  Gemini, można też użyć modelu na własnym komputerze.
- **Zwykły sprzęt.** Program powstaje na komputerze z kartą GTX 1050 Ti. Bez karty też działa, tylko czyta wolniej.
- **Ostatnie słowo ma człowiek.** Tekst od AI to szkic. Lista projektów osobno pokazuje strony sprawdzone i te, które
  tylko przeszły przez program.

---

## Jak zacząć

**Aplikacja dla Windows (czyta na procesorze).** Pobierz ZIP z zakładki
[Releases](https://github.com/Weed050/OpenKeyTranslate/releases), rozpakuj cały folder i uruchom `OpenKeyTranslate.exe`.
Program ma swoje okno (Microsoft Edge WebView2, część Windows), a gdy WebView2 brakuje, działa w przeglądarce. Za
pierwszym razem pyta o język i pobiera modele (około 120 MB, można wstrzymać). Dalej prowadzą *Pierwsze kroki* na
liście projektów. Instrukcja z obrazkami jest w ZIP-ie (`INSTRUKCJA (zacznij tutaj).pdf`)
i [tutaj](./packaging/guide/OpenKeyTranslate_instrukcja.pdf).

Program nie ma podpisu cyfrowego, więc Windows ostrzega o nieznanym wydawcy. Każde wydanie buduje GitHub Actions z tego
kodu, a [`packaging/RELEASE_NOTES.md`](./packaging/RELEASE_NOTES.md) opisuje po angielsku, jak to sprawdzić.

**Ze źródeł (Windows, Python 3.12):**

```bash
git clone https://github.com/Weed050/OpenKeyTranslate.git
cd OpenKeyTranslate/backend
python -m venv .venv
.venv\Scripts\activate

# bez karty NVIDIA
pip install torch==2.14.0 --index-url https://download.pytorch.org/whl/cpu
pip install -r ../setup/requirements_cpu_only.txt

# albo: z kartą NVIDIA (CUDA 11.8, sprawdzone na GTX 1050 Ti)
pip install paddlepaddle-gpu==3.0.0 -i https://www.paddlepaddle.org.cn/packages/stable/cu118/
pip install -r ../setup/req_gtx_1050ti_OKT.txt

python launcher.py      # program we własnym oknie (--browser: w przeglądarce)
```

`python main.py` uruchamia sam serwer (strony pod `http://127.0.0.1:8000/app/`). Pakiety i awarie OCR
opisuje [`setup/pip_install_instruction.txt`](./setup/pip_install_instruction.txt) (po angielsku).

1. **Ustawienia > Tłumaczenie i klucze API**: *Szybki start* mówi, skąd wziąć darmowy klucz. Wklej go i naciśnij *Test*.
2. **Projekty**: utwórz projekt z folderu, w którym każdy rozdział ma swój podfolder.
3. Otwórz projekt i stronę, naciśnij *Uruchom OCR + tłumaczenie*, przejrzyj dymki, przejdź do *Składu*
   i wyeksportuj.

**Model na własnym komputerze (opcjonalnie).** Bez klucza, limitów i internetu. Ollama i LM Studio działają jak każdy
serwer zgodny z OpenAI, instalację krok po kroku opisuje Pomoc > **Model lokalny (Ollama)**. Na GTX 1050 Ti (4 GB)
z Bielikiem 4.5B strona z 2 dymkami zajmowała około 15 s. Przy dłuższych stronach model często się zapętla, a słowa
specjalistyczne tłumaczy błędnie. Darmowe klucze w chmurze tłumaczą lepiej.

**Twoje dane** (projekty, baza, czcionki, ustawienia, logi) są w `%APPDATA%\OpenKeyTranslate`, poza folderem programu.
*Ustawienia > Kopia zapasowa* pakuje je w jeden ZIP na inny komputer, a klucze API dokłada tylko wtedy, gdy podasz
hasło. *Ustawienia > Miejsce na dysku i odinstalowanie* pokazuje rozmiar każdego folderu i uruchamia odinstalowanie.

---

## Ograniczenia

- Program jest strojony na czarno-białej mandze, w której dymki są białe. Kolor, gradienty i tekst leżący na dokładnym
  rysunku oznaczają więcej ręcznej pracy.
- Pod tekstem na rysunku program nie odtwarza kresek. *Przerysuj (AI)* radzi sobie lepiej, ale tylko na zaznaczonym
  obszarze, bo w białych ramkach i na gładkim papierze dorysowuje to, czego nie było.
- OCR czyta tylko po angielsku. Strony japońskie i koreańskie wymagałyby innego modelu.
- Program nie wie, kto mówi, więc końcówki typu „zrobił / zrobiła” trzeba sprawdzać.
- Badanie objęło małą próbę: kilka komiksów, które tłumaczyła jedna osoba.
- Aplikacja dla Windows czyta tylko na procesorze, około 20 s na stronę. Z karty NVIDIA korzysta wersja ze źródeł.
- Model, który mieści się w 4 GB pamięci karty, wystarcza na krótkie strony. To granica sprzętu, a nie błąd do naprawy.

Co sprawiło najwięcej kłopotów (PaddleOCR, wymazywanie tekstu, modele, plik exe), co pomogło i co do czego się nadaje:
[`docs/LESSONS_LEARNED.md`](./docs/LESSONS_LEARNED.md) (po angielsku).

---

## Dokumentacja

- [`CHANGELOG.md`](./CHANGELOG.md) - zmiany w kolejnych wersjach (po angielsku).
- [`docs/LESSONS_LEARNED.md`](./docs/LESSONS_LEARNED.md) - napotkane problemy, ich przyczyny i rozwiązania (po angielsku).
- [Instrukcja z obrazkami](./packaging/guide/OpenKeyTranslate_instrukcja.pdf) (PDF).
- [Dokumentacja kodu](https://weed050.github.io/OpenKeyTranslate/) - GitHub Pages, po angielsku.
- [`tests/README.md`](./tests/README.md) - testy automatyczne i jak je uruchomić (po angielsku).

## Technologie

- **Serwer:** Python 3.12, FastAPI, SQLite (SQLAlchemy)
- **Obraz:** PaddleOCR 3 (PP-OCRv5), OpenCV, Pillow, opcjonalnie big-LaMa (PyTorch)
- **Pamięć:** sentence-transformers (all-MiniLM-L6-v2)
- **Tłumaczenie:** Groq, Gemini i serwery zgodne z OpenAI (własny klucz)
- **Strony:** HTML, CSS, JavaScript bez dodatkowych bibliotek
- **Aplikacja dla Windows:** pywebview (WebView2), PyInstaller

## Licencja

Apache License 2.0 - plik [`LICENSE`](./LICENSE).
