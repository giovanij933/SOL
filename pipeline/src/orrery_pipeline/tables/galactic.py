"""The ICRS → galactic rotation, from ERFA's ``icrs2g`` (the Hipparcos definition).

Writes ``src/core/frames/generated/galactic.ts`` (the matrix) and
``tests/fixtures/galactic.json`` (places converted by ERFA itself, which the TypeScript
tests hold the matrix to). The Milky Way's map (data/milkyway.py) is in these coordinates.
"""

from __future__ import annotations

import math

import erfa
import numpy as np
import numpy.typing as npt

from .. import tsgen
from ..fixtures.common import write_fixture
from ..paths import SRC_DIR

F = npt.NDArray[np.float64]


def _unit(lon: float, lat: float) -> F:
    return np.array([math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat)])


def icrs_to_galactic() -> F:
    """Row-major: the rows are the galactic axes in ICRS (SOFA's convention)."""
    # The columns are the ICRS axes seen in galactic coordinates.
    axes = ((0.0, 0.0), (math.pi / 2, 0.0), (0.0, math.pi / 2))
    cols = [_unit(*(float(v) for v in erfa.icrs2g(ra, dec))) for ra, dec in axes]
    m = np.array(cols).T
    if np.max(np.abs(m @ m.T - np.eye(3))) > 1e-14:
        raise ValueError("ICRS → galactic: not a rotation")
    return m


def gen_matrix() -> None:
    m = icrs_to_galactic()
    rows = ",\n".join("  " + ", ".join(tsgen.num(float(v), 16) for v in r) for r in m)
    content = (
        tsgen.header(
            "ERFA icrs2g (the Hipparcos definition of galactic coordinates: ESA 1997, vol. 1, "
            "section 1.5.3), applied to the ICRS axes",
            "BSD-3-Clause (ERFA); derived from IAU SOFA",
            "src/orrery_pipeline/tables/galactic.py",
        )
        + "import type { Mat3 } from '../../math/mat3';\n\n"
        + "/** ICRS → galactic (row-major: the rows are the galactic axes in ICRS). */\n"
        + "export const ICRS_TO_GALACTIC: Mat3 = [\n"
        + rows
        + ",\n];\n"
    )
    tsgen.write(SRC_DIR / "core/frames/generated/galactic.ts", content)


def gen_fixture() -> None:
    rng = np.random.default_rng(20261214)
    places: list[dict[str, float]] = []
    # The galactic centre and poles by their ICRS places, then places spread over the sky.
    named = [(266.40499, -28.93617), (192.85948, 27.12825), (12.85948, -27.12825)]
    ra = [math.radians(a) for a, _ in named] + list(rng.uniform(0, 2 * math.pi, 60))
    dec = [math.radians(d) for _, d in named] + list(np.arcsin(rng.uniform(-1, 1, 60)))
    for a, d in zip(ra, dec, strict=True):
        lon, lat = (float(v) for v in erfa.icrs2g(a, d))
        places.append({"ra": float(a), "dec": float(d), "l": lon, "b": lat})
    write_fixture(
        "galactic.json",
        {
            "source": "ERFA icrs2g (pyerfa), the Hipparcos definition of galactic coordinates",
            "note": "ICRS (ra, dec) → galactic (l, b), radians",
            "places": places,
        },
    )


def main() -> None:
    gen_matrix()
    gen_fixture()
