"""DE440 chunks (de/chunks.py): the format round-trips; the committed files match their
manifest and join up record to record, which a misplaced record or axis would break; with
the raw file, they reproduce jplephem and Earth follows from the Moon."""

from __future__ import annotations

import hashlib
import json
import random
from typing import Any

import numpy as np
import pytest
from jplephem.spk import SPK

from orrery_pipeline.de import chunks as C

needs_raw = pytest.mark.skipif(
    not C.SOURCE.exists(), reason="needs .cache/raw/de440s.bsp (scripts/fetch-assets)"
)


def manifest() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((C.OUT_DIR / "manifest.json").read_text())
    return data


def committed() -> list[C.Chunk]:
    return [C.decode((C.OUT_DIR / c["file"]).read_bytes()) for c in manifest()["chunks"]]


def test_the_format_round_trips() -> None:
    rng = np.random.default_rng(1)
    blocks = tuple(
        C.Block(target, 0, days, rng.normal(size=(round(C.SPAN_DAYS / days), 3, n)))
        for target, days, n in ((10, 16.0, 11), (301, 4.0, 13), (9, 32.0, 6))
    )
    chunk = C.Chunk(7, 2_400_000.5, C.SPAN_DAYS, C.EMRAT, blocks)
    back = C.decode(C.encode(chunk))
    assert (back.index, back.start_jd, back.span_days, back.emrat) == (
        7,
        2_400_000.5,
        C.SPAN_DAYS,
        C.EMRAT,
    )
    for a, b in zip(chunk.blocks, back.blocks, strict=True):
        assert (a.target, a.centre, a.interval_days) == (b.target, b.centre, b.interval_days)
        assert np.array_equal(a.coefficients, b.coefficients)


def test_bad_files_are_refused() -> None:
    good = C.encode(committed()[0])
    with pytest.raises(ValueError, match="not an ORDE file"):
        C.decode(b"ORBL" + good[4:])
    with pytest.raises(ValueError, match="version"):
        C.decode(good[:4] + b"\x02\x00" + good[6:])
    with pytest.raises(ValueError, match="shorter"):
        C.decode(good[:-8])
    with pytest.raises(ValueError, match="longer"):
        C.decode(good + bytes(8))


def test_the_committed_chunks_match_their_manifest() -> None:
    m = manifest()
    assert (m["format"], m["version"], m["spanDays"], m["emrat"]) == (
        "ORDE",
        1,
        C.SPAN_DAYS,
        C.EMRAT,
    )
    assert [c["index"] for c in m["chunks"]] == list(range(C.FIRST, C.LAST + 1))
    # The tested range, 1900–2100, lies inside what the chunks cover.
    assert m["chunks"][0]["startJd"] < 2_415_020.5
    assert m["chunks"][-1]["endJd"] > 2_488_069.5
    for c in m["chunks"]:
        data = (C.OUT_DIR / c["file"]).read_bytes()
        assert len(data) == c["bytes"]
        assert hashlib.sha256(data).hexdigest() == c["sha256"]
        chunk = C.decode(data)
        assert chunk.index == c["index"]
        assert chunk.start_jd == c["startJd"] == m["startJd"] + c["index"] * C.SPAN_DAYS
        assert c["endJd"] == c["startJd"] + C.SPAN_DAYS
        assert [(b.target, b.centre) for b in chunk.blocks] == list(C.SEGMENTS)
        for b in chunk.blocks:
            assert b.coefficients.shape[0] * b.interval_days == C.SPAN_DAYS


def test_records_join_up_across_records_and_chunks() -> None:
    """DE440's records meet within 3.8 mm (Neptune and Pluto) and 1e-14 km/s.

    Measured over every edge from 1890 to 2101, those between chunks included. A record or
    an axis out of place would open a gap of thousands of kilometres.
    """
    chunks = committed()
    worst_km = 0.0
    worst_kms = 0.0
    for target, _ in C.SEGMENTS:
        records = np.concatenate([c.block(target).coefficients for c in chunks])
        days = chunks[0].block(target).interval_days
        for r in range(records.shape[0] - 1):
            end, end_slope = C.chebyshev(records[r], 1.0)
            start, start_slope = C.chebyshev(records[r + 1], -1.0)
            worst_km = max(worst_km, float(np.abs(end - start).max()))
            kms = float(np.abs(end_slope - start_slope).max()) * 2 / days / C.DAY_S
            worst_kms = max(worst_kms, kms)
    assert worst_km < 1e-5
    assert worst_kms < 1e-12


@needs_raw
def test_the_chunks_reproduce_jplephem() -> None:
    """To 1 mm: the coefficients are DE440's own; only rounding differs (measured 9.5e-7 km)."""
    rng = random.Random(14)
    chunks = {c.index: c for c in committed()}
    kernel = SPK.open(str(C.SOURCE))
    try:
        for index in (C.FIRST, 14, C.LAST):
            chunk = chunks[index]
            for _ in range(40):
                jd1 = chunk.start_jd + rng.randint(0, int(C.SPAN_DAYS) - 1)
                jd2 = rng.random()
                for target, centre in C.SEGMENTS:
                    ours = C.evaluate(chunk, target, jd1, jd2)
                    pos, vel = kernel[centre, target].compute_and_differentiate(jd1, jd2)
                    assert np.abs(ours[:3] - pos).max() < 2e-6
                    assert np.abs(ours[3:] - vel / C.DAY_S).max() < 1e-12
    finally:
        kernel.close()


@needs_raw
def test_earth_follows_from_the_moon() -> None:
    kernel = SPK.open(str(C.SOURCE))
    try:
        assert C.check_derived(kernel) < 1e-9
    finally:
        kernel.close()
