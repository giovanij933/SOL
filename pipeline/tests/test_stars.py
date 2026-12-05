"""The star binaries: encoding round trip, and the shipped files are what the format says."""

import math
import struct

import pytest

from orrery_pipeline.data import stars
from orrery_pipeline.paths import PUBLIC_DATA_DIR


def _star(hyg_id: int, ra: float, dec: float, vmag: float, bv: float) -> stars.Star:
    return stars.Star(hyg_id, ra, dec, pm_ra=-546.0, pm_dec=-1223.1, vmag=vmag, bv=bv, name="")


def test_round_trip_within_quantisation() -> None:
    sample = [
        _star(1, 1.767791, -0.291751, -1.46, 0.009),  # Sirius
        _star(2, 6.2831853 + 0.25, 1.5, 7.98, 1.85),  # RA wraps into [0, 2π)
        _star(3, 0.0, -math.pi / 2, 11.2, -0.33),  # faintest encodable: V = 11.25
    ]
    decoded = stars.decode(stars.encode(sample))
    assert len(decoded) == len(sample)
    for s, (ra, dec, vmag, bv) in zip(sample, decoded, strict=True):
        # float32 angles: < 3e-7 rad (0.06″) at 2π.
        assert abs(math.remainder(ra - s.ra, 2 * math.pi)) < 3e-7
        assert 0 <= ra < 2 * math.pi
        assert abs(dec - s.dec) < 2e-7
        # 0.05 mag and 0.02 colour steps.
        assert abs(vmag - s.vmag) <= 0.025 + 1e-9
        assert abs(bv - s.bv) <= 0.01 + 1e-9


def test_out_of_range_values_clamp_instead_of_wrapping() -> None:
    (row,) = stars.decode(stars.encode([_star(1, 0.1, 0.1, 20.0, 9.0)]))
    assert row[2] == pytest.approx(255 / 20 - 1.5)
    assert row[3] == pytest.approx(127 / 50)
    data = stars.encode([stars.Star(1, 0.1, 0.1, 1e6, -1e6, 1.0, 0.5, "")])
    pm = struct.unpack_from("<hh", data, 16 + 8)
    assert pm == (32767, -32767)


def test_rejects_other_files() -> None:
    with pytest.raises(ValueError):
        stars.decode(b"PNG\x00" + bytes(12))
    with pytest.raises(ValueError):
        stars.decode(b"ORST" + struct.pack("<HHIf", 2, 0, 0, 2000.0))


@pytest.mark.parametrize(("tier", "lo", "hi"), [(0, -30.0, 6.5), (1, 6.5, 8.0)])
def test_shipped_tiers_hold_their_magnitude_range(tier: int, lo: float, hi: float) -> None:
    path = PUBLIC_DATA_DIR / f"stars-{tier}.bin"
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 8)[0]
    assert len(data) == 16 + n * (4 + 4 + 2 + 2 + 1 + 1 + 4)
    rows = stars.decode(data)
    mags = [r[2] for r in rows]
    assert mags == sorted(mags), "stars are sorted by brightness"
    assert all(lo - 0.025 < m <= hi + 0.025 for m in mags)
    assert all(0 <= r[0] < 2 * math.pi and abs(r[1]) <= math.pi / 2 for r in rows)
    if tier == 0:
        # Sirius first: RA 6h 45m 08.9s, Dec −16° 42′ 58″ (ICRS, J2000), V = −1.46.
        ra, dec, vmag, _ = rows[0]
        assert math.degrees(ra) == pytest.approx(101.2872, abs=1e-3)
        assert math.degrees(dec) == pytest.approx(-16.7161, abs=1e-3)
        assert vmag == pytest.approx(-1.45, abs=0.03)
        assert 8_000 < n < 10_000


# Raw HYG v4.1 rows (rarad, decrad, pmrarad) and Yale BSC5 J2000 places (Hoffleit & Warren
# 1991; 0.1 s in α, 1″ in δ). HYG's α was off by μα*·8.75 yr·(1/cos δ − 1): see stars.py.
HIPPARCOS_ROWS = {
    "Polaris": (0.6622870748653336, 1.5579526129751475, 2.143846095e-7, (2, 31, 48.7), -0.31),
    "eps Ind": (5.774112723667677, -0.9911022626319113, 1.91984763059e-5, (22, 3, 21.6), -15.20),
    "mu Cas": (0.29779075758043, 0.9585407670521963, 1.6587609192e-5, (1, 8, 16.4), -12.79),
    "Groombridge 1830": (
        3.1109149833224112,
        0.6583151445815625,
        1.9410436847e-5,
        (11, 52, 58.8),
        -7.69,
    ),
}


@pytest.mark.parametrize("name", HIPPARCOS_ROWS)
def test_hipparcos_right_ascension_restored_to_j2000(name: str) -> None:
    ra, dec, pm, (h, m, s), error_before = HIPPARCOS_ROWS[name]
    bsc = math.radians((h + m / 60 + s / 3600) * 15)

    def on_sky_arcsec(a: float) -> float:
        return math.degrees(math.remainder(a - bsc, 2 * math.pi)) * 3600 * math.cos(dec)

    assert on_sky_arcsec(ra) == pytest.approx(error_before, abs=0.01)
    # BSC5 rounds α to 0.1 s (≤ 0.75″ in α) and is itself good to a few tenths of an arcsecond.
    assert abs(on_sky_arcsec(stars.j2000_ra(ra, dec, pm))) < 0.6


def test_polaris_matches_hipparcos_j2000() -> None:
    # SIMBAD (Hipparcos 2007 propagated to J2000): α = 02h 31m 49.09456s.
    ra, dec, pm, *_ = HIPPARCOS_ROWS["Polaris"]
    simbad = math.radians((2 + 31 / 60 + 49.09456 / 3600) * 15)
    restored = stars.j2000_ra(ra, dec, pm)
    assert abs(math.degrees(restored - simbad) * 3600 * math.cos(dec)) < 0.01
