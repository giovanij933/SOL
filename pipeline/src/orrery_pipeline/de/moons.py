"""JPL's satellite ephemerides for the precision tier: the moons of Mars to Pluto.

The analytical theories the app falls back to (astronomy-engine's L1.2 for the Galilean
moons, TASS 1.7, GUST86, the Mars satellites' theory, Triton's and Charon's rotation models)
are off by tens to thousands of kilometres over 1900–2100 (Hyperion by 12 000 km;
tests/accuracy/moons.test.ts). JPL's numerical ephemerides, fitted to spacecraft and ground
observations, are the reference:

- ``mar099.bsp`` (2025): Phobos, Deimos and Mars's centre;
- ``jup365.bsp`` (Jacobson 2021): Io, Europa, Ganymede, Callisto and Jupiter's centre;
- ``sat441.bsp`` (Jacobson 2022): Mimas to Iapetus and Saturn's centre;
- ``ura111.bsp`` (Jacobson 2014): Ariel, Umbriel, Titania, Oberon, Miranda, Uranus's centre;
- ``nep098_part-1.bsp`` (2026): Triton and Neptune's centre;
- ``plu060.bsp`` (2024): Charon and Pluto's centre.

Each is hundreds of megabytes; only the segments and records over 1890–2101 are fetched,
by range requests, into sparse copies (``spk_slice.py``): Jupiter's to Uranus's from mirrors
pinned by commit, whose Git LFS pointers give each file's size and SHA-256 (checked against
Horizons for jup365); Mars's, Neptune's and Pluto's from NAIF itself, which publishes each
file's MD5. A sparse copy cannot be hashed whole, so the moons of the NAIF files are checked
against JPL Horizons, which uses the same files, at a dozen epochs.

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
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import requests
from jplephem.spk import SPK
from numpy.polynomial import chebyshev as cheb
from numpy.typing import NDArray

from ..fixtures.common import write_fixture
from ..paths import FIXTURES_DIR, PUBLIC_DATA_DIR, RAW_DIR
from ..stable import write_text
from . import chunks as de
from .spk_slice import fetch_slice

F = NDArray[np.float64]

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
    #: The whole file's checksum as its publisher gives it: "sha256:…" from a mirror's Git
    #: LFS pointer, "md5:…" from NAIF's aa_checksums.txt.
    checksum: str
    reference: str
    barycentre: int
    planet: int
    #: (NAIF id, interval in days, coefficients per axis), each interval dividing 3680 days;
    #: the coefficients are a start, raised for a decade that needs more.
    moons: tuple[tuple[int, float, int], ...]


_MEDIA = "https://media.githubusercontent.com/media"
_NAIF = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites"

#: Phobos's 7.7-hour orbit, eccentric enough that its third harmonic is near the tolerance,
#: needs 30 coefficients a day: 1.2 MB a decade, against 0.25 MB for Triton, Charon and the
#: rest together. Its theory is within 20 km, which shows only near Mars, so Mars's moons
#: are a set of their own, fetched only while the view is in Mars's system.
MARS = Kernel(
    "mar099",
    f"{_NAIF}/mar099.bsp",
    1_227_574_272,
    "md5:46f5740f86ec78b978ab96a82f0e42b7",
    "JPL mar099 (JPL Solar System Dynamics, 2025)",
    4,
    499,
    ((401, 1.25, 36), (402, 10.0, 53)),
)

OUTER: tuple[Kernel, ...] = (
    Kernel(
        "jup365",
        f"{_MEDIA}/MichyPortu08/Orbite-satelliti-medicei-github/"
        "6d8c20f33d8c8abe2496128603bac173f91e1d96/Orbite%20medicee/Kernel%20NASA/jup365.bsp",
        1_136_581_632,
        "sha256:dbf016c01ba4d022154838000cf3f06962cf958ddc503a366f7fe8f81495c5cb",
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
        "sha256:d7e444a9ba7a52b8f448ff0747030789524d2f0c1212e4e2bd7f5fc3c96444d5",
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
        "sha256:df9479a905e6d426732cd6d4b5b9c61c3fadf02831502761f6b2d8d0bb0e62ad",
        "JPL ura111 (R. A. Jacobson 2014)",
        7,
        799,
        ((701, 16.0, 54), (702, 20.0, 52), (703, 40.0, 59), (704, 40.0, 56), (705, 10.0, 59)),
    ),
    # Horizons' Triton since 2026 (nep097 before: up to 730 km from it over 1890–2101). The
    # three parts split the moons, not the time: part 1 holds Triton and Neptune's centre.
    Kernel(
        "nep098",
        f"{_NAIF}/nep098_part-1.bsp",
        821_838_848,
        "md5:e83c4bf7d362822d35fd6159f4f3a319",
        "JPL nep098 (JPL Solar System Dynamics, 2026)",
        8,
        899,
        ((801, 40.0, 51),),
    ),
    Kernel(
        "plu060",
        f"{_NAIF}/plu060.bsp",
        135_207_936,
        "md5:9e8d40339d583273feb94bbf8c95cae4",
        "JPL plu060 (JPL Solar System Dynamics, 2024)",
        9,
        999,
        ((901, 40.0, 41),),
    ),
)

KERNELS: tuple[Kernel, ...] = (MARS, *OUTER)
#: The chunk sets: folder under public/data/ (also the files' prefix) and their kernels.
SETS: tuple[tuple[str, tuple[Kernel, ...]], ...] = (("moons", OUTER), ("mars-moons", (MARS,)))
#: Planets whose centre the fixture also gives from their system barycentre (the reflex the
#: app derives from the moons and their masses): Neptune's 74 km and Pluto's 2,100 km.
REFLEX = (899, 999)

#: Horizons' API, for checking the moons of the files fetched from NAIF.
HORIZONS_API = "https://ssd.jpl.nasa.gov/api/horizons.api"
#: Epochs per moon in that check, seeded, over the chunks' span.
HORIZONS_EPOCHS = 12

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


def check_horizons(eph: Ephemeris, k: Kernel, first_jd: float, last_jd: float) -> float:
    """Largest difference (km) between a NAIF file's moons and Horizons, which uses it."""
    rng = random.Random(f"{k.name}-horizons")
    epochs = sorted(first_jd + rng.random() * (last_jd - first_jd) for _ in range(HORIZONS_EPOCHS))
    worst = 0.0
    for moon, _, _ in k.moons:
        params = {
            "format": "json",
            "COMMAND": f"'{moon}'",
            "OBJ_DATA": "NO",
            "MAKE_EPHEM": "YES",
            "EPHEM_TYPE": "VECTORS",
            "CENTER": f"'500@{k.planet}'",
            "REF_PLANE": "FRAME",
            "REF_SYSTEM": "ICRF",
            "VEC_TABLE": "1",
            "VEC_CORR": "NONE",
            "OUT_UNITS": "KM-S",
            "CSV_FORMAT": "YES",
            "VEC_LABELS": "NO",
            "TIME_TYPE": "TDB",
            "TLIST_TYPE": "JD",
            "TLIST": " ".join(f"'{e:.9f}'" for e in epochs),
        }
        r = requests.get(HORIZONS_API, params=params, timeout=300)
        r.raise_for_status()
        text = str(r.json().get("result", ""))
        source = re.search(r"Target body name:.*?\{source:\s*([^}]+)\}", text)
        i, j = text.find("$$SOE"), text.find("$$EOE")
        if i < 0 or j < 0 or source is None:
            raise RuntimeError(f"Horizons gave no table for NAIF {moon}: {text[:400]}")
        if not source[1].startswith(k.name):
            raise ValueError(f"Horizons places NAIF {moon} from {source[1]}, not {k.name}")
        rows = [row.split(",") for row in text[i + 5 : j].strip().splitlines() if row.strip()]
        if len(rows) != len(epochs):
            raise RuntimeError(f"Horizons answered {len(rows)} of {len(epochs)} epochs")
        for row in rows:
            jd = float(row[0])
            got = eph.relative(
                moon,
                k.planet,
                np.floor(jd - 0.5) + 0.5,
                np.array([jd - (np.floor(jd - 0.5) + 0.5)]),
            )[:, 0]
            want = np.array([float(row[2]), float(row[3]), float(row[4])])
            worst = max(worst, float(np.abs(got - want).max()))
    return worst


def write_set(
    name: str,
    kernels: tuple[Kernel, ...],
    ephs: dict[str, Ephemeris],
    origin: float,
    samples: dict[str, list[list[float]]],
    reflex: dict[str, list[list[float]]],
) -> tuple[int, int, float]:
    """One chunk set and its manifest; the samples go into `samples` and `reflex`."""
    out_dir = PUBLIC_DATA_DIR / name
    out_dir.mkdir(parents=True, exist_ok=True)
    for stale in out_dir.glob(f"{name}-*.bin"):
        stale.unlink()
    # Each moon its own seeded epochs, so adding a moon leaves the others' samples alone.
    rngs = {moon: random.Random(f"{moon}") for k in kernels for moon, _, _ in k.moons}
    files: list[dict[str, Any]] = []
    worst: dict[int, float] = {}
    missing: dict[str, list[int]] = {}
    for index in range(de.FIRST, de.LAST + 1):
        start = origin + index * de.SPAN_DAYS
        blocks = []
        for k in kernels:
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
                rng = rngs[moon]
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
                    if k.planet in REFLEX:
                        q = eph.position(k.planet, jd1, np.array([jd2]))[:, 0]
                        reflex.setdefault(str(k.planet), []).append(
                            [jd1, jd2, *(round(float(v), 6) for v in q)]
                        )
        data = encode(index, start, blocks)
        file = f"{name}-{index:02d}.bin"
        (out_dir / file).write_bytes(data)
        files.append(
            {
                "index": index,
                "file": file,
                "startJd": start,
                "endJd": start + de.SPAN_DAYS,
                "from": de.iso(start),
                "to": de.iso(start + de.SPAN_DAYS),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        )
        print(f"{file} ({de.iso(start)}): {len(data) / 2**20:.2f} MiB", flush=True)
    sources = [
        {
            "name": k.name,
            "reference": k.reference,
            "url": k.url,
            "bytes": k.size,
            "checksum": k.checksum,
        }
        for k in kernels
    ]
    manifest = {
        "format": MAGIC.decode(),
        "version": VERSION,
        "sources": sources,
        "note": "Moon minus planet centre, ICRF km, TDB; Chebyshev fits, float32",
        "toleranceKm": TOLERANCE_KM,
        "fitMaxErrorKm": {str(m): round(v, 4) for m, v in sorted(worst.items())},
        "notInChunks": missing,
        "generator": "pipeline/src/orrery_pipeline/de/moons.py",
        "generated": dt.date.today().isoformat(),
        "startJd": origin,
        "spanDays": de.SPAN_DAYS,
        "chunks": files,
    }
    write_text(out_dir / "manifest.json", json.dumps(manifest, indent=2) + "\n")
    return len(files), sum(f["bytes"] for f in files), max(worst.values())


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
        for k in KERNELS:
            if k.url.startswith(_NAIF):
                diff = check_horizons(ephs[k.name], k, first_jd, last_jd)
                if diff > 1e-3:
                    raise ValueError(f"{k.name} copy differs from Horizons by {diff} km")
                print(f"{k.name} copy matches Horizons within {diff:.1e} km")
        samples: dict[str, list[list[float]]] = {}
        reflex: dict[str, list[list[float]]] = {}
        totals = []
        for name, kernels in SETS:
            totals.append(write_set(name, kernels, ephs, origin, samples, reflex))
    finally:
        for e in ephs.values():
            e.close()
    write_fixture(
        "moons/jpl.json",
        {
            "generator": "pipeline/src/orrery_pipeline/de/moons.py",
            "source": "; ".join(k.reference for k in KERNELS),
            "note": (
                "samples: moon minus planet centre; reflex: planet centre minus system "
                "barycentre; at TDB jd1 + jd2: [jd1, jd2, x, y, z] (km, ICRF)"
            ),
            "samples": samples,
            "reflex": reflex,
        },
    )
    for name, (count, total, worst) in zip((s for s, _ in SETS), totals, strict=True):
        print(f"{name}: {count} chunks, {total / 2**20:.1f} MiB; fit within {worst:.3f} km")
    return 0
