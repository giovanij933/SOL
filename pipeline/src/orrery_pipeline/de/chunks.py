"""DE440 Chebyshev chunks for the precision tier (P, ADR-0003).

Input: ``de440s.bsp`` (JPL DE440, Park et al. 2021; TDB 1849-12-26 to 2150-01-22). Each body's
SPK type-2 segment holds Chebyshev coefficients for x, y and z over fixed records: 4 days for
the Moon, 8 for Mercury, 16 for Venus, the Earth–Moon barycentre (EMB) and the Sun, 32 for Mars
to Pluto, all from one start epoch. The chunks cut every segment at the same instants, every
3680 days (115 records of 32 days), so a chunk holds whole records of every body: exact
float64 copies of DE440's coefficients, which the app evaluates as jplephem does
(``src/ephemeris/providers/de440.ts``).

Earth's segment (399 from the EMB) is the Moon's (301 from the EMB) times −1/EMRAT, to 1e-12
km, so it is not stored: the app derives Earth and the geocentric Moon from the Moon's.
Mercury's and Venus's centres coincide with their barycentres (the 199 and 299 segments are
zero).

File format "ORDE", version 1, little-endian:

- header, 40 bytes: magic ``ORDE``, u16 version, u16 body count, u32 chunk index, u32 0,
  f64 start (TDB JD), f64 span (days), f64 EMRAT;
- a descriptor per body, 24 bytes: i32 NAIF target, i32 NAIF centre, u32 coefficients per
  component, u32 records, f64 record length (days);
- each body's coefficients in descriptor order, f64 [records][x, y, z][coefficients], km.

Chunk k starts at DE440's start + k × 3680 days. Output: ``public/data/de440/manifest.json``
and ``de440-NN.bin`` for chunks 4 to 24 (1890-04 to 2101-11), which cover the app's tested
range, 1900–2100. ``tests/fixtures/de440/exact.json`` (fixtures/de440_exact.py) holds
jplephem's states at chunk and record edges, for the app's evaluator.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import erfa
import numpy as np
from jplephem.spk import SPK
from numpy.typing import NDArray

from ..paths import PUBLIC_DATA_DIR, RAW_DIR
from ..stable import write_text

F = NDArray[np.float64]

SOURCE = RAW_DIR / "de440s.bsp"
OUT_DIR = PUBLIC_DATA_DIR / "de440"

MAGIC = b"ORDE"
VERSION = 1
HEADER = struct.Struct("<4sHHIIddd")
BODY = struct.Struct("<iiIId")

#: Days per chunk: 115 records of 32 days, a multiple of every body's record length.
SPAN_DAYS = 3680.0
#: Chunks 4 to 24: 1890-04 to 2101-11, the app's tested range (1900–2100) and a margin.
FIRST, LAST = 4, 24

#: DE440's Earth–Moon mass ratio (its header constant EMRAT; Park et al. 2021).
EMRAT = 81.3005682214972154

#: (NAIF target, NAIF centre) of each stored segment, in file order.
SEGMENTS: tuple[tuple[int, int], ...] = (
    (10, 0),  # Sun
    (1, 0),  # Mercury barycentre: Mercury
    (2, 0),  # Venus barycentre: Venus
    (3, 0),  # Earth–Moon barycentre
    (301, 3),  # Moon from the EMB
    (4, 0),  # Mars system barycentre
    (5, 0),  # Jupiter system barycentre
    (6, 0),  # Saturn system barycentre
    (7, 0),  # Uranus system barycentre
    (8, 0),  # Neptune system barycentre
    (9, 0),  # Pluto system barycentre
)

DAY_S = 86400.0


@dataclass(frozen=True, slots=True)
class Block:
    """One body's records in a chunk: coefficients[record][x, y, z][k], km."""

    target: int
    centre: int
    interval_days: float
    coefficients: F


@dataclass(frozen=True, slots=True)
class Chunk:
    index: int
    start_jd: float
    span_days: float
    emrat: float
    blocks: tuple[Block, ...]

    def block(self, target: int) -> Block:
        for b in self.blocks:
            if b.target == target:
                return b
        raise KeyError(target)


def load_segments(kernel: SPK) -> tuple[float, dict[tuple[int, int], tuple[float, F]]]:
    """DE's start (TDB JD) and, per stored segment, (record days, coefficients[r][xyz][k])."""
    start: float | None = None
    out: dict[tuple[int, int], tuple[float, F]] = {}
    for target, centre in SEGMENTS:
        seg = kernel[centre, target]
        if seg.data_type != 2:
            raise ValueError(f"segment {centre}->{target} is type {seg.data_type}, not 2")
        init, intlen, coeff = seg.load_array()
        if start is None:
            start = float(init)
        elif float(init) != start:
            raise ValueError(f"segment {centre}->{target} starts at {init}, not {start}")
        if SPAN_DAYS % float(intlen) != 0:
            raise ValueError(f"segment {centre}->{target}: {intlen}-day records do not tile")
        # jplephem gives coefficients[xyz][record][k]; the chunks keep a record together.
        out[(target, centre)] = (
            float(intlen),
            np.ascontiguousarray(np.transpose(coeff, (1, 0, 2))),
        )
    assert start is not None
    return start, out


def check_derived(kernel: SPK) -> float:
    """Largest position error (km) of what the chunks leave out and the app derives."""
    worst = 0.0
    _, _, moon = kernel[3, 301].load_array()
    _, _, earth = kernel[3, 399].load_array()
    worst = max(worst, float(np.abs(earth + moon / EMRAT).sum(axis=2).max()))
    for centre, target in ((1, 199), (2, 299)):
        _, _, zero = kernel[centre, target].load_array()
        worst = max(worst, float(np.abs(zero).sum(axis=2).max()))
    return worst


def cut(start: float, segments: dict[tuple[int, int], tuple[float, F]], index: int) -> Chunk:
    blocks: list[Block] = []
    for target, centre in SEGMENTS:
        intlen, coeff = segments[(target, centre)]
        per = round(SPAN_DAYS / intlen)
        first = index * per
        if first + per > coeff.shape[0]:
            raise ValueError(f"chunk {index} runs past the end of DE440")
        blocks.append(Block(target, centre, intlen, coeff[first : first + per]))
    return Chunk(index, start + index * SPAN_DAYS, SPAN_DAYS, EMRAT, tuple(blocks))


def encode(chunk: Chunk) -> bytes:
    parts = [
        HEADER.pack(
            MAGIC,
            VERSION,
            len(chunk.blocks),
            chunk.index,
            0,
            chunk.start_jd,
            chunk.span_days,
            chunk.emrat,
        )
    ]
    for b in chunk.blocks:
        records, three, n = b.coefficients.shape
        if three != 3:
            raise ValueError("coefficients must be [records][3][k]")
        parts.append(BODY.pack(b.target, b.centre, n, records, b.interval_days))
    parts.extend(b.coefficients.astype("<f8").tobytes() for b in chunk.blocks)
    return b"".join(parts)


def decode(data: bytes) -> Chunk:
    """The app's decoding (src/ephemeris/providers/de440.ts), for the tests."""
    if len(data) < HEADER.size:
        raise ValueError("not an ORDE file")
    magic, version, count, index, _, start, span, emrat = HEADER.unpack_from(data, 0)
    if magic != MAGIC:
        raise ValueError("not an ORDE file")
    if version != VERSION:
        raise ValueError(f"unsupported ORDE version {version}")
    descriptors = [BODY.unpack_from(data, HEADER.size + i * BODY.size) for i in range(count)]
    offset = HEADER.size + count * BODY.size
    blocks: list[Block] = []
    for target, centre, n, records, intlen in descriptors:
        size = records * 3 * n
        if offset + 8 * size > len(data):
            raise ValueError("ORDE file is shorter than its descriptors")
        coeff = np.frombuffer(data, "<f8", size, offset).reshape(records, 3, n)
        blocks.append(Block(target, centre, intlen, coeff))
        offset += 8 * size
    if offset != len(data):
        raise ValueError("ORDE file is longer than its descriptors")
    return Chunk(index, start, span, emrat, tuple(blocks))


def chebyshev(coeff: F, s: float) -> tuple[F, F]:
    """The 3 series coeff[xyz][k] and their derivatives in s, at s ∈ [−1, 1]."""
    n = coeff.shape[1]
    t = np.empty(n)
    d = np.empty(n)
    t[0], d[0] = 1.0, 0.0
    if n > 1:
        t[1], d[1] = s, 1.0
    for k in range(2, n):
        t[k] = 2.0 * s * t[k - 1] - t[k - 2]
        d[k] = 2.0 * t[k - 1] + 2.0 * s * d[k - 1] - d[k - 2]
    value: F = coeff @ t
    slope: F = coeff @ d
    return value, slope


def evaluate(chunk: Chunk, target: int, jd1: float, jd2: float) -> F:
    """State (km, km/s) of a stored segment from its centre, as the app evaluates it."""
    b = chunk.block(target)
    # jd1 − start is exact, and so is a whole number of records: the fraction is added last,
    # to a number below the record's length (as jplephem does), not to one of thousands of days.
    whole = jd1 - chunk.start_jd
    days = whole + jd2
    if not 0.0 <= days <= chunk.span_days:
        raise ValueError(f"TDB JD {jd1 + jd2} is outside chunk {chunk.index}")
    records = b.coefficients.shape[0]
    record = min(int(days // b.interval_days), records - 1)
    s = 2.0 * ((whole - record * b.interval_days) + jd2) / b.interval_days - 1.0
    value, slope = chebyshev(b.coefficients[record], s)
    out = np.empty(6)
    out[:3] = value
    out[3:] = slope * (2.0 / b.interval_days) / DAY_S
    return out


def iso(jd: float) -> str:
    y, m, d, _ = erfa.jd2cal(jd, 0.0)
    return f"{int(y):04d}-{int(m):02d}-{int(d):02d}"


def main(only: list[str] | None = None, force: bool = False) -> int:
    del only, force
    kernel = SPK.open(str(SOURCE))
    try:
        start, segments = load_segments(kernel)
        derived = check_derived(kernel)
    finally:
        kernel.close()
    if derived > 1e-9:
        raise ValueError(f"Earth from the Moon (or a zero centre) is {derived} km off")
    print(f"Earth from the Moon and the zero centres: within {derived:.1e} km")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for stale in OUT_DIR.glob("de440-*.bin"):
        stale.unlink()
    chunks: list[dict[str, Any]] = []
    for index in range(FIRST, LAST + 1):
        chunk = cut(start, segments, index)
        data = encode(chunk)
        name = f"de440-{index:02d}.bin"
        (OUT_DIR / name).write_bytes(data)
        end = chunk.start_jd + chunk.span_days
        chunks.append(
            {
                "index": index,
                "file": name,
                "startJd": chunk.start_jd,
                "endJd": end,
                "from": iso(chunk.start_jd),
                "to": iso(end),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        )
    digest = hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    manifest = {
        "format": MAGIC.decode(),
        "version": VERSION,
        "source": "JPL DE440 (de440s.bsp; Park et al. 2021, AJ 161, 105), public domain",
        "sourceBytes": SOURCE.stat().st_size,
        "sourceSha256": digest,
        "generator": "pipeline/src/orrery_pipeline/de/chunks.py",
        "generated": dt.date.today().isoformat(),
        "startJd": start,
        "spanDays": SPAN_DAYS,
        "emrat": EMRAT,
        "chunks": chunks,
    }
    write_text(OUT_DIR / "manifest.json", json.dumps(manifest, indent=2) + "\n")
    total = sum(c["bytes"] for c in chunks)
    print(
        f"wrote {len(chunks)} chunks, {chunks[0]['from']} to {chunks[-1]['to']}, "
        f"{total / 2**20:.1f} MiB, in {_rel(OUT_DIR)}"
    )
    return 0


def _rel(path: Path) -> str:
    return str(path.relative_to(PUBLIC_DATA_DIR.parent.parent))
