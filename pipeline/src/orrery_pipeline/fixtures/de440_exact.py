"""DE440 states at full precision, where the precision tier's chunks are easiest to get wrong.

jplephem's barycentric states (km, km/s; ICRF; TDB) of the bodies in de440_vectors.CHAINS,
unrounded, at:

- seeded random instants over 1900–2100;
- each side of, and on, the edges between chunks (de/chunks.py: every 3680 days), and the
  first and last instants the chunks cover;
- each side of, and on, the edges between the Moon's 4-day records inside a chunk.

Output: tests/fixtures/de440/exact.json, which src/ephemeris/providers/de440.ts must match
to 1 mm (tests/accuracy/precision.test.ts).
"""

from __future__ import annotations

import random
from typing import Any

from jplephem.spk import SPK

from ..de.chunks import FIRST, LAST, SOURCE, SPAN_DAYS
from .common import meta, write_fixture
from .de440_vectors import CHAINS, _jd, _state

SEED = 4400
#: 1e-6 day (86 ms) from an edge: well inside the records on either side.
NUDGE = 1e-6


def epochs(start: float) -> list[tuple[str, float, float]]:
    out: list[tuple[str, float, float]] = []

    def around(label: str, edge: float) -> None:
        out.append((f"{label} − 86 ms", edge - 1.0, 1.0 - NUDGE))
        out.append((label, edge, 0.0))
        out.append((f"{label} + 86 ms", edge, NUDGE))

    first = start + FIRST * SPAN_DAYS
    end = start + (LAST + 1) * SPAN_DAYS
    out.append(("first instant covered", first, 0.0))
    out.append(("last instant covered − 86 ms", end - 1.0, 1.0 - NUDGE))
    for index in (13, 21):
        edge = start + index * SPAN_DAYS
        around(f"start of chunk {index}", edge)
        around(f"Moon record edge in chunk {index}", edge + 4.0 * 37)
    rng = random.Random(SEED)
    lo, hi = _jd(1900, 1, 1)[0], _jd(2101, 1, 1)[0]
    while len(out) < 160:
        out.append(("", float(rng.randint(int(lo), int(hi) - 1)) + 0.5, rng.random()))
    return out


def main() -> None:
    kernel = SPK.open(str(SOURCE))
    try:
        start = float(kernel[0, 10].start_jd)
        rows: list[dict[str, Any]] = []
        for label, jd1, jd2 in epochs(start):
            states = {
                name: [float(x) for x in _state(kernel, chain, jd1, jd2)]
                for name, chain in CHAINS.items()
            }
            row: dict[str, Any] = {"tdb": [jd1, jd2], "states": states}
            if label:
                row["label"] = label
            rows.append(row)
    finally:
        kernel.close()
    write_fixture(
        "de440/exact.json",
        {
            "meta": meta(
                "de440_exact.py",
                "JPL DE440 (de440s.bsp, Park et al. 2021), evaluated with jplephem",
                note="states: [x, y, z (km), vx, vy, vz (km/s)], ICRF, origin SSB, TDB; "
                "unrounded. Chunk edges every 3680 days from DE440's start.",
            ),
            "bodies": list(CHAINS),
            "epochs": rows,
        },
    )
