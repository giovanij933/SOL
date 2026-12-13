"""Two-body (Kepler tier) orbital elements for catalogue small bodies.

Output: ``src/catalog/data/generated/elements.json`` — cometary elements (q, e, i, Ω, ω, Tp)
in the ecliptic and mean equinox of J2000 (obliquity 84381.448″, IAU 2006), each with the GM
it must be propagated with and the centre it refers to. The app's catalogue loader attaches
them to bodies whose ``ephemeris`` is ``{"kind": "kepler"}`` without inline elements.

Two sources, both offline-reproducible from ``.cache/raw``:

* **JPL Horizons small-body states** (asteroids, Halley): osculating heliocentric elements at
  the Horizons row nearest a target epoch, using the DE440 Sun for the barycentre → Sun
  shift. Other rows of the same files are *not* used here; the accuracy tests compare the
  propagated orbit against them, so they measure genuine propagation error.
* **MPC elements via Stellarium's ssystem_minor.ini** (dwarf planets, comets).

Bodies beyond ~30 AU are re-expressed about the solar-system barycentre with
μ = GM(Sun + planetary systems): far from the Sun, the SSB-centred two-body orbit is a far
better approximation than the heliocentric one, whose osculating elements carry the Sun's
reflex wobble (the Pluto test in tests/accuracy/kepler.test.ts quantifies this).
"""

from __future__ import annotations

import configparser
import datetime as dt
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import erfa
import numpy as np
from jplephem.spk import SPK

from .. import horizons
from ..paths import RAW_DIR, SRC_DIR
from ..stable import write_text

AU_KM = 149_597_870.7
DAY_S = 86_400.0
#: DE440 GMs, km³/s² (Park et al. 2021, Table 8): Sun and planetary-system totals.
GM_SUN = 132_712_440_041.279419
GM_PLANETARY_SYSTEMS = (
    22_031.868551,  # Mercury
    324_858.592000,  # Venus
    403_503.235502,  # Earth + Moon
    42_828.375816,  # Mars system
    126_712_764.100000,  # Jupiter system
    37_940_584.841800,  # Saturn system
    5_794_556.400000,  # Uranus system
    6_836_527.100580,  # Neptune system
    975.500000,  # Pluto system
)
GM_TOTAL = GM_SUN + sum(GM_PLANETARY_SYSTEMS)
#: MPC elements use the Gaussian constant: GM_sun = k² AU³/d².
K_GAUSS = 0.01720209895
GM_MPC = K_GAUSS**2 * AU_KM**3 / DAY_S**2

OBLIQUITY = 84381.448 / 3600 * math.pi / 180
#: Target epoch for Horizons-derived elements: close to "now" for daily use.
TARGET_EPOCH_JD = 2461406.5  # 2027-01-01 TDB
BARYCENTRIC_BEYOND_AU = 30.0

STELLARIUM_FILE = RAW_DIR / "stellarium/ssystem_minor.ini"
STELLARIUM_REF = "Stellarium data/ssystem_minor.ini @ 8149c83 (MPC elements)"


@dataclass(frozen=True)
class HorizonsSpec:
    file: str
    #: JD (TDB) the epoch should be nearest to; defaults to TARGET_EPOCH_JD.
    near_jd: float = TARGET_EPOCH_JD


@dataclass(frozen=True)
class StellariumSpec:
    section: str
    #: Free-text caveat recorded in the output (e.g. early solution).
    caveat: str = ""


BODIES: dict[str, HorizonsSpec | StellariumSpec] = {
    "ceres": HorizonsSpec("Ceres.txt"),
    "pallas": HorizonsSpec("Pallas.txt"),
    "juno": HorizonsSpec("Juno.txt"),
    "vesta": HorizonsSpec("Vesta.txt"),
    "bennu": HorizonsSpec("Bennu.txt"),
    # Osculating at the 1986 perihelion (1986-02-09): the apparition the data covers.
    "halley": HorizonsSpec("Halley.txt", near_jd=2446470.5),
    "eris": StellariumSpec("136199eris"),
    "haumea": StellariumSpec("136108haumea"),
    "makemake": StellariumSpec("136472makemake"),
    "hale-bopp": StellariumSpec("C_1995O1"),
    "hyakutake": StellariumSpec("C_1996B2"),
    "neowise": StellariumSpec("c2020f3(neowise)"),
    "oumuamua": StellariumSpec(
        "1I_Oumuamua",
        caveat="Early MPC solution; JPL's final orbit (with non-gravitational terms) differs slightly.",
    ),
    "borisov": StellariumSpec(
        "2I_Borisov", caveat="Early MPC solution (e = 3.08); later solutions give e ≈ 3.36."
    ),
}


# ---------------------------------------------------------------------------------------
# Conic geometry
# ---------------------------------------------------------------------------------------


def _rot_x(a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


#: Vector rotation ICRF → ecliptic J2000 (and its transpose back).
ICRF_TO_ECL = _rot_x(-OBLIQUITY)


def state_to_cometary(r: np.ndarray, v: np.ndarray, mu: float) -> dict[str, float]:
    """Ecliptic state (km, km/s) → q (km), e, i, Ω, ω (rad), time from perihelion (s)."""
    h = np.cross(r, v)
    hn = float(np.linalg.norm(h))
    rn = float(np.linalg.norm(r))
    e_vec = np.cross(v, h) / mu - r / rn
    e = float(np.linalg.norm(e_vec))
    p = hn * hn / mu
    q = p / (1 + e)
    inc = math.acos(max(-1.0, min(1.0, h[2] / hn)))
    node_vec = np.array([-h[1], h[0], 0.0])
    nn = float(np.linalg.norm(node_vec))
    node = math.atan2(h[0], -h[1]) % (2 * math.pi) if nn > 0 else 0.0
    # Argument of perihelion: angle from node to e-vector in the orbit plane.
    n_hat = node_vec / nn if nn > 0 else np.array([1.0, 0.0, 0.0])
    cos_w = float(np.dot(n_hat, e_vec)) / e
    sin_w = float(np.dot(np.cross(n_hat, e_vec), h)) / (e * hn)
    peri = math.atan2(sin_w, cos_w) % (2 * math.pi)
    # True anomaly and time since perihelion.
    cos_nu = float(np.dot(e_vec, r)) / (e * rn)
    sin_nu = float(np.dot(np.cross(e_vec, r), h)) / (e * rn * hn)
    nu = math.atan2(sin_nu, cos_nu)
    if e < 1:
        a = q / (1 - e)
        ecc_anom = 2 * math.atan(math.sqrt((1 - e) / (1 + e)) * math.tan(nu / 2))
        mean_anom = ecc_anom - e * math.sin(ecc_anom)
        dt_peri = mean_anom * math.sqrt(a**3 / mu)
    elif e > 1:
        a = q / (e - 1)
        hyp_anom = 2 * math.atanh(math.sqrt((e - 1) / (e + 1)) * math.tan(nu / 2))
        mean_anom = e * math.sinh(hyp_anom) - hyp_anom
        dt_peri = mean_anom * math.sqrt(a**3 / mu)
    else:  # pragma: no cover - exact parabola does not occur in the data
        d = math.tan(nu / 2)
        dt_peri = math.sqrt(2 * q**3 / mu) * (d + d**3 / 3)
    return {"q": q, "e": e, "i": inc, "node": node, "peri": peri, "dt_peri": dt_peri}


def cometary_to_state(
    q: float, e: float, inc: float, node: float, peri: float, dt_peri: float, mu: float
) -> tuple[np.ndarray, np.ndarray]:
    """Ecliptic state (km, km/s) at `dt_peri` seconds after perihelion (elliptic or hyperbolic)."""
    if e < 1:
        a = q / (1 - e)
        n = math.sqrt(mu / a**3)
        m = n * dt_peri
        ecc = m if e < 0.8 else math.pi
        for _ in range(100):
            f = ecc - e * math.sin(ecc) - m
            step = f / (1 - e * math.cos(ecc))
            ecc -= step
            if abs(step) < 1e-15:
                break
        nu = 2 * math.atan2(
            math.sqrt(1 + e) * math.sin(ecc / 2), math.sqrt(1 - e) * math.cos(ecc / 2)
        )
    else:
        a = q / (e - 1)
        n = math.sqrt(mu / a**3)
        m = n * dt_peri
        hyp = math.asinh(m / e)
        for _ in range(100):
            f = e * math.sinh(hyp) - hyp - m
            step = f / (e * math.cosh(hyp) - 1)
            hyp -= step
            if abs(step) < 1e-15:
                break
        nu = 2 * math.atan(math.sqrt((e + 1) / (e - 1)) * math.tanh(hyp / 2))
    p = q * (1 + e)
    rn = p / (1 + e * math.cos(nu))
    r_pf = np.array([rn * math.cos(nu), rn * math.sin(nu), 0.0])
    v_pf = math.sqrt(mu / p) * np.array([-math.sin(nu), e + math.cos(nu), 0.0])
    cO, sO, ci, si, cw, sw = (
        math.cos(node),
        math.sin(node),
        math.cos(inc),
        math.sin(inc),
        math.cos(peri),
        math.sin(peri),
    )
    rot = np.array(
        [
            [cO * cw - sO * sw * ci, -cO * sw - sO * cw * ci, sO * si],
            [sO * cw + cO * sw * ci, -sO * sw + cO * cw * ci, -cO * si],
            [sw * si, cw * si, ci],
        ]
    )
    return rot @ r_pf, rot @ v_pf


# ---------------------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------------------


class Ephemeris:
    """DE440 Sun barycentric state (ICRF km, km/s)."""

    def __init__(self) -> None:
        self.kernel = SPK.open(str(RAW_DIR / "de440s.bsp"))

    def sun(self, jd1: float, jd2: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
        pos, vel = self.kernel[0, 10].compute_and_differentiate(jd1, jd2)
        return np.asarray(pos), np.asarray(vel) / DAY_S


def _iso(jd: float) -> str:
    y, m, d, _fd = erfa.jd2cal(jd, 0.0)
    return f"{int(y):04d}-{int(m):02d}-{int(d):02d}"


def _entry(
    el: dict[str, float],
    epoch_jd: float,
    centre: str,
    mu: float,
    source: str,
    note: str,
    provisional: bool = False,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "centre": centre,
        "qAu": round(el["q"] / AU_KM, 12),
        "e": round(el["e"], 12),
        "iDeg": round(math.degrees(el["i"]), 10),
        "nodeDeg": round(math.degrees(el["node"]), 10),
        "periDeg": round(math.degrees(el["peri"]), 10),
        "tpJdTdb": round(epoch_jd - el["dt_peri"] / DAY_S, 8),
        "epochJdTdb": epoch_jd,
        "gm": round(mu, 6),
        "source": source,
        "note": note,
    }
    if provisional:
        out["provisional"] = True
    return out


def from_horizons(spec: HorizonsSpec, eph: Ephemeris) -> dict[str, Any]:
    hf = horizons.read(RAW_DIR / "astronomy-engine/generate/barystate" / spec.file)
    if "Barycenter" not in hf.center:
        raise ValueError(f"{spec.file}: expected SSB-centred vectors, got {hf.center}")
    rows = horizons.vectors(hf)
    row = min(rows, key=lambda r: abs(r.tdb.jd1 + r.tdb.jd2 - spec.near_jd))
    epoch = row.tdb.jd1 + row.tdb.jd2
    sun_p, sun_v = eph.sun(row.tdb.jd1, row.tdb.jd2)
    r = ICRF_TO_ECL @ (np.array(row.pos_km) - sun_p)
    v = ICRF_TO_ECL @ (np.array(row.vel_km_s) - sun_v)
    el = state_to_cometary(r, v, GM_SUN)
    note = (
        f"Osculating heliocentric elements at {_iso(epoch)} from JPL Horizons "
        f"({hf.target_source or 'small-body solution'}) minus the DE440 Sun; "
        "planetary perturbations are ignored away from that epoch."
    )
    return _entry(el, epoch, "sun", GM_SUN, "horizons-sb", note)


def _stellarium() -> configparser.ConfigParser:
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str  # type: ignore[assignment,method-assign]
    cp.read_string(STELLARIUM_FILE.read_text())
    return cp


def from_stellarium(
    spec: StellariumSpec, cp: configparser.ConfigParser, eph: Ephemeris
) -> dict[str, Any]:
    sec = cp[spec.section]

    def f(key: str) -> float:
        return float(sec[key])

    epoch = f("orbit_Epoch")
    e = f("orbit_Eccentricity")
    inc, node, peri = (
        math.radians(f(k))
        for k in ("orbit_Inclination", "orbit_AscendingNode", "orbit_ArgOfPericenter")
    )
    if "orbit_PericenterDistance" in sec:
        q = f("orbit_PericenterDistance") * AU_KM
        dt_peri = (epoch - f("orbit_TimeAtPericenter")) * DAY_S
    else:
        a = f("orbit_SemiMajorAxis") * AU_KM
        q = a * (1 - e)
        # Mean anomaly with the MPC (Gaussian) mean motion, consistent with GM_MPC.
        dt_peri = math.radians(f("orbit_MeanAnomaly")) / math.sqrt(GM_MPC / a**3)
    name = sec.get("iau_designation", sec.get("name", spec.section))
    note = (
        f"MPC osculating elements (epoch {_iso(epoch)}, TT ≈ TDB) for {name}, via {STELLARIUM_REF}."
    )
    if spec.caveat:
        note += " " + spec.caveat
    a_au = q / AU_KM / (1 - e) if e < 1 else math.inf
    if e < 1 and a_au > BARYCENTRIC_BEYOND_AU and q / AU_KM > BARYCENTRIC_BEYOND_AU * 0.5:
        # Heliocentric state at epoch → barycentric, then SSB-centred elements with μ_total.
        r_h, v_h = cometary_to_state(q, e, inc, node, peri, dt_peri, GM_MPC)
        sun_p, sun_v = eph.sun(epoch)
        r_b = r_h + ICRF_TO_ECL @ sun_p
        v_b = v_h + ICRF_TO_ECL @ sun_v
        el = state_to_cometary(r_b, v_b, GM_TOTAL)
        note += (
            " Re-expressed about the solar-system barycentre with μ = GM(Sun + planets) (DE440)."
        )
        return _entry(
            el, epoch, "ssb", GM_TOTAL, "stellarium-mpc", note, provisional=bool(spec.caveat)
        )
    el = {"q": q, "e": e, "i": inc, "node": node, "peri": peri, "dt_peri": dt_peri}
    return _entry(el, epoch, "sun", GM_MPC, "stellarium-mpc", note, provisional=bool(spec.caveat))


def main() -> None:
    eph = Ephemeris()
    cp = _stellarium()
    elements: dict[str, Any] = {}
    for body_id, spec in BODIES.items():
        if isinstance(spec, HorizonsSpec):
            elements[body_id] = from_horizons(spec, eph)
        else:
            elements[body_id] = from_stellarium(spec, cp, eph)
    out = {
        "$comment": "AUTO-GENERATED by pipeline/src/orrery_pipeline/tables/small_bodies.py — do not edit by hand.",
        "generated": dt.date.today().isoformat(),
        "frame": "Ecliptic and mean equinox of J2000 (obliquity 84381.448″); angles in degrees; gm in km³/s².",
        "elements": elements,
    }
    path: Path = SRC_DIR / "catalog/data/generated/elements.json"
    changed = write_text(path, json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    print(f"{'wrote' if changed else 'unchanged'} {path} ({len(elements)} bodies)")


if __name__ == "__main__":
    main()
