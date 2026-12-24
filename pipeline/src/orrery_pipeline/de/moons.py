"""JPL's satellite ephemerides for the precision tier: Jupiter's, Saturn's and Uranus's moons.

The analytical theories the app falls back to (astronomy-engine's L1.2 for the Galilean
moons, TASS 1.7, GUST86) are off by hundreds to thousands of kilometres over 1900–2100
(Hyperion by 12 000 km; tests/accuracy/moons.test.ts). JPL's numerical ephemerides, fitted
to spacecraft and ground observations, are the reference:

- ``jup365.bsp`` (Jacobson 2021): Io, Europa, Ganymede, Callisto and Jupiter's centre;
- ``sat441.bsp`` (Jacobson 2022): Mimas to Iapetus and Saturn's centre;
- ``ura111.bsp`` (Jacobson 2014): Ariel, Umbriel, Titania, Oberon, Miranda, Uranus's centre.

Each is hundreds of megabytes; only the segments and records over 1890–2101 are fetched,
by range requests, into sparse copies (``spk_slice.py``), from mirrors pinned by commit whose
Git LFS pointers give each file's size and SHA-256. Mars's moons stay on their theory
(within 25 km of mar097); no copy of nep097 or plu060 was found for Triton and Charon.

A moon's position from its planet's centre (moon − planet, both from the system
barycentre) is fitted, for each DE440 chunk (``chunks.py``: 3680 days, so the app fetches a
decade of moons with the planets'), with Chebyshev series on intervals that tile the chunk:
interpolation at the Chebyshev nodes, the coefficients kept as float32. Every interval is
checked against the ephemeris on 4N points: the fit and the rounding together stay within
``TOLERANCE_KM``. A finer tolerance costs little (the series' length is set by how fast the
moons move; 10 km would save a fifth), but the data would double as float64.

File format "ORMN", version 1, little-endian: the layout of DE440's "ORDE" chunks (header,
descriptors), with the header's last f64 the tolerance (km) and the coefficients float32.
Output: ``public/data/moons/manifest.json`` and ``moons-NN.bin`` for chunks 4 to 24, and
``tests/fixtures/moons/jpl.json``: JPL's own positions at seeded epochs in every chunk, for
the app's evaluator and for measuring the theories.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from jplephem.spk import SPK
from numpy.polynomial import chebyshev as cheb
from numpy.typing import NDArray

from ..fixtures.common import write_fixture
from ..paths import FIXTURES_DIR, PUBLIC_DATA_DIR, RAW_DIR
from ..stable import write_text
from . import chunks as de
from .spk_slice import fetch_slice

F = NDArray[np.float64]

OUT_DIR = PUBLIC_DATA_DIR / "moons"
SLICE_DIR = RAW_DIR / "spk"
HORIZONS_GALILEANS = FIXTURES_DIR / "horizons" / "jupiterMoons.json"

MAGIC = b"ORMN"
VERSION = 1
#: Largest position error of the fit and its float32 rounding, per axis (km).
TOLERANCE_KM = 1.0
J2000 = 2451545.0


@dataclass(frozen=True)
class Kernel:
    name: str
    url: str
    size: int
    #: SHA-256 of the whole file, from its Git LFS pointer.
    sha256: str
    reference: str
    barycentre: int
    planet: int
    #: (NAIF id, interval in days, coefficients per axis), each interval dividing 3680 days;
    #: the coefficients are a start, raised for a decade that needs more.
    moons: tuple[tuple[int, float, int], ...]


_MEDIA = "https://media.githubusercontent.com/media"

KERNELS: tuple[Kernel, ...] = (
    Kernel(
        "jup365",
        f"{_MEDIA}/MichyPortu08/Orbite-satelliti-medicei-github/"
        "6d8c20f33d8c8abe2496128603bac173f91e1d96/Orbite%20medicee/Kernel%20NASA/jup365.bsp",
        1_136_581_632,
        "dbf016c01ba4d022154838000cf3f06962cf958ddc503a366f7fe8f81495c5cb",
        "JPL jup365 (R. A. Jacobson 2021)",
        5,
        599,
        ((501, 10.0, 60), (502, 11.5, 50), (503, 23.0, 54), (504, 32.0, 67)),
    ),
    Kernel(
        "sat441",
        f"{_MEDIA}/nrubbrecht/EnceladusRainbows/"
        "7b472101a877e15fc47a0ab50bb81c98b3ad4603/data/kernels/spk/sat441.bsp",
        661_592_064,
        "d7e444a9ba7a52b8f448ff0747030789524d2f0c1212e4e2bd7f5fc3c96444d5",
        "JPL sat441 (R. A. Jacobson 2022)",
        6,
        699,
        (
            (601, 4.0, 50),
            (602, 7.1875, 52),
            (603, 11.5, 50),
            (604, 14.375, 50),
            (605, 23.0, 52),
            (606, 40.0, 50),
            (607, 40.0, 52),
            (608, 40.0, 50),
        ),
    ),
    Kernel(
        "ura111",
        f"{_MEDIA}/BrenoRaiher/PHAROS/"
        "6283a028e357e508a67bdb2d6cb15e6509326e3d/Content/SPICEKernels/ura111.bsp",
        160_854_016,
        "df9479a905e6d426732cd6d4b5b9c61c3fadf02831502761f6b2d8d0bb0e62ad",
        "JPL ura111 (R. A. Jacobson 2014)",
        7,
        799,
        ((701, 16.0, 54), (702, 20.0, 52), (703, 40.0, 59), (704, 40.0, 56), (705, 10.0, 59)),
    ),
)

#: Sampled for the fixture only, to measure the theory that stays (Phobos and Deimos): the
#: 470 MB file is fetched only around the sample epochs.
SAMPLED_ONLY = Kernel(
    "mar097",
    f"{_MEDIA}/ButteredFire/Astrocelerate/afaca86acd4fc0b311d46cae5e926ecf49deac0c/kernels/mar097.bsp",
    469_902_336,
    "18af4611f536b1bccc07be6bce304b47cf8a829536023972e90097b5cefd902c",
    "JPL mar097 (R. A. Jacobson)",
    4,
    499,
    ((401, 0.0, 0), (402, 0.0, 0)),
)

#: Samples per moon per chunk in the fixture, at seeded epochs, besides the chunk's edges.
SAMPLES = 6


class Ephemeris:
    """Positions of a sparse kernel's bodies from the system barycentre, segment by time."""

    def __init__(self, path: Path, centre: int) -> None:
        self.kernel = SPK.open(str(path))
        self.centre = centre

    def close(self) -> None:
        self.kernel.close()

    def position(self, target: int, jd1: float, jd2: F) -> F:
        """Position (km) of `target` at TDB jd1 + jd2[i], as [3][n]."""
        out = np.full((3, jd2.size), np.nan)
        seconds = (jd1 - J2000 + jd2) * 86400.0
        for seg in self.kernel.segments:
            if seg.center != self.centre or seg.target != target:
                continue
            # A later segment takes over at a shared edge, as SPICE does.
            inside = (seconds >= seg.start_second) & (seconds <= seg.end_second)
            if inside.any():
                p = seg.compute(jd1, jd2[inside])
                out[:, inside] = np.asarray(p)[:3].reshape(3, -1)
        if np.isnan(out).any():
            raise ValueError(f"NAIF {target}: no segment covers some instants")
        return out

    def covers(self, target: int, start_jd: float, end_jd: float) -> bool:
        """Whether the segments of `target` cover [start, end] without a gap."""
        segs = sorted(
            (seg.start_second, seg.end_second)
            for seg in self.kernel.segments
            if seg.center == self.centre and seg.target == target
        )
        t = (start_jd - J2000) * 86400.0
        end = (end_jd - J2000) * 86400.0
        for a, b in segs:
            if a <= t:
                t = max(t, b)
        return t >= end

    def relative(self, target: int, planet: int, jd1: float, jd2: F) -> F:
        return self.position(target, jd1, jd2) - self.position(planet, jd1, jd2)


def nodes(n: int) -> F:
    """The n Chebyshev nodes of the first kind on [−1, 1], ascending."""
    x: F = np.cos(np.pi * (np.arange(n)[::-1] + 0.5) / n)
    return x


def fit(
    eph: Ephemeris, moon: int, planet: int, start_jd: float, interval: float, n: int
) -> tuple[NDArray[np.float32], float]:
    """Float32 coefficients [interval][xyz][k] over one chunk, and the largest error (km)."""
    count = round(de.SPAN_DAYS / interval)
    if count * interval != de.SPAN_DAYS:
        raise ValueError(f"NAIF {moon}: {interval}-day intervals do not tile a chunk")
    x = nodes(n)
    offsets = np.arange(count) * interval
    jd2 = (offsets[:, None] + (x[None, :] + 1.0) * 0.5 * interval).ravel()
    p = eph.relative(moon, planet, start_jd, jd2).reshape(3, count, n)
    v = cheb.chebvander(x, n - 1)
    coeff = np.linalg.solve(v, p.transpose(2, 0, 1).reshape(n, -1)).reshape(n, 3, count)
    kept = np.ascontiguousarray(coeff.transpose(2, 1, 0)).astype("<f4")
    # Checked between the nodes, where interpolation errs most, and at both ends.
    xt = np.linspace(-1.0, 1.0, 4 * n + 1)
    jt = (offsets[:, None] + (xt[None, :] + 1.0) * 0.5 * interval).ravel()
    truth = eph.relative(moon, planet, start_jd, jt).reshape(3, count, xt.size)
    got = np.einsum("tk,iak->ait", cheb.chebvander(xt, n - 1), kept.astype(np.float64))
    return kept, float(np.abs(got - truth).max())


def encode(
    index: int, start_jd: float, blocks: list[tuple[int, int, float, NDArray[np.float32]]]
) -> bytes:
    parts = [
        de.HEADER.pack(MAGIC, VERSION, len(blocks), index, 0, start_jd, de.SPAN_DAYS, TOLERANCE_KM)
    ]
    for target, centre, interval, c in blocks:
        records, three, n = c.shape
        assert three == 3
        parts.append(de.BODY.pack(target, centre, n, records, interval))
    parts.extend(c.astype("<f4").tobytes() for *_, c in blocks)
    return b"".join(parts)


def decode(
    data: bytes,
) -> tuple[int, float, float, list[tuple[int, int, float, NDArray[np.float32]]]]:
    """The app's decoding (src/ephemeris/providers/chunks.ts), for the tests."""
    magic, version, count, index, _, start, span, tol = de.HEADER.unpack_from(data, 0)
    if magic != MAGIC or version != VERSION or span != de.SPAN_DAYS:
        raise ValueError("not an ORMN v1 chunk")
    offset = de.HEADER.size + count * de.BODY.size
    blocks = []
    for i in range(count):
        target, centre, n, records, interval = de.BODY.unpack_from(
            data, de.HEADER.size + i * de.BODY.size
        )
        size = records * 3 * n
        c = np.frombuffer(data, "<f4", size, offset).reshape(records, 3, n)
        blocks.append((target, centre, interval, c))
        offset += 4 * size
    if offset != len(data):
        raise ValueError("ORMN chunk is longer than its descriptors")
    return index, start, tol, blocks


def evaluate(c: NDArray[np.float32], interval: float, start_jd: float, jd1: float, jd2: float) -> F:
    """Position (km) from a block, as the app evaluates it."""
    whole = jd1 - start_jd
    record = min(max(int((whole + jd2) // interval), 0), c.shape[0] - 1)
    s = 2.0 * ((whole - record * interval) + jd2) / interval - 1.0
    value, _ = de.chebyshev(c[record].astype(np.float64), s)
    return value


def slices(start_jd: float, end_jd: float) -> dict[str, Path]:
    """Sparse copies of the kernels over [start, end], fetched if missing."""
    paths: dict[str, Path] = {}
    margin = 2.0  # days
    window = [((start_jd - margin - J2000) * 86400.0, (end_jd + margin - J2000) * 86400.0)]
    for k in KERNELS:
        dest = SLICE_DIR / f"{k.name}.bsp"
        record = dest.with_name(dest.name + ".slices.json")
        bodies = {m for m, _, _ in k.moons} | {k.planet}
        ok = False
        if dest.exists() and record.exists():
            meta = json.loads(record.read_text())
            ok = (
                meta.get("url") == k.url
                and meta.get("bodies") == sorted(bodies)
                and [list(w) for w in window] == meta.get("windows")
            )
        if not ok:
            print(f"fetching the parts of {k.name}.bsp needed ({k.url})")
            fetch_slice(k.url, dest, bodies, window, size=k.size)
        paths[k.name] = dest
    return paths


def sample_mars(origin: float) -> dict[str, list[list[float]]]:
    """Phobos and Deimos from Mars's centre at seeded epochs in every chunk (fixture only)."""
    k = SAMPLED_ONLY
    rng = random.Random(4097)
    epochs: list[tuple[float, float]] = []
    for index in range(de.FIRST, de.LAST + 1):
        start = origin + index * de.SPAN_DAYS
        for _ in range(SAMPLES):
            o = rng.random() * de.SPAN_DAYS
            epochs.append((start + float(np.floor(o)), o - float(np.floor(o))))
    # mar097 runs 1900–2100.
    epochs = [(a, b) for a, b in epochs if 2415020.5 < a + b < 2488069.5]
    windows = [
        ((a + b - J2000) * 86400.0 - 3600.0, (a + b - J2000) * 86400.0 + 3600.0) for a, b in epochs
    ]
    dest = SLICE_DIR / f"{k.name}.bsp"
    record = dest.with_name(dest.name + ".slices.json")
    bodies = {m for m, _, _ in k.moons} | {k.planet}
    meta = json.loads(record.read_text()) if record.exists() else {}
    fresh = meta.get("url") == k.url and meta.get("windows") == [list(w) for w in windows]
    if not (dest.exists() and fresh):
        print(f"fetching the records of {k.name}.bsp around {len(epochs)} epochs")
        fetch_slice(k.url, dest, bodies, windows, size=k.size)
    eph = Ephemeris(dest, k.barycentre)
    try:
        out: dict[str, list[list[float]]] = {}
        for moon, _, _ in k.moons:
            for jd1, jd2 in epochs:
                p = eph.relative(moon, k.planet, jd1, np.array([jd2]))[:, 0]
                out.setdefault(str(moon), []).append([jd1, jd2, *(round(float(v), 6) for v in p)])
        return out
    finally:
        eph.close()


def check_galileans(eph: Ephemeris) -> float:
    """Largest difference (km) from Horizons' jup365 states (the fixture's rounding: 1e-4 km)."""
    data = json.loads(HORIZONS_GALILEANS.read_text())
    worst = 0.0
    for s in data["sets"]:
        target = int(s["target"].split("(")[1].rstrip(")"))
        for (jd1, jd2), pos, _vel in s["rows"]:
            got = eph.relative(target, 599, jd1, np.array([jd2]))[:, 0]
            worst = max(worst, float(np.abs(got - np.array(pos)).max()))
    return worst


def main(only: list[str] | None = None, force: bool = False) -> int:
    del only, force
    m = json.loads((de.OUT_DIR / "manifest.json").read_text())
    origin = float(m["startJd"])
    first_jd = origin + de.FIRST * de.SPAN_DAYS
    last_jd = origin + (de.LAST + 1) * de.SPAN_DAYS
    paths = slices(first_jd, last_jd)
    ephs = {k.name: Ephemeris(paths[k.name], k.barycentre) for k in KERNELS}
    try:
        horizons = check_galileans(ephs["jup365"])
        if horizons > 1e-3:
            raise ValueError(f"jup365 copy differs from Horizons by {horizons} km")
        print(f"jup365 copy matches Horizons within {horizons:.1e} km")
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        for stale in OUT_DIR.glob("moons-*.bin"):
            stale.unlink()
        rng = random.Random(20261224)
        files: list[dict[str, Any]] = []
        worst: dict[int, float] = {}
        samples: dict[str, list[list[float]]] = {}
        missing: dict[str, list[int]] = {}
        for index in range(de.FIRST, de.LAST + 1):
            start = origin + index * de.SPAN_DAYS
            blocks = []
            for k in KERNELS:
                eph = ephs[k.name]
                for moon, interval, n in k.moons:
                    if not (
                        eph.covers(moon, start, start + de.SPAN_DAYS)
                        and eph.covers(k.planet, start, start + de.SPAN_DAYS)
                    ):
                        # ura111 runs 1900–2100: its moons are left out of the first and
                        # last chunks, where the theory stands in.
                        missing.setdefault(str(moon), []).append(index)
                        continue
                    # The table's length is enough for most decades; one that needs more gets
                    # it (each block carries its own).
                    c, err = fit(eph, moon, k.planet, start, interval, n)
                    while err > TOLERANCE_KM:
                        if c.shape[2] >= n + 12:
                            raise ValueError(f"NAIF {moon}, chunk {index}: fit off by {err:.3f} km")
                        c, err = fit(eph, moon, k.planet, start, interval, c.shape[2] + 2)
                    worst[moon] = max(worst.get(moon, 0.0), err)
                    blocks.append((moon, k.planet, interval, c))
                    # Seeded epochs, and both edges of the chunk.
                    offsets = [0.0, de.SPAN_DAYS] + [
                        rng.random() * de.SPAN_DAYS for _ in range(SAMPLES)
                    ]
                    whole = np.floor(np.array(offsets))
                    for w, o in zip(whole, offsets, strict=True):
                        jd1, jd2 = start + float(w), o - float(w)
                        p = eph.relative(moon, k.planet, jd1, np.array([jd2]))[:, 0]
                        samples.setdefault(str(moon), []).append(
                            [jd1, jd2, *(round(float(v), 6) for v in p)]
                        )
            data = encode(index, start, blocks)
            name = f"moons-{index:02d}.bin"
            (OUT_DIR / name).write_bytes(data)
            files.append(
                {
                    "index": index,
                    "file": name,
                    "startJd": start,
                    "endJd": start + de.SPAN_DAYS,
                    "from": de.iso(start),
                    "to": de.iso(start + de.SPAN_DAYS),
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
            print(f"chunk {index} ({de.iso(start)}): {len(data) / 2**20:.2f} MiB", flush=True)
    finally:
        for e in ephs.values():
            e.close()
    samples.update(sample_mars(origin))
    sources = [
        {
            "name": k.name,
            "reference": k.reference,
            "url": k.url,
            "bytes": k.size,
            "sha256": k.sha256,
        }
        for k in KERNELS
    ]
    manifest = {
        "format": MAGIC.decode(),
        "version": VERSION,
        "sources": sources,
        "note": "Moon minus planet centre, ICRF km, TDB; Chebyshev fits, float32",
        "toleranceKm": TOLERANCE_KM,
        "fitMaxErrorKm": {str(k): round(v, 4) for k, v in sorted(worst.items())},
        "notInChunks": missing,
        "generator": "pipeline/src/orrery_pipeline/de/moons.py",
        "generated": dt.date.today().isoformat(),
        "startJd": origin,
        "spanDays": de.SPAN_DAYS,
        "chunks": files,
    }
    write_text(OUT_DIR / "manifest.json", json.dumps(manifest, indent=2) + "\n")
    write_fixture(
        "moons/jpl.json",
        {
            "generator": "pipeline/src/orrery_pipeline/de/moons.py",
            "source": "; ".join(k.reference for k in (*KERNELS, SAMPLED_ONLY)),
            "note": "Moon minus planet centre at TDB jd1 + jd2: [jd1, jd2, x, y, z] (km, ICRF)",
            "samples": samples,
        },
    )
    total = sum(f["bytes"] for f in files)
    print(
        f"wrote {len(files)} chunks, {total / 2**20:.1f} MiB; fit within {max(worst.values()):.3f} km"
    )
    return 0
