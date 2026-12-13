"""Generated files keep their date when a rebuild changes nothing else (stable.py)."""

from __future__ import annotations

from pathlib import Path

from orrery_pipeline.stable import keep_date, write_text

TS_OLD = "// AUTO-GENERATED FILE\n// Generated: 2026-12-05\n\nexport const X = 1;\n"
JSON_OLD = '{"meta":{"generator":"g","generated":"2026-12-05"},"rows":[1,2]}\n'


def test_same_content_keeps_its_date() -> None:
    assert keep_date(TS_OLD, TS_OLD.replace("2026-12-05", "2027-01-03")) == TS_OLD
    assert keep_date(JSON_OLD, JSON_OLD.replace("2026-12-05", "2027-01-03")) == JSON_OLD
    spaced = '{\n  "generated": "2026-12-05",\n  "x": 1\n}\n'
    assert keep_date(spaced, spaced.replace("2026-12-05", "2027-01-03")) == spaced


def test_new_content_takes_the_new_date() -> None:
    new = TS_OLD.replace("2026-12-05", "2027-01-03").replace("X = 1", "X = 2")
    assert keep_date(TS_OLD, new) == new
    new_json = JSON_OLD.replace("2026-12-05", "2027-01-03").replace("[1,2]", "[1,3]")
    assert keep_date(JSON_OLD, new_json) == new_json


def test_only_the_stamp_is_set_aside() -> None:
    # A date elsewhere in the data is data: a change there is a change.
    old = '{"generated":"2026-12-05","event":"2026-12-05"}\n'
    new = '{"generated":"2027-01-03","event":"2027-01-03"}\n'
    assert keep_date(old, new) == new


def test_files_without_a_stamp_or_without_a_file() -> None:
    assert keep_date(None, TS_OLD) == TS_OLD
    assert keep_date("plain\n", "other\n") == "other\n"


def test_write_text_leaves_an_unchanged_file_alone(tmp_path: Path) -> None:
    path = tmp_path / "sub" / "x.ts"
    assert write_text(path, TS_OLD)
    assert not write_text(path, TS_OLD.replace("2026-12-05", "2027-01-03"))
    assert path.read_text() == TS_OLD
    changed = TS_OLD.replace("2026-12-05", "2027-01-03").replace("X = 1", "X = 2")
    assert write_text(path, changed)
    assert path.read_text() == changed
