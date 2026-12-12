"""The sky table (multiple scattering, ozone air mass) and the plane-parallel reference."""

import math
from dataclasses import replace
from functools import cache

import numpy as np
import pytest

from orrery_pipeline.data import sky
from orrery_pipeline.fixtures import sky_reference as sr
from orrery_pipeline.paths import PUBLIC_DATA_DIR


@cache
def earth() -> sky.Atmo:
    return sky.atmo_from_catalogue(sky.catalogue_atmospheres()[0][1])


@cache
def columns() -> sky.ColumnTable:
    return sky.ColumnTable.build(earth(), nr=64, nmu=256, steps=1000)


def brute_column(a: sky.Atmo, h: float, mu: float, which: int, ds: float = 0.01) -> float:
    """Uniform steps along the straight ray: independent of the builder's node spacing."""
    r = a.radius_km + h
    total, s = 0.0, ds / 2
    while True:
        hh = math.sqrt(r * r + 2 * r * mu * s + s * s) - a.radius_km
        if hh > a.top_km:
            return total * ds
        if which == 0:
            total += math.exp(-max(hh, 0) / a.h_r)
        elif which == 1:
            total += math.exp(-max(hh, 0) / a.h_m)
        else:
            total += max(0.0, 1 - abs(hh - a.o_centre) / a.o_half)
        s += ds


@pytest.mark.parametrize(
    ("h", "mu"), [(0.0, 1.0), (0.0, 0.2), (0.0, 0.0), (5.0, -0.03), (30.0, -0.06)]
)
def test_ray_columns_match_brute_force(h: float, mu: float) -> None:
    a = earth()
    got = sky.ray_columns(a, np.array([a.radius_km + h]), np.array([mu]))[:, 0]
    for k in range(3):
        want = brute_column(a, h, mu, k)
        assert got[k] == pytest.approx(want, rel=2e-4, abs=1e-6)


def test_ozone_air_mass_limits() -> None:
    a = earth()
    m = sky.ozone_air_mass(a, np.array([0.0, 0.0, 30.0, 45.0]), np.array([1.0, 0.0, 1.0, 1.0]))
    # Overhead from the ground: the vertical column itself.
    assert m[0] == pytest.approx(1.0, rel=1e-6)
    # On the horizon: a thin shell at 25 km would give (R + 25)/√((R + 25)² − R²) = 11.3; the
    # layer is thick.
    thin = (a.radius_km + 25) / math.sqrt((a.radius_km + 25) ** 2 - a.radius_km**2)
    assert 1.0 < m[1] / thin < 1.05
    # From 30 km up, the part of the tent above: (10 km · 10/15)/2 over 15 km.
    assert m[2] == pytest.approx((10 * 10 / 15 / 2) / 15, rel=1e-6)
    assert m[3] == 0.0


def test_column_table_interpolates_within_a_percent_of_transmittance() -> None:
    a = earth()
    rng = np.random.default_rng(1)
    h = a.top_km * rng.uniform(0, 1, 300) ** 2
    r = a.radius_km + h
    mu_h = sky.horizon_mu(r, a.radius_km)
    mu = mu_h + (1 - mu_h) * rng.uniform(0, 1, 300) ** 3
    direct = sky.ray_columns(a, r, mu, 2000)
    looked = columns().lookup(r, mu)
    beta = np.stack([a.beta_r, a.beta_me, a.beta_o], axis=1)  # (3 channels, 3 species)
    t_direct = np.exp(-(beta @ direct))
    t_looked = np.exp(-(beta @ looked))
    assert np.abs(t_looked - t_direct).max() < 0.01


def test_multiple_scattering_converges_and_conserves() -> None:
    a = earth()
    mus = np.array([1.0, 0.2, 0.0, -0.05, -0.1])
    for h in (0.0, 3.0, 25.0):
        base = sky.multiple_scattering_row(a, columns(), h, mus)
        fine = sky.multiple_scattering_row(
            a, columns(), h, mus, n_up=40, n_down=16, n_phi=40, steps=160
        )
        assert np.all(base > 0)
        assert np.abs(base / fine - 1).max() < 0.01, (h, base / fine)
    # Twilight: falls by orders of magnitude as the Sun sinks, never negative.
    row = sky.multiple_scattering_row(a, columns(), 0.0, np.array([0.0, -0.1, -0.2, -0.4]))
    assert np.all(np.diff(row, axis=1) < 0)
    assert row[:, -1].max() < 1e-6 * row[:, 0].min()


def test_multiple_scattering_vanishes_without_scattering_or_light() -> None:
    a = earth()
    clear = replace(a, beta_r=np.zeros(3), beta_me=np.zeros(3), beta_ms=np.zeros(3), albedo=0.0)
    assert np.all(sky.multiple_scattering_row(clear, columns(), 2.0, np.array([0.7])) == 0)


def test_shipped_table_matches_the_catalogue_and_this_code() -> None:
    a = earth()
    params, table = sky.decode((PUBLIC_DATA_DIR / "sky-earth.bin").read_bytes())
    assert params == a.parameters, "the catalogue changed: rerun `orrery-pipeline data --only sky`"
    assert table.shape == (sky.HEIGHT, sky.WIDTH, 4)
    mus, hs = sky.table_axes(sky.WIDTH, sky.HEIGHT, a.top_km)
    for j, i in [(0, 255), (5, 128), (20, 100), (40, 60)]:
        psi = sky.multiple_scattering_row(a, columns(), float(hs[j]), mus[i : i + 1])[:, 0]
        assert table[j, i, :3] == pytest.approx(psi, rel=0.01)
        oz = sky.ozone_air_mass(a, np.array([hs[j]]), mus[i : i + 1])[0]
        assert table[j, i, 3] == pytest.approx(oz, rel=1e-5, abs=1e-6)


# --- the plane-parallel reference -----------------------------------------------------------


def test_reference_conserves_energy() -> None:
    a = earth()
    cons = replace(a, beta_ms=a.beta_me.copy(), beta_o=np.zeros(3), albedo=0.0)
    for sz in (0.0, 60.0):
        # Measured on this grid: 2.1 × 10⁻⁵ (the Sun overhead), 7.1 × 10⁻⁵ (60° from it).
        sol = sr.solve(sr.medium(cons, 160), sz, n_mu=16, n_phi=32)
        f = sr.fluxes(sol)
        total = (f["topUp"] + f["groundDown"] + f["direct"]) / sol.mu0
        assert np.abs(total - 1).max() < 2e-4


def test_reference_reflects_the_ground() -> None:
    """With a white ground and nothing absorbing, nothing is lost: what leaves at the top is
    what came in."""
    a = earth()
    white = replace(a, beta_ms=a.beta_me.copy(), beta_o=np.zeros(3), albedo=1.0)
    sol = sr.solve(sr.medium(white, 120), 30.0, n_mu=12, n_phi=24)
    f = sr.fluxes(sol)
    assert np.abs(f["topUp"] / sol.mu0 - 1).max() < 2e-3


def test_reference_single_scattering_matches_the_closed_form() -> None:
    """A thin homogeneous layer of molecules over a black ground, the Sun overhead: the light
    reaching the ground from straight up (towards the Sun, Θ = 0) has scattered once with
    the same attenuation all the way, ϖ·p(0)·τ·e^(−τ)."""
    a = earth()
    thin = replace(
        a,
        beta_me=np.zeros(3),
        beta_ms=np.zeros(3),
        beta_o=np.zeros(3),
        albedo=0.0,
        h_r=1e6,  # uniform density over the 80 km
        beta_r=np.full(3, 0.01 / 80),
    )
    sol = sr.solve(sr.medium(thin, 80), 0.0, n_mu=8, n_phi=16)
    _, single = sr.sky_radiance(sol, 0.0, 0.0)
    tau = 0.01 * (1 - math.exp(-80 / 1e6)) * 1e6 / 80
    want = 3 / (16 * math.pi) * 2 * tau * math.exp(-tau)
    assert single == pytest.approx(np.full(3, want), rel=1e-4)


def test_reference_converges_with_the_grid() -> None:
    med = sr.medium(earth(), 120)
    coarse = sr.solve(med, 60.0, n_mu=12, n_phi=24)
    fine = sr.solve(med, 60.0, n_mu=20, n_phi=40)
    for vz, az in [(0.0, 0.0), (70.0, 90.0), (50.0, 180.0)]:
        c, _ = sr.sky_radiance(coarse, vz, az)
        f, _ = sr.sky_radiance(fine, vz, az)
        assert np.abs(c / f - 1).max() < 0.005
