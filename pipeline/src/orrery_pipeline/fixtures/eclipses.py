"""Eclipse fixtures from Fred Espenak's NASA catalogues (via the astronomy-engine mirror).

Outputs (tests/fixtures/eclipses/):
- solar.json        every solar eclipse 1901–2100: greatest eclipse (TD), ΔT, type, γ,
                    magnitude, geographic position, path width and central duration
- lunar.json        every lunar eclipse 1901–2100: greatest eclipse (UT), type, γ, magnitudes,
                    partial/total semi-durations
- localSolar.json   local circumstances (contacts, altitudes) from EclipseWise
"""

from __future__ import annotations

import re
from typing import Any

from ..paths import RAW_DIR
from .common import meta, write_fixture

ECL = RAW_DIR / "astronomy-engine" / "generate" / "eclipse"
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
TAG_RE = re.compile(r"<[^>]+>")


def _iso(year: str, mon: str, day: str, hms: str) -> str:
    return f"{year}-{MONTHS.index(mon) + 1:02d}-{day}T{hms}Z"


def _latlon(tok: str) -> float:
    value = float(tok[:-1])
    return -value if tok[-1] in "SW" else value


def _float(tok: str) -> float | None:
    try:
        return float(tok)
    except ValueError:
        return None


def _duration_s(tok: str) -> float | None:
    m = re.fullmatch(r"(\d+)m(\d+)s", tok)
    return int(m[1]) * 60 + int(m[2]) if m else None


def solar() -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    for name in ("se1901.html", "se2001.html"):
        text = TAG_RE.sub("", (ECL / name).read_text(errors="replace"))
        for line in text.splitlines():
            if not re.match(r"\s*\d{5}\s+\d{4} [A-Z][a-z]{2} \d{2}", line):
                continue
            t = line.split()
            row: dict[str, Any] = {
                "td": _iso(t[1], t[2], t[3], t[4]),
                "deltaT": float(t[5]),
                "saros": int(t[7]),
                "type": t[8][0],
                "gamma": float(t[9]),
                "magnitude": float(t[10]),
                "latDeg": _latlon(t[11]),
                "lonDeg": _latlon(t[12]),
                "sunAltDeg": float(t[13]),
            }
            if len(t) >= 17:
                row["pathWidthKm"] = _float(t[15])
                row["centralDurationS"] = _duration_s(t[16])
            rows.append(row)
    return {
        "meta": meta(
            "eclipses.py",
            "Fred Espenak, NASA GSFC, Five Millennium Catalog of Solar Eclipses (archived "
            "pages in the astronomy-engine test suite)",
            note=(
                "td = Terrestrial Dynamical Time of greatest eclipse (seconds precision); "
                "type T total, A annular, H hybrid, P partial; lat/lon of greatest eclipse."
            ),
        ),
        "rows": rows,
    }


def lunar() -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    for name in ("le1901.html", "le2001.html"):
        text = TAG_RE.sub("", (ECL / name).read_text(errors="replace"))
        for line in text.splitlines():
            if not re.match(r"\s*\d{4} [A-Z][a-z]{2} \d{2}\s+\d{2}:\d{2}\s+[NPT]", line):
                continue
            t = line.split()

            def minutes(tok: str) -> float | None:
                return float(tok[:-1]) if tok.endswith("m") else None

            rows.append(
                {
                    "ut": _iso(t[0], t[1], t[2], t[3]),
                    "type": t[4][0],
                    "saros": int(t[5]),
                    "gamma": float(t[6]),
                    "penumbralMag": float(t[7]),
                    "umbralMag": float(t[8]),
                    "partialSemiDurationMin": minutes(t[9]),
                    "totalSemiDurationMin": minutes(t[10]),
                }
            )
    return {
        "meta": meta(
            "eclipses.py",
            "Fred Espenak, NASA GSFC, lunar eclipse catalog 1901–2100 (archived pages in the "
            "astronomy-engine test suite)",
            note="ut = UT of greatest eclipse to the minute; type N penumbral, P partial, T total.",
        ),
        "rows": rows,
    }


def local_solar() -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    for line in (ECL / "local_solar_eclipse.txt").read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        t = line.split()
        lat, lon, kind = float(t[0]), float(t[1]), t[2]
        ev = t[3:]

        def at(i: int, ev: list[str] = ev) -> list[Any] | None:
            return None if ev[2 * i] == "-" else [ev[2 * i], float(ev[2 * i + 1])]

        rows.append(
            {
                "latDeg": lat,
                "lonDeg": lon,
                "kind": kind,
                "partialBegin": at(0),
                "totalBegin": at(1),
                "peak": at(2),
                "totalEnd": at(3),
                "partialEnd": at(4),
            }
        )
    return {
        "meta": meta(
            "eclipses.py",
            "EclipseWise local circumstances (Fred Espenak), via the astronomy-engine test suite",
            note="Each event is [utc, sun altitude deg]; totalBegin/totalEnd null for partials.",
        ),
        "rows": rows,
    }


def main() -> None:
    write_fixture("eclipses/solar.json", solar())
    write_fixture("eclipses/lunar.json", lunar())
    write_fixture("eclipses/localSolar.json", local_solar())
