"""Reference sky radiances: successive orders of scattering in a plane-parallel atmosphere.

``tests/fixtures/sky/successive-orders.json``: the light of the clear sky seen from the ground,
for the Sun at several zenith angles and the eye at several zenith angles and azimuths from
the Sun, at the app's three wavelengths, for Earth's catalogue atmosphere (molecules, aerosols,
ozone, the ground's albedo) laid flat. The app's twin (src/core/optics/atmosphere.ts, with its
multiple-scattering table) is compared with it in tests/accuracy/sky.test.ts.

Why a plane-parallel solution: it is exact up to its discretisation for every order of
scattering, with the true phase functions throughout, and independent of the method the app
uses (Hillaire's isotropic orders and series). For the Sun and the eye no lower than 20° above
the horizon the Earth's curvature changes the sky by under 1 %; nearer the horizon the two
are not comparable.

Method (scalar radiative transfer, no polarisation; the app's is scalar too):

* Levels z_k = top·(k/N)², densest near the ground; the scattering and extinction coefficients
  at each level from the catalogue's profiles; optical depth between levels integrated
  exactly (exponentials in closed form, the ozone tent by its antiderivative).
* Directions: double Gauss–Legendre in μ (each hemisphere) times uniform azimuths. The phase
  functions as matrices over them, each column scaled so the light scattered out of a
  direction sums to one (the quadrature otherwise loses up to a few per cent of the aerosols'
  forward peak); the first order, from the Sun, and the last step, into the direction asked
  for, use the phase functions themselves.
* Order 1: sunlight attenuated to each level and scattered once; the ground reflects the
  sunlight that reaches it (Lambertian). Order n + 1: the radiance of order n scattered once
  more, the ground reflecting the downward irradiance of order n. Between levels the source
  is taken as linear in optical depth and the transfer equation solved exactly. Orders are
  added until the next is below 10⁻⁷ of the first.

Units: radiance per unit solar irradiance (sr⁻¹), the irradiance measured perpendicular to
the beam at the top: the app's I/F divided by π.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from ..data.sky import Atmo, atmo_from_catalogue, catalogue_atmospheres, mie_phase, rayleigh_phase
from .common import meta, write_fixture

F = NDArray[np.float64]

SUN_ZENITHS_DEG = (0.0, 30.0, 60.0, 70.0)
VIEW_ZENITHS_DEG = (0.0, 30.0, 50.0, 70.0)
AZIMUTHS_DEG = (0.0, 90.0, 180.0)
#: Directions within this angle of the Sun are left out: the aerosols' forward peak there is
#: wider in the discretised field than in the sky.
MIN_SCATTERING_ANGLE_DEG = 20.0


@dataclass(frozen=True)
class Medium:
    """Per channel and level: coefficients (per km) and optical depth from the top."""

    z: F  # (N + 1,) km, top first
    sca_r: F  # (3, N + 1)
    sca_m: F
    ext: F
    tau: F  # (3, N + 1)
    albedo: float
    g: float


def medium(a: Atmo, levels: int = 160) -> Medium:
    k = np.arange(levels + 1)
    z = (a.top_km * (k / levels) ** 2)[::-1].copy()  # top to bottom
    rho_r = np.exp(-z / a.h_r)
    rho_m = np.exp(-z / a.h_m)
    rho_o = np.maximum(0.0, 1 - np.abs(z - a.o_centre) / a.o_half)
    sca_r = a.beta_r[:, None] * rho_r
    sca_m = a.beta_ms[:, None] * rho_m
    ext = sca_r + a.beta_me[:, None] * rho_m + a.beta_o[:, None] * rho_o
    # Exact columns between levels.
    za, zb = z[:-1], z[1:]  # za above zb
    col_r = a.h_r * (np.exp(-zb / a.h_r) - np.exp(-za / a.h_r))
    col_m = a.h_m * (np.exp(-zb / a.h_m) - np.exp(-za / a.h_m))

    def cum(h: F) -> F:
        x = np.clip((h - a.o_centre) / a.o_half, -1.0, 1.0)
        out: F = np.where(x <= 0, a.o_half * (x + 1) ** 2 / 2, a.o_half * (1 - (1 - x) ** 2 / 2))
        return out

    col_o = cum(za) - cum(zb)
    dtau = (
        a.beta_r[:, None] * col_r + a.beta_me[:, None] * col_m + a.beta_o[:, None] * col_o
    )  # (3, N)
    tau = np.concatenate([np.zeros((3, 1)), np.cumsum(dtau, axis=1)], axis=1)
    return Medium(z, sca_r, sca_m, ext, tau, a.albedo, a.g)


@dataclass(frozen=True)
class Grid:
    omega: F  # (D, 3) propagation directions
    weight: F  # (D,) solid angles, summing to 4π
    down: NDArray[np.bool_]  # (D,) μ < 0


def grid(n_mu: int, n_phi: int) -> Grid:
    x, w = np.polynomial.legendre.leggauss(n_mu)
    mu_pos = (x + 1) / 2
    w_pos = w / 2
    mu = np.concatenate([-mu_pos, mu_pos])
    wmu = np.concatenate([w_pos, w_pos])
    phi = (np.arange(n_phi) + 0.5) * 2 * math.pi / n_phi
    mm, pp = np.meshgrid(mu, phi, indexing="ij")
    s = np.sqrt(1 - mm * mm)
    omega = np.stack([s * np.cos(pp), s * np.sin(pp), mm], axis=-1).reshape(-1, 3)
    weight = np.outer(wmu, np.full(n_phi, 2 * math.pi / n_phi)).reshape(-1)
    return Grid(omega, weight, omega[:, 2] < 0)


def transfer(med: Medium, source: F, mu: F, bottom_up: F | None) -> F:
    """Radiance at every level for propagation directions with cosines μ (≠ 0), given the
    source J (3, levels, D) per unit optical depth, linear between levels; no light enters
    at the top; upward directions start from `bottom_up` (3, D) at the ground."""
    tau = med.tau  # (3, L)
    n_lev = tau.shape[1]
    out = np.zeros_like(source)
    amu = np.abs(mu)[None, :]
    down = mu < 0
    # Downward: from the top level to the bottom.
    lv = np.zeros((3, mu.size))
    for k in range(1, n_lev):
        x = (tau[:, k] - tau[:, k - 1])[:, None] / amu
        e = np.exp(-x)
        a1 = np.where(x > 1e-6, (1 - e) / np.maximum(x, 1e-300) - e, x / 2)
        a2 = np.where(x > 1e-6, 1 - (1 - e) / np.maximum(x, 1e-300), x / 2)
        lv = lv * e + source[:, k - 1, :] * a1 + source[:, k, :] * a2
        out[:, k, :] = np.where(down[None, :], lv, out[:, k, :])
    # Upward: from the ground to the top.
    lv = bottom_up.copy() if bottom_up is not None else np.zeros((3, mu.size))
    out[:, n_lev - 1, :] = np.where(down[None, :], out[:, n_lev - 1, :], lv)
    for k in range(n_lev - 2, -1, -1):
        x = (tau[:, k + 1] - tau[:, k])[:, None] / amu
        e = np.exp(-x)
        a1 = np.where(x > 1e-6, (1 - e) / np.maximum(x, 1e-300) - e, x / 2)
        a2 = np.where(x > 1e-6, 1 - (1 - e) / np.maximum(x, 1e-300), x / 2)
        lv = lv * e + source[:, k + 1, :] * a1 + source[:, k, :] * a2
        out[:, k, :] = np.where(down[None, :], out[:, k, :], lv)
    return out


@dataclass(frozen=True)
class Solution:
    med: Medium
    grid: Grid
    total: F  # (3, levels, D): all orders of diffuse radiance on the grid
    sun: F  # (3,) unit vector of the beam's propagation
    mu0: float
    norm_r: F  # (D,) column sums of the phase matrices
    norm_m: F
    orders: int


def solve(med: Medium, sun_zenith_deg: float, n_mu: int = 24, n_phi: int = 48) -> Solution:
    g = grid(n_mu, n_phi)
    th0 = math.radians(sun_zenith_deg)
    mu0 = math.cos(th0)
    # The beam propagates down, away from the Sun's azimuth (0).
    sun = np.array([-math.sin(th0), 0.0, -mu0])
    cos_ij = np.clip(g.omega @ g.omega.T, -1.0, 1.0)
    p_r = rayleigh_phase(cos_ij)
    p_m = mie_phase(med.g, cos_ij)
    norm_r = (p_r * g.weight[:, None]).sum(axis=0)
    norm_m = (p_m * g.weight[:, None]).sum(axis=0)
    m_r = p_r * (g.weight / norm_r)[None, :]  # S_i = Σ_j m_ij L_j
    m_m = p_m * (g.weight / norm_m)[None, :]
    del p_r, p_m, cos_ij
    mu = g.omega[:, 2]
    beam = np.exp(-med.tau / mu0)  # (3, L)
    cos0 = g.omega @ sun
    src1 = (
        (
            med.sca_r[:, :, None] * rayleigh_phase(cos0)[None, None, :]
            + med.sca_m[:, :, None] * mie_phase(med.g, cos0)[None, None, :]
        )
        / med.ext[:, :, None]
        * beam[:, :, None]
    )
    ground1 = (med.albedo / math.pi) * mu0 * beam[:, -1]  # (3,)
    up = ~g.down
    bottom = np.where(up[None, :], ground1[:, None], 0.0)
    order = transfer(med, src1, mu, bottom)
    total = order.copy()
    first = np.abs(order).max()
    n = 1
    while True:
        flat = order.reshape(-1, order.shape[-1])
        s_r = (flat @ m_r.T).reshape(order.shape)
        s_m = (flat @ m_m.T).reshape(order.shape)
        src = (med.sca_r[:, :, None] * s_r + med.sca_m[:, :, None] * s_m) / med.ext[:, :, None]
        e_down = (order[:, -1, :] * np.where(g.down, -mu, 0.0)[None, :] * g.weight).sum(axis=1)
        bottom = np.where(up[None, :], (med.albedo / math.pi) * e_down[:, None], 0.0)
        order = transfer(med, src, mu, bottom)
        total += order
        n += 1
        if np.abs(order).max() < 1e-7 * first or n > 60:
            break
    return Solution(med, g, total, sun, mu0, norm_r, norm_m, n)


def sky_radiance(sol: Solution, view_zenith_deg: float, azimuth_deg: float) -> tuple[F, F]:
    """Radiance (3,) reaching the ground from the sky direction at the given zenith angle and
    azimuth from the Sun: all orders, and the first alone."""
    med, g = sol.med, sol.grid
    tv = math.radians(view_zenith_deg)
    pv = math.radians(azimuth_deg)
    look = np.array([math.sin(tv) * math.cos(pv), math.sin(tv) * math.sin(pv), math.cos(tv)])
    out_dir = -look  # propagation
    cos0 = float(out_dir @ sol.sun)
    beam = np.exp(-med.tau / sol.mu0)
    j1 = (
        (med.sca_r * rayleigh_phase(np.array(cos0)) + med.sca_m * mie_phase(med.g, np.array(cos0)))
        / med.ext
        * beam
    )  # (3, L)
    cos_j = np.clip(g.omega @ out_dir, -1.0, 1.0)
    w_r = rayleigh_phase(cos_j) * g.weight / sol.norm_r
    w_m = mie_phase(med.g, cos_j) * g.weight / sol.norm_m
    jm = (med.sca_r * (sol.total @ w_r) + med.sca_m * (sol.total @ w_m)) / med.ext
    mu = np.array([out_dir[2]])
    full = transfer(med, (j1 + jm)[:, :, None], mu, None)[:, -1, 0]
    single = transfer(med, j1[:, :, None], mu, None)[:, -1, 0]
    return full, single


def fluxes(sol: Solution) -> dict[str, F]:
    """Diffuse fluxes (per unit beam irradiance): up at the top, down at the ground; and the
    direct beam's at the ground (for energy checks)."""
    g = sol.grid
    mu = g.omega[:, 2]
    top_up = (sol.total[:, 0, :] * np.where(~g.down, mu, 0.0) * g.weight).sum(axis=1)
    ground_down = (sol.total[:, -1, :] * np.where(g.down, -mu, 0.0) * g.weight).sum(axis=1)
    ground_up = (sol.total[:, -1, :] * np.where(~g.down, mu, 0.0) * g.weight).sum(axis=1)
    direct = sol.mu0 * np.exp(-sol.med.tau[:, -1] / sol.mu0)
    return {"topUp": top_up, "groundDown": ground_down, "groundUp": ground_up, "direct": direct}


def cases() -> list[tuple[float, float, float]]:
    out = []
    for sz in SUN_ZENITHS_DEG:
        for vz in VIEW_ZENITHS_DEG:
            for az in AZIMUTHS_DEG if vz > 0 else (0.0,):
                s = math.sin(math.radians(sz)) * math.sin(math.radians(vz)) * math.cos(
                    math.radians(az)
                ) + math.cos(math.radians(sz)) * math.cos(math.radians(vz))
                if math.degrees(math.acos(min(1.0, s))) < MIN_SCATTERING_ANGLE_DEG:
                    continue
                out.append((sz, vz, az))
    return out


def reference(a: Atmo, n_mu: int = 24, n_phi: int = 48, levels: int = 160) -> list[dict[str, Any]]:
    med = medium(a, levels)
    rows: list[dict[str, Any]] = []
    by_sun: dict[float, Solution] = {}
    for sz, vz, az in cases():
        if sz not in by_sun:
            by_sun[sz] = solve(med, sz, n_mu, n_phi)
        full, single = sky_radiance(by_sun[sz], vz, az)
        rows.append(
            {
                "sunZenithDeg": sz,
                "viewZenithDeg": vz,
                "azimuthDeg": az,
                "radiance": [float(f"{v:.6g}") for v in full],
                "singleScattering": [float(f"{v:.6g}") for v in single],
            }
        )
    return rows


def main() -> None:
    body_id, body = catalogue_atmospheres()[0]
    a = atmo_from_catalogue(body)
    rows = reference(a)
    write_fixture(
        "sky/successive-orders.json",
        {
            "meta": meta(
                "sky_reference.py",
                "Successive orders of scattering in a plane-parallel atmosphere (this pipeline), "
                f"for the catalogue atmosphere of {body_id}",
                body=body_id,
                parameters=dict(zip(_names(), a.parameters, strict=True)),
                grid={"muPerHemisphere": 24, "azimuths": 48, "levels": 160},
                units="radiance per unit solar irradiance (sr⁻¹)",
            ),
            "cases": rows,
        },
    )


def _names() -> tuple[str, ...]:
    from ..data.sky import PARAMETERS

    return PARAMETERS
