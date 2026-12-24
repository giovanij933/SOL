"""Generate TypeScript tables from authoritative machine-readable sources.

* IAU 2000B nutation series  ← ERFA ``nut00b.c`` (BSD-3, derived from IAU SOFA)
* TAI−UTC table              ← IERS ``Leap_Second.dat`` + ERFA ``dat.c`` (1960–1971 drift terms)
* ΔT = TT − UT1 table        ← IERS EOP C04 (1962→) + IERS Bulletin A (recent + predictions)
* Zodiacal light table       ← Leinert et al. 1998, Table 17 (tables/leinert.py)
* ICRS → galactic rotation   ← ERFA ``icrs2g`` (tables/galactic.py)
* World Magnetic Model 2025  ← NOAA NCEI / BGS coefficients (tables/wmm.py)
"""

from __future__ import annotations

import re
import tarfile
from pathlib import Path

import erfa

from .. import tsgen
from ..paths import RAW_DIR, SRC_DIR

ERFA_SRC = "pyerfa-2.0.1.5/liberfa/erfa/src"


def _erfa_file(name: str) -> str:
    with tarfile.open(RAW_DIR / "pyerfa-2.0.1.5.tar.gz") as tf:
        member = tf.extractfile(f"{ERFA_SRC}/{name}")
        assert member is not None
        return member.read().decode()


# ---------------------------------------------------------------------------------------
# Nutation
# ---------------------------------------------------------------------------------------

ROW = re.compile(
    r"\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,"
    r"\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,"
    r"\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*\}"
)


def parse_nut00b(src: str) -> list[tuple[float, ...]]:
    table = src.split("} x[] = {", 1)[1].split("};", 1)[0]
    rows = [tuple(float(g) for g in m.groups()) for m in ROW.finditer(table)]
    if len(rows) != 77:
        raise ValueError(f"expected 77 IAU 2000B terms, found {len(rows)}")
    return rows


def gen_nutation() -> None:
    rows = parse_nut00b(_erfa_file("nut00b.c"))
    lines = []
    for r in rows:
        ints = ", ".join(str(int(v)) for v in r[:5])
        floats = ", ".join(tsgen.num(v) for v in r[5:])
        lines.append(f"  {ints}, {floats},")
    body = "\n".join(lines)
    content = tsgen.header(
        "ERFA 2.0.1 nut00b.c (IAU 2000B luni-solar nutation, McCarthy & Luzum 2003)",
        "BSD-3-Clause (ERFA); derived from IAU SOFA",
        "src/orrery_pipeline/tables/run.py",
    ) + (
        "/**\n"
        " * IAU 2000B nutation series: 77 luni-solar terms, flattened 11 numbers per term:\n"
        " * multipliers of (l, l', F, D, Ω), then longitude (sin, t·sin, cos) and obliquity\n"
        " * (cos, t·cos, sin) coefficients in units of 0.1 microarcsecond.\n"
        " */\n"
        f"export const NUT00B_TERMS = 77;\n"
        f"export const NUT00B: readonly number[] = [\n{body}\n];\n"
    )
    tsgen.write(SRC_DIR / "core/frames/generated/nutation2000b.ts", content)


# ---------------------------------------------------------------------------------------
# Leap seconds
# ---------------------------------------------------------------------------------------


def parse_leap_second_dat(text: str) -> tuple[list[tuple[float, int, int, int, float]], str]:
    rows: list[tuple[float, int, int, int, float]] = []
    expires = ""
    for line in text.splitlines():
        m = re.search(r"File expires on\s+(\d+\s+\w+\s+\d{4})", line)
        if m:
            expires = m.group(1)
        if line.startswith("#") or not line.strip():
            continue
        mjd, day, month, year, delta = line.split()
        rows.append((float(mjd), int(day), int(month), int(year), float(delta)))
    return rows, expires


def gen_leap_seconds() -> None:
    dat_c = _erfa_file("dat.c")
    changes = re.findall(
        r"\{\s*(\d{4}),\s*(\d{1,2}),\s*([\d.]+)\s*\}",
        dat_c.split("_changes[] = {", 1)[1].split("};")[0],
    )
    drift = re.findall(
        r"\{\s*([\d.]+),\s*([\d.]+)\s*\}", dat_c.split("drift[][2] = {", 1)[1].split("};")[0]
    )
    pre72 = [(int(y), int(m), float(d)) for y, m, d in changes if int(y) < 1972]
    if len(pre72) != len(drift):
        raise ValueError("ERFA pre-1972 table and drift table lengths differ")

    rows, expires = parse_leap_second_dat((RAW_DIR / "iers/Leap_Second.dat").read_text())
    # Cross-check: ERFA's built-in table must agree with IERS for every IERS step.
    for _mjd, d, m, y, delta in rows:
        erfa_val = erfa.dat(y, m, d, 0.0)
        if abs(erfa_val - delta) > 1e-9:
            raise ValueError(f"ERFA ({erfa_val}) and IERS ({delta}) disagree at {y}-{m}-{d}")

    pre_lines = "\n".join(
        f"  {{ year: {y}, month: {m}, offset: {tsgen.num(o)}, refMjd: {tsgen.num(float(r))}, rate: {tsgen.num(float(k))} }},"
        for (y, m, o), (r, k) in zip(pre72, drift, strict=True)
    )
    leap_lines = "\n".join(
        f"  {{ mjd: {int(mjd)}, taiMinusUtc: {int(delta)} }}, // {y}-{m:02d}-{d:02d}"
        for mjd, d, m, y, delta in rows
    )
    content = tsgen.header(
        "IERS Leap_Second.dat (1972+); ERFA dat.c drift terms (1960–1971)",
        "IERS data (free use with attribution); ERFA BSD-3-Clause",
        "src/orrery_pipeline/tables/run.py",
    ) + (
        "/** 1960–1971: TAI−UTC = offset + (MJD − refMjd) · rate, from the first day of the month. */\n"
        "export const PRE_1972_DRIFT: readonly { year: number; month: number; offset: number; refMjd: number; rate: number }[] = [\n"
        f"{pre_lines}\n];\n\n"
        "/** 1972+: integer TAI−UTC (seconds) valid from 0h UTC of `mjd`. */\n"
        "export const LEAP_SECONDS: readonly { mjd: number; taiMinusUtc: number }[] = [\n"
        f"{leap_lines}\n];\n\n"
        f"/** Date until which the IERS guarantees no further leap second (from Leap_Second.dat). */\n"
        f"export const LEAP_SECONDS_EXPIRE = '{expires}';\n"
    )
    tsgen.write(SRC_DIR / "core/time/generated/leapSeconds.ts", content)


# ---------------------------------------------------------------------------------------
# ΔT
# ---------------------------------------------------------------------------------------


def _mjd_to_ymd(mjd: float) -> tuple[int, int, int, float]:
    y, m, d, fd = erfa.jd2cal(2400000.5, mjd)
    return int(y), int(m), int(d), float(fd)


def read_eop() -> tuple[dict[int, float], dict[int, tuple[float, bool]]]:
    c04: dict[int, float] = {}
    for line in (RAW_DIR / "iers/eopc04.1962-now").read_text().splitlines():
        if line.startswith("#") or not line.strip():
            continue
        parts = line.split()
        c04[int(float(parts[4]))] = float(parts[7])
    finals: dict[int, tuple[float, bool]] = {}
    for line in (RAW_DIR / "iers/finals2000A.all").read_text().splitlines():
        if len(line) < 68 or not line[58:68].strip():
            continue
        mjd = int(float(line[7:15]))
        finals[mjd] = (float(line[58:68]), line[57] == "P")
    return c04, finals


def gen_delta_t(step_days: int = 10) -> None:
    c04, finals = read_eop()
    start = min(c04)
    end = max(finals)
    mjds: list[int] = []
    values: list[float] = []
    predicted_from: int | None = None
    for mjd in range(start, end + 1, step_days):
        if mjd in c04:
            ut1_utc, predicted = c04[mjd], False
        elif mjd in finals:
            ut1_utc, predicted = finals[mjd]
        else:
            continue
        if predicted and predicted_from is None:
            predicted_from = mjd
        y, m, d, _ = _mjd_to_ymd(mjd)
        tai_utc = erfa.dat(y, m, d, 0.0)
        mjds.append(mjd)
        values.append(32.184 + tai_utc - ut1_utc)
    if mjds[-1] - mjds[0] != step_days * (len(mjds) - 1):
        raise ValueError("ΔT grid has gaps")
    vals = ", ".join(f"{v:.4f}" for v in values)
    content = tsgen.header(
        "IERS EOP 20 C04 (1962→) and IERS Bulletin A finals2000A (recent + predictions)",
        "IERS data (free use with attribution)",
        "src/orrery_pipeline/tables/run.py",
    ) + (
        "/**\n"
        " * ΔT = TT − UT1 in seconds, sampled every `stepDays` days at 0h UTC from `startMjd`.\n"
        " * ΔT = 32.184 s + (TAI − UTC) − (UT1 − UTC). Values from `predictedFromMjd` on are\n"
        " * IERS Bulletin A predictions.\n"
        " */\n"
        "export const DELTA_T_TABLE = {\n"
        f"  startMjd: {mjds[0]},\n"
        f"  stepDays: {step_days},\n"
        f"  predictedFromMjd: {predicted_from if predicted_from is not None else mjds[-1] + step_days},\n"
        f"  values: [{vals}] as readonly number[],\n"
        "} as const;\n"
    )
    tsgen.write(SRC_DIR / "core/time/generated/deltaT.ts", content)


def main(only: list[str] | None = None, force: bool = False) -> int:
    del force
    from . import galactic, leinert, moon_theories, small_bodies, wmm

    steps = {
        "nutation": gen_nutation,
        "leapseconds": gen_leap_seconds,
        "deltat": gen_delta_t,
        "moons": moon_theories.main,
        "elements": small_bodies.main,
        "leinert": leinert.main,
        "galactic": galactic.main,
        "wmm": wmm.main,
    }
    for name, fn in steps.items():
        if only and name not in only:
            continue
        fn()
    return 0


def nutation_rows_for_tests() -> list[tuple[float, ...]]:
    """Exposed for pytest."""
    return parse_nut00b(_erfa_file("nut00b.c"))


__all__ = ["Path", "main", "nutation_rows_for_tests", "parse_leap_second_dat"]
