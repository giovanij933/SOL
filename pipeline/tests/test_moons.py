"""Moon chunks (de/moons.py): the format round-trips; the committed files match their
manifest, line up with DE440's chunks and reproduce JPL's positions in the fixture."""

from __future__ import annotations

import hashlib
import json
from typing import Any

import numpy as np

from orrery_pipeline.de import chunks as de
from orrery_pipeline.de import moons as M
from orrery_pipeline.paths import FIXTURES_DIR


def manifest() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((M.OUT_DIR / "manifest.json").read_text())
    return data


def test_the_format_round_trips() -> None:
    rng = np.random.default_rng(3)
    blocks = [
        (501, 599, 10.0, rng.normal(size=(368, 3, 7)).astype(np.float32)),
        (606, 699, 40.0, rng.normal(size=(92, 3, 5)).astype(np.float32)),
    ]
    index, start, tol, back = M.decode(M.encode(9, 2_430_000.5, blocks))
    assert (index, start, tol) == (9, 2_430_000.5, M.TOLERANCE_KM)
    for (t, c, i, a), (t2, c2, i2, b) in zip(blocks, back, strict=True):
        assert (t, c, i) == (t2, c2, i2)
        assert np.array_equal(a, b)


def test_nodes_are_chebyshev() -> None:
    x = M.nodes(9)
    assert np.all(np.diff(x) > 0)
    # T_9 vanishes at its nodes.
    assert np.abs(np.polynomial.chebyshev.chebval(x, [0] * 9 + [1])).max() < 1e-12


def test_committed_chunks_match_the_manifest_and_de440() -> None:
    m = manifest()
    d = json.loads((de.OUT_DIR / "manifest.json").read_text())
    assert m["startJd"] == d["startJd"] and m["spanDays"] == d["spanDays"]
    assert [c["index"] for c in m["chunks"]] == [c["index"] for c in d["chunks"]]
    for c in m["chunks"]:
        data = (M.OUT_DIR / c["file"]).read_bytes()
        assert len(data) == c["bytes"]
        assert hashlib.sha256(data).hexdigest() == c["sha256"]
        index, start, tol, blocks = M.decode(data)
        assert index == c["index"] and start == c["startJd"] and tol == M.TOLERANCE_KM
        targets = {t for t, *_ in blocks}
        expected = {moon for k in M.KERNELS for moon, _, _ in k.moons}
        missing = {int(n) for n, chunks in m["notInChunks"].items() if index in chunks}
        assert targets == expected - missing


def test_committed_chunks_reproduce_jpl() -> None:
    fx = json.loads((FIXTURES_DIR / "moons" / "jpl.json").read_text())
    chunks = [M.decode((M.OUT_DIR / c["file"]).read_bytes()) for c in manifest()["chunks"]]
    worst = 0.0
    fitted = {str(m) for k in M.KERNELS for m, _, _ in k.moons}
    for naif, rows in fx["samples"].items():
        if naif not in fitted:
            continue  # sampled only (mar097)
        for jd1, jd2, *pos in rows[::7]:
            jd = jd1 + jd2
            for _index, start, _tol, blocks in chunks:
                if start <= jd < start + de.SPAN_DAYS:
                    block = next(b for b in blocks if b[0] == int(naif))
                    got = M.evaluate(block[3], block[2], start, jd1, jd2)
                    worst = max(worst, float(np.abs(got - np.array(pos)).max()))
    assert 0 < worst < M.TOLERANCE_KM
