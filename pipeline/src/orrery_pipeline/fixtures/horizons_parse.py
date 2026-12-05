"""Fixtures from JPL Horizons output (via the astronomy-engine test-data mirror).

Every table is subsampled deterministically (every k-th row) to keep the checked-in fixtures
small; the header provenance (target, centre, ephemeris source) is kept with each set.

Outputs (tests/fixtures/horizons/):
- topocentric.json  observer tables: astrometric + apparent RA/Dec and refracted/airless az/el
- jupiterMoons.json jovicentric state vectors of the Galilean moons (jup365)
- smallBodies.json  barycentric states of asteroids, a comet and Bennu (JPL small-body solutions)
- planetCentres.json barycentric states of planet *centres* (Horizons satellite ephemerides)
- axis.json         north-pole RA/Dec of planets, the Sun, the Moon and the Galilean moons
- magnitude.json    apparent magnitude, r, Δ and phase angle
- observerSite.json GCRS vector from a topocentric site to the geocentre
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .. import horizons
from ..paths import RAW_DIR
from .common import meta, write_fixture

GEN = RAW_DIR / "astronomy-engine" / "generate"
SOURCE = "JPL Horizons (files from the astronomy-engine test suite, MIT; data public domain)"


def _subsample(rows: list[Any], target: int) -> list[Any]:
    step = max(1, len(rows) // target)
    return rows[::step]


def _r(x: float, nd: int = 6) -> float:
    return round(x, nd)


def topocentric() -> dict[str, Any]:
    sets = []
    for path in sorted((GEN / "horizons").glob("*.txt")):
        hf = horizons.read(path)
        rows = horizons.observer(hf, 6)
        airless = "AIRLESS" in hf.get("Atmos refraction")
        step_minutes = int(hf.get("Step-size").split()[0])
        target = 100 if step_minutes < 1440 else 220  # sub-daily runs span only days
        sets.append(
            {
                "file": path.name,
                "target": hf.target,
                "ephemeris": hf.target_source,
                "site": horizons.observer_site(hf),
                "refraction": not airless,
                "columns": ["utc", "raJ2000", "decJ2000", "raApp", "decApp", "azDeg", "elDeg"],
                "rows": [[r.utc_iso, *r.values] for r in _subsample(rows, target)],
            }
        )
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note=(
                "Observer tables. raJ2000/decJ2000: astrometric (light-time corrected) ICRF. "
                "raApp/decApp: apparent, true equator and equinox of date (refracted unless "
                "refraction=false). az from north through east. Dates are UT (UTC from 1962, "
                "UT1 before)."
            ),
        ),
        "sets": sets,
    }


def _vector_set(path: Path, target_rows: int) -> dict[str, Any]:
    hf = horizons.read(path)
    rows = horizons.vectors(hf)
    return {
        "file": path.name,
        "target": hf.target,
        "center": hf.center,
        "ephemeris": hf.target_source,
        "columns": ["tdb", "posKm", "velKmS"],
        "rows": [
            [r.tdb.to_list(), [_r(x, 4) for x in r.pos_km], [_r(x, 9) for x in r.vel_km_s]]
            for r in _subsample(rows, target_rows)
        ],
    }


def jupiter_moons() -> dict[str, Any]:
    d = GEN / "jupiter_moons" / "horizons"
    return {
        "meta": meta("horizons_parse.py", SOURCE, note="Jovicentric ICRF states (km, km/s), TDB."),
        "sets": [_vector_set(d / f"jm{i}.txt", 160) for i in range(4)],
    }


def small_bodies() -> dict[str, Any]:
    names = ["Ceres", "Pallas", "Juno", "Vesta", "Bennu", "Halley"]
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note="Barycentric ICRF states (km, km/s), TDB, from JPL small-body solutions.",
        ),
        "sets": [_vector_set(GEN / "barystate" / f"{n}.txt", 120) for n in names],
    }


def planet_centres() -> dict[str, Any]:
    names = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
    sets = [_vector_set(GEN / "barystate" / f"{n}.txt", 120) for n in names]
    sets.append(_vector_set(GEN / "barystate" / "GeoMoon.txt", 200))
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note=(
                "Barycentric ICRF states of planet centres (km, km/s), TDB. Horizons derives "
                "centres from satellite ephemerides (mar097, jup365, sat441, ura111, nep097), "
                "so they differ from DE barycentres by the planet's reflex motion."
            ),
        ),
        "sets": sets,
    }


#: DE440 segment (centre, target) of each system barycentre in de440s.bsp.
_BARY = {"Mars": 4, "Jupiter": 5, "Saturn": 6, "Uranus": 7, "Neptune": 8}


def planet_reflex() -> dict[str, Any]:
    """Planet centre (Horizons) minus system barycentre (DE440): the reflex motion.

    Satellite theories enter the app only through this offset (planet centre = barycentre −
    Σ μᵢ ρᵢ) and through moon positions, so this checks them against JPL's satellite
    ephemerides with sub-metre resolution. Mars is included with a caveat: Horizons' mar097
    chain carries a constant ~118 km offset that is not reflex motion.
    """
    from jplephem.spk import SPK

    from ..paths import RAW_DIR

    kernel = SPK.open(str(RAW_DIR / "de440s.bsp"))
    sets = []
    for name, seg in _BARY.items():
        hf = horizons.read(GEN / "barystate" / f"{name}.txt")
        rows = horizons.vectors(hf)
        rows = _subsample(rows, 120)
        out = []
        for r in rows:
            pos, vel = kernel[0, seg].compute_and_differentiate(r.tdb.jd1, r.tdb.jd2)
            out.append(
                [
                    r.tdb.to_list(),
                    [_r(r.pos_km[i] - float(pos[i]), 4) for i in range(3)],
                    [_r(r.vel_km_s[i] - float(vel[i]) / 86400.0, 9) for i in range(3)],
                ]
            )
        sets.append(
            {
                "target": hf.target,
                "ephemeris": hf.target_source,
                "barycentre": f"DE440 body {seg}",
                "columns": ["tdb", "reflexKm", "reflexKmS"],
                "rows": out,
            }
        )
    kernel.close()
    return {
        "meta": meta(
            "horizons_parse.py",
            "JPL Horizons planet centres (astronomy-engine test files) minus JPL DE440 "
            "barycentres (de440s.bsp via jplephem)",
            note="reflex = centre − system barycentre, ICRF km and km/s, at Horizons epochs (TDB).",
        ),
        "sets": sets,
    }


def axis() -> dict[str, Any]:
    sets = []
    for path in sorted((GEN / "axis").glob("*.txt")):
        hf = horizons.read(path)
        rows = horizons.observer(hf, 3)  # JDUT, pole RA, pole Dec
        sets.append(
            {
                "file": path.name,
                "target": hf.target,
                "ephemeris": hf.target_source,
                "columns": ["utc", "poleRaDeg", "poleDecDeg"],
                "rows": [[r.utc_iso, r.values[1], r.values[2]] for r in _subsample(rows, 60)],
            }
        )
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note="North-pole RA/Dec (ICRF) from Horizons quantity 32 (IAU WGCCRE models).",
        ),
        "sets": sets,
    }


def magnitude() -> dict[str, Any]:
    sets = []
    for path in sorted((GEN / "magnitude").glob("*.txt")):
        if path.name.startswith("maxmag"):
            continue
        hf = horizons.read(path)
        rows = horizons.observer(hf, 7)
        sets.append(
            {
                "file": path.name,
                "target": hf.target,
                "columns": ["utc", "mag", "rAu", "deltaAu", "phaseDeg"],
                "rows": [
                    [r.utc_iso, r.values[0], r.values[2], r.values[4], r.values[6]]
                    for r in _subsample(rows, 150)
                    if r.values[0] is not None
                ],
            }
        )
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note="Horizons APmag (Mallama & Hilton 2018 models), heliocentric r, range Δ, S-T-O.",
        ),
        "sets": sets,
    }


def observer_site() -> dict[str, Any]:
    path = GEN / "topostate" / "Earth_N30_W80_1000m.txt"
    hf = horizons.read(path)
    s = _vector_set(path, 100)
    s["site"] = horizons.observer_site(hf)
    return {
        "meta": meta(
            "horizons_parse.py",
            SOURCE,
            note=(
                "Vector from the topocentric site to the geocentre (ICRF, km), TDB. Horizons "
                "uses EOP (UT1 and polar motion); the app neglects polar motion (≤ 15 m)."
            ),
        ),
        "sets": [s],
    }


def main() -> None:
    write_fixture("horizons/topocentric.json", topocentric())
    write_fixture("horizons/jupiterMoons.json", jupiter_moons())
    write_fixture("horizons/smallBodies.json", small_bodies())
    write_fixture("horizons/planetCentres.json", planet_centres())
    write_fixture("horizons/planetReflex.json", planet_reflex())
    write_fixture("horizons/axis.json", axis())
    write_fixture("horizons/magnitude.json", magnitude())
    write_fixture("horizons/observerSite.json", observer_site())
