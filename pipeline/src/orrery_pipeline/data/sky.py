"""Sky tables for the atmosphere shaders: multiple scattering and the ozone air mass.

For each catalogue body with ``render.atmosphere``, ``public/data/sky-<id>.bin``: on a grid of
the height h ∈ [0, top] and the Sun's cosine zenith angle μ ∈ [−1, 1] at that height,

* Ψ_ms per channel, the source of light scattered more than once (Hillaire 2020, "A Scalable
  and Production Ready Sky and Atmosphere Rendering Technique"), in radiance per unit solar
  irradiance (sr⁻¹): a step of the view ray with scattering optical depth Δτ_s adds Δτ_s·Ψ_ms
  to the light it scatters once;
* the ozone air mass: the ozone column from that point towards the Sun over the vertical
  column (below the horizon, the grazing value, for the part of the Sun's disk still up).

The model is the app's (src/core/optics/atmosphere.ts): exponential molecules and aerosols,
an ozone tent, three wavelengths, a spherical planet of the body's mean radius, the top
``TOP_SCALE_HEIGHTS`` scale heights up or at the top of the ozone layer. Ψ_ms at a point x is

    Ψ_ms = L₂ / (1 − f_ms),
    L₂   = 1/4π ∫ L₁(x, ω) dω,      f_ms = 1/4π ∫ ∫ σ_s(y) T(x, y) dt dω,

where L₁(x, ω) is the sunlight scattered once anywhere along the ray from x in direction ω
(true phase functions, sunlight attenuated to each point and cut by the planet's shadow, the
ground's Lambertian reflection at the end of a ray that meets it) and f_ms the share of an
isotropic field the air around x scatters back to it: light scattered more than once is
taken as isotropic, and each further order as f_ms times the one before. Hillaire uses an
isotropic phase function for the first scattering as well; here it is the true one, at no
cost. Columns along the rays are exact under the same assumption as the app's
(heights linear within a step); columns towards the Sun come from a fine table of exact
columns (Bruneton 2017's parametrisation).

Directions: Gauss–Legendre in μ_v on each side of the horizon (nodes drawn towards it, where
the paths are longest) times Gauss–Legendre in the azimuth from the Sun over [0, π], doubled
(the light is symmetric about the Sun's vertical).

Format (version 1, little-endian):

    offset 0   magic  b"ORSK"
           4   u16    version = 1
           6   u16    number of parameters P (19)
           8   u32    width W (samples in μ)
          12   u32    height H (samples in h)
          16   f64[P] parameters, in PARAMETERS order (the catalogue values the table was
                      built from, so the app's tests can tell a stale table)
      16 + 8P  f32[W·H·4]  RGBA samples, row by row from h = 0: Ψ_ms red, green, blue, ozone
                      air mass

Sample (i, j) lies at u = i/(W − 1), v = j/(H − 1), where u = (1 + sign(μ)·√|μ|)/2 and
v = √(h/top).
"""

from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from orrery_pipeline.paths import PUBLIC_DATA_DIR, SRC_DIR

F = NDArray[np.float64]

MAGIC = b"ORSK"
VERSION = 1
WIDTH = 256
HEIGHT = 64
#: As core/optics/atmosphere.ts.
TOP_SCALE_HEIGHTS = 10
#: The Sun's angular radius at 1 au (rad), for the smooth edge of the planet's shadow.
SUN_ANGULAR_RADIUS = 0.00465

PARAMETERS = (
    "radiusKm",
    "topKm",
    "sunAngularRadius",
    "groundAlbedo",
    "rayleighDepthR",
    "rayleighDepthG",
    "rayleighDepthB",
    "rayleighScaleHeightKm",
    "mieDepthR",
    "mieDepthG",
    "mieDepthB",
    "mieSingleScatteringAlbedo",
    "mieAsymmetry",
    "mieScaleHeightKm",
    "ozoneDepthR",
    "ozoneDepthG",
    "ozoneDepthB",
    "ozoneCentreKm",
    "ozoneHalfWidthKm",
)


@dataclass(frozen=True)
class Atmo:
    """An atmosphere's coefficients (per km at altitude 0, or at the ozone peak)."""

    radius_km: float
    top_km: float
    albedo: float
    beta_r: F  # Rayleigh extinction = scattering, (3,)
    h_r: float
    beta_me: F  # aerosol extinction, (3,)
    beta_ms: F  # aerosol scattering, (3,)
    h_m: float
    g: float
    beta_o: F  # ozone absorption at the peak, (3,)
    o_centre: float
    o_half: float
    parameters: tuple[float, ...]

    @property
    def top_radius(self) -> float:
        return self.radius_km + self.top_km


def atmo_from_catalogue(body: dict[str, Any]) -> Atmo:
    """The atmosphere of a catalogue body, as core/optics/atmosphere.ts makes it."""
    spec = body["render"]["atmosphere"]
    radius = float(body["shape"]["meanKm"])
    ray = spec["rayleigh"]
    tau_r = np.array(ray["opticalDepth"]["value"], dtype=float)
    h_r = float(ray["scaleHeightKm"]["value"])
    mie = spec.get("mie")
    if mie:
        tau_m = np.array(mie["opticalDepth"]["value"], dtype=float)
        ssa = float(mie["singleScatteringAlbedo"]["value"])
        g = float(mie["asymmetry"]["value"])
        h_m = float(mie["scaleHeightKm"]["value"])
    else:
        tau_m, ssa, g, h_m = np.zeros(3), 0.0, 0.0, 0.0
    oz = spec.get("ozone")
    if oz:
        tau_o = np.array(oz["opticalDepth"]["value"], dtype=float)
        centre = float(oz["centreKm"]["value"])
        half = float(oz["halfWidthKm"]["value"])
    else:
        tau_o, centre, half = np.zeros(3), 0.0, 0.0
    albedo = float(spec["groundAlbedo"]["value"]) if "groundAlbedo" in spec else 0.0
    top = max(TOP_SCALE_HEIGHTS * max(h_r, h_m), centre + half if oz else 0.0)
    beta_me = tau_m / h_m if mie else np.zeros(3)
    params = (
        radius,
        top,
        SUN_ANGULAR_RADIUS,
        albedo,
        *tau_r.tolist(),
        h_r,
        *tau_m.tolist(),
        ssa,
        g,
        h_m,
        *tau_o.tolist(),
        centre,
        half,
    )
    assert len(params) == len(PARAMETERS)
    return Atmo(
        radius_km=radius,
        top_km=top,
        albedo=albedo,
        beta_r=tau_r / h_r,
        h_r=h_r,
        beta_me=beta_me,
        beta_ms=beta_me * ssa,
        h_m=h_m if mie else 1.0,
        g=g,
        beta_o=tau_o / half if oz else np.zeros(3),
        o_centre=centre,
        o_half=half if oz else 1.0,
        parameters=params,
    )


# ---------------------------------------------------------------------------------------------
# Profiles, columns over a segment, phase functions (as core/optics/atmosphere.ts)


def ozone_density(h: F, c: float, w: float) -> F:
    out: F = np.maximum(0.0, 1.0 - np.abs(h - c) / w)
    return out


def ozone_cumulative(h: F, c: float, w: float) -> F:
    x = np.clip((h - c) / w, -1.0, 1.0)
    out: F = np.where(x <= 0, w * (x + 1) ** 2 / 2, w * (1 - (1 - x) ** 2 / 2))
    return out


def segment_column(ha: F, hb: F, scale: float, ds: F) -> F:
    """Column of e^(−h/H) over a segment whose height changes linearly from ha to hb."""
    ra = np.exp(-ha / scale)
    rb = np.exp(-hb / scale)
    dh = (hb - ha) / scale
    safe = np.where(np.abs(dh) > 1e-6, dh, 1.0)
    out: F = ds * np.where(np.abs(dh) > 1e-6, (ra - rb) / safe, ra * (1 - dh / 2))
    return out


def ozone_segment_column(ha: F, hb: F, c: float, w: float, ds: F) -> F:
    dh = hb - ha
    safe = np.where(np.abs(dh) > 1e-9 * w, dh, 1.0)
    mean = np.where(
        np.abs(dh) > 1e-9 * w,
        (ozone_cumulative(hb, c, w) - ozone_cumulative(ha, c, w)) / safe,
        ozone_density((ha + hb) / 2, c, w),
    )
    out: F = ds * mean
    return out


def rayleigh_phase(c: F) -> F:
    out: F = 3 / (16 * math.pi) * (1 + c * c)
    return out


def mie_phase(g: float, c: F) -> F:
    g2 = g * g
    d = 1 + g2 - 2 * g * c
    out: F = 3 / (8 * math.pi) * (1 - g2) * (1 + c * c) / ((2 + g2) * d * np.sqrt(d))
    return out


def horizon_mu(r: F | float, radius: float) -> F:
    """Cosine zenith angle of the planet's horizon seen from radius r ≥ R."""
    q = np.minimum(radius / np.asarray(r, dtype=float), 1.0)
    out: F = -np.sqrt(1 - q * q)
    return out


def sun_visibility(r: F, mu: F, radius: float, theta: float) -> F:
    """Share of the Sun's disk above the horizon (as `sunVisibility`)."""
    q = np.minimum(radius / r, 1.0)
    x = (mu + np.sqrt(1 - q * q)) / np.maximum(q, 1e-6)
    s = np.clip((x + theta) / (2 * theta), 0.0, 1.0)
    out: F = s * s * (3 - 2 * s)
    return out


def segment_nodes(r: F, mu: F, t_end: F, steps: int) -> F:
    """Distances of steps + 1 nodes along rays from radius r (cos zenith μ) to t_end: quadratic
    on each side of the point nearest the centre (as `segmentNodes`). Shape (..., steps + 1)."""
    t_min = np.clip(-r * mu, 0.0, t_end)
    before = t_min
    after = t_end - t_min
    f = before / np.maximum(before + after, 1e-30)
    u = np.linspace(0.0, 1.0, steps + 1)
    fe = f[..., None]
    qa = (fe - u) / np.maximum(fe, 1e-9)
    qb = (u - fe) / np.maximum(1 - fe, 1e-9)
    out: F = np.where(
        u <= fe,
        t_min[..., None] - before[..., None] * qa * qa,
        t_min[..., None] + after[..., None] * qb * qb,
    )
    return out


def distance_to_top(r: F, mu: F, top_radius: float) -> F:
    out: F = -r * mu + np.sqrt(np.maximum(r * r * (mu * mu - 1) + top_radius**2, 0.0))
    return out


def distance_to_ground(r: F, mu: F, radius: float) -> F:
    """Distance along the ray to the ground, or inf where it misses. A ray down from the
    ground itself meets it at once (rounding can put the root a hair below zero)."""
    disc = r * r * (mu * mu - 1) + radius**2
    t = -r * mu - np.sqrt(np.maximum(disc, 0.0))
    out: F = np.where((disc >= 0) & (mu < 0), np.maximum(t, 0.0), np.inf)
    return out


# ---------------------------------------------------------------------------------------------
# Exact columns along rays to space


def ray_columns(a: Atmo, r: F, mu: F, steps: int = 2000) -> F:
    """Columns (km at reference density) of the three profiles from radius r towards cos
    zenith μ out to the top, for rays that miss the ground: shape (3, ...)."""
    t_end = distance_to_top(r, mu, a.top_radius)
    nodes = segment_nodes(r, mu, t_end, steps)
    re = r[..., None]
    me = mu[..., None]
    h = np.sqrt(np.maximum(re * re + 2 * re * me * nodes + nodes * nodes, 0.0)) - a.radius_km
    h = np.maximum(h, 0.0)
    ha, hb = h[..., :-1], h[..., 1:]
    ds = np.diff(nodes, axis=-1)
    cr = segment_column(ha, hb, a.h_r, ds).sum(axis=-1)
    cm = segment_column(ha, hb, a.h_m, ds).sum(axis=-1)
    co = ozone_segment_column(ha, hb, a.o_centre, a.o_half, ds).sum(axis=-1)
    out: F = np.stack([cr, cm, co])
    return out


@dataclass(frozen=True)
class ColumnTable:
    """Exact columns to space on Bruneton's (r, μ) grid, for rays above the horizon."""

    a: Atmo
    data: F  # (3, NR, NMU)

    @classmethod
    def build(cls, a: Atmo, nr: int = 128, nmu: int = 512, steps: int = 2000) -> ColumnTable:
        xr = np.linspace(0.0, 1.0, nr)
        xmu = np.linspace(0.0, 1.0, nmu)
        data = np.empty((3, nr, nmu))
        for i, x in enumerate(xr):
            r, mu = cls.to_r_mu(a, np.full(nmu, x), xmu)
            data[:, i, :] = ray_columns(a, r, mu, steps)
        return cls(a, data)

    @staticmethod
    def to_r_mu(a: Atmo, xr: F, xmu: F) -> tuple[F, F]:
        big_h = math.sqrt(a.top_radius**2 - a.radius_km**2)
        rho = big_h * xr
        r = np.sqrt(rho * rho + a.radius_km**2)
        d_min = a.top_radius - r
        d_max = rho + big_h
        d = d_min + xmu * (d_max - d_min)
        safe = np.where(d > 0, d, 1.0)
        mu = np.where(d > 0, (big_h**2 - rho * rho - d * d) / (2 * r * safe), 1.0)
        return r, np.clip(mu, -1.0, 1.0)

    def lookup(self, r: F, mu: F) -> F:
        """Columns (3, ...) from radius r towards μ, clamped to the horizon below it."""
        a = self.a
        r = np.clip(r, a.radius_km, a.top_radius)
        mu = np.maximum(mu, horizon_mu(r, a.radius_km))
        big_h = math.sqrt(a.top_radius**2 - a.radius_km**2)
        rho = np.sqrt(np.maximum(r * r - a.radius_km**2, 0.0))
        d = distance_to_top(r, mu, a.top_radius)
        d_min = a.top_radius - r
        d_max = rho + big_h
        xmu = np.clip((d - d_min) / np.maximum(d_max - d_min, 1e-12), 0.0, 1.0)
        xr = np.clip(rho / big_h, 0.0, 1.0)
        nr, nmu = self.data.shape[1:]
        fx = xr * (nr - 1)
        fy = xmu * (nmu - 1)
        i = np.minimum(np.floor(fx).astype(int), nr - 2)
        j = np.minimum(np.floor(fy).astype(int), nmu - 2)
        wx = fx - i
        wy = fy - j
        c = self.data
        top = c[:, i, j] + (c[:, i + 1, j] - c[:, i, j]) * wx
        bottom = c[:, i, j + 1] + (c[:, i + 1, j + 1] - c[:, i, j + 1]) * wx
        out: F = top + (bottom - top) * wy
        return out


def sun_transmittance(a: Atmo, columns: ColumnTable, r: F, mu: F) -> F:
    """Sunlight reaching radius r with the Sun at cos zenith μ: (3, ...)."""
    c = columns.lookup(r, mu)
    tau = (
        a.beta_r[:, None] * c[0].reshape(1, -1)
        + a.beta_me[:, None] * c[1].reshape(1, -1)
        + a.beta_o[:, None] * c[2].reshape(1, -1)
    ).reshape((3, *np.shape(r)))
    vis = sun_visibility(r, mu, a.radius_km, SUN_ANGULAR_RADIUS)
    out: F = np.exp(-tau) * vis
    return out


# ---------------------------------------------------------------------------------------------
# Multiple scattering


@dataclass(frozen=True)
class Directions:
    """Unit vectors in the local frame (z up, the Sun in the x–z plane) and their weights
    (summing to 4π)."""

    omega: F  # (D, 3)
    weight: F  # (D,)


def directions(r: float, radius: float, n_up: int, n_down: int, n_phi: int) -> Directions:
    mu_h = float(horizon_mu(r, radius))
    q_up, w_up = np.polynomial.legendre.leggauss(n_up)
    q_dn, w_dn = np.polynomial.legendre.leggauss(n_down)
    # Nodes on [0, 1], drawn towards the horizon by μ = μ_h ± (span)·q².
    qu, wu = (q_up + 1) / 2, w_up / 2
    qd, wd = (q_dn + 1) / 2, w_dn / 2
    mu_up = mu_h + (1 - mu_h) * qu * qu
    wmu_up = wu * 2 * (1 - mu_h) * qu
    mu_dn = mu_h - (1 + mu_h) * qd * qd
    wmu_dn = wd * 2 * (1 + mu_h) * qd
    mu = np.concatenate([mu_up, mu_dn])
    wmu = np.concatenate([wmu_up, wmu_dn])
    p, wp = np.polynomial.legendre.leggauss(n_phi)
    phi = (p + 1) * math.pi / 2
    wphi = wp * math.pi / 2 * 2  # [0, π], doubled by symmetry
    mm, pp = np.meshgrid(mu, phi, indexing="ij")
    ww = np.outer(wmu, wphi)
    s = np.sqrt(np.maximum(1 - mm * mm, 0.0))
    omega = np.stack([s * np.cos(pp), s * np.sin(pp), mm], axis=-1).reshape(-1, 3)
    return Directions(omega=omega, weight=ww.reshape(-1))


def table_axes(width: int, height: int, top: float) -> tuple[F, F]:
    """The μ of each column and the h of each row of the table."""
    u = np.linspace(0.0, 1.0, width)
    x = 2 * u - 1
    mu = np.sign(x) * x * x
    v = np.linspace(0.0, 1.0, height)
    return mu, top * v * v


def multiple_scattering_row(
    a: Atmo,
    columns: ColumnTable,
    h: float,
    mus: F,
    n_up: int = 24,
    n_down: int = 10,
    n_phi: int = 24,
    steps: int = 96,
) -> F:
    """Ψ_ms (3, len(mus)) at height h for each Sun cosine zenith angle in `mus`."""
    radius = a.radius_km
    r = radius + h
    dirs = directions(r, radius, n_up, n_down, n_phi)
    om = dirs.omega
    mu_v = om[:, 2]
    rr = np.full(mu_v.shape, r)
    t_ground = distance_to_ground(rr, mu_v, radius)
    t_top = distance_to_top(rr, mu_v, a.top_radius)
    hits = np.isfinite(t_ground)
    t_end = np.where(hits, t_ground, t_top)
    nodes = segment_nodes(rr, mu_v, t_end, steps)  # (D, S + 1)
    ds = np.diff(nodes, axis=-1)
    mid = (nodes[:, :-1] + nodes[:, 1:]) / 2
    x0 = np.array([0.0, 0.0, r])

    def height_at(t: F) -> F:
        p = x0[None, None, :] + t[..., None] * om[:, None, :]
        out: F = np.maximum(np.linalg.norm(p, axis=-1) - radius, 0.0)
        return out

    hn = height_at(nodes)
    ha, hb = hn[:, :-1], hn[:, 1:]
    col_r = segment_column(ha, hb, a.h_r, ds)
    col_m = segment_column(ha, hb, a.h_m, ds)
    col_o = ozone_segment_column(ha, hb, a.o_centre, a.o_half, ds)
    tau = (
        a.beta_r[:, None, None] * col_r
        + a.beta_me[:, None, None] * col_m
        + a.beta_o[:, None, None] * col_o
    )  # (3, D, S)
    tc = np.maximum(tau, 1e-12)
    within = (1 - np.exp(-tc)) / tc
    t_before = np.exp(-(np.cumsum(tau, axis=-1) - tau))
    t_total = np.exp(-tau.sum(axis=-1))  # (3, D)
    sca_r = a.beta_r[:, None, None] * col_r
    sca_m = a.beta_ms[:, None, None] * col_m
    weight_step = t_before * within  # (3, D, S)
    # f_ms: isotropic transfer, independent of the Sun.
    f_dir = (weight_step * (sca_r + sca_m)).sum(axis=-1)  # (3, D)
    f_ms = (f_dir * dirs.weight[None, :]).sum(axis=-1) / (4 * math.pi)

    pm = x0[None, None, :] + mid[..., None] * om[:, None, :]  # (D, S, 3)
    rm = np.linalg.norm(pm, axis=-1)
    pg = x0[None, :] + np.where(hits, t_ground, 0.0)[:, None] * om
    rg = np.linalg.norm(pg, axis=-1)

    out = np.zeros((3, len(mus)))
    for k, mu_s in enumerate(mus):
        sun = np.array([math.sqrt(max(1 - mu_s * mu_s, 0.0)), 0.0, mu_s])
        cos_theta = om @ sun  # (D,)
        p_r = rayleigh_phase(cos_theta)
        p_m = mie_phase(a.g, cos_theta)
        mu_y = (pm @ sun) / rm
        t_sun = sun_transmittance(a, columns, np.maximum(rm, radius), mu_y)  # (3, D, S)
        src = sca_r * p_r[None, :, None] + sca_m * p_m[None, :, None]
        l1 = (weight_step * src * t_sun).sum(axis=-1)  # (3, D)
        # The ground's Lambertian reflection where the ray meets it.
        mu_g = (pg @ sun) / rg
        t_sun_g = sun_transmittance(a, columns, np.full(mu_g.shape, radius), mu_g)
        ground = t_total * t_sun_g * np.maximum(mu_g, 0.0)[None, :] * (a.albedo / math.pi)
        l1 = l1 + np.where(hits[None, :], ground, 0.0)
        l2 = (l1 * dirs.weight[None, :]).sum(axis=-1) / (4 * math.pi)
        out[:, k] = l2 / (1 - f_ms)
    return out


def ozone_air_mass(a: Atmo, h: F, mu: F, steps: int = 4000) -> F:
    """Ozone column towards μ over the vertical column, from height h (μ held at the
    horizon below it)."""
    if not np.any(a.beta_o):
        return np.zeros(np.broadcast(h, mu).shape)
    r = a.radius_km + h
    m = np.maximum(mu, horizon_mu(r, a.radius_km))
    out: F = ray_columns(a, r, m, steps)[2] / a.o_half
    return out


def build_table(a: Atmo, width: int = WIDTH, height: int = HEIGHT, **kw: Any) -> F:
    """The table (height, width, 4)."""
    columns = ColumnTable.build(a, nr=256, nmu=512)
    mus, hs = table_axes(width, height, a.top_km)
    table = np.zeros((height, width, 4))
    for j, h in enumerate(hs):
        table[j, :, :3] = multiple_scattering_row(a, columns, float(h), mus, **kw).T
        table[j, :, 3] = ozone_air_mass(a, np.full(width, h), mus)
    return table


def encode(a: Atmo, table: F) -> bytes:
    height, width, _ = table.shape
    head = MAGIC + struct.pack("<HHII", VERSION, len(PARAMETERS), width, height)
    params = struct.pack(f"<{len(PARAMETERS)}d", *a.parameters)
    return head + params + table.astype("<f4").tobytes()


def decode(blob: bytes) -> tuple[tuple[float, ...], F]:
    if blob[:4] != MAGIC:
        raise ValueError("not a sky table")
    version, count, width, height = struct.unpack_from("<HHII", blob, 4)
    if version != VERSION:
        raise ValueError(f"sky table version {version}")
    params = struct.unpack_from(f"<{count}d", blob, 16)
    start = 16 + 8 * count
    data = np.frombuffer(blob, dtype="<f4", count=width * height * 4, offset=start)
    return params, data.astype(float).reshape(height, width, 4)


def catalogue_atmospheres() -> list[tuple[str, dict[str, Any]]]:
    out: list[tuple[str, dict[str, Any]]] = []
    for path in sorted((SRC_DIR / "catalog/data").glob("*.json")):
        doc = json.loads(path.read_text())
        bodies = doc.get("bodies") if isinstance(doc, dict) else None
        for body in bodies or []:
            if body.get("render", {}).get("atmosphere"):
                out.append((body["id"], body))
    return out


def main() -> None:
    for body_id, body in catalogue_atmospheres():
        a = atmo_from_catalogue(body)
        table = build_table(a)
        path = PUBLIC_DATA_DIR / f"sky-{body_id}.bin"
        path.write_bytes(encode(a, table))
        zenith = table[0, -1, :3]
        print(
            f"{path.name}: {table.shape[1]}×{table.shape[0]}, top {a.top_km} km; "
            f"Ψ_ms at the ground, Sun overhead: {zenith.round(5).tolist()} sr⁻¹; "
            f"ozone air mass there, Sun on the horizon: {table[0, WIDTH // 2, 3]:.2f}"
        )
