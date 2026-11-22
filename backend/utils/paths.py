
# backend/utils/paths.py

"""
"Is this path inside that folder?" - one answer for every safety check that needs it.

Why a helper: os.path.commonpath raises ValueError ("Paths don't have the same drive") on Windows when the two paths
are on different drives. The Backup export to D:\\ with the app data on C:\\ failed with exactly that (2026-11-16),
and deleting a project or importing a bundle had the same check. A path on another drive is certainly not inside the
folder, so here that is a plain False. The comparison also ignores case (normcase): Windows paths are case-insensitive,
and the old `commonpath(...) == root` compared the spelling, so "c:\\users\\..." slipped past "C:\\Users\\...".
"""

import os


def is_inside(path: str, root: str, *, real: bool = False) -> bool:
    """
    True when `path` is `root` itself or anything below it; False for another folder or another drive.
    real=True resolves symlinks / junctions first (os.path.realpath) - for checks against escaping a folder (zip-slip).
    """
    resolve = os.path.realpath if real else os.path.abspath
    p, r = os.path.normcase(resolve(path)), os.path.normcase(resolve(root))
    try:
        return os.path.commonpath([p, r]) == r
    except ValueError:                      # another drive (C: vs D:) - certainly not inside
        return False


def same_path(a: str, b: str) -> bool:
    """The same folder / file, spelled differently or not (case, "..", trailing separator)."""
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))
