"""Repository-relative paths used by every pipeline step."""

from __future__ import annotations

from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = PIPELINE_DIR.parent

#: Raw downloaded inputs (never committed).
CACHE_DIR = REPO_ROOT / ".cache"
RAW_DIR = CACHE_DIR / "raw"

#: Generated TypeScript tables consumed by the app.
SRC_DIR = REPO_ROOT / "src"

#: Generated test fixtures (committed).
FIXTURES_DIR = REPO_ROOT / "tests" / "fixtures"

#: Generated static data served by the app (committed).
PUBLIC_DATA_DIR = REPO_ROOT / "public" / "data"
PUBLIC_TEXTURES_DIR = REPO_ROOT / "public" / "textures"


def raw(name: str) -> Path:
    """Path of a raw input by manifest name."""
    return RAW_DIR / name
