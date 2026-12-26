from pathlib import Path

import pytest

from orrery_pipeline import horizons
from orrery_pipeline.paths import RAW_DIR

# The Triton calibration reads JPL's DE440s kernel and a Horizons table from the raw-data
# cache (`scripts/fetch-assets`), which is not in the repository. Where it is missing, as on
# CI, the test is skipped.
CALIBRATION_INPUTS = (
    RAW_DIR / "de440s.bsp",
    RAW_DIR / "astronomy-engine/generate/barystate/Neptune.txt",
)

VEC = """\
*******************************************************************************
Target body name: Io (501)                        {source: jup365_merged}
Center body name: Jupiter (599)                   {source: jup365_merged}
Output units    : AU-D
Reference frame : ICRF
*******************************************************************************
$$SOE
2426545.000000000 = A.D. 1931-Jul-22 12:00:00.0000 TDB
 X = 1.982926146239590E-03 Y =-1.832295139436290E-03 Z =-8.421212456711890E-04
 VX= 7.134149248554827E-03 VY= 6.252992190334442E-03 VZ= 3.104307708231514E-03
$$EOE
"""

OBS = """\
Target body name: Moon (301)                      {source: DE431mx}
Center geodetic : 279.000000,29.0000000,0.0100000 {E-lon(deg),Lat(deg),Alt(km)}
$$SOE
 1900-Jan-01 00:00 A   273.23023 -22.64126 272.36228 -22.41560 257.0312 -24.7659
 1900-Jan-11 00:00 Am   53.62509  21.32064  52.17479  20.98951 105.6825  67.6084
 2010-Jan-03 00:00     n.a.   4.43  1.6  1.4  0.7  -8.4
$$EOE
"""


def test_vectors(tmp_path: Path) -> None:
    p = tmp_path / "v.txt"
    p.write_text(VEC)
    hf = horizons.read(p)
    assert hf.target == "Io (501)"
    assert hf.target_source == "jup365_merged"
    (row,) = horizons.vectors(hf)
    assert row.tdb == horizons.JD2(2426544.5, 0.5)
    assert abs(row.pos_km[0] - 1.982926146239590e-03 * horizons.AU_KM) < 1e-9
    assert abs(row.vel_km_s[2] - 3.104307708231514e-03 * horizons.AU_KM / 86400) < 1e-12


def test_observer(tmp_path: Path) -> None:
    p = tmp_path / "o.txt"
    p.write_text(OBS)
    hf = horizons.read(p)
    rows = horizons.observer(hf, 6)
    assert rows[0].utc_iso == "1900-01-01T00:00Z"
    assert rows[1].values[0] == 53.62509
    assert rows[2].values[0] is None
    assert horizons.observer_site(hf) == {"latDeg": 29.0, "lonDeg": -81.0, "heightM": 10.0}


@pytest.mark.skipif(
    not all(p.exists() for p in CALIBRATION_INPUTS),
    reason="needs the raw-data cache (scripts/fetch-assets): DE440s and a Horizons table",
)
def test_triton_calibration_matches_catalogue() -> None:
    """The catalogue's Triton phase offset must be what the calibration step computes."""
    from orrery_pipeline.tables import calibration

    result = calibration.calibrate()
    assert abs(result["offsetDeg"] - calibration.stored_offset()) < 0.001
    assert result["trainRmsDeg"] < 0.05


def test_charon_calibration_matches_catalogue() -> None:
    """The catalogue's Charon phase offset must be what the calibration computes from plu060."""
    from orrery_pipeline.tables import calibration

    result = calibration.calibrate(calibration.charon_offsets())
    assert abs(result["offsetDeg"] - calibration.stored_offset("charon")) < 0.001
    assert result["trainRmsDeg"] < 0.1
    assert result["testMaxDeg"] < 0.5
