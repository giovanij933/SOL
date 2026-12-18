"""The Milky Way map's pieces: the file format, the smoothing, the Magellanic Clouds' disks.

The whole build needs the raw catalogues (``scripts/fetch-assets``); the shipped file is
checked against Pioneer 10 and the drawn stars in tests/accuracy/milkyWay.test.ts.
"""

import gzip
import math

import numpy as np
import pytest

from orrery_pipeline.data import milkyway as mw
from orrery_pipeline.paths import PUBLIC_DATA_DIR

LMC = mw.Cloud(
    name="Large Magellanic Cloud",
    ra=math.radians(80.894),
    dec=math.radians(-69.756),
    b_mag=0.80,
    v_mag=0.29,
    major_deg=646.0 / 60,
    minor_deg=550.0 / 60,
    pa_deg=170.0,
)


def _area(width: int, height: int) -> np.ndarray:
    _, lat = mw.grid(width, height)
    return (360.0 / width) * (180.0 / height) * np.cos(np.radians(lat))[:, None]


def test_round_trip_and_deterministic_bytes() -> None:
    rng = np.random.default_rng(7)
    s10 = 10 ** rng.uniform(0.9, 3.1, (mw.HEIGHT, mw.WIDTH))
    bv = np.round(rng.uniform(0.4, 1.1, (mw.COLOUR_HEIGHT, mw.COLOUR_WIDTH)), 2)
    z = np.zeros((1, 1))
    m = mw.MilkyWay(s10, bv, z, z, z, 0, np.zeros(2), np.zeros((1, 1), dtype=bool))
    data = mw.encode(m)
    assert data == mw.encode(m), "the same map gives the same bytes (gzip mtime 0)"
    got, got_bv = mw.decode(data)
    step = (
        (math.ceil(math.log10(s10.max()) * 100) - math.floor(math.log10(s10.min()) * 100))
        / 100
        / 255
    )
    assert np.max(np.abs(np.log10(got / s10))) <= step / 2 + 1e-6
    assert np.max(np.abs(got_bv - bv)) < 1e-6
    head = gzip.decompress(data)[:4]
    assert head == b"ORMW"


def test_smoothing_keeps_the_light() -> None:
    w, h = 256, 128
    img = np.zeros((h, w))
    img[40, 100] = 1.0 / _area(w, h)[40, 0]  # one unit of light in one pixel
    out = mw.smooth(img, np.full(h, 2.0))
    assert float(np.sum(out * _area(w, h))) == pytest.approx(1.0, rel=1e-3)


def test_the_large_clouds_disk() -> None:
    # The scale length that puts B_T's light inside the 25 mag/arcsec² isophote at D25/2:
    # close to the disk scale lengths in the literature (about 1.5° for the Large Cloud).
    h = LMC.scale_deg
    assert 1.5 < h < 1.9
    i25 = 10 ** (0.4 * (mw.MU_S10 - mw.MU_25))
    q = LMC.minor_deg / LMC.major_deg
    light = 2 * math.pi * q * h * h * i25 * math.exp(LMC.major_deg / 2 / h)
    assert 10 - 2.5 * math.log10(light) == pytest.approx(LMC.b_mag, abs=1e-6)
    w, hh = 1024, 512
    p = mw.cloud_profile(LMC, w, hh)
    assert float(np.sum(p * _area(w, hh))) == pytest.approx(1.0, rel=1e-9)
    # Its brightest pixel is next to the Cloud's centre, (l, b) = (280.47°, −32.89°).
    j, i = np.unravel_index(int(np.argmax(p)), p.shape)
    lon, lat = mw.grid(w, hh)
    assert lon[i] == pytest.approx(280.47, abs=0.5)
    assert lat[j] == pytest.approx(-32.89, abs=0.5)
    # The elliptical radius is zero at the centre and grows to D25/2 at the isophote.
    r = mw.cloud_radius(LMC, w, hh)
    assert float(r.min()) < 0.3


@pytest.mark.skipif(not (mw.OPENNGC / "addendum.csv").exists(), reason="needs scripts/fetch-assets")
def test_clouds_are_read_from_hyperleda_photometry() -> None:
    lmc, smc = mw.read_clouds()
    assert (lmc.name, lmc.v_mag, lmc.b_mag) == ("Large Magellanic Cloud", 0.29, 0.80)
    assert (smc.name, smc.v_mag, smc.b_mag) == ("Small Magellanic Cloud", 2.30, 2.75)
    assert 0.6 < smc.scale_deg < 0.9


@pytest.mark.skipif(not (PUBLIC_DATA_DIR / "milky-way.bin").exists(), reason="not built")
def test_the_shipped_map() -> None:
    s10, bv = mw.decode((PUBLIC_DATA_DIR / "milky-way.bin").read_bytes())
    assert s10.shape == (mw.HEIGHT, mw.WIDTH)
    assert bv.shape == (mw.COLOUR_HEIGHT, mw.COLOUR_WIDTH)
    # Darkest near the galactic poles (Pioneer: 20–35 S10☉ at 440 nm), brightest in the
    # plane towards the centre (a few hundred to over a thousand).
    assert 5 < float(s10.min()) < 30
    assert 500 < float(s10.max()) < 3000
    assert float(bv.min()) > 0.3 and float(bv.max()) < 1.3
