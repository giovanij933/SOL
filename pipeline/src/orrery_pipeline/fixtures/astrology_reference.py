"""Reference charts for the astrology layer (src/core/astrology, src/sim/chart.ts).

Independent of the app's code:

- **Positions**: JPL DE440, reduced to apparent geocentric places with Skyfield (light
  time, deflection, aberration, IAU 2000A), as ecliptic longitude and latitude on the true
  ecliptic and equinox of date; retrograde from the change of longitude over ±1 hour.
- **Sidereal time and obliquity**: Skyfield's GAST (IAU 2006/2000A); ERFA's mean
  obliquity (obl06) plus its nutation in obliquity (nut06a).
- **Ascendant and midheaven**: by vector geometry, not the app's closed formulas: the line
  where the ecliptic's plane meets the horizon's (the eastern end) and the meridian's (the
  upper end), in the true equator of date.
- **Placidus cusps**: by bracketing and bisection on the defining condition (a cusp has
  covered ⅓ or ⅔ of its own semi-arc), not the app's fixed-point iteration.

Output: tests/fixtures/astrology/charts.json. Each case:
[tt (TT JD − 2451545.0), ΔT s (Skyfield's), lat °, lon ° east, GAST °, true obliquity °,
 {body: [lon °, lat °, retrograde 0/1]}, ASC °, MC °, [Placidus cusps 1–12 °]].
"""

from __future__ import annotations

import math
from typing import Any

import erfa
import numpy as np
from skyfield import almanac
from skyfield.api import load
from skyfield.jpllib import SpiceKernel
from skyfield.timelib import Time

from ..paths import RAW_DIR
from .common import meta, write_fixture

J2000 = 2451545.0
NAMES = {
    "sun": "sun",
    "moon": "moon",
    "mercury": "mercury",
    "venus": "venus",
    "mars": "mars barycenter",
    "jupiter": "jupiter barycenter",
    "saturn": "saturn barycenter",
    "uranus": "uranus barycenter",
    "neptune": "neptune barycenter",
    "pluto": "pluto barycenter",
}
# Places: latitude, east longitude (degrees). Placidus needs |lat| below the polar circles.
PLACES = [
    (48.8566, 2.3522),
    (40.7128, -74.006),
    (-33.8688, 151.2093),
    (35.6762, 139.6503),
    (19.4326, -99.1332),
    (-23.5505, -46.6333),
    (64.1466, -21.9426),
    (1.3521, 103.8198),
    (59.9139, 10.7522),
    (-54.8019, -68.303),
    (28.6139, 77.209),
    (0.0, 0.0),
]
CASES = 36


def ecliptic_lon(v: np.ndarray, eps: float) -> float:
    y = v[1] * math.cos(eps) + v[2] * math.sin(eps)
    return math.degrees(math.atan2(y, v[0])) % 360.0


def angles(ramc: float, eps: float, lat: float) -> tuple[float, float]:
    """Ascendant and midheaven (degrees) by intersecting planes (radians in)."""
    k = np.array([0.0, -math.sin(eps), math.cos(eps)])
    zen = np.array([math.cos(lat) * math.cos(ramc), math.cos(lat) * math.sin(ramc), math.sin(lat)])
    east = np.array([-math.sin(ramc), math.cos(ramc), 0.0])
    south = np.array([math.cos(ramc), math.sin(ramc), 0.0])
    asc = np.cross(k, zen)
    if asc @ east < 0:
        asc = -asc
    mc = np.cross(k, east)
    if mc @ south < 0:
        mc = -mc
    return ecliptic_lon(asc, eps), ecliptic_lon(mc, eps)


def placidus(ramc: float, eps: float, lat: float, asc: float, mc: float) -> list[float]:
    """Cusps 1–12 (degrees) by bisection on the semi-arc condition."""

    def condition(lon_deg: float, f: float, below: bool) -> float:
        lon = math.radians(lon_deg)
        dec = math.asin(math.sin(eps) * math.sin(lon))
        ad = math.asin(math.tan(lat) * math.tan(dec))
        ra = math.atan2(math.sin(lon) * math.cos(eps), math.cos(lon))
        target = ramc + math.pi - f * (math.pi / 2 - ad) if below else ramc + f * (math.pi / 2 + ad)
        return (ra - target + 3 * math.pi) % (2 * math.pi) - math.pi

    def solve(start: float, span: float, f: float, below: bool) -> float:
        n = 4000
        xs = [start + span * i / n for i in range(n + 1)]
        gs = [condition(x, f, below) for x in xs]
        for i in range(n):
            if gs[i] == 0.0:
                return xs[i] % 360.0
            if gs[i] * gs[i + 1] < 0 and abs(gs[i] - gs[i + 1]) < 1.0:
                a, b, ga = xs[i], xs[i + 1], gs[i]
                for _ in range(80):
                    m = 0.5 * (a + b)
                    gm = condition(m, f, below)
                    if gm * ga <= 0:
                        b = m
                    else:
                        a, ga = m, gm
                return (0.5 * (a + b)) % 360.0
        raise ValueError("no cusp found")

    up = (asc - mc) % 360.0
    down = (mc + 180.0 - asc) % 360.0
    c11 = solve(mc, up, 1 / 3, False)
    c12 = solve(mc, up, 2 / 3, False)
    c2 = solve(asc, down, 2 / 3, True)
    c3 = solve(asc, down, 1 / 3, True)
    c = [asc, c2, c3, (mc + 180) % 360, 0.0, 0.0, 0.0, 0.0, 0.0, mc, c11, c12]
    for i in range(4, 9):
        c[i] = (c[(i + 6) % 12] + 180.0) % 360.0
    return c


def case(eph: SpiceKernel, t: Time, lat: float, lon: float) -> list[Any]:
    earth = eph["earth"]
    tt1, tt2 = J2000, float(t.tt) - J2000
    eps = float(erfa.obl06(tt1, tt2)) + float(erfa.nut06a(tt1, tt2)[1])
    ts = t.ts
    hour = 1 / 24
    before, after = ts.tt_jd(float(t.tt) - hour), ts.tt_jd(float(t.tt) + hour)
    bodies: dict[str, list[Any]] = {}
    for name, key in NAMES.items():
        e = earth.at(t).observe(eph[key]).apparent()
        blat, blon, _ = e.frame_latlon(almanac.ecliptic_frame)
        l0 = earth.at(before).observe(eph[key]).apparent().frame_latlon(almanac.ecliptic_frame)[1]
        l1 = earth.at(after).observe(eph[key]).apparent().frame_latlon(almanac.ecliptic_frame)[1]
        rate = (l1.degrees - l0.degrees + 180.0) % 360.0 - 180.0
        bodies[name] = [round(blon.degrees, 7), round(blat.degrees, 7), int(rate < 0)]
    gast_deg = float(t.gast) * 15.0
    ramc = math.radians((gast_deg + lon) % 360.0)
    asc, mc = angles(ramc, eps, math.radians(lat))
    cusps = placidus(ramc, eps, math.radians(lat), asc, mc)
    return [
        round(float(t.tt) - J2000, 9),
        round(float(t.delta_t), 4),
        lat,
        lon,
        round(gast_deg % 360.0, 9),
        round(math.degrees(eps), 9),
        bodies,
        round(asc, 7),
        round(mc, 7),
        [round(c, 7) for c in cusps],
    ]


def main() -> None:
    eph = SpiceKernel(str(RAW_DIR / "de440s.bsp"))
    ts = load.timescale(builtin=True)
    rng = np.random.default_rng(20261218)
    # 1900-01-02 to 2099-12-30, inside de440s.bsp and the app's DE440 chunks.
    days = rng.uniform(-36522.0, 36522.0, CASES)
    cases = []
    for i, d in enumerate(days):
        lat, lon = PLACES[i % len(PLACES)]
        cases.append(case(eph, ts.tt_jd(J2000 + float(d)), lat, lon))
    write_fixture(
        "astrology/charts.json",
        {
            "meta": meta(
                "astrology_reference.py",
                "JPL DE440 (de440s.bsp) reduced with Skyfield (Rhodes 2019); ERFA obl06 + nut06a; "
                "ascendant, midheaven and Placidus cusps by independent geometric solvers",
                note=(
                    "Each case: [tt, ΔT s, lat °, lon ° east, GAST °, true obliquity °, "
                    "{body: [apparent lon °, lat ° (true ecliptic and equinox of date), retrograde]}, "
                    "ASC °, MC °, Placidus cusps 1–12 °]."
                ),
            ),
            "cases": cases,
        },
    )
