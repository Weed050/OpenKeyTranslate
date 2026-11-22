
# backend/services/shortcut_service.py

"""
"OpenKeyTranslate" shortcut on the Windows desktop (Settings > About, launcher --desktop-shortcut, the file "Create
desktop shortcut.bat" in the zip of the exe). Asked by the user 22.11.2026: starting the program meant opening its
folder and finding OpenKeyTranslate.exe among the library files.

Why not a ready .lnk in the zip: a Windows shortcut holds an ABSOLUTE path, and the zip is unpacked wherever the user
likes - a shortcut made on the build machine would point at nothing. So it is made on the user's computer, pointing at
the program as it runs now: the exe (packaged) or python + launcher.py (from the source; the launcher hides the
console window, as on a double click).

Made through PowerShell's WScript.Shell COM object (part of every Windows; no pywin32 in the package). The desktop
folder comes from [Environment]::GetFolderPath("Desktop") - with OneDrive backup it is not %USERPROFILE%\\Desktop.
Paths go to PowerShell as environment variables, never pasted into the script text (a folder name with ' or $ would
break it or run as code).
"""

import os
import subprocess
import sys

from core.config import FROZEN, PROGRAM_DIR

NAME = "OpenKeyTranslate"

_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('Desktop')
$path = Join-Path $desktop ($env:OKT_LNK_NAME + '.lnk')
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
$s.TargetPath = $env:OKT_LNK_TARGET
$s.Arguments = $env:OKT_LNK_ARGS
$s.WorkingDirectory = $env:OKT_LNK_DIR
if ($env:OKT_LNK_ICON) { $s.IconLocation = $env:OKT_LNK_ICON }
$s.Description = 'OpenKeyTranslate - manga / webtoon translation'
$s.Save()
Write-Output $path
"""


def _target() -> tuple[str, str, str, str]:
    """(program, arguments, working folder, icon) of the shortcut for the program as it runs now."""
    if FROZEN:
        exe = sys.executable
        return exe, "", os.path.dirname(exe), exe              # the exe carries the app icon
    backend = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    # python.exe, not pythonw.exe: the launcher hides a console that belongs only to the app, and the log shim
    # (core/app_logging.py) writes to the original stdout, which pythonw does not have
    python = sys.executable
    icon = os.path.join(PROGRAM_DIR, "frontend", "img", "okt.ico")
    if not os.path.isfile(icon):
        icon = os.path.join(os.path.dirname(backend), "frontend", "img", "okt.ico")
    return python, f'"{os.path.join(backend, "launcher.py")}"', backend, icon if os.path.isfile(icon) else ""


def create_desktop_shortcut() -> str:
    """Create (or replace) the shortcut on the desktop -> its path. Raises RuntimeError with the reason."""
    if os.name != "nt":
        raise RuntimeError("Desktop shortcuts are made on Windows only.")
    target, args, folder, icon = _target()
    env = dict(os.environ, OKT_LNK_NAME=NAME, OKT_LNK_TARGET=target, OKT_LNK_ARGS=args, OKT_LNK_DIR=folder,
               OKT_LNK_ICON=icon)
    try:
        done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                               "-Command", _SCRIPT], env=env, capture_output=True, text=True, timeout=60,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as e:
        raise RuntimeError(f"PowerShell did not run: {e}") from e
    if done.returncode != 0:
        raise RuntimeError((done.stderr or done.stdout or "unknown error").strip().splitlines()[0])
    return done.stdout.strip().splitlines()[-1] if done.stdout.strip() else ""
