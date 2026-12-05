"""Event fixtures from USNO tables (via the astronomy-engine test-data mirror).

Outputs (tests/fixtures/usno/):
- riseset.json   Sun/Moon rise and set times (USNO "Rise/Set/Transit tables", minute precision)
- twilight.json  civil/nautical/astronomical dawn and dusk (USNO)
- moonPhases.json new/first quarter/full/last quarter instants 1900–2100 (USNO)
- seasons.json   equinoxes, solstices, perihelion, aphelion 1900–2100 (USNO)
- apsides.json   lunar perigee/apogee and Earth perihelion/aphelion with distances
- oppositions.json planet oppositions in 2018
"""

from __future__ import annotations

from typing import Any

from ..paths import RAW_DIR
from .common import meta, write_fixture

GEN = RAW_DIR / "astronomy-engine" / "generate"
SOURCE = "US Naval Observatory tables (files from the astronomy-engine test suite)"


def _in_range(iso: str) -> bool:
    return "1900" <= iso[:4] <= "2100"


def riseset() -> dict[str, Any]:
    rows: list[list[Any]] = []
    for line in (GEN / "riseset" / "riseset.txt").read_text().splitlines():
        parts = line.split()
        if len(parts) != 5:
            continue
        body, lon, lat, iso, kind = parts
        rows.append([body, float(lat), float(lon), iso, kind])
    return {
        "meta": meta(
            "usno.py",
            SOURCE,
            note=(
                "USNO convention: upper limb on a sea-level horizon with 34′ refraction; "
                "times rounded to the minute (UTC). columns: body, latDeg, lonDeg, utc, r|s."
            ),
        ),
        "rows": rows,
    }


def twilight() -> dict[str, Any]:
    rows: list[list[Any]] = []
    for line in (GEN / "riseset" / "twilight.txt").read_text().splitlines():
        parts = line.split()
        if len(parts) != 9:
            continue
        lat, lon, start, *events = parts
        rows.append([float(lat), float(lon), start, *events])
    return {
        "meta": meta(
            "usno.py",
            SOURCE,
            note=(
                "columns: latDeg, lonDeg, searchStartUtc, astronomicalDawn, nauticalDawn, "
                "civilDawn, civilDusk, nauticalDusk, astronomicalDusk (Sun centre at −18°, "
                "−12°, −6°; geometric altitude; minute precision)."
            ),
        ),
        "rows": rows,
    }


def moon_phases() -> dict[str, Any]:
    rows: list[list[Any]] = []
    for line in (GEN / "moonphase" / "moonphases.txt").read_text().splitlines():
        parts = line.split()
        if len(parts) != 2 or not _in_range(parts[1]):
            continue
        rows.append([int(parts[0]), parts[1].replace(":00.000Z", "Z")])
    return {
        "meta": meta(
            "usno.py",
            SOURCE,
            note="columns: quarter (0 new, 1 first quarter, 2 full, 3 last quarter), utc.",
        ),
        "rows": rows,
    }


def seasons() -> dict[str, Any]:
    rows = []
    for line in (GEN / "seasons" / "seasons.txt").read_text().splitlines():
        parts = line.split()
        if len(parts) == 2 and _in_range(parts[0]):
            rows.append([parts[0], parts[1]])
    return {
        "meta": meta("usno.py", SOURCE, note="columns: utc, event (minute precision)."),
        "rows": rows,
    }


def apsides() -> dict[str, Any]:
    def read(name: str) -> list[list[Any]]:
        out = []
        for line in (GEN / "apsides" / name).read_text().splitlines():
            parts = line.split()
            if len(parts) == 3:
                out.append([int(parts[0]), parts[1], float(parts[2])])
        return out

    return {
        "meta": meta(
            "usno.py",
            "Lunar apsides and Earth perihelion/aphelion (astronomy-engine test suite; "
            "lunar data from Fred Espenak's tables, Earth from USNO)",
            note=(
                "columns: kind (0 perigee/perihelion, 1 apogee/aphelion), utc, distance "
                "(Moon: km; Earth: au)."
            ),
        ),
        "moon": read("moon.txt"),
        "earth": read("earth.txt"),
    }


def oppositions() -> dict[str, Any]:
    rows = []
    for line in (GEN / "longitude" / "opposition_2018.txt").read_text().splitlines():
        parts = line.split()
        if len(parts) == 2:
            rows.append([parts[0], parts[1]])
    return {
        "meta": meta(
            "usno.py",
            "Planet oppositions 2018 (astronomy-engine test suite)",
            note="columns: utc, planet",
        ),
        "rows": rows,
    }


def main() -> None:
    write_fixture("usno/riseset.json", riseset())
    write_fixture("usno/twilight.json", twilight())
    write_fixture("usno/moonPhases.json", moon_phases())
    write_fixture("usno/seasons.json", seasons())
    write_fixture("usno/apsides.json", apsides())
    write_fixture("usno/oppositions.json", oppositions())
