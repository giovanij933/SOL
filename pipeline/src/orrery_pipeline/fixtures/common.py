"""Shared helpers for fixture generators."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from ..paths import FIXTURES_DIR
from ..stable import write_text


def meta(generator: str, source: str, **extra: Any) -> dict[str, Any]:
    return {
        "generator": f"pipeline/src/orrery_pipeline/fixtures/{generator}",
        "source": source,
        "generated": dt.date.today().isoformat(),
        **extra,
    }


def write_fixture(name: str, data: dict[str, Any]) -> Path:
    path = FIXTURES_DIR / name
    changed = write_text(path, json.dumps(data, indent=None, separators=(",", ":")) + "\n")
    print(
        f"{'wrote' if changed else 'unchanged'} tests/fixtures/{name} "
        f"({path.stat().st_size // 1024} KiB)"
    )
    return path
