"""Minor-planet belts for rendering: the Minor Planet Center's MPCORB → compact little-endian binaries.

The brightest well-determined orbits of the asteroid belt, the Hildas, the Jupiter Trojans, the
Centaurs and the trans-Neptunian objects, in two tiers sorted by absolute magnitude H:

* ``public/data/belts-0.bin``: the 30 000 brightest (loaded when the belts are first shown)
* ``public/data/belts-1.bin``: the next 120 000 (loaded after)

Source: MPCORB.DAT, the Minor Planet Center's orbit database, updated daily (fetched by
scripts/fetch-assets). Its header, which the MPC asks to travel with anything made from it,
is shipped beside the tiers as ``public/data/belts-mpcorb.txt``. Elements are heliocentric,
referred to the ecliptic and equinox of J2000, and osculate at the MPC's standard epoch,
which it moves about every 200 days: every numbered orbit and nearly every multi-opposition
one is at it.

Selection, in this order:

* at the standard epoch, the file's commonest (the format holds one);
* a well-determined orbit with an H: the MPC's uncertainty parameter U at most 5, an
  expected drift along the orbit under half a degree a decade; so not ``E`` (eccentricity
  assumed), ``D`` or ``F`` (a double designation) or blank (the one-opposition orbits);
* bound and not near-parabolic: 0 ≤ e < 0.995 (the app's Kepler solver is verified to there),
  a > 0;
* not a body the catalogue draws itself (by its number), so no dot doubles a catalogue body
  at a slightly different place;
* sorted by H, brightest first (stable: ties keep the MPC's order); a tier is a slice of it.

The tiers are rebuilt when the standard epoch moves, not for each daily update of the file:
at an unchanged epoch a rebuild keeps the shipped files (``--force`` rebuilds them), so the
monthly data refresh does not propose 2.4 MB of new binaries for a few refined orbits. A
change to this generator needs ``uv run orrery-pipeline data --only belts --force``.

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
import textwrap
from collections import Counter
from collections.abc import Callable, Container, Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np

from .. import stable
from ..paths import PUBLIC_DATA_DIR, RAW_DIR, SRC_DIR

MPCORB = RAW_DIR / "MPCORB.DAT.gz"
CATALOGUE_DIR = SRC_DIR / "catalog" / "data"
SOURCE_NOTE = PUBLIC_DATA_DIR / "belts-mpcorb.txt"

MAGIC = b"ORBL"
VERSION = 1
HEADER = struct.Struct("<4sHHIId")
RECORD_BYTES = 4 + 8 + 4
TIERS: tuple[int, ...] = (30_000, 120_000)

#: The MPC's uncertainty parameter U, 0 (best) to 9: kept up to 5.
WELL_DETERMINED = frozenset("012345")
MAX_E = 0.995
#: Base-62 digits, as the MPC packs numbers and dates.
PACKED_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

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
    """One MPCORB record: the fields the belts use. Angles in degrees, as the MPC gives them."""

    number: int | None
    designation: str
    h: float
    u: str
    epoch: str
    m_deg: float
    peri_deg: float
    node_deg: float
    i_deg: float
    e: float
    a_au: float
    last_obs: str = ""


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


def unpack_number(packed: str) -> int | None:
    """A minor planet's number from the MPC's packed form, or None for a provisional designation.

    Five characters: digits up to 99 999; a letter and four digits up to 619 999 (A = 10, …,
    z = 61 ten-thousands); ``~`` and four base-62 digits from 620 000.
    """
    s = packed.strip()
    if len(s) != 5:
        return None
    if s.isdigit():
        return int(s)
    if s[0] == "~":
        value = 0
        for c in s[1:]:
            value = value * 62 + PACKED_DIGITS.index(c)
        return 620_000 + value
    if s[0].isalpha() and s[1:].isdigit():
        return PACKED_DIGITS.index(s[0]) * 10_000 + int(s[1:])
    return None


def calendar_jd(year: int, month: int, day: int) -> float:
    """Julian date at 0 h of a Gregorian calendar date (Fliegel & Van Flandern 1968)."""
    a = (14 - month) // 12
    yy = year + 4800 - a
    mm = month + 12 * a - 3
    jdn = day + (153 * mm + 2) // 5 + 365 * yy + yy // 4 - yy // 100 + yy // 400 - 32045
    return jdn - 0.5


def unpack_epoch(packed: str) -> float:
    """The Julian date (TT) of an MPC packed epoch such as ``K2669`` (2026-06-09.0)."""
    if len(packed) != 5 or packed[0] not in "IJK":
        raise ValueError(f"not a packed epoch: {packed!r}")
    year = 1800 + 100 * "IJK".index(packed[0]) + int(packed[1:3])
    month = PACKED_DIGITS.index(packed[3])
    day = PACKED_DIGITS.index(packed[4])
    if not (1 <= month <= 12 and 1 <= day <= 31):
        raise ValueError(f"not a packed epoch: {packed!r}")
    return calendar_jd(year, month, day)


def parse_record(line: str) -> Orbit:
    """One MPCORB record, by the columns of the MPC's export format (MPOrbitFormat.html)."""
    line = line.rstrip("\r\n")
    if len(line) < 106:
        raise ValueError("short MPCORB record")
    h = line[8:13].strip()
    designation = line[166:194].strip()
    number = unpack_number(line[0:7])
    return Orbit(
        number=number,
        designation=designation or line[0:7].strip(),
        h=float(h) if h else math.nan,
        u=line[105],
        epoch=line[20:25],
        m_deg=float(line[26:35]),
        peri_deg=float(line[37:46]),
        node_deg=float(line[48:57]),
        i_deg=float(line[59:68]),
        e=float(line[70:79]),
        a_au=float(line[92:103]),
        last_obs=line[194:202].strip(),
    )


def read_mpcorb(path: Path = MPCORB) -> tuple[str, list[Orbit]]:
    """(the header, every orbit): the header runs to its line of dashes; blank lines part the
    numbered, the unnumbered and the one-opposition orbits."""
    header: list[str] = []
    orbits: list[Orbit] = []
    with gzip.open(path, "rt", encoding="latin-1") as fh:
        for line in fh:
            header.append(line)
            if line.startswith("-----"):
                break
        else:
            raise ValueError("no end to MPCORB's header")
        orbits = [parse_record(line) for line in fh if line.strip()]
    return "".join(header), orbits


def standard_epoch(orbits: Iterable[Orbit]) -> str:
    """The MPC's standard epoch (packed): the commonest in the file."""
    counts = Counter(o.epoch for o in orbits)
    if not counts:
        raise ValueError("no orbits")
    return counts.most_common(1)[0][0]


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
    return o.u in WELL_DETERMINED and math.isfinite(o.h)


def select(orbits: Iterable[Orbit], exclude: Container[int], epoch: str) -> list[Orbit]:
    """The orbits the belts draw, brightest first (see the module docstring)."""
    chosen = [
        o
        for o in orbits
        if o.epoch == epoch
        and well_determined(o)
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


def shipped_epoch(path: Path) -> float | None:
    """The epoch (JD TT) in a shipped tier's header, or None without a readable one."""
    if not path.is_file():
        return None
    with path.open("rb") as fh:
        head = fh.read(HEADER.size)
    if len(head) < HEADER.size:
        return None
    magic, version, _, _, _, epoch = HEADER.unpack(head)
    return float(epoch) if magic == MAGIC and version == VERSION else None


def source_note(header: str, epoch: float, last_obs: str) -> str:
    """The text shipped beside the tiers: where they come from, then MPCORB's own header."""
    y, m, d = _calendar(epoch)
    seen = f"{last_obs[:4]}-{last_obs[4:6]}-{last_obs[6:8]}" if len(last_obs) == 8 else "?"
    about = (
        "The asteroid and Kuiper belts (belts-0.bin, belts-1.bin) are derived from the Minor "
        "Planet Center's orbit database, MPCORB.DAT: osculating elements at the MPC's standard "
        f"epoch, {y:04d}-{m:02d}-{d:02d}.0 TT, from the file as published with observations up "
        f"to {seen}. With thanks to the Minor Planet Center, its orbit computers and the "
        "observers. MPCORB's header follows, as the MPC asks."
    )
    return textwrap.fill(about, width=88) + "\n\n" + header


def _calendar(jd: float) -> tuple[int, int, int]:
    """The Gregorian date of a Julian date at 0 h (day 1 of year 1 is JD 1721425.5)."""
    d = date.fromordinal(round(jd - 1721424.5))
    return d.year, d.month, d.day


def main(force: bool = False) -> None:
    header, orbits = read_mpcorb()
    code = standard_epoch(orbits)
    epoch = unpack_epoch(code)
    paths = [PUBLIC_DATA_DIR / f"belts-{tier}.bin" for tier in range(len(TIERS))]
    if not force and all(shipped_epoch(p) == epoch for p in paths):
        print(f"belts: kept, at the MPC's standard epoch {code} still (--force rebuilds them)")
        return
    chosen = select(orbits, catalogue_numbers(), code)
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    start = 0
    for tier, size in enumerate(TIERS):
        part = chosen[start : start + size]
        start += size
        paths[tier].write_bytes(encode(part, epoch))
        counts = Counter(classify(o.a_au, o.e, o.i_deg) for o in part)
        mix = ", ".join(f"{CLASS_NAMES[c]} {counts[c]}" for c in sorted(counts))
        print(f"belts-{tier}.bin: {len(part)} orbits, H {part[0].h}–{part[-1].h} ({mix})")
    last_obs = max((o.last_obs for o in orbits if o.last_obs.isdigit()), default="")
    stable.write_text(SOURCE_NOTE, source_note(header, epoch, last_obs))
    print(f"of {len(orbits)} MPCORB orbits at {code} and others, {len(chosen)} pass the selection")
