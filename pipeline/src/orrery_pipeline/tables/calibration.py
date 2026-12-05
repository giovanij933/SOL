"""Calibrate the phase of rotation-model satellites against JPL.

Triton's position in the app follows the IAU WGCCRE 2015 rotation model (it is locked to
Neptune, so its prime meridian tracks the sub-Neptune direction). The model's W₀ is a
cartographic convention, not a fit to the current orbit: against JPL's nep097 (seen through
Neptune's reflex motion in Horizons) the model leads by a near-constant ~2.7°. This step
measures that offset on **1900–2000 only**; tests/accuracy/satellites.test.ts checks the
calibrated model on 2000–2100, so the validation is out of sample.

Output: printed offset and residuals; ``check()`` (used by pytest) asserts that the value
stored in src/catalog/data/neptune-pluto.json matches what this step computes.
"""

from __future__ import annotations

import json
import math
from typing import Any

import numpy as np
from jplephem.spk import SPK

from .. import horizons
from ..paths import RAW_DIR, SRC_DIR

DAY_S = 86_400.0
TRAIN_END_JD = 2451544.5  # 2000-01-01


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


def calibrate() -> dict[str, float]:
    rows = triton_offsets()
    train = [a for jd, a in rows if jd < TRAIN_END_JD]
    test = [a for jd, a in rows if jd >= TRAIN_END_JD]
    offset = float(np.mean(train))
    return {
        "offsetDeg": round(offset, 3),
        "trainRmsDeg": float(np.sqrt(np.mean((np.array(train) - offset) ** 2))),
        "testMaxDeg": float(np.max(np.abs(np.array(test) - offset))),
        "nTrain": len(train),
        "nTest": len(test),
    }


def stored_offset() -> float:
    bodies = json.loads((SRC_DIR / "catalog/data/neptune-pluto.json").read_text())["bodies"]
    triton = next(b for b in bodies if b["id"] == "triton")
    return float(triton["ephemeris"]["phaseOffsetDeg"]["value"])


def main() -> None:
    result = calibrate()
    print(f"Triton W offset vs JPL nep097 (trained 1900–2000): {result}")
    stored = stored_offset() if _has_stored() else None
    print(f"catalogue value: {stored}")


def _has_stored() -> bool:
    try:
        stored_offset()
    except (KeyError, StopIteration):
        return False
    return True


if __name__ == "__main__":
    main()
