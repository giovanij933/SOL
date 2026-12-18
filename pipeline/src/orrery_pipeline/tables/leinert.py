"""Leinert et al. (1998), "The 1997 reference of diffuse night sky brightness" (A&AS 127, 1).

Two of its tables, from transcriptions pinned in the manifest (the paper's own site cannot be
reached from where the pipeline was built; ADR-0007):

* Table 17, the zodiacal light at 500 nm seen from 1 au, by helioecliptic longitude λ − λ☉
  and ecliptic latitude β, in 10⁻⁸ W m⁻² sr⁻¹ µm⁻¹. EXOSIMS's copy is the source; skysim's,
  made independently, must agree with it on every cell, and Muno459/twilight's Table 16 (the
  same table in S10☉, the paper's own unit) must agree once multiplied by 1.28, the paper's
  factor between the two. Eight cells within about 15° of the Sun are blank in the paper.
  The β = 90° column is the ecliptic pole's 77 from the table's caption, as EXOSIMS has it.
* Table 35, the Pioneer 10 background starlight at 440 nm (Toller 1981) in galactic cells,
  in S10☉: the light of stars fainter than about magnitude 6.5 (and the diffuse galactic
  light) seen from beyond 2.8 au, where no zodiacal light is left. Only Muno459/twilight
  transcribes it (from the publisher's page scan, with its caveats); 28 cells are blank.

Writes ``src/core/optics/generated/zodiacal.ts`` and ``tests/fixtures/leinert1998.json``.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt

from .. import tsgen
from ..fixtures.common import write_fixture
from ..manifest import TWILIGHT as TWILIGHT_COMMIT
from ..paths import RAW_DIR, SRC_DIR

F = npt.NDArray[np.float64]

EXOSIMS = RAW_DIR / "leinert1998/table17-exosims.txt"
SKYSIM = RAW_DIR / "leinert1998/zodiacal-skysim.py"
TWILIGHT = RAW_DIR / "leinert1998/tables-twilight.json"

#: The table's axes (degrees): rows λ − λ☉, columns β (the pole from the caption).
DLON_DEG = (0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180)
BETA_DEG = (0, 5, 10, 15, 20, 25, 30, 45, 60, 75, 90)
#: Leinert's factor between Table 16 (S10☉) and Table 17 (10⁻⁸ W m⁻² sr⁻¹ µm⁻¹) at 500 nm.
TABLE17_PER_S10 = 1.28
#: EXOSIMS marks the blank cells so.
EXOSIMS_BLANK = 1e6


def read_exosims(path: Path = EXOSIMS) -> F:
    """Table 17 as EXOSIMS has it: 19 rows (λ − λ☉) × 11 columns (β), NaN where blank."""
    rows = [
        [float(x) for x in line.split()] for line in path.read_text().splitlines() if line.strip()
    ]
    t = np.array(rows, dtype=np.float64)
    if t.shape != (len(DLON_DEG), len(BETA_DEG)):
        raise ValueError(f"EXOSIMS table: shape {t.shape}")
    t[t >= EXOSIMS_BLANK] = np.nan
    return t


def _array_literal(src: str, name: str) -> F:
    """A numeric ``np.array`` literal assigned to ``name`` in a Python source, read as text."""
    m = re.search(rf"^{name} = np\.array\(\s*(\[.*?\])\s*\)", src, re.S | re.M)
    if m is None:
        raise ValueError(f"{name} not found")
    body = m.group(1)
    if not re.fullmatch(r"[\s\[\],\d.eE+-]*", body):
        raise ValueError(f"{name}: unexpected characters")
    return np.array(json.loads(re.sub(r",\s*\]", "]", body)), dtype=np.float64)


def read_skysim(path: Path = SKYSIM) -> F:
    """Table 17 as skysim has it (no pole column; blanks are 0), NaN where blank."""
    src = path.read_text()
    beta = _array_literal(src, "_zodi_beta")
    lon = _array_literal(src, "_zodi_lon")
    flux = _array_literal(src, "_zodi_flux")
    if tuple(beta) != BETA_DEG[:-1] or tuple(lon) != DLON_DEG:
        raise ValueError("skysim table: unexpected axes")
    flux[flux == 0] = np.nan
    return flux


def read_twilight(path: Path = TWILIGHT) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text())
    return data


def table16(t: dict[str, Any]) -> F:
    """Table 16 (S10☉) transposed to Table 17's layout, NaN where blank."""
    z = t["zodiacal"]
    if tuple(z["dlon_grid_deg"]) != DLON_DEG or tuple(z["lat_grid_deg"]) != BETA_DEG[:-1]:
        raise ValueError("Table 16: unexpected axes")
    v = np.array(z["values_s10"], dtype=np.float64).T
    v[v < 0] = np.nan
    return v


def zodiacal_table() -> F:
    """Table 17, checked against the two other transcriptions (raises if they disagree)."""
    t17 = read_exosims()
    sky = read_skysim()
    if not np.array_equal(np.isnan(t17[:, :-1]), np.isnan(sky)):
        raise ValueError("EXOSIMS and skysim disagree on the blank cells")
    ok = ~np.isnan(sky)
    if not np.array_equal(t17[:, :-1][ok], sky[ok]):
        raise ValueError("EXOSIMS and skysim disagree on a value")
    t16 = table16(read_twilight())
    if not np.array_equal(np.isnan(t16), np.isnan(sky)):
        raise ValueError("Table 16 and Table 17 disagree on the blank cells")
    ratio = t17[:, :-1][ok] / (t16[ok] * TABLE17_PER_S10)
    if np.max(np.abs(ratio - 1)) > 0.02:
        raise ValueError(
            f"Table 16 × 1.28 is not Table 17: worst ratio {ratio.min()}–{ratio.max()}"
        )
    if not np.all(t17[:, -1] == 77):
        raise ValueError("the pole column is not the caption's 77")
    return t17


def gen_zodiacal() -> None:
    t = zodiacal_table()
    rows = ",\n".join(
        "  [" + ", ".join("null" if np.isnan(v) else tsgen.num(float(v)) for v in row) + "]"
        for row in t
    )
    content = (
        tsgen.header(
            "Leinert et al. 1998, A&AS 127, 1, Table 17 (EXOSIMS's transcription, checked "
            "against skysim's and against Table 16 × 1.28)",
            "BSD-3-Clause transcriptions of published measurements",
            "src/orrery_pipeline/tables/leinert.py",
        )
        + "/** λ − λ☉, the rows (degrees). */\n"
        + f"export const ZODIACAL_DLON_DEG = [{', '.join(map(str, DLON_DEG))}] as const;\n\n"
        + "/** Ecliptic latitude β, the columns (degrees); 90 is the pole, from the caption. */\n"
        + f"export const ZODIACAL_BETA_DEG = [{', '.join(map(str, BETA_DEG))}] as const;\n\n"
        + "/** Table 17 ÷ Table 16: 10⁻⁸ W m⁻² sr⁻¹ µm⁻¹ at 500 nm per S10☉. */\n"
        + f"export const TABLE17_PER_S10 = {TABLE17_PER_S10};\n\n"
        + "/**\n"
        + " * The zodiacal light at 500 nm seen from 1 au, annually averaged, in 10⁻⁸ W m⁻² sr⁻¹ µm⁻¹,\n"
        + " * by row (λ − λ☉) and column (β); null where the paper leaves the cell blank.\n"
        + " */\n"
        + "export const ZODIACAL_500NM: readonly (readonly (number | null)[])[] = [\n"
        + rows
        + ",\n];\n"
    )
    tsgen.write(SRC_DIR / "core/optics/generated/zodiacal.ts", content)


def starlight_table() -> dict[str, Any]:
    """Table 35 with its axes; None where blank."""
    s = read_twilight()["starlight"]
    values = [[None if v < 0 else v for v in row] for row in s["values_s10"]]
    lat, lon = s["gal_lat_grid_deg"], s["gal_lon_grid_deg"]
    if len(values) != len(lat) or any(len(r) != len(lon) for r in values):
        raise ValueError("Table 35: unexpected shape")
    if sum(v is None for r in values for v in r) != 28:
        raise ValueError("Table 35: expected 28 blank cells")
    return {"latDeg": lat, "lonDeg": lon, "s10": values}


def gen_fixture() -> None:
    write_fixture(
        "leinert1998.json",
        {
            "source": (
                "Leinert et al. 1998, A&AS 127, 1: Table 35 (Pioneer 10 background starlight at "
                "440 nm, from Toller 1981), as transcribed by Muno459/twilight "
                f"(commit {TWILIGHT_COMMIT}) from the publisher's page scan"
            ),
            "note": (
                "S10☉ (solar-type stars of V = 10 per square degree) at 440 nm, at each "
                "galactic (lon, lat) node; null where Pioneer did not map. Stars brighter than "
                "about 6.5 were taken out with a catalogue of 12457 stars; the diffuse galactic "
                "light is in."
            ),
            "brightStarsRemoved": 12457,
            "starlight": starlight_table(),
        },
    )


def main() -> None:
    gen_zodiacal()
    gen_fixture()
