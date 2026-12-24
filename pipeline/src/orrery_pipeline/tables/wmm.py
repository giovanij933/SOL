"""The World Magnetic Model 2025 (NOAA NCEI and the British Geological Survey).

Phones' compasses point to magnetic north; the sky is laid out from true north. The angle
between them, the magnetic declination, is up to about 20° where people live (more near the
magnetic poles). The WMM gives it from a spherical-harmonic expansion of degree and order 12,
with a linear secular variation, valid 2025.0–2030.0.

NOAA's own site cannot be reached from where the pipeline was built (ADR-0007): the
coefficients come from two independent copies pinned in the manifest, which must agree on
every number, and the test values are NOAA's file of the same release.

Writes ``src/core/geomag/generated/wmm2025.ts`` and ``tests/fixtures/geomag/wmm2025.json``.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .. import tsgen
from ..fixtures.common import write_fixture
from ..paths import RAW_DIR, SRC_DIR

COF = RAW_DIR / "wmm/WMM2025.COF"
COF_CHECK = RAW_DIR / "wmm/WMM2025-check.COF"
TEST_VALUES = RAW_DIR / "wmm/WMM2025_TEST_VALUES.txt"

#: Degree and order of the main field.
N_MAX = 12
EPOCH = 2025.0
#: The model's stated end of validity (decimal year).
VALID_UNTIL = 2030.0

Row = tuple[int, int, float, float, float, float]


def read_cof(path: Path) -> tuple[float, str, list[Row]]:
    """Epoch, model name and rows (n, m, g, h, ġ, ḣ) of a WMM ``.COF`` file, in (n, m) order."""
    lines = path.read_text(encoding="latin-1").splitlines()
    head = lines[0].split()
    epoch, name = float(head[0]), head[1]
    rows: list[Row] = []
    for line in lines[1:]:
        f = line.split()
        if len(f) == 6:
            n, m = int(f[0]), int(f[1])
            g, h, gd, hd = (float(x) for x in f[2:])
            rows.append((n, m, g, h, gd, hd))
        elif not (f and set(line.strip()) == {"9"}):
            raise ValueError(f"{path.name}: unexpected line {line!r}")
    want = [(n, m) for n in range(1, N_MAX + 1) for m in range(n + 1)]
    if [(r[0], r[1]) for r in rows] != want:
        raise ValueError(f"{path.name}: rows are not n = 1..{N_MAX}, m = 0..n in order")
    if any(r[1] == 0 and (r[3] != 0 or r[5] != 0) for r in rows):
        raise ValueError(f"{path.name}: h or ḣ non-zero for m = 0")
    return epoch, name, rows


def read_test_values(path: Path = TEST_VALUES) -> list[dict[str, float]]:
    """NOAA's test points: date, height, place and the field's elements there."""
    out: list[dict[str, float]] = []
    for line in path.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        f = [float(x) for x in line.split()]
        if len(f) != 18:
            raise ValueError(f"test values: {len(f)} fields in {line!r}")
        out.append(
            {
                "year": f[0],
                "heightKm": f[1],
                "latDeg": f[2],
                "lonDeg": f[3],
                "declDeg": f[4],
                "inclDeg": f[5],
                "hNt": f[6],
                "xNt": f[7],
                "yNt": f[8],
                "zNt": f[9],
                "fNt": f[10],
                "declDotDegPerYear": f[11],
            }
        )
    return out


def load() -> tuple[float, str, list[Row]]:
    """The coefficients, after checking both copies agree on every number."""
    epoch, name, rows = read_cof(COF)
    epoch2, name2, rows2 = read_cof(COF_CHECK)
    if (epoch, name, rows) != (epoch2, name2, rows2):
        raise ValueError("the two copies of WMM2025.COF differ")
    if epoch != EPOCH or name != "WMM-2025":
        raise ValueError(f"unexpected model {name} at {epoch}")
    return epoch, name, rows


def main() -> None:
    epoch, name, rows = load()

    def column(k: int) -> str:
        return ", ".join(tsgen.num(r[k]) for r in rows)

    content = tsgen.header(
        f"{name} coefficients (NOAA NCEI / BGS), two independent copies that agree",
        "Public domain (NOAA NCEI / British Geological Survey)",
        "src/orrery_pipeline/tables/wmm.py",
    ) + (
        "/**\n"
        f" * The World Magnetic Model {int(epoch)}: Schmidt semi-normalized Gauss coefficients\n"
        f" * (nT) and their yearly rates (nT/yr), degree and order 1..{N_MAX}, in the order\n"
        " * (n, m) = (1, 0), (1, 1), (2, 0), (2, 1), (2, 2), … Valid from the epoch to\n"
        " * `validUntil` (decimal years).\n"
        " */\n"
        "export const WMM2025 = {\n"
        f"  epoch: {tsgen.num(epoch)},\n"
        f"  validUntil: {tsgen.num(VALID_UNTIL)},\n"
        f"  nMax: {N_MAX},\n"
        f"  g: [{column(2)}] as readonly number[],\n"
        f"  h: [{column(3)}] as readonly number[],\n"
        f"  gDot: [{column(4)}] as readonly number[],\n"
        f"  hDot: [{column(5)}] as readonly number[],\n"
        "} as const;\n"
    )
    tsgen.write(SRC_DIR / "core/geomag/generated/wmm2025.ts", content)

    points: list[dict[str, Any]] = list(read_test_values())
    write_fixture(
        "geomag/wmm2025.json",
        {
            "generator": "pipeline/src/orrery_pipeline/tables/wmm.py",
            "source": "WMM2025_TEST_VALUES.txt (NOAA NCEI / BGS), the model's official test values",
            "note": "X north, Y east, Z down (nT), geodetic; D and I in degrees as printed (2 decimals)",
            "points": points,
        },
    )
