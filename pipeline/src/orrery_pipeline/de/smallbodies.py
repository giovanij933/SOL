"""Asteroids and comets at JPL's precision: Chebyshev fits to JPL Horizons, per DE440 chunk.

The catalogue's asteroids, dwarf planets beyond Neptune and comets move on two-body orbits in
the app (tier K), good to arcminutes near their elements' epoch and worse away from it.
JPL Horizons integrates each body's own orbit solution with the planets, the Moon, 16 large
asteroids and, for comets, the solution's non-gravitational forces (Bennu's it serves from
the OSIRIS-REx team's trajectory, from 1900 on). This step samples
Horizons' Sun-centred ICRF positions (TDB, km) and fits Chebyshev series to them, chunk for
chunk with DE440's (``public/data/smallbodies/sb-NN.bin``), for the app's tier P.

Sampling: daily over 1890–2101, and hourly wherever the motion turns faster than a daily
sample can follow: within 30 days' orbital timescale of the Sun, Earth or Jupiter
(sqrt(d³/GM), d the distance), e.g. a comet near a small perihelion or an asteroid passing
Earth; and wherever a 23-day segment still will not fit (``NeedSamples``: Bennu's and
Halley's Earth passes were found so).

Fitting: each chunk of 3680 days is cut into segments (halves down to 115 days, then fifths
of those, 23 days); each segment holds uniform records, each a least-squares Chebyshev fit
to the samples it spans, with at least twice as many samples as coefficients; a body's
segments are as long as its motion allows within ``FIT_KM`` on every sample. Coefficients are float64:
positions reach 10¹⁰ km (Eris), where float32 would round by hundreds of kilometres.

Checked against positions Horizons gives at other instants (``TLIST``): seeded epochs in every
chunk and in every hourly window, which become the fixture ``smallbodies/horizons.json``.

Format ``ORSB`` v1, little-endian (decoded by ``src/ephemeris/providers/jplSmallBodies.ts``):
the ORDE header (magic, version u16, block count u16, chunk index u32, reserved u32, start JD
f64, span f64, tolerance km f64), then per block target i32 (SPK-ID), centre i32 (10, the
Sun), n u32, records u32, record length f64 (days), segment start f64 (days from the chunk's
start), then the blocks' coefficients as f64, by record, axis, order. A body may have several
blocks; they tile the chunk.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import random
import re
import struct
import time
from dataclasses import dataclass
from typing import Any

import numpy as np
import requests
from jplephem.spk import SPK
from numpy.polynomial import chebyshev as cheb
from numpy.typing import NDArray

from ..fixtures.common import write_fixture
from ..horizons import parse_calendar
from ..paths import PUBLIC_DATA_DIR, RAW_DIR
from ..stable import write_text
from . import chunks as de

F = NDArray[np.float64]

OUT_DIR = PUBLIC_DATA_DIR / "smallbodies"
CACHE_DIR = RAW_DIR / "horizons-sb"
DE440 = RAW_DIR / "de440s.bsp"
API = "https://ssd.jpl.nasa.gov/api/horizons.api"

MAGIC = b"ORSB"
VERSION = 1
BLOCK = struct.Struct("<iiIIdd")
TOLERANCE_KM = 1.0
#: What each record must meet on its samples: half the tolerance, which the positions between
#: samples, checked at other instants, must meet.
FIT_KM = 0.5
SUN = 10

#: GM, km³/s² (DE440): the Sun, the Earth–Moon system, Jupiter's system.
GM_SUN = 132712440041.279419
GM_EMB = 403503.235502
GM_JUP = 126712764.1
#: A daily sample follows motion whose timescale is at least this many days.
DAILY_TIMESCALE_D = 30.0
#: Hourly samples, down to this timescale (days).
HOURLY_TIMESCALE_D = 1.25
PAD_D = 3

#: Samples for the fixture per body: per chunk (besides its two edges), per hourly window.
PER_CHUNK = 6
PER_WINDOW = 6
#: Instants per Horizons request (a longer URL is refused).
TLIST_SIZE = 25
SEED = 20261225


@dataclass(frozen=True)
class Body:
    id: str
    spkid: int
    command: str


#: The catalogue's small bodies (src/catalog/data/small-bodies.json, comets.json). Comets
#: take the solution of the apparition closest to now (Halley's covers 1835–1994).
BODIES: tuple[Body, ...] = (
    Body("ceres", 20000001, "DES=20000001;"),
    Body("pallas", 20000002, "DES=20000002;"),
    Body("juno", 20000003, "DES=20000003;"),
    Body("vesta", 20000004, "DES=20000004;"),
    Body("bennu", 20101955, "DES=20101955;"),
    Body("eris", 20136199, "DES=20136199;"),
    Body("haumea", 20136108, "DES=20136108;"),
    Body("makemake", 20136472, "DES=20136472;"),
    Body("halley", 1000036, "DES=1P;NOFRAG;CAP"),
    Body("hale-bopp", 1000132, "DES=C/1995 O1;NOFRAG;CAP"),
    Body("hyakutake", 1000131, "DES=C/1996 B2;NOFRAG;CAP"),
    Body("neowise", 1003667, "DES=C/2020 F3;NOFRAG;CAP"),
    Body("oumuamua", 50788063, "DES=A/2017 U1;"),
    Body("borisov", 1003639, "DES=C/2019 Q4;NOFRAG;CAP"),
    Body("3i-atlas", 1004083, "DES=C/2025 N1;NOFRAG;CAP"),
)


# --- Horizons -------------------------------------------------------------------------------


@dataclass(frozen=True)
class Table:
    t: F  # TDB JD
    p: F  # (n, 3) km
    header: str


def _params(command: str, extra: dict[str, str]) -> dict[str, str]:
    return {
        "format": "json",
        "COMMAND": f"'{command}'",
        "OBJ_DATA": "YES",
        "MAKE_EPHEM": "YES",
        "EPHEM_TYPE": "VECTORS",
        "CENTER": "'500@10'",
        "REF_PLANE": "FRAME",
        "REF_SYSTEM": "ICRF",
        "VEC_TABLE": "1",
        "VEC_CORR": "NONE",
        "OUT_UNITS": "KM-S",
        "CSV_FORMAT": "YES",
        "VEC_LABELS": "NO",
        **extra,
    }


def horizons(body: Body, extra: dict[str, str], *, force: bool) -> Table:
    """One Horizons vector table, kept in ``.cache/raw/horizons-sb/`` by its parameters."""
    return parse(horizons_text(body, extra, force=force), body.id)


def horizons_text(body: Body, extra: dict[str, str], *, force: bool) -> str:
    """Horizons' answer, table or refusal, kept by its parameters."""
    params = _params(body.command, extra)
    key = hashlib.sha256(json.dumps(params, sort_keys=True).encode()).hexdigest()[:16]
    path = CACHE_DIR / f"{body.id}-{key}.json"
    if force or not path.exists():
        for attempt in range(5):
            r = requests.get(API, params=params, timeout=600)
            if r.status_code < 500:
                break
            time.sleep(10 * (attempt + 1))
        r.raise_for_status()
        doc = r.json()
        if "result" not in doc:
            raise RuntimeError(f"Horizons refused {body.id}: {str(doc)[:300]}")
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        stored = {"params": params, "fetched": dt.datetime.now(dt.UTC).isoformat(), **doc}
        path.write_text(json.dumps(stored))
    return str(json.loads(path.read_text())["result"])


_LIMIT = re.compile(r"No ephemeris for target .* (prior to|after) A\.D\. (\S+ \S+) TDB")


def span(body: Body, first: float, end: float, *, force: bool) -> tuple[float, float]:
    """The part of [first, end] Horizons serves for a body: some solutions stop (Bennu's
    trajectory runs 1900–2135), and Horizons says where."""
    lo, hi = first, end
    for _ in range(3):
        text = horizons_text(body, _daily(lo, hi), force=force)
        m = _LIMIT.search(text)
        if not m:
            return lo, hi
        jd = parse_calendar(m[2].title())  # "1900-JAN-02" in this message
        limit = jd.jd1 + jd.jd2
        if m[1] == "prior to":
            lo = max(lo, limit)
        else:
            hi = min(hi, limit)
    raise RuntimeError(f"Horizons keeps refusing the span for {body.id}")


def _daily(lo: float, hi: float) -> dict[str, str]:
    return {"START_TIME": f"'JD {lo}'", "STOP_TIME": f"'JD {hi}'", "STEP_SIZE": "'1 d'"}


def parse(result: str, name: str) -> Table:
    i, j = result.find("$$SOE"), result.find("$$EOE")
    if i < 0 or j < 0:
        raise RuntimeError(f"Horizons gave no table for {name}: {result[:600]}")
    rows = [r for r in result[i + 5 : j].strip().splitlines() if r.strip()]
    t = np.empty(len(rows))
    p = np.empty((len(rows), 3))
    for k, row in enumerate(rows):
        f = [s.strip() for s in row.split(",")]
        t[k] = float(f[0])
        p[k] = (float(f[2]), float(f[3]), float(f[4]))
    if not np.all(np.isfinite(p)) or not np.all(np.diff(t) > 0):
        raise RuntimeError(f"Horizons table for {name} is not finite or not in time order")
    return Table(t, p, result[:i])


def provenance(header: str) -> dict[str, str]:
    """The solution Horizons used: its record, date, data arc and name."""
    out: dict[str, str] = {}
    if m := re.search(r"Target body name:\s*(.+?)\s{2,}", header):
        out["target"] = m[1].strip()
    if m := re.search(r"Rec #:\s*(\d+)", header):
        out["record"] = m[1]
    if m := re.search(r"Soln\.date:\s*(\S+)", header):
        out["solution"] = m[1].replace("_", " ")
    if m := re.search(r"data arc:\s*(\S+ to \S+)", header):
        out["arc"] = m[1]
    if m := re.search(r"\{source:\s*([^}]+)\}", header):
        out["source"] = m[1].strip()
    return out


def hourly(body: Body, lo: float, hi: float, t: F, p: F, *, force: bool) -> tuple[F, F]:
    """Samples (t, p) with those in [lo, hi] replaced by hourly ones."""
    h = horizons(
        body,
        {"START_TIME": f"'JD {lo}'", "STOP_TIME": f"'JD {hi}'", "STEP_SIZE": "'1 h'"},
        force=force,
    )
    keep = (t < lo) | (t > hi)
    t, p = np.concatenate([t[keep], h.t]), np.concatenate([p[keep], h.p])
    order = np.argsort(t)
    return t[order], p[order]


# --- where daily samples do not suffice ------------------------------------------------------


class Planets:
    """Heliocentric Earth–Moon barycentre and Jupiter from DE440 (km)."""

    def __init__(self) -> None:
        self.k = SPK.open(str(DE440))

    def helio(self, target: int, t: F) -> F:
        sun = np.asarray(self.k[0, 10].compute(t))
        body = np.asarray(self.k[0, target].compute(t))
        return np.asarray(body - sun, dtype=np.float64).T

    def close(self) -> None:
        self.k.close()


def timescale_days(t: F, p: F, planets: Planets) -> F:
    def ts(d: F, gm: float) -> F:
        return np.asarray(np.sqrt(d**3 / gm) / 86400.0, dtype=np.float64)

    r = np.linalg.norm(p, axis=1)
    de_ = np.linalg.norm(p - planets.helio(3, t), axis=1)
    dj = np.linalg.norm(p - planets.helio(5, t), axis=1)
    return np.asarray(np.minimum(ts(r, GM_SUN), np.minimum(ts(de_, GM_EMB), ts(dj, GM_JUP))))


def windows(t: F, tau: F) -> list[tuple[float, float]]:
    """Runs of days whose timescale is too short for daily samples, padded, merged."""
    if tau.min() < HOURLY_TIMESCALE_D:
        raise RuntimeError(f"timescale {tau.min():.2f} d: hourly samples would not follow it")
    out: list[tuple[float, float]] = []
    for k in np.flatnonzero(tau < DAILY_TIMESCALE_D):
        lo, hi = float(t[k]) - PAD_D, float(t[k]) + PAD_D
        if out and lo <= out[-1][1]:
            out[-1] = (out[-1][0], hi)
        else:
            out.append((lo, hi))
    return out


# --- fitting ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class Segment:
    offset: float  # days from the chunk's start
    length: float  # record length, days
    coeffs: F  # (records, 3, n)

    @property
    def cost(self) -> int:
        records, _, n = self.coeffs.shape
        return int(BLOCK.size + records * 3 * n * 8)


_KS = sorted({a * b for a in (1, 2, 4, 8, 16, 32, 64, 128, 256) for b in (1, 5, 23, 115)})


def fit_uniform(t: F, p: F, lo: float, hi: float) -> Segment | None:
    """The cheapest uniform records for [lo, hi) within tolerance on every sample."""
    best: Segment | None = None
    for k in _KS:
        length = (hi - lo) / k
        bounds = lo + length * np.arange(k + 1)
        first = np.searchsorted(t, bounds[:-1] - 1e-9, "left")
        last = np.searchsorted(t, bounds[1:] + 1e-9, "right")
        fewest = int((last - first).min())
        for n in range(6, 33, 2):
            if fewest < 2 * n:
                break
            coeffs = np.empty((k, 3, n))
            ok = True
            for j in range(k):
                tt, pp = t[first[j] : last[j]], p[first[j] : last[j]]
                x = 2.0 * (tt - bounds[j]) / length - 1.0
                c = cheb.chebfit(x, pp, n - 1)
                if np.abs(cheb.chebval(x, c).T - pp).max() > FIT_KM:
                    ok = False
                    break
                coeffs[j] = c.T
            if ok:
                seg = Segment(lo, length, coeffs)
                if best is None or seg.cost < best.cost:
                    best = seg
                break
        if best is not None and k * 6 * 3 * 8 > best.cost:
            break  # more records cannot be cheaper
    return best


def _children(lo: float, hi: float) -> list[tuple[float, float]]:
    span = hi - lo
    if span >= 230:
        return [(lo, lo + span / 2), (lo + span / 2, hi)]
    if span == 115:
        return [(lo + 23 * i, lo + 23 * (i + 1)) for i in range(5)]
    return []


class NeedSamples(Exception):
    """No fit for days [lo, hi) of a chunk: denser samples are needed there."""

    def __init__(self, lo: float, hi: float) -> None:
        super().__init__(f"no fit within {FIT_KM} km for days {lo}–{hi}")
        self.lo, self.hi = lo, hi


def solve(t: F, p: F, lo: float, hi: float) -> list[Segment]:
    """Segments for [lo, hi): uniform, or split where that is cheaper or the only way."""
    whole = fit_uniform(t, p, lo, hi)
    parts = _children(lo, hi)
    if parts and (whole is None or whole.coeffs.shape[0] * whole.coeffs.shape[2] > 400):
        split = [s for a, b in parts for s in solve(t, p, a, b)]
        if whole is None or sum(s.cost for s in split) < whole.cost:
            return split
    if whole is None:
        raise NeedSamples(lo, hi)
    return [whole]


def evaluate(segments: list[tuple[float, float, F]], start: float, jd1: float, jd2: float) -> F:
    """Position at TDB jd1 + jd2 from (offset, length, coeffs) blocks, as the app does."""
    day = (jd1 - start) + jd2
    for offset, length, coeffs in segments:
        records = coeffs.shape[0]
        if offset <= day < offset + records * length or (
            day == offset + records * length and day == de.SPAN_DAYS
        ):
            k = min(int((day - offset) // length), records - 1)
            x = 2.0 * ((day - offset) - k * length) / length - 1.0
            return np.asarray(cheb.chebval(x, coeffs[k].T), dtype=np.float64)
    raise ValueError(f"day {day} not covered")


# --- the chunk format ------------------------------------------------------------------------


Chunk = tuple[int, float, list[tuple[int, int, float, float, F]]]


def encode(index: int, start_jd: float, blocks: list[tuple[int, int, float, float, F]]) -> bytes:
    parts = [
        de.HEADER.pack(MAGIC, VERSION, len(blocks), index, 0, start_jd, de.SPAN_DAYS, TOLERANCE_KM)
    ]
    for target, centre, offset, length, c in blocks:
        records, three, n = c.shape
        assert three == 3
        parts.append(BLOCK.pack(target, centre, n, records, length, offset))
    parts.extend(np.ascontiguousarray(c, "<f8").tobytes() for *_, c in blocks)
    return b"".join(parts)


def decode(data: bytes) -> Chunk:
    """The app's decoding (src/ephemeris/providers/jplSmallBodies.ts), for the tests."""
    magic, version, count, index, _, start, span, _tol = de.HEADER.unpack_from(data, 0)
    if magic != MAGIC or version != VERSION or span != de.SPAN_DAYS:
        raise ValueError("not an ORSB v1 chunk")
    at = de.HEADER.size + count * BLOCK.size
    blocks = []
    for i in range(count):
        target, centre, n, records, length, offset = BLOCK.unpack_from(
            data, de.HEADER.size + i * BLOCK.size
        )
        size = records * 3 * n
        c = np.frombuffer(data, "<f8", size, at).reshape(records, 3, n)
        blocks.append((target, centre, offset, length, c.astype(np.float64)))
        at += 8 * size
    if at != len(data):
        raise ValueError("ORSB chunk longer than its layout")
    return index, start, blocks


# --- the step --------------------------------------------------------------------------------


def _origin() -> float:
    m = json.loads((PUBLIC_DATA_DIR / "de440" / "manifest.json").read_text())
    return float(m["startJd"])


def _check_epochs(
    rng: random.Random, origin: float, covered: list[int], wins: list[tuple[float, float]]
) -> list[tuple[float, float]]:
    """(jd1, jd2) pairs: each chunk's edges and seeded instants, and seeded instants in each
    hourly window; jd1 a whole day plus .5, so the fixture keeps them exactly."""
    out: list[tuple[float, float]] = []

    def at(jd: float) -> tuple[float, float]:
        jd1 = float(np.floor(jd - 0.5)) + 0.5
        return jd1, round(jd - jd1, 9)

    for index in covered:
        start = origin + index * de.SPAN_DAYS
        out += [(start, 0.0), (start + de.SPAN_DAYS - 1.0, 0.999)]
        out += [at(start + rng.random() * de.SPAN_DAYS) for _ in range(PER_CHUNK)]
    first = origin + min(covered) * de.SPAN_DAYS
    end = origin + (max(covered) + 1) * de.SPAN_DAYS
    for lo, hi in wins:
        lo, hi = max(lo, first), min(hi, end - 1.0)
        out += [at(lo + rng.random() * (hi - lo)) for _ in range(PER_WINDOW) if hi > lo]
    return sorted(set(out))


def main(only: list[str] | None = None, force: bool = False) -> int:
    origin = _origin()
    first = origin + de.FIRST * de.SPAN_DAYS
    end = origin + (de.LAST + 1) * de.SPAN_DAYS
    planets = Planets()
    rng = random.Random(SEED)
    per_chunk: dict[int, list[tuple[int, int, float, float, F]]] = {
        i: [] for i in range(de.FIRST, de.LAST + 1)
    }
    samples: dict[str, list[list[float]]] = {}
    sources: list[dict[str, Any]] = []
    worst = 0.0
    try:
        for body in BODIES:
            if only and body.id not in only:
                continue
            lo, hi = span(body, first - 1, end + 1, force=force)
            daily = horizons(body, _daily(lo, hi), force=force)
            covered = [
                i
                for i in range(de.FIRST, de.LAST + 1)
                if lo <= origin + i * de.SPAN_DAYS and origin + (i + 1) * de.SPAN_DAYS <= hi
            ]
            wins = windows(daily.t, timescale_days(daily.t, daily.p, planets))
            t, p = daily.t, daily.p

            for lo, hi in wins:
                t, p = hourly(body, lo, hi, t, p, force=force)
            source = {"id": body.id, "spkid": body.spkid, **provenance(daily.header)}
            missing = sorted(set(range(de.FIRST, de.LAST + 1)) - set(covered))
            if missing:
                source["notInChunks"] = missing
            sources.append(source)

            fitted: dict[int, list[Segment]] = {}
            for index in covered:
                start = origin + index * de.SPAN_DAYS
                for _ in range(8):
                    try:
                        segs = solve(t - start, p, 0.0, de.SPAN_DAYS)
                        break
                    except NeedSamples as e:
                        # Motion faster than the timescales above flag (a slow, close pass):
                        # hourly samples there too, then this chunk again.
                        lo, hi = start + e.lo - PAD_D, start + e.hi + PAD_D
                        print(f"{body.id}: hourly samples for JD {lo}–{hi} too")
                        t, p = hourly(body, lo, hi, t, p, force=force)
                        wins.append((lo, hi))
                else:
                    raise RuntimeError(f"{body.id}: no fit in chunk {index}")
                fitted[index] = segs
                per_chunk[index] += [(body.spkid, SUN, s.offset, s.length, s.coeffs) for s in segs]
            wins.sort()
            source["hourlyWindows"] = [[round(a, 1), round(b, 1)] for a, b in wins]
            size = sum(s.cost for segs in fitted.values() for s in segs)
            print(f"{body.id}: {len(wins)} hourly windows, {size / 1024:.0f} KiB")

            epochs = _check_epochs(rng, origin, covered, wins)
            rows: list[list[float]] = []
            for i in range(0, len(epochs), TLIST_SIZE):
                part = epochs[i : i + TLIST_SIZE]
                tl = " ".join(f"'{a + b:.9f}'" for a, b in part)
                chk = horizons(
                    body, {"TLIST": tl, "TLIST_TYPE": "JD", "TIME_TYPE": "TDB"}, force=force
                )
                if len(chk.t) != len(part):
                    raise RuntimeError(f"{body.id}: Horizons gave {len(chk.t)} of {len(part)}")
                for (jd1, jd2), pos in zip(part, chk.p, strict=True):
                    index = int((jd1 + jd2 - origin) // de.SPAN_DAYS)
                    start = origin + index * de.SPAN_DAYS
                    own = [(s.offset, s.length, s.coeffs) for s in fitted[index]]
                    err = float(np.abs(evaluate(own, start, jd1, jd2) - pos).max())
                    worst = max(worst, err)
                    rows.append([jd1, jd2, *(round(float(v), 6) for v in pos)])
            samples[body.id] = rows
    finally:
        planets.close()
    print(f"fit vs Horizons at {sum(map(len, samples.values()))} other instants: {worst:.3f} km")
    if worst > TOLERANCE_KM:
        raise RuntimeError(f"fit off by {worst:.3f} km at an instant it was not fitted to")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    chunks: list[dict[str, Any]] = []
    for index, blocks in per_chunk.items():
        start = origin + index * de.SPAN_DAYS
        data = encode(index, start, blocks)
        decode(data)
        name = f"sb-{index:02d}.bin"
        path = OUT_DIR / name
        if not path.exists() or path.read_bytes() != data:
            path.write_bytes(data)
        chunks.append(
            {
                "index": index,
                "file": name,
                "startJd": start,
                "endJd": start + de.SPAN_DAYS,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        )
        print(f"chunk {index}: {len(data) / 1024:.0f} KiB")
    manifest = {
        "format": "orrery-smallbodies",
        "version": VERSION,
        "note": (
            "Chebyshev fits to JPL Horizons' Sun-centred ICRF positions (TDB, km) of each "
            "body's own orbit solution; see pipeline/src/orrery_pipeline/de/smallbodies.py."
        ),
        "toleranceKm": TOLERANCE_KM,
        "fitMaxErrorKm": round(worst, 4),
        "sources": sources,
        "generator": "orrery-pipeline smallbodies",
        "generated": dt.date.today().isoformat(),
        "startJd": origin,
        "spanDays": de.SPAN_DAYS,
        "chunks": chunks,
    }
    write_text(OUT_DIR / "manifest.json", json.dumps(manifest, indent=2) + "\n")
    write_fixture(
        "smallbodies/horizons.json",
        {
            "source": "JPL Horizons API: Sun-centred ICRF positions, TDB, km (geometric)",
            "note": "[jd1, jd2, x, y, z] per body: chunk edges, seeded instants, hourly windows.",
            "samples": samples,
        },
    )
    total = sum(int(c["bytes"]) for c in chunks)
    print(f"wrote {len(chunks)} chunks, {total / 1024:.0f} KiB; fit within {worst:.3f} km")
    return 0
