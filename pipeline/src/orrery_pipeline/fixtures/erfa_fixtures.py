"""Reference values from ERFA (the BSD-licensed SOFA derivative) for core/time and core/frames."""

from __future__ import annotations

import random
from typing import Any

import erfa
import numpy as np

from .common import meta, write_fixture

SEED = 20261205


def _leap_eve_mjds() -> set[int]:
    """MJDs of days that end with a positive leap second (SOFA stretches these days)."""
    eves = set()
    for entry in erfa.leap_seconds.get():
        y, m = int(entry["year"]), int(entry["month"])
        if y < 1972:
            continue
        _, mjd = erfa.cal2jd(y, m, 1)
        eves.add(int(mjd) - 1)
    return eves


def time_cases() -> list[dict[str, Any]]:
    rng = random.Random(SEED)
    eves = _leap_eve_mjds()
    cases: list[dict[str, Any]] = []
    _, mjd_start = erfa.cal2jd(1960, 1, 2)
    _, mjd_end = erfa.cal2jd(2099, 12, 31)
    picks: list[tuple[int, float]] = []
    while len(picks) < 240:
        mjd = rng.randint(int(mjd_start), int(mjd_end))
        if mjd in eves:
            continue
        picks.append((mjd, rng.random()))
    # Explicit points just after each leap second and inside the 1960s drift era.
    for eve in sorted(eves):
        picks.append((eve + 1, 0.5 / 86400))
    for y in range(1960, 1972):
        _, mjd = erfa.cal2jd(y, 6, 15)
        picks.append((int(mjd), 0.25))
    for mjd, frac in picks:
        utc1, utc2 = 2400000.5 + mjd, frac
        tai1, tai2 = erfa.utctai(utc1, utc2)
        tt1, tt2 = erfa.taitt(tai1, tai2)
        y, mo, d, fd = erfa.jd2cal(utc1, utc2)
        dat = erfa.dat(y, mo, d, fd)
        # Geocentric TDB−TT (u = v = 0): ERFA's full series.
        dtdb = erfa.dtdb(tt1, tt2, frac, 0.0, 0.0, 0.0)
        cases.append(
            {
                "utc": [utc1, utc2],
                "tai": [float(tai1), float(tai2)],
                "tt": [float(tt1), float(tt2)],
                "taiMinusUtc": float(dat),
                "tdbMinusTt": float(dtdb),
            }
        )
    return cases


def frame_cases() -> list[dict[str, Any]]:
    rng = random.Random(SEED + 1)
    cases = []
    for _ in range(80):
        tt1 = 2415020.5 + rng.randint(0, 73049)  # 1900 … 2100
        tt2 = rng.random()
        ut1_1, ut1_2 = tt1, tt2 - 69.184 / 86400  # arbitrary UT1 for formula tests
        gamb, phib, psib, epsa = erfa.pfw06(tt1, tt2)
        dpsi, deps = erfa.nut00b(tt1, tt2)
        npb = erfa.fw2m(gamb, phib, psib + dpsi, epsa + deps)
        cases.append(
            {
                "tt": [tt1, tt2],
                "ut1": [ut1_1, ut1_2],
                "obl06": float(erfa.obl06(tt1, tt2)),
                "fw": [float(gamb), float(phib), float(psib), float(epsa)],
                "nut00b": [float(dpsi), float(deps)],
                "npb": np.asarray(npb).ravel().tolist(),
                "era00": float(erfa.era00(ut1_1, ut1_2)),
                "gmst06": float(erfa.gmst06(ut1_1, ut1_2, tt1, tt2)),
                # CIO-based GAST using the same IAU 2006/2000B NPB matrix.
                "gst06": float(erfa.gst06(ut1_1, ut1_2, tt1, tt2, npb)),
                # Full IAU 2006/2000A GAST for an accuracy bound of 2000B.
                "gst06a": float(erfa.gst06a(ut1_1, ut1_2, tt1, tt2)),
            }
        )
    return cases


def geodetic_cases() -> list[dict[str, Any]]:
    rng = random.Random(SEED + 2)
    out = []
    for _ in range(60):
        lat = rng.uniform(-89.9, 89.9)
        lon = rng.uniform(-180, 180)
        h = rng.uniform(-400, 9000)
        xyz = erfa.gd2gc(1, np.radians(lon), np.radians(lat), h)  # WGS84, metres
        out.append(
            {
                "latDeg": lat,
                "lonDeg": lon,
                "heightM": h,
                "itrsKm": (np.asarray(xyz) / 1000).tolist(),
            }
        )
    return out


def apparent_cases() -> list[dict[str, Any]]:
    rng = np.random.default_rng(SEED + 3)
    out = []
    for _ in range(40):
        p = rng.normal(size=3)
        p /= np.linalg.norm(p)
        v_kms = rng.normal(size=3) * 20.0
        v = v_kms / 299792.458
        s = float(rng.uniform(0.3, 30))
        bm1 = float(np.sqrt(1 - v @ v))
        ab = erfa.ab(p, v, s, bm1)
        q = rng.normal(size=3)
        q /= np.linalg.norm(q)
        e = rng.normal(size=3)
        e /= np.linalg.norm(e)
        em_au = float(rng.uniform(0.5, 5))
        ld = erfa.ld(1.0, p, q, e, em_au, 1e-9)
        out.append(
            {
                "p": p.tolist(),
                "vKmS": v_kms.tolist(),
                "sunDistAu": s,
                "aberrated": np.asarray(ab).tolist(),
                "q": q.tolist(),
                "e": e.tolist(),
                "emAu": em_au,
                "deflected": np.asarray(ld).tolist(),
            }
        )
    return out


def main() -> None:
    write_fixture(
        "erfa/time.json",
        {
            "meta": meta("erfa_fixtures.py", f"pyerfa {erfa.__version__} (ERFA, IAU SOFA)"),
            "cases": time_cases(),
        },
    )
    write_fixture(
        "erfa/frames.json",
        {
            "meta": meta("erfa_fixtures.py", f"pyerfa {erfa.__version__} (ERFA, IAU SOFA)"),
            "frames": frame_cases(),
            "geodetic": geodetic_cases(),
            "apparent": apparent_cases(),
        },
    )
