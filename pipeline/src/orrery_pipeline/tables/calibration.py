"""Calibrate the phase of rotation-model satellites against JPL.

Triton's position in the app follows the IAU WGCCRE 2015 rotation model (it is locked to
Neptune, so its prime meridian tracks the sub-Neptune direction). The model's W₀ is a
cartographic convention, not a fit to the current orbit: against JPL's nep097 (seen through
Neptune's reflex motion in Horizons) the model leads by a near-constant ~2.7°. This step
measures that offset on **1900–2000 only**; tests/accuracy/satellites.test.ts checks the
calibrated model on 2000–2100, so the validation is out of sample.

Charon follows Pluto's prime meridian, the mean sub-Charon meridian by the IAU's definition;
against JPL's plu060 (the moons fixture, moons/jpl.json) it trails by ~1.4°, measured the
same way on 1900–2000 and checked on 2000–2100 (tests/accuracy/moons.test.ts). These models
stand in only where JPL's chunks are not held: before 1890, after 2101, and while they load.

Output: printed offsets and residuals; pytest asserts that the values stored in
src/catalog/data/neptune-pluto.json match what this step computes.
"""

from __future__ import annotations

import json
import math
from typing import Any

import numpy as np
from jplephem.spk import SPK

from .. import horizons
from ..paths import FIXTURES_DIR, RAW_DIR, SRC_DIR

DAY_S = 86_400.0
TRAIN_END_JD = 2451544.5  # 2000-01-01
TRAIN_START_JD = 2415020.5  # 1900-01-01 (Charon's samples start in 1890)
MOONS_FIXTURE = FIXTURES_DIR / "moons" / "jpl.json"


def _rot_x(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, s], [0, -s, c]])  # frame rotation (SOFA convention)


def _rot_z(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])


def _periodic(terms: list[list[Any]], t_cy: float, d: float) -> float:
    total = 0.0
    for amp, phase, rate, unit, fn in terms:
        arg = math.radians(phase + rate * (t_cy if unit == "T" else d))
        total += amp * (math.sin(arg) if fn == "s" else math.cos(arg))
    return total


def _poly(c: list[float], x: float) -> float:
    return sum(v * x**i for i, v in enumerate(c))


def orientation(rot: dict[str, Any], d: float) -> tuple[np.ndarray, np.ndarray]:
    """(pole, prime-meridian direction) in ICRF for a WGCCRE model at d days TDB from J2000."""
    t = d / 36525
    ra = _poly(rot["ra"], t) + _periodic(rot.get("raTerms", []), t, d)
    dec = _poly(rot["dec"], t) + _periodic(rot.get("decTerms", []), t, d)
    w = _poly(rot["w"], d) + _periodic(rot.get("wTerms", []), t, d)
    m = _rot_z(math.radians(w)) @ _rot_x(math.radians(90 - dec)) @ _rot_z(math.radians(90 + ra))
    return m.T @ np.array([0.0, 0.0, 1.0]), m.T @ np.array([1.0, 0.0, 0.0])


def triton_offsets() -> list[tuple[float, float]]:
    """(JD TDB, angle about Triton's pole from the IAU-model position to JPL's), degrees."""
    bodies = json.loads((SRC_DIR / "catalog/data/neptune-pluto.json").read_text())["bodies"]
    triton = next(b for b in bodies if b["id"] == "triton")
    rot = triton["rotation"]
    sign = triton["ephemeris"]["sign"]
    kernel = SPK.open(str(RAW_DIR / "de440s.bsp"))
    hf = horizons.read(RAW_DIR / "astronomy-engine/generate/barystate/Neptune.txt")
    out = []
    for row in horizons.vectors(hf):
        bary, _ = kernel[0, 8].compute_and_differentiate(row.tdb.jd1, row.tdb.jd2)
        reflex = np.array(row.pos_km) - np.asarray(bary)
        jpl = -reflex / np.linalg.norm(reflex)  # Triton direction (reflex = −μ ρ)
        d = (row.tdb.jd1 - 2451545.0) + row.tdb.jd2
        pole, pm = orientation(rot, d)
        ours = sign * pm
        ang = math.atan2(float(np.dot(np.cross(ours, jpl), pole)), float(np.dot(ours, jpl)))
        out.append((row.tdb.jd1 + row.tdb.jd2, math.degrees(ang)))
    kernel.close()
    return out


def _bodies() -> list[dict[str, Any]]:
    data = json.loads((SRC_DIR / "catalog/data/neptune-pluto.json").read_text())
    bodies: list[dict[str, Any]] = data["bodies"]
    return bodies


def charon_offsets() -> list[tuple[float, float]]:
    """(JD TDB, angle about Pluto's pole from the IAU-model place of Charon to plu060's), deg."""
    bodies = _bodies()
    pluto = next(b for b in bodies if b["id"] == "pluto")
    charon = next(b for b in bodies if b["id"] == "charon")
    sign = charon["ephemeris"]["sign"]
    out = []
    for jd1, jd2, x, y, z in json.loads(MOONS_FIXTURE.read_text())["samples"]["901"]:
        d = (jd1 - 2451545.0) + jd2
        pole, pm = orientation(pluto["rotation"], d)
        jpl = np.array([x, y, z]) / math.hypot(x, y, z)
        ours = sign * pm
        ang = math.atan2(float(np.dot(np.cross(ours, jpl), pole)), float(np.dot(ours, jpl)))
        out.append((jd1 + jd2, math.degrees(ang)))
    return out


def calibrate(rows: list[tuple[float, float]] | None = None) -> dict[str, float]:
    """The offset (deg) on 1900–2000 and how it holds on 2000–2100; Triton's by default."""
    rows = triton_offsets() if rows is None else rows
    train = [a for jd, a in rows if TRAIN_START_JD <= jd < TRAIN_END_JD]
    test = [a for jd, a in rows if jd >= TRAIN_END_JD]
    offset = float(np.mean(train))
    return {
        "offsetDeg": round(offset, 3),
        "trainRmsDeg": float(np.sqrt(np.mean((np.array(train) - offset) ** 2))),
        "testMaxDeg": float(np.max(np.abs(np.array(test) - offset))),
        "nTrain": len(train),
        "nTest": len(test),
    }


def stored_offset(body: str = "triton") -> float:
    found = next(b for b in _bodies() if b["id"] == body)
    return float(found["ephemeris"]["phaseOffsetDeg"]["value"])


def main() -> None:
    for body, label, rows in (
        ("triton", "Triton W offset vs JPL nep097", None),
        ("charon", "Charon W offset vs JPL plu060", charon_offsets()),
    ):
        print(f"{label} (trained 1900–2000): {calibrate(rows)}")
        print(f"catalogue value: {stored_offset(body) if _has_stored(body) else None}")


def _has_stored(body: str) -> bool:
    try:
        stored_offset(body)
    except (KeyError, StopIteration):
        return False
    return True


if __name__ == "__main__":
    main()
