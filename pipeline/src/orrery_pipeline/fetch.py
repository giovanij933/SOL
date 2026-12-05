"""Download raw inputs listed in :mod:`orrery_pipeline.manifest` into ``.cache/raw``.

Primary URLs are tried first, then mirrors. Files already present (with the expected
size, when known) are skipped unless ``force`` is set.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import requests

from .manifest import SOURCES, Source
from .paths import RAW_DIR

TIMEOUT_S = 60


def _download(url: str, dest: Path) -> None:
    with requests.get(url, stream=True, timeout=TIMEOUT_S) as r:
        r.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        with tmp.open("wb") as f:
            for chunk in r.iter_content(chunk_size=1 << 20):
                f.write(chunk)
        tmp.replace(dest)


def _fetch_git(src: Source, dest: Path) -> str:
    url = src.urls[0]
    if dest.exists():
        shutil.rmtree(dest)
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "repo"
        subprocess.run(
            ["git", "clone", "-q", "--filter=blob:none", "--no-checkout", url, str(repo)],
            check=True,
        )
        subprocess.run(
            ["git", "-C", str(repo), "sparse-checkout", "set", "--no-cone", *src.git_paths],
            check=True,
        )
        subprocess.run(
            ["git", "-C", str(repo), "checkout", "-q", src.git_commit or "HEAD"], check=True
        )
        dest.mkdir(parents=True, exist_ok=True)
        for p in src.git_paths:
            s = repo / p
            if s.exists():
                shutil.copytree(s, dest / p, dirs_exist_ok=True)
    return url


def fetch_source(src: Source, force: bool = False) -> dict[str, object]:
    dest = RAW_DIR / src.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src.git_paths:
        if dest.exists() and not force:
            return {"name": src.name, "status": "cached"}
        used = _fetch_git(src, dest)
        return {"name": src.name, "status": "ok", "url": used, "commit": src.git_commit}

    if dest.exists() and not force and (src.size is None or dest.stat().st_size == src.size):
        return {"name": src.name, "status": "cached"}

    errors: list[str] = []
    for url in src.urls:
        try:
            _download(url, dest)
        except (requests.RequestException, OSError) as e:
            errors.append(f"{url}: {e}")
            continue
        if src.size is not None and dest.stat().st_size != src.size:
            errors.append(f"{url}: size {dest.stat().st_size} != expected {src.size}")
            dest.unlink()
            continue
        return {"name": src.name, "status": "ok", "url": url, "bytes": dest.stat().st_size}
    return {"name": src.name, "status": "failed", "errors": errors}


def fetch_all(only: list[str] | None = None, force: bool = False) -> list[dict[str, object]]:
    results = []
    for src in SOURCES:
        if only and not any(src.name.startswith(o) for o in only):
            continue
        t0 = time.time()
        res = fetch_source(src, force=force)
        res["seconds"] = round(time.time() - t0, 1)
        print(json.dumps(res))
        results.append(res)
    log = RAW_DIR / "fetch-log.json"
    log.write_text(json.dumps(results, indent=2))
    return results
