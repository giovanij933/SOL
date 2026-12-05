"""Download raw inputs listed in :mod:`orrery_pipeline.manifest` into ``.cache/raw``.

Primary URLs are tried first, then mirrors. Files already present (with the expected
size, when known, and the hash recorded when they were fetched) are skipped unless
``force`` is set.

``.cache/raw/fetch-log.json`` is the provenance record: for every source, the URL it came
from, when, and the SHA-256 of what arrived. It is merged across runs, so a partial or
cached run never erases an earlier record. A cached file whose hash no longer matches the
record was changed after it was fetched and is fetched again.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import requests

from .manifest import SOURCES, Source
from .paths import RAW_DIR

TIMEOUT_S = 60
LOG_NAME = "fetch-log.json"
UNRECORDED = "present before fetches were logged; run fetch --force to record its source"

Entry = dict[str, Any]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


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


def fetch_source(
    src: Source, force: bool = False, recorded: Entry | None = None, raw_dir: Path = RAW_DIR
) -> dict[str, object]:
    """Fetch one source unless a good copy is cached. ``recorded`` is its log entry."""
    dest = raw_dir / src.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src.git_paths:
        if dest.exists() and not force:
            return {"name": src.name, "status": "cached"}
        used = _fetch_git(src, dest)
        return {"name": src.name, "status": "ok", "url": used, "commit": src.git_commit}

    if dest.exists() and not force and (src.size is None or dest.stat().st_size == src.size):
        expected = (recorded or {}).get("sha256")
        if expected is None or sha256(dest) == expected:
            return {"name": src.name, "status": "cached"}
        print(json.dumps({"name": src.name, "status": "changed since fetched; refetching"}))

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


def load_log(raw_dir: Path = RAW_DIR) -> dict[str, Entry]:
    try:
        data = json.loads((raw_dir / LOG_NAME).read_text())
    except (OSError, ValueError):
        return {}
    if isinstance(data, list):  # first format: only the last run's results
        return {
            str(r["name"]): {k: v for k, v in r.items() if k in ("url", "bytes", "commit")}
            for r in data
            if isinstance(r, dict) and r.get("status") == "ok"
        }
    sources = data.get("sources", {}) if isinstance(data, dict) else {}
    return sources if isinstance(sources, dict) else {}


def update_entry(entry: Entry | None, result: dict[str, object], path: Path, today: str) -> Entry:
    """The log entry for a source after this run's ``result`` (see the module docstring)."""
    new: Entry = dict(entry or {})
    status = result["status"]
    if status == "ok":
        new = {"url": result["url"], "fetched": today}
        if "commit" in result:
            new["commit"] = result["commit"]
    elif status == "failed":
        new["last_error"] = {"date": today, "errors": result.get("errors", [])}
        return new
    elif not new:
        new = {"url": None, "note": UNRECORDED}
    new.pop("last_error", None)
    if path.is_file():
        new["bytes"] = path.stat().st_size
        new["sha256"] = sha256(path)
    return new


def fetch_all(
    only: list[str] | None = None, force: bool = False, raw_dir: Path = RAW_DIR
) -> list[dict[str, object]]:
    log = load_log(raw_dir)
    today = dt.date.today().isoformat()
    results = []
    for src in SOURCES:
        if only and not any(src.name.startswith(o) for o in only):
            continue
        t0 = time.time()
        res = fetch_source(src, force=force, recorded=log.get(src.name), raw_dir=raw_dir)
        res["seconds"] = round(time.time() - t0, 1)
        print(json.dumps(res))
        results.append(res)
        log[src.name] = update_entry(log.get(src.name), res, raw_dir / src.name, today)
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / LOG_NAME).write_text(
        json.dumps(
            {
                "about": "Where each raw input came from (scripts/fetch-assets); merged across runs.",
                "sources": dict(sorted(log.items())),
            },
            indent=2,
        )
        + "\n"
    )
    return results
