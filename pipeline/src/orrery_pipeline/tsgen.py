"""Helpers for writing generated TypeScript modules."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

from .stable import write_text


def header(source: str, license_: str, generator: str) -> str:
    today = dt.date.today().isoformat()
    return (
        "// AUTO-GENERATED FILE — DO NOT EDIT BY HAND.\n"
        f"// Generator: pipeline/{generator}\n"
        f"// Source: {source}\n"
        f"// Licence of source data: {license_}\n"
        f"// Generated: {today}\n\n"
    )


def write(path: Path, content: str) -> None:
    """Write a generated module; unchanged content keeps its date (stable.py)."""
    changed = write_text(path, content)
    print(
        f"{'wrote' if changed else 'unchanged'} "
        f"{path.relative_to(path.parents[2]) if len(path.parents) > 2 else path} ({len(content)} bytes)"
    )


def num(x: float, digits: int = 10) -> str:
    """Compact, round-trippable-enough number formatting for tables."""
    if x == int(x) and abs(x) < 1e15:
        return str(int(x))
    s = f"{x:.{digits}g}"
    return s
