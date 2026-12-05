"""Fetching keeps a provenance record that survives partial runs and catches changed files."""

import hashlib
import json
from pathlib import Path

import pytest
import requests

from orrery_pipeline import fetch
from orrery_pipeline.manifest import Source

A = Source(name="a.dat", urls=("https://primary/a", "https://mirror/a"), license="", description="")
B = Source(name="dir/b.dat", urls=("https://primary/b",), license="", description="", size=3)


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    """URL → content; any other URL fails like an unreachable host."""
    content: dict[str, bytes] = {}

    def download(url: str, dest: Path) -> None:
        if url not in content:
            raise requests.ConnectionError(f"blocked: {url}")
        dest.write_bytes(content[url])

    monkeypatch.setattr(fetch, "_download", download)
    monkeypatch.setattr(fetch, "SOURCES", (A, B))
    return content


def log(raw: Path) -> dict[str, dict[str, object]]:
    data: dict[str, dict[str, dict[str, object]]] = json.loads((raw / fetch.LOG_NAME).read_text())
    return data["sources"]


def test_falls_back_to_the_mirror_and_records_it(tmp_path: Path, server: dict[str, bytes]) -> None:
    server["https://mirror/a"] = b"alpha"
    server["https://primary/b"] = b"bee"
    results = fetch.fetch_all(raw_dir=tmp_path)
    assert [r["status"] for r in results] == ["ok", "ok"]
    entry = log(tmp_path)["a.dat"]
    assert entry["url"] == "https://mirror/a"
    assert entry["sha256"] == hashlib.sha256(b"alpha").hexdigest()
    assert entry["bytes"] == 5


def test_partial_and_cached_runs_keep_the_record(tmp_path: Path, server: dict[str, bytes]) -> None:
    server["https://primary/a"] = b"alpha"
    server["https://primary/b"] = b"bee"
    fetch.fetch_all(raw_dir=tmp_path)
    before = log(tmp_path)
    server.clear()  # offline from now on
    assert [r["status"] for r in fetch.fetch_all(only=["dir/"], raw_dir=tmp_path)] == ["cached"]
    assert [r["status"] for r in fetch.fetch_all(raw_dir=tmp_path)] == ["cached", "cached"]
    assert log(tmp_path) == before


def test_a_changed_file_is_fetched_again(tmp_path: Path, server: dict[str, bytes]) -> None:
    server["https://primary/a"] = b"alpha"
    server["https://primary/b"] = b"bee"
    fetch.fetch_all(raw_dir=tmp_path)
    (tmp_path / "a.dat").write_bytes(b"tampered")
    (result,) = fetch.fetch_all(only=["a.dat"], raw_dir=tmp_path)
    assert result["status"] == "ok"
    assert (tmp_path / "a.dat").read_bytes() == b"alpha"


def test_failures_are_logged_without_losing_the_last_good_source(
    tmp_path: Path, server: dict[str, bytes]
) -> None:
    server["https://primary/b"] = b"bee"
    fetch.fetch_all(only=["dir/"], raw_dir=tmp_path)
    server["https://primary/b"] = b"wrong size"
    (result,) = fetch.fetch_all(only=["dir/"], force=True, raw_dir=tmp_path)
    assert result["status"] == "failed"
    assert "size 10 != expected 3" in str(result["errors"])
    entry = log(tmp_path)["dir/b.dat"]
    assert entry["url"] == "https://primary/b"
    assert "last_error" in entry


def test_files_from_before_logging_are_marked_not_guessed(
    tmp_path: Path, server: dict[str, bytes]
) -> None:
    (tmp_path / "a.dat").write_bytes(b"old")
    fetch.fetch_all(only=["a.dat"], raw_dir=tmp_path)
    entry = log(tmp_path)["a.dat"]
    assert entry["url"] is None
    assert entry["note"] == fetch.UNRECORDED
    assert entry["sha256"] == hashlib.sha256(b"old").hexdigest()


def test_reads_the_first_log_format(tmp_path: Path) -> None:
    (tmp_path / fetch.LOG_NAME).write_text(
        json.dumps(
            [
                {"name": "a.dat", "status": "ok", "url": "https://mirror/a", "bytes": 5},
                {"name": "dir/b.dat", "status": "cached", "seconds": 0.0},
            ]
        )
    )
    assert fetch.load_log(tmp_path) == {"a.dat": {"url": "https://mirror/a", "bytes": 5}}
