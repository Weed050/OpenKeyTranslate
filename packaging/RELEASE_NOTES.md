OpenKeyTranslate for Windows (CPU build)
========================================

**INSTRUKCJA KROK PO KROKU, Z OBRAZKAMI: plik "INSTRUKCJA (zacznij tutaj).pdf" w folderze programu (w zipie).**
**STEP-BY-STEP GUIDE WITH PICTURES (in Polish): "INSTRUKCJA (zacznij tutaj).pdf" in the program folder (in the zip).**
Ten plik (README.txt) to tylko krótkie notatki techniczne po angielsku - do pracy z programem wystarczy instrukcja PDF.

A Human-in-the-Loop manga / webtoon translator (English -> Polish). Source code, documentation and the build recipe:
https://github.com/Weed050/OpenKeyTranslate

Start
-----
1. Unzip the whole folder anywhere (for example Documents) and keep its contents together.
2. Run OpenKeyTranslate.exe. The app opens in its own window ("Starting..." until it is ready). Close the window to
   stop the app. Links to other websites open in your browser.
   A shortcut on the desktop: double-click "Create desktop shortcut.bat" in this folder (or Settings > About >
   Create desktop shortcut in the app). A ready-made shortcut cannot come in the zip - it would point at the folder of
   the computer that built it. Moved this folder? Run the .bat again.
3. The first start downloads the OCR models and the correction-memory model (internet needed once; a few minutes).
   The window opens before the OCR model is ready: a notice in the bottom-left corner shows its loading, and only
   reading pages waits for it. Without internet on the first start everything but the OCR works; connect and press
   Try again in that notice. Later only translation needs internet.
   The log is in %APPDATA%\OpenKeyTranslate\logs. To watch it live, start the exe from a terminal or with --console.
   To open the app in your browser instead of its window: OpenKeyTranslate.exe --browser (then a console window
   stays open, and closing it stops the app).
4. Settings > Translation & API keys: paste your own free key (Groq or Google AI Studio) and press Test.

"Windows protected your PC"
---------------------------
The exe is not code-signed (a certificate costs money every year), so SmartScreen calls the publisher unknown. Check
the download first (below), then: More info > Run anyway.

Check that this is the official build
-------------------------------------
Every release is built by GitHub Actions from the public source (.github/workflows/build-windows.yml +
packaging/okt.spec), not on anyone's own computer, and GitHub signs a record of that build:

    gh attestation verify OpenKeyTranslate-<version>-windows-cpu.zip --repo Weed050/OpenKeyTranslate

(GitHub CLI: https://cli.github.com). It prints the workflow and the commit the zip was built from. Without the CLI,
compare the checksum with SHA256SUMS.txt of the release:

    Get-FileHash OpenKeyTranslate-<version>-windows-cpu.zip -Algorithm SHA256

The whole build log is public on the Actions tab of the repository. You can also upload the zip to VirusTotal
yourself; apps packaged with PyInstaller are sometimes flagged by a few engines without reason (false positives).

Requirements
------------
Windows 10 / 11, 64-bit, a CPU with AVX (almost any from the last ten years), 8 GB RAM recommended, ~1.3 GB of disk
for the app plus ~0.5 GB for the models. The first start downloads the OCR and memory models once (~120 MB, internet
needed; progress, Pause and Resume in the notice in the bottom-left corner). The app window needs the Microsoft Edge WebView2 Runtime. It is part of
Windows 11 and comes with Edge updates on Windows 10. Without it the app opens in the browser; the free runtime is at
https://developer.microsoft.com/microsoft-edge/webview2/. This build runs the OCR on the CPU (~20 s per page); an NVIDIA GPU needs the version
from the source code (setup/pip_install_instruction.txt in the repository).

Privacy and your data
---------------------
Page images never leave your computer: OCR, cleaning and lettering run locally. Only the extracted text goes to the
translation service whose key you entered. Your projects, settings (with your keys), database and logs are in
%APPDATA%\OpenKeyTranslate - not in this folder, so a new version can replace this folder without losing anything.
The API keys are saved encrypted for your Windows account: a copied settings.json does not work on another computer
or account. To move them, tick "Include API keys and .env" in Settings > Backup (they are sealed with a password you
choose, and the import asks for it), or paste the keys again on the new computer.

Uninstall: Settings > Storage & uninstall > Start the uninstall, then close the app - or close the app and
double-click "Uninstall OpenKeyTranslate.bat" in this folder. A window lists everything
the app keeps on this computer (data, settings with your keys, model caches, the app window's data, the desktop
shortcut, this folder) with sizes. Your projects and the database are listed but not marked. What stays marked is moved
to the Recycle Bin after you confirm (Restore there brings it back); this folder goes last, after that window closes.
Settings > Storage & uninstall shows the same list.

License: Apache License 2.0 (LICENSE). The bundled libraries keep their own licenses (in _internal, next to each
package's metadata).
