"""Leinert et al. (1998)'s tables as read from their transcriptions, and the galactic frame."""

import math

import numpy as np
import pytest

from orrery_pipeline.tables import galactic, leinert

needs_raw = pytest.mark.skipif(
    not (leinert.EXOSIMS.exists() and leinert.SKYSIM.exists() and leinert.TWILIGHT.exists()),
    reason="needs scripts/fetch-assets",
)


@needs_raw
def test_table17_agrees_across_transcriptions() -> None:
    # zodiacal_table() raises if EXOSIMS and skysim differ, or if Table 16 × 1.28 ≠ Table 17.
    t = leinert.zodiacal_table()
    assert t.shape[0] > 10 and t.shape[1] > 10
    assert np.nanmax(t) > 1000  # thousands of S10☉ near the Sun


@needs_raw
def test_table35_shape_and_known_cells() -> None:
    s = leinert.starlight_table()
    lat, lon, v = s["latDeg"], s["lonDeg"], s["s10"]
    assert len(lat) == 25 and len(lon) == 36
    assert sum(x is None for row in v for x in row) == 28
    # The Large Magellanic Cloud's cell, which two transcriptions give alike.
    assert v[lat.index(-30)][lon.index(280)] == 213
    # The faintest starlight is far from the plane: a few tens of S10☉.
    assert min(x for row in v for x in row if x is not None) < 30


def test_galactic_matrix() -> None:
    m = galactic.icrs_to_galactic()
    assert np.allclose(m @ m.T, np.eye(3), atol=1e-15)

    # The galactic centre (Sgr A*'s ICRS place, near l = 0, b = 0) and the north pole.
    def unit(ra: float, dec: float) -> np.ndarray:
        a, d = math.radians(ra), math.radians(dec)
        return np.array([math.cos(d) * math.cos(a), math.cos(d) * math.sin(a), math.sin(d)])

    pole = m @ unit(192.85948, 27.12825)
    assert pole[2] == pytest.approx(1.0, abs=1e-9)
    centre = m @ unit(266.40500, -28.93617)
    assert math.degrees(math.atan2(centre[1], centre[0])) == pytest.approx(0.0, abs=0.1)
    assert math.degrees(math.asin(centre[2])) == pytest.approx(0.0, abs=0.1)
