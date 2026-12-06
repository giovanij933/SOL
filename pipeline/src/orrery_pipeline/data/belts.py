"""Minor-planet belts for rendering: Lowell Observatory's astorb → compact little-endian binaries.

The brightest well-determined orbits of the asteroid belt, the Hildas, the Jupiter Trojans, the
Centaurs and the trans-Neptunian objects, in two tiers sorted by absolute magnitude H:

* ``public/data/belts-0.bin``: the 30 000 brightest (loaded when the belts are first shown)
* ``public/data/belts-1.bin``: the next 120 000 (loaded after)

Source: astorb.dat, the 2013-07-27 snapshot pinned in the manifest (Lowell's live file is not
reachable from the build sandbox). Every record osculates at the same epoch, 2013-07-27.0 TT;
elements are heliocentric, referred to the ecliptic and equinox of J2000.

Selection, in this order:

* a well-determined orbit: observed over at least 30 days, and none of astorb's
  orbit-computation flags (integer code 2) for an uncertain linkage (1), an assumed
  eccentricity (2), an assumed eccentricity and semi-major axis (4) or an unknown H (64);
* bound and not near-parabolic: 0 ≤ e < 0.995 (the app's Kepler solver is verified to there),
  a > 0;
* not a body the catalogue draws itself (its number from a "(N) Name" designation), so no dot
  doubles a catalogue body at a slightly different place;
* sorted by H, brightest first (stable: ties keep astorb's order); a tier is a slice of it.

Format (version 1, little-endian, documented in ARCHITECTURE.md). Struct of arrays laid out
as the app's vertex attributes, so it uploads views of the file without copying:

    offset 0   magic  b"ORBL"
           4   u16    version = 1
           6   u16    reserved = 0
           8   u32    count N
          12   u32    reserved = 0
          16   f64    epoch of osculation, Julian date (TT)
          24   f32[N]   semi-major axis a, au
               u16[4N]  per orbit: round(e·65535), round(i/180°·65535),
                        round(Ω/360°·65536) mod 65536, round(ω/360°·65536) mod 65536
               u16[2N]  per orbit: round(M/360°·65536) mod 65536 (mean anomaly at the epoch),
                        then round((H + 2)·8) << 8 | class (H clamped to −2…29.875)

The angle steps are 2π/65536 (20″); e's is 1.5·10⁻⁵; a keeps float32 because the mean motion
comes from it: over a century a relative error δ in a moves a body 1.5·δ·(orbits made)·360°
along its orbit, so a 16-bit a would cost degrees.

Classes (JPL's small-body orbit classes, merged for display; q = a(1 − e)):

    0 main belt          q ≥ 1.3 au, a < 4.6 au, not a Hilda (Hungarias, Mars-crossers too)
    1 near-Earth         q < 1.3 au
    2 Hilda              3.7 ≤ a ≤ 4.2 au, e < 0.3, i < 20° (Jupiter's 3:2 resonance)
    3 Jupiter Trojan     4.6 ≤ a < 5.5 au, e < 0.3
    4 Centaur            5.5 ≤ a < 30.1 au
    5 trans-Neptunian    a ≥ 30.1 au
    6 other              4.6 ≤ a < 5.5 au with e ≥ 0.3
"""

from __future__ import annotations

import gzip
import json
import math
import re
import struct
from collections import Counter
from collections.abc import Callable, Container, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..paths import PUBLIC_DATA_DIR, RAW_DIR, SRC_DIR

ASTORB = RAW_DIR / "astorb.dat.gz"
CATALOGUE_DIR = SRC_DIR / "catalog" / "data"

MAGIC = b"ORBL"
VERSION = 1
HEADER = struct.Struct("<4sHHIId")
RECORD_BYTES = 4 + 8 + 4
TIERS: tuple[int, ...] = (30_000, 120_000)

MIN_ARC_DAYS = 30
BAD_ORBIT_FLAGS = 1 | 2 | 4 | 64
MAX_E = 0.995

CLASS_NAMES: tuple[str, ...] = (
    "main-belt",
    "near-earth",
    "hilda",
    "trojan",
    "centaur",
    "trans-neptunian",
    "other",
)
MAIN_BELT, NEAR_EARTH, HILDA, TROJAN, CENTAUR, TRANS_NEPTUNIAN, OTHER = range(7)


@dataclass(frozen=True, slots=True)
class Orbit:
    """One astorb record: the fields the belts use. Angles in degrees, as astorb gives them."""

    number: int | None
    name: str
    h: float
    code2: int
    arc_days: int
    epoch: str
    m_deg: float
    peri_deg: float
    node_deg: float
    i_deg: float
    e: float
    a_au: float


@dataclass(frozen=True, slots=True)
class Decoded:
    """An orbit as the app reads it back. Angles in radians."""

    a_au: float
    e: float
    i: float
    node: float
    peri: float
    m: float
    h: float
    cls: int


def parse_record(line: str) -> Orbit:
    """One astorb.dat record, by the columns of the FORTRAN format in astorb.txt."""
    if len(line.rstrip("\r\n")) < 181:
        raise ValueError("short astorb record")
    number = line[0:6].strip()
    h = line[42:47].strip()
    return Orbit(
        number=int(number) if number else None,
        name=line[7:25].strip(),
        h=float(h) if h else math.nan,
        code2=int(line[74:78]),
        arc_days=int(line[95:100]),
        epoch=line[106:114],
        m_deg=float(line[115:125]),
        peri_deg=float(line[126:136]),
        node_deg=float(line[137:147]),
        i_deg=float(line[148:157]),
        e=float(line[158:168]),
        a_au=float(line[169:181]),
    )


def read_astorb(path: Path = ASTORB) -> list[Orbit]:
    with gzip.open(path, "rt", encoding="latin-1") as fh:
        return [parse_record(line) for line in fh if line.strip()]


def epoch_jd(yyyymmdd: str) -> float:
    """Julian date at 0 h of a Gregorian calendar date (Fliegel & Van Flandern 1968)."""
    y, m, d = int(yyyymmdd[:4]), int(yyyymmdd[4:6]), int(yyyymmdd[6:8])
    a = (14 - m) // 12
    yy = y + 4800 - a
    mm = m + 12 * a - 3
    jdn = d + (153 * mm + 2) // 5 + 365 * yy + yy // 4 - yy // 100 + yy // 400 - 32045
    return jdn - 0.5


def common_epoch(orbits: Iterable[Orbit]) -> float:
    """The one epoch of osculation (JD, TT) every orbit shares; the format holds only one."""
    epochs = {o.epoch for o in orbits}
    if len(epochs) != 1:
        raise ValueError(f"expected one epoch of osculation, found {sorted(epochs)[:5]}")
    return epoch_jd(epochs.pop())


def classify(a_au: float, e: float, i_deg: float) -> int:
    if a_au * (1 - e) < 1.3:
        return NEAR_EARTH
    if 3.7 <= a_au <= 4.2 and e < 0.3 and i_deg < 20:
        return HILDA
    if a_au < 4.6:
        return MAIN_BELT
    if a_au < 5.5:
        return TROJAN if e < 0.3 else OTHER
    if a_au < 30.1:
        return CENTAUR
    return TRANS_NEPTUNIAN


def well_determined(o: Orbit) -> bool:
    return o.arc_days >= MIN_ARC_DAYS and not (o.code2 & BAD_ORBIT_FLAGS) and math.isfinite(o.h)


def select(orbits: Iterable[Orbit], exclude: Container[int]) -> list[Orbit]:
    """The orbits the belts draw, brightest first (see the module docstring)."""
    chosen = [
        o
        for o in orbits
        if well_determined(o)
        and 0 <= o.e < MAX_E
        and o.a_au > 0
        and (o.number is None or o.number not in exclude)
    ]
    chosen.sort(key=lambda o: o.h)
    return chosen


def catalogue_numbers(directory: Path = CATALOGUE_DIR) -> dict[int, str]:
    """Minor-planet number → catalogue id, from designations such as "(1) Ceres"."""
    out: dict[int, str] = {}
    for path in sorted(directory.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            continue
        for body in data.get("bodies", []):
            m = re.match(r"\((\d+)\)", str(body.get("designation", "")))
            if m:
                out[int(m.group(1))] = str(body["id"])
    return out


def _turns16(deg: np.ndarray) -> np.ndarray:
    """Angles (degrees) → u16 steps of 360°/65536, wrapped."""
    steps: np.ndarray = np.round(np.mod(deg, 360.0) / 360.0 * 65536).astype(np.int64) % 65536
    return steps.astype("<u2")


def encode(orbits: Sequence[Orbit], epoch: float) -> bytes:
    n = len(orbits)

    def col(f: Callable[[Orbit], float]) -> np.ndarray:
        return np.array([f(o) for o in orbits], dtype=np.float64)

    a = col(lambda o: o.a_au)
    e = col(lambda o: o.e)
    i = col(lambda o: o.i_deg)
    h = col(lambda o: o.h)
    if np.any((e < 0) | (e >= MAX_E)) or np.any(a <= 0):
        raise ValueError(f"elliptic orbits with e < {MAX_E} and a > 0 only")
    cls = np.array([classify(o.a_au, o.e, o.i_deg) for o in orbits], dtype=np.int64)
    el = np.empty((n, 4), dtype="<u2")
    el[:, 0] = np.round(e * 65535)
    el[:, 1] = np.round(np.clip(i, 0.0, 180.0) / 180.0 * 65535)
    el[:, 2] = _turns16(col(lambda o: o.node_deg))
    el[:, 3] = _turns16(col(lambda o: o.peri_deg))
    mh = np.empty((n, 2), dtype="<u2")
    mh[:, 0] = _turns16(col(lambda o: o.m_deg))
    hq = np.clip(np.round((h + 2.0) * 8.0), 0, 255).astype(np.int64)
    mh[:, 1] = (hq << 8) | cls
    return (
        HEADER.pack(MAGIC, VERSION, 0, n, 0, epoch)
        + a.astype("<f4").tobytes()
        + el.tobytes()
        + mh.tobytes()
    )


def decode(data: bytes) -> tuple[float, list[Decoded]]:
    """(epoch JD TT, orbits): the app's decoding, used by the tests to prove the round trip."""
    if len(data) < HEADER.size:
        raise ValueError("not an ORBL file")
    magic, version, _, n, _, epoch = HEADER.unpack_from(data, 0)
    if magic != MAGIC:
        raise ValueError("not an ORBL file")
    if version != VERSION:
        raise ValueError(f"unsupported version {version}")
    if len(data) != HEADER.size + RECORD_BYTES * n:
        raise ValueError("ORBL size does not match its count")
    off = HEADER.size
    a = np.frombuffer(data, "<f4", n, off)
    off += 4 * n
    el = np.frombuffer(data, "<u2", 4 * n, off).reshape(n, 4)
    off += 8 * n
    mh = np.frombuffer(data, "<u2", 2 * n, off).reshape(n, 2)
    turn = 2 * math.pi / 65536
    out = [
        Decoded(
            a_au=float(a[k]),
            e=int(el[k, 0]) / 65535,
            i=int(el[k, 1]) / 65535 * math.pi,
            node=int(el[k, 2]) * turn,
            peri=int(el[k, 3]) * turn,
            m=int(mh[k, 0]) * turn,
            h=(int(mh[k, 1]) >> 8) / 8 - 2,
            cls=int(mh[k, 1]) & 0xFF,
        )
        for k in range(n)
    ]
    return float(epoch), out


def main() -> None:
    orbits = read_astorb()
    epoch = common_epoch(orbits)
    chosen = select(orbits, catalogue_numbers())
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    start = 0
    for tier, size in enumerate(TIERS):
        part = chosen[start : start + size]
        start += size
        (PUBLIC_DATA_DIR / f"belts-{tier}.bin").write_bytes(encode(part, epoch))
        counts = Counter(classify(o.a_au, o.e, o.i_deg) for o in part)
        mix = ", ".join(f"{CLASS_NAMES[c]} {counts[c]}" for c in sorted(counts))
        print(f"belts-{tier}.bin: {len(part)} orbits, H {part[0].h}–{part[-1].h} ({mix})")
    print(f"of {len(orbits)} astorb orbits, {len(chosen)} pass the selection")
