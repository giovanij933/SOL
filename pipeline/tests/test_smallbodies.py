"""Small-body chunks (de/smallbodies.py): the format round-trips; the fit and the segmenting
work on a known curve; Horizons' answers parse, its span limits are read; the committed files
match their manifest, line up with DE440's chunks and reproduce Horizons' positions in the
fixture."""

from __future__ import annotations

import hashlib
import itertools
import json
from typing import Any

import numpy as np

from orrery_pipeline.de import chunks as de
from orrery_pipeline.de import smallbodies as S
from orrery_pipeline.paths import FIXTURES_DIR, PUBLIC_DATA_DIR


def manifest() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((S.OUT_DIR / "manifest.json").read_text())
    return data


def test_the_format_round_trips() -> None:
    rng = np.random.default_rng(5)
    blocks = [
        (20000001, 10, 0.0, 368.0, rng.normal(size=(10, 3, 24))),
        (1000131, 10, 0.0, 1840.0, rng.normal(size=(1, 3, 12))),
        (1000131, 10, 1840.0, 23.0 / 64, rng.normal(size=(5120, 3, 6))),
    ]
    index, start, back = S.decode(S.encode(14, 2_448_272.5, blocks))
    assert (index, start) == (14, 2_448_272.5)
    for a, b in zip(blocks, back, strict=True):
        assert a[:4] == b[:4]
        assert np.array_equal(a[4], b[4])


def test_a_smooth_orbit_fits_in_one_segment_and_a_kink_is_split_around() -> None:
    t = np.arange(0.0, 3681.0)
    w = 2 * np.pi / 1680.0
    circle = np.stack([4e8 * np.cos(w * t), 4e8 * np.sin(w * t), 1e7 * np.sin(w * t)], axis=1)
    segs = S.solve(t, circle, 0.0, de.SPAN_DAYS)
    assert len(segs) == 1 and segs[0].offset == 0.0
    # A sharp turn between samples, on no record's edge: daily samples cannot follow it; the
    # step asks for more there.
    kink = 2010.37
    bent = circle + np.where(t[:, None] > kink, (t[:, None] - kink) * [3e4, 0, 0], 0)
    try:
        S.solve(t, bent, 0.0, de.SPAN_DAYS)
        raise AssertionError("expected NeedSamples")
    except S.NeedSamples as e:
        assert e.lo <= kink < e.hi and e.hi - e.lo == 23


def test_segments_tile_the_chunk_and_evaluate_where_they_should() -> None:
    t = np.arange(0.0, 3681.0, 1 / 24)
    p = np.stack([1e8 * np.cos(t / 50), 1e8 * np.sin(t / 50), t * 10.0], axis=1)
    segs = [S.fit_uniform(t, p, a, b) for a, b in [(0.0, 1840.0), (1840.0, 3680.0)]]
    blocks = [(s.offset, s.length, s.coeffs) for s in segs if s is not None]
    assert len(blocks) == 2
    for day in (0.0, 1839.99, 1840.0, 3679.5):
        got = S.evaluate(blocks, 0.0, float(np.floor(day)), day - np.floor(day))
        want = [1e8 * np.cos(day / 50), 1e8 * np.sin(day / 50), day * 10.0]
        assert np.abs(got - want).max() < S.TOLERANCE_KM


def test_horizons_tables_and_limits_parse() -> None:
    text = (
        "Target body name: 1 Ceres (A801 AA)            {source: JPL#48}\n"
        "Rec #:20000001  Soln.date: 2021-Apr-13_11:04:44\n"
        "$$SOE\n"
        "2451545.000000000, A.D. 2000-Jan-01 12:00:00.0000, -3.5E+08,  8.1E+07,  1.1E+08,\n"
        "2451546.000000000, A.D. 2000-Jan-02 12:00:00.0000, -3.6E+08,  8.0E+07,  1.1E+08,\n"
        "$$EOE\n"
    )
    table = S.parse(text, "ceres")
    assert table.t.tolist() == [2451545.0, 2451546.0]
    assert table.p[1].tolist() == [-3.6e8, 8.0e7, 1.1e8]
    prov = S.provenance(table.header)
    assert prov["target"] == "1 Ceres (A801 AA)"
    assert prov["record"] == "20000001" and prov["solution"] == "2021-Apr-13 11:04:44"
    refusal = 'No ephemeris for target "101955 Bennu" prior to A.D. 1900-JAN-02 00:00:00.0000 TDB'
    m = S._LIMIT.search(refusal)
    assert m is not None and m[1] == "prior to" and m[2] == "1900-JAN-02 00:00:00.0000"


def test_committed_chunks_match_the_manifest_and_de440() -> None:
    m = manifest()
    de440 = json.loads((PUBLIC_DATA_DIR / "de440" / "manifest.json").read_text())
    assert m["startJd"] == de440["startJd"] and m["spanDays"] == de.SPAN_DAYS
    assert [c["index"] for c in m["chunks"]] == list(range(de.FIRST, de.LAST + 1))
    ids = {b.spkid for b in S.BODIES}
    assert {s["spkid"] for s in m["sources"]} == ids
    for c in m["chunks"]:
        data = (S.OUT_DIR / c["file"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == c["sha256"] and len(data) == c["bytes"]
        index, start, blocks = S.decode(data)
        assert index == c["index"] and start == c["startJd"]
        missing = {s["spkid"] for s in m["sources"] if index in s.get("notInChunks", [])}
        assert {b[0] for b in blocks} == ids - missing
        for spk in ids - missing:
            own = [b for b in blocks if b[0] == spk]
            ends = [(b[2], b[2] + b[4].shape[0] * b[3]) for b in own]
            assert ends[0][0] == 0.0 and ends[-1][1] == de.SPAN_DAYS
            assert all(a[1] == b[0] for a, b in itertools.pairwise(ends))


def test_committed_chunks_reproduce_horizons() -> None:
    fx = json.loads((FIXTURES_DIR / "smallbodies" / "horizons.json").read_text())
    chunks = [S.decode((S.OUT_DIR / c["file"]).read_bytes()) for c in manifest()["chunks"]]
    spk = {b.id: b.spkid for b in S.BODIES}
    worst = 0.0
    for body, rows in fx["samples"].items():
        for jd1, jd2, *pos in rows[::5]:
            for _index, start, blocks in chunks:
                if start <= jd1 + jd2 < start + de.SPAN_DAYS:
                    own = [(b[2], b[3], b[4]) for b in blocks if b[0] == spk[body]]
                    got = S.evaluate(own, start, jd1, jd2)
                    worst = max(worst, float(np.abs(got - np.array(pos)).max()))
    assert 0 < worst < S.TOLERANCE_KM
