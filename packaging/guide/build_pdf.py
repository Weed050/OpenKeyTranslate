
# packaging/guide/build_pdf.py

"""
Prints instrukcja_uruchomienia.html (the Polish step-by-step start guide) to OpenKeyTranslate_instrukcja.pdf with
a headless browser (Edge, or Chrome / Brave when it is not installed) - the same engine as the app window, so what the
HTML shows is what the PDF gets, and no PDF library is needed. The workflow puts the PDF into the zip of the exe
(.github/workflows/build-windows.yml).

Usage (Windows): python packaging/guide/build_pdf.py
Run it after every change of the HTML and commit both files.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "instrukcja_uruchomienia.html"
TARGET = HERE / "OpenKeyTranslate_instrukcja.pdf"

# Edge first: its engine is also the app's own window (WebView2). It can be missing - Windows lets people uninstall it -
# and the other Chromium browsers draw and print the same.
BROWSERS = ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe",
            "BraveSoftware/Brave-Browser/Application/brave.exe"]


def find_browser() -> str:
    """The first of BROWSERS found on this computer (installed for everybody or for one user); "" = none."""
    roots = [os.environ[r] for r in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA") if os.environ.get(r)]
    places = [os.path.join(root, *browser.split("/")) for browser in BROWSERS for root in roots]
    return next((p for p in places if os.path.isfile(p)), None) or shutil.which("msedge") or ""


def main() -> int:
    browser = find_browser()
    if not browser:
        print("No Edge, Chrome or Brave found - install one of them.")
        return 1
    profile = tempfile.mkdtemp(prefix="okt_guide_")             # a fresh profile: no cached old file
    try:
        subprocess.run([browser, "--headless=new", f"--user-data-dir={profile}", "--no-pdf-header-footer",
                        "--virtual-time-budget=4000", f"--print-to-pdf={TARGET}", SOURCE.as_uri()],
                       check=True, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    if not TARGET.is_file():
        print(f"{os.path.basename(browser)} did not write the PDF.")
        return 1
    print(f"{TARGET} ({TARGET.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
