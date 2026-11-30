
# packaging/guide/build_pdf.py

"""
Prints instrukcja_uruchomienia.html (the Polish step-by-step start guide) to OpenKeyTranslate_instrukcja.pdf with
headless Microsoft Edge - the same engine as the app window, so what the HTML shows is what the PDF gets, and no PDF
library is needed. The workflow puts the PDF into the zip of the exe (.github/workflows/build-windows.yml).

Usage (Windows, Edge installed): python packaging/guide/build_pdf.py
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

EDGE_PATHS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def main() -> int:
    edge = next((p for p in EDGE_PATHS if os.path.isfile(p)), None) or shutil.which("msedge")
    if not edge:
        print("Microsoft Edge not found - install it or add msedge to PATH.")
        return 1
    profile = tempfile.mkdtemp(prefix="okt_guide_")             # a fresh profile: no cached old file
    try:
        subprocess.run([edge, "--headless=new", f"--user-data-dir={profile}", "--no-pdf-header-footer",
                        "--virtual-time-budget=4000", f"--print-to-pdf={TARGET}", SOURCE.as_uri()],
                       check=True, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    if not TARGET.is_file():
        print("Edge did not write the PDF.")
        return 1
    print(f"{TARGET} ({TARGET.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
