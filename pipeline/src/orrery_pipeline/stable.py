"""Generated text files that a rebuild from unchanged inputs leaves alone.

Generated files say when they were generated: TypeScript tables in a ``// Generated:`` header
line (``tsgen.header``), JSON files in a ``"generated"`` field. That date is the day the
content last changed: a file rebuilt to the same content keeps the date it has, so a rebuild
on another day changes no file (``scripts/fetch-assets --regenerate``, and the scheduled
refresh, which opens a pull request only when something did change).
"""

from __future__ import annotations

import re
from pathlib import Path

# The first date stamp in a file: a TypeScript header line or a JSON field (compact or not).
STAMP = re.compile(r'(// Generated: |"generated": ?")(\d{4}-\d{2}-\d{2})')


def keep_date(old: str | None, new: str) -> str:
    """``new``, or ``old`` if the two differ only in the date they were generated."""
    if old is None:
        return new
    was = STAMP.search(old)
    if was is None or STAMP.search(new) is None:
        return new
    same = STAMP.sub(lambda m: m.group(1) + was.group(2), new, count=1)
    return old if same == old else new


def write_text(path: Path, content: str) -> bool:
    """Write a generated text file; returns whether its content changed."""
    old = path.read_text() if path.is_file() else None
    content = keep_date(old, content)
    if content == old:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    return True
