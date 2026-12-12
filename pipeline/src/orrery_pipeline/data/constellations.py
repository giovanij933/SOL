"""Constellation figures and names: d3-celestial → ``public/data/constellations.json``.

d3-celestial (Olaf Frohn, BSD-3-Clause) draws each constellation's stick figure as
polylines of right ascension and declination (J2000, degrees, RA in [−180°, 180°]) and
gives each its IAU name, a label point and a rank, 1 to 3 from the major figures down.

Each vertex is snapped to a star of the naked-eye tier (``stars-0.bin``): the brightest
within ``SNAP_RADIUS_ARCSEC``, so a double star's line ends on its brighter component.
The lines then meet the drawn stars exactly, proper motion included, because the app
moves both together. 751 of the 757 distinct vertices lie within 1″ of their star
(d3-celestial rounds to 0.0001°). The other six, measured: five doubles whose vertex
d3-celestial puts on the fainter star, the line taking the brighter (ι Cancri 30.6″, Cor
Caroli 19.0″, α Centauri 15.5″, κ Boötis 13.3″, γ Delphini 9.3″), and ξ Ursae Majoris
(7.3″), which HYG places from a catalogue other than Hipparcos. A vertex with no star
within the radius fails the step rather than vanish.

Output (version 1):

.. code-block:: json

    {
      "version": 1,
      "source": "…",
      "stars": "stars-0.bin",
      "notice": "Copyright (c) 2015, Olaf Frohn …",
      "constellations": [
        {"id": "And", "name": "Andromeda", "rank": 1, "labels": [[0.75, 43.0]],
         "lines": [[12, 45, 99, 7], [3, 8]]}
      ]
    }

``lines`` are polylines of indices into ``stars-0.bin``; ``labels`` are label points (J2000
right ascension in [0°, 360°) and declination, degrees): Serpens, in two parts, has two.
"""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..paths import PUBLIC_DATA_DIR, RAW_DIR
from .stars import Star, read_hyg, tiers

LINES = RAW_DIR / "d3-celestial" / "constellations.lines.json"
NAMES = RAW_DIR / "d3-celestial" / "constellations.json"
#: d3-celestial's licence: BSD-3-Clause asks that its notice go with what is derived from it.
LICENCE = RAW_DIR / "d3-celestial" / "LICENSE"
#: A vertex takes the brightest naked-eye star within this angle (arcseconds).
SNAP_RADIUS_ARCSEC = 60.0
SOURCE = (
    "Stick figures, names and label points from d3-celestial by Olaf Frohn (BSD-3-Clause), "
    "vertices snapped to the stars of stars-0.bin (HYG v4.1)"
)

Vec3 = tuple[float, float, float]


@dataclass
class Figure:
    """One constellation: its name, rank, label points and polylines of (RA, Dec) degrees."""

    id: str
    name: str = ""
    rank: int = 3
    labels: list[tuple[float, float]] = field(default_factory=list)
    lines: list[list[tuple[float, float]]] = field(default_factory=list)


def _unit(ra: float, dec: float) -> Vec3:
    cd = math.cos(dec)
    return (cd * math.cos(ra), cd * math.sin(ra), math.sin(dec))


def _angle_arcsec(a: Vec3, b: Vec3) -> float:
    # atan2 of |a × b| and a · b: accurate for tiny angles, where acos is not.
    cx = a[1] * b[2] - a[2] * b[1]
    cy = a[2] * b[0] - a[0] * b[2]
    cz = a[0] * b[1] - a[1] * b[0]
    dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    return math.degrees(math.atan2(math.sqrt(cx * cx + cy * cy + cz * cz), dot)) * 3600


def read_figures(lines: dict[str, Any], names: dict[str, Any]) -> list[Figure]:
    """d3-celestial's two GeoJSON files → figures by id (parts sharing an id merged)."""
    figures: dict[str, Figure] = {}
    for feature in lines["features"]:
        fig = figures.setdefault(feature["id"], Figure(feature["id"]))
        for line in feature["geometry"]["coordinates"]:
            fig.lines.append([(float(ra), float(dec)) for ra, dec in line])
    for feature in names["features"]:
        fig = figures.setdefault(feature["id"], Figure(feature["id"]))
        props = feature["properties"]
        fig.name = str(props["name"])
        fig.rank = int(props["rank"])
        ra, dec = feature["geometry"]["coordinates"]
        fig.labels.append((float(ra) % 360.0, float(dec)))
    return [figures[k] for k in sorted(figures)]


@dataclass(frozen=True)
class Snap:
    index: int
    """Index in the star tier."""
    arcsec: float
    """Angle from the vertex to the star."""
    nearest: int
    """The nearest star, when it is not the one chosen (a fainter companion), else ``index``."""


class Snapper:
    """Finds, for a sky position, the brightest star of `stars` within the snap radius."""

    def __init__(self, stars: Sequence[Star], radius_arcsec: float = SNAP_RADIUS_ARCSEC) -> None:
        self.stars = stars
        self.radius = radius_arcsec
        self.units = [_unit(s.ra, s.dec) for s in stars]
        # Bins of 1° in declination keep the search to a strip of the sky.
        self.bins: dict[int, list[int]] = {}
        for i, s in enumerate(stars):
            self.bins.setdefault(math.floor(math.degrees(s.dec)), []).append(i)

    def snap(self, ra_deg: float, dec_deg: float) -> Snap:
        u = _unit(math.radians(ra_deg), math.radians(dec_deg))
        band = math.floor(dec_deg)
        found: list[tuple[float, int]] = []
        for b in (band - 1, band, band + 1):
            for i in self.bins.get(b, ()):
                d = _angle_arcsec(u, self.units[i])
                if d <= self.radius:
                    found.append((d, i))
        if not found:
            raise ValueError(
                f"no star of the tier within {self.radius}″ of RA {ra_deg}°, Dec {dec_deg}°"
            )
        nearest = min(found)[1]
        # Brightest first; equal magnitudes, the nearer.
        d, best = min(found, key=lambda f: (self.stars[f[1]].vmag, f[0]))
        return Snap(best, d, nearest)


def build(
    figures: Sequence[Figure], stars: Sequence[Star], notice: str = ""
) -> tuple[dict[str, Any], list[Snap]]:
    """The output document, and every distinct vertex's snap (for the report and tests).

    `notice` is d3-celestial's licence, copied into the document whole.
    """
    snapper = Snapper(stars)
    snaps: dict[tuple[float, float], Snap] = {}
    out: list[dict[str, Any]] = []
    for fig in figures:
        if not fig.name or not fig.labels:
            raise ValueError(f"{fig.id}: no name or label point")
        polylines: list[list[int]] = []
        for line in fig.lines:
            indices: list[int] = []
            for ra, dec in line:
                key = (ra, dec)
                if key not in snaps:
                    snaps[key] = snapper.snap(ra, dec)
                i = snaps[key].index
                if not indices or indices[-1] != i:
                    indices.append(i)
            if len(indices) < 2:
                raise ValueError(f"{fig.id}: a line collapses onto one star")
            polylines.append(indices)
        out.append(
            {
                "id": fig.id,
                "name": fig.name,
                "rank": fig.rank,
                "labels": [[round(ra, 4), round(dec, 4)] for ra, dec in fig.labels],
                "lines": polylines,
            }
        )
    doc = {
        "version": 1,
        "source": SOURCE,
        "stars": "stars-0.bin",
        "notice": notice,
        "constellations": out,
    }
    return doc, list(snaps.values())


def main(lines_path: Path = LINES, names_path: Path = NAMES, licence: Path = LICENCE) -> None:
    stars = tiers(read_hyg())[0]
    figures = read_figures(
        json.loads(lines_path.read_text(encoding="utf-8")),
        json.loads(names_path.read_text(encoding="utf-8")),
    )
    doc, snaps = build(figures, stars, licence.read_text(encoding="utf-8").strip())
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    (PUBLIC_DATA_DIR / "constellations.json").write_text(
        json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    worst = sorted((s.arcsec for s in snaps), reverse=True)
    close = sum(1 for s in snaps if s.arcsec < 1.0)
    print(
        f"constellations.json: {len(doc['constellations'])} figures, {len(snaps)} vertices "
        f"({close} within 1″ of their star; largest {', '.join(f'{w:.1f}″' for w in worst[:4])})"
    )
    for s in snaps:
        if s.nearest != s.index:
            near, best = stars[s.nearest], stars[s.index]
            print(
                f"  a vertex takes HYG {best.hyg_id} (V {best.vmag}), not the nearer "
                f"HYG {near.hyg_id} (V {near.vmag})"
            )
