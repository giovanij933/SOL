"""Barycentric state vectors straight from JPL DE440 (de440s.bsp) via jplephem.

DE440 is the reference for the planetary system barycentres, the Sun, the Earth and the Moon.
(Horizons' own planet *centres* are a different quantity; see horizons_parse.planet_centres.)

Output: tests/fixtures/de440/barycentric.json with states in km and km/s, ICRF, at seeded
random TDB epochs over 1900–2100 plus a few named epochs.
"""

from __future__ import annotations

import random
from typing import Any

import erfa
import numpy as np
from jplephem.spk import SPK

from ..paths import RAW_DIR
from .common import meta, write_fixture

SEED = 440
DAY_S = 86400.0

# Body name → chain of (centre, target) segments from the SSB (0) in de440s.bsp.
CHAINS: dict[str, list[tuple[int, int]]] = {
    "sun": [(0, 10)],
    "mercury": [(0, 1), (1, 199)],
    "venus": [(0, 2), (2, 299)],
    "emb": [(0, 3)],
    "earth": [(0, 3), (3, 399)],
    "moon": [(0, 3), (3, 301)],
    "mars-barycentre": [(0, 4)],
    "jupiter-barycentre": [(0, 5)],
    "saturn-barycentre": [(0, 6)],
    "uranus-barycentre": [(0, 7)],
    "neptune-barycentre": [(0, 8)],
    "pluto-barycentre": [(0, 9)],
}


def _jd(y: int, m: int, d: int, seconds: float = 0.0) -> tuple[float, float]:
    djm0, djm = erfa.cal2jd(y, m, d)
    return float(djm0 + djm), seconds / DAY_S


NAMED_EPOCHS = {
    "J2000": (2451545.0, 0.0),
    "2024-04-08T18:18:29 TDB (greatest eclipse)": _jd(2024, 4, 8, 18 * 3600 + 18 * 60 + 29),
    "1900-01-01": _jd(1900, 1, 1),
    "2100-12-31": _jd(2100, 12, 31),
}


def _state(kernel: SPK, chain: list[tuple[int, int]], jd1: float, jd2: float) -> np.ndarray:
    total = np.zeros(6)
    for centre, target in chain:
        pos, vel = kernel[centre, target].compute_and_differentiate(jd1, jd2)
        total[:3] += pos
        total[3:] += vel / DAY_S
    return total


def main() -> None:
    path = RAW_DIR / "de440s.bsp"
    kernel = SPK.open(str(path))
    rng = random.Random(SEED)
    epochs: list[tuple[str, float, float]] = [(k, a, b) for k, (a, b) in NAMED_EPOCHS.items()]
    lo, hi = _jd(1900, 1, 1)[0], _jd(2100, 12, 31)[0]
    while len(epochs) < 124:
        day = float(rng.randint(int(lo), int(hi) - 1)) + 0.5
        epochs.append(("", day, rng.random()))
    rows: list[dict[str, Any]] = []
    for label, jd1, jd2 in epochs:
        states = {
            name: [round(float(x), 4) for x in s[:3]] + [round(float(x), 10) for x in s[3:]]
            for name, chain in CHAINS.items()
            for s in [_state(kernel, chain, jd1, jd2)]
        }
        row: dict[str, Any] = {"tdb": [jd1, jd2], "states": states}
        if label:
            row["label"] = label
        rows.append(row)
    kernel.close()
    write_fixture(
        "de440/barycentric.json",
        {
            "meta": meta(
                "de440_vectors.py",
                "JPL DE440 (de440s.bsp, Park et al. 2021), evaluated with jplephem",
                note="states: [x, y, z (km), vx, vy, vz (km/s)], ICRF, origin SSB, TDB.",
            ),
            "bodies": list(CHAINS),
            "epochs": rows,
        },
    )
