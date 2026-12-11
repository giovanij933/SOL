"""Almanac events straight from JPL DE440, reduced to apparent places with Skyfield.

The events engine (src/events) is measured against these to the second. USNO's and NASA's
tables state the minute, and do not always say how they rounded it: the twilight table
truncates, USNO's Moon phases round. Comparing with them alone hid a 38-second error in the
Moon's phases (astronomy-engine finds quarters from geometric longitudes, without the Sun's
20.5″ of aberration). Skyfield reduces DE440 as the Astronomical Almanac does (light time,
gravitational deflection, annual aberration, IAU 2000A precession–nutation; 2000B for the
phases) and is checked by its author against USNO's NOVAS.

Output: tests/fixtures/events/de440.json. Times are TT Julian dates − 2451545.0 (days, to
1e-8 d, under a millisecond), except twilight, which depends on Earth's rotation and so is
given in UT with the ΔT Skyfield used.

- phases       every quarter in each year of USNO's phase table: [quarter, tt]
- seasons      equinoxes and solstices 1900–2100: [0 March … 3 December, tt]
- twilight     the twilight table's places and days, recomputed (Sun's centre, apparent
               altitude without refraction, at −18°, −12°, −6°):
               [lat, lon, [utc × 6], ΔT s], dawns then dusks
- planets      conjunctions and oppositions with the Sun 1900–2100 (apparent ecliptic
               longitudes of date): [planet, kind, tt]
- elongations  greatest elongations of Mercury and Venus 1900–2100: [planet, tt, deg]
- approaches   minima of two bodies' apparent separation under 5°: [a, b, tt, deg, dip deg],
               the dip being how far the minimum lies below the maxima on either side
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import numpy as np
from skyfield import almanac, searchlib
from skyfield.api import load, wgs84
from skyfield.jpllib import SpiceKernel
from skyfield.timelib import Time, Timescale

from ..paths import FIXTURES_DIR, RAW_DIR
from .common import meta, write_fixture

J2000 = 2451545.0
NAMES = {
    "mercury": "mercury",
    "venus": "venus",
    "mars": "mars barycenter",
    "jupiter": "jupiter barycenter",
    "saturn": "saturn barycenter",
    "uranus": "uranus barycenter",
    "neptune": "neptune barycenter",
    "pluto": "pluto barycenter",
    "moon": "moon",
    "sun": "sun",
}
APPROACH_PAIRS: list[tuple[str, str, int, int, float]] = [
    # a, b, first year, last year (exclusive), sampling step (days)
    ("jupiter", "saturn", 1900, 2100, 2.0),
    ("venus", "jupiter", 2000, 2050, 1.0),
    ("mars", "jupiter", 2000, 2050, 1.0),
    ("mercury", "venus", 2000, 2050, 1.0),
    ("venus", "saturn", 2000, 2050, 1.0),
    ("moon", "venus", 2020, 2030, 0.25),
    ("moon", "jupiter", 2020, 2030, 0.25),
]
MAX_APPROACH_DEG = 5.0
DIP_MARGIN_DAYS = 30.0


def tt(t: Time) -> list[float]:
    return [round(float(x) - J2000, 8) for x in np.atleast_1d(t.tt)]


def utc(t: Time) -> str:
    return str(t.utc_strftime("%Y-%m-%dT%H:%M:%S.%f"))[:-3] + "Z"


def phases(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    usno = json.loads((FIXTURES_DIR / "usno" / "moonPhases.json").read_text())["rows"]
    years = sorted({int(row[1][:4]) for row in usno})
    out: list[list[Any]] = []
    for y in years:
        t, q = almanac.find_discrete(ts.utc(y, 1, 1), ts.utc(y + 1, 1, 1), almanac.moon_phases(eph))
        out += [[int(qi), ti] for qi, ti in zip(q, tt(t), strict=True)]
    return out


def seasons(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    t, q = almanac.find_discrete(ts.utc(1900, 1, 1), ts.utc(2101, 1, 1), almanac.seasons(eph))
    return [[int(qi), ti] for qi, ti in zip(q, tt(t), strict=True)]


def twilight(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    rows = json.loads((FIXTURES_DIR / "usno" / "twilight.json").read_text())["rows"]
    earth, sun = eph["earth"], eph["sun"]
    out: list[list[Any]] = []
    for lat, lon, start, *_ in rows:
        place = earth + wgs84.latlon(lat, lon, 0.0)
        y, mo, d = int(start[:4]), int(start[5:7]), int(start[8:10])
        times: list[str] = []
        dts: list[float] = []
        for target, rising in [(-18, 1), (-12, 1), (-6, 1), (-6, 0), (-12, 0), (-18, 0)]:

            def above(t: Time, target: float = target, place: Any = place) -> Any:
                return place.at(t).observe(sun).apparent().altaz()[0].degrees > target

            above.step_days = 0.02  # type: ignore[attr-defined]
            t, v = almanac.find_discrete(ts.utc(y, mo, d, 8), ts.utc(y, mo, d + 1, 8), above)
            hit = [ti for ti, vi in zip(t, v, strict=True) if int(vi) == rising]
            assert len(hit) == 1, (lat, lon, start, target, rising)
            times.append(utc(hit[0]))
            dts.append(float(hit[0].delta_t))
        assert max(dts) - min(dts) < 0.01
        out.append([lat, lon, times, round(dts[0], 3)])
    return out


def planets(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    earth, sun = eph["earth"], eph["sun"]
    out: list[list[Any]] = []
    for planet in ("mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune", "pluto"):
        body = eph[NAMES[planet]]
        f = almanac.oppositions_conjunctions(eph, body)
        t, _ = almanac.find_discrete(ts.utc(1900, 1, 1), ts.utc(2101, 1, 1), f)
        e = earth.at(t)
        _, slon, sdist = e.observe(sun).apparent().frame_latlon(almanac.ecliptic_frame)
        _, plon, pdist = e.observe(body).apparent().frame_latlon(almanac.ecliptic_frame)
        diff = (plon.degrees - slon.degrees + 180.0) % 360.0 - 180.0
        for d, ti, sd, pd in zip(diff, tt(t), sdist.au, pdist.au, strict=True):
            if abs(d) > 90:
                kind = "opposition"
            elif planet in ("mercury", "venus"):
                kind = "inferior" if pd < sd else "superior"
            else:
                kind = "conjunction"
            out.append([planet, kind, ti])
    return out


def separation(eph: SpiceKernel, a: str, b: str) -> Callable[[Time], Any]:
    earth, ba, bb = eph["earth"], eph[NAMES[a]], eph[NAMES[b]]

    def f(t: Time) -> Any:
        e = earth.at(t)
        return e.observe(ba).apparent().separation_from(e.observe(bb).apparent()).degrees

    return f


def elongations(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    out: list[list[Any]] = []
    for planet in ("mercury", "venus"):
        f = separation(eph, planet, "sun")
        f.step_days = 5.0  # type: ignore[attr-defined]
        t, v = searchlib.find_maxima(ts.utc(1900, 1, 1), ts.utc(2101, 1, 1), f)
        out += [[planet, ti, round(float(vi), 7)] for ti, vi in zip(tt(t), v, strict=True)]
    return out


def approaches(eph: SpiceKernel, ts: Timescale) -> list[list[Any]]:
    """Minima of separation under 5°, each with its dip: how far it lies below the lower of
    the maxima on either side (or the separation 30 days beyond the range, where none)."""
    out: list[list[Any]] = []
    for a, b, y0, y1, step in APPROACH_PAIRS:
        f = separation(eph, a, b)
        f.step_days = step  # type: ignore[attr-defined]
        start = ts.tt_jd(ts.utc(y0, 1, 1).tt - DIP_MARGIN_DAYS)
        end = ts.tt_jd(ts.utc(y1, 1, 1).tt + DIP_MARGIN_DAYS)
        tmin, vmin = searchlib.find_minima(start, end, f)
        tmax, vmax = searchlib.find_maxima(start, end, f)
        edges = (float(f(start)), float(f(end)))
        for t, v in zip(tmin, vmin, strict=True):
            if not ts.utc(y0, 1, 1).tt <= t.tt < ts.utc(y1, 1, 1).tt or v >= MAX_APPROACH_DEG:
                continue
            before = [m for tm, m in zip(tmax.tt, vmax, strict=True) if tm < t.tt]
            after = [m for tm, m in zip(tmax.tt, vmax, strict=True) if tm > t.tt]
            left = before[-1] if before else edges[0]
            right = after[0] if after else edges[1]
            dip = min(left, right) - v
            out.append([a, b, tt(t)[0], round(float(v), 7), round(float(dip), 5)])
    return out


def main() -> None:
    eph = SpiceKernel(str(RAW_DIR / "de440s.bsp"))
    ts = load.timescale(builtin=True)
    data = {
        "meta": meta(
            "events_de440.py",
            "JPL DE440 (de440s.bsp, Park et al. 2021), reduced to apparent places with Skyfield "
            "(Rhodes 2019)",
            note=(
                "tt = TT Julian date − 2451545.0 (days). Apparent geocentric places: light time, "
                "deflection, aberration, IAU 2000A precession–nutation (2000B for phases); "
                "ecliptic longitudes on the true ecliptic and equinox of date. Twilight: the "
                "Sun's centre at an apparent altitude of −18°, −12°, −6° without refraction, "
                "UT with Skyfield's ΔT."
            ),
            approachPairs=[list(p[:4]) for p in APPROACH_PAIRS],
            maxApproachDeg=MAX_APPROACH_DEG,
        ),
        "phases": phases(eph, ts),
        "seasons": seasons(eph, ts),
        "twilight": twilight(eph, ts),
        "planets": planets(eph, ts),
        "elongations": elongations(eph, ts),
        "approaches": approaches(eph, ts),
    }
    write_fixture("events/de440.json", data)
