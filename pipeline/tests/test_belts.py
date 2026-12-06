"""The belt binaries: astorb parsing, selection, encoding round trip, and the shipped tiers."""

import math
import random
import struct

import pytest

from orrery_pipeline.data import belts
from orrery_pipeline.paths import PUBLIC_DATA_DIR

# Ceres's sample record from astorb.txt (four pieces, trailing blanks restored). The
# FORTRAN format there adds up to 267 columns, as the real records have (its prose says 266).
CERES_1996 = (
    "     1 Ceres              E. Bowell        3.34  0.12 0.72 913.0 G?".ljust(70)
    + "   0   0   0   0   0   0 56959 4750 19960427  80.477333  71.802404  80"
    + ".659857 10.600303 0.07604100   2.76788714 19960414 2.3E-02  1.4E-04 19"
    + "960416 2.7E-02 19960530 3.1E-02 20040111 3.1E-02 20040111"
)


def _orbit(**kw: object) -> belts.Orbit:
    base: dict[str, object] = {
        "number": None,
        "name": "",
        "h": 12.0,
        "code2": 0,
        "arc_days": 4000,
        "epoch": "20130727",
        "m_deg": 10.0,
        "peri_deg": 20.0,
        "node_deg": 30.0,
        "i_deg": 5.0,
        "e": 0.1,
        "a_au": 2.7,
    }
    base.update(kw)
    return belts.Orbit(**base)  # type: ignore[arg-type]


def test_parses_the_documented_record() -> None:
    assert len(CERES_1996) == 267
    o = belts.parse_record(CERES_1996)
    assert (o.number, o.name, o.h) == (1, "Ceres", 3.34)
    assert (o.code2, o.arc_days, o.epoch) == (0, 56959, "19960427")
    assert (o.m_deg, o.peri_deg, o.node_deg, o.i_deg) == (
        80.477333,
        71.802404,
        80.659857,
        10.600303,
    )
    assert (o.e, o.a_au) == (0.07604100, 2.76788714)
    unnumbered = belts.parse_record("      " + CERES_1996[6:])
    assert unnumbered.number is None
    with pytest.raises(ValueError):
        belts.parse_record(CERES_1996[:150])


def test_epoch_dates() -> None:
    assert belts.epoch_jd("20000101") == 2451544.5
    assert belts.epoch_jd("20130727") == 2456500.5
    assert belts.epoch_jd("19960427") == 2450200.5
    assert belts.common_epoch([_orbit(), _orbit()]) == 2456500.5
    with pytest.raises(ValueError):
        belts.common_epoch([_orbit(), _orbit(epoch="20131104")])


@pytest.mark.parametrize(
    ("a", "e", "i", "cls"),
    [
        (2.77, 0.08, 10.6, belts.MAIN_BELT),  # Ceres
        (1.94, 0.07, 22.0, belts.MAIN_BELT),  # a Hungaria
        (1.46, 0.22, 10.8, belts.NEAR_EARTH),  # Eros: q = 1.13 au
        (1.13, 0.20, 6.0, belts.NEAR_EARTH),  # Bennu
        (3.96, 0.10, 8.0, belts.HILDA),  # (153) Hilda
        (3.96, 0.10, 25.0, belts.MAIN_BELT),  # too inclined for a Hilda
        (5.20, 0.05, 20.0, belts.TROJAN),
        (5.20, 0.40, 20.0, belts.OTHER),
        (13.7, 0.38, 6.9, belts.CENTAUR),  # Chiron
        (39.4, 0.25, 17.1, belts.TRANS_NEPTUNIAN),  # Pluto
        (30.1, 0.0, 0.0, belts.TRANS_NEPTUNIAN),
    ],
)
def test_classes(a: float, e: float, i: float, cls: int) -> None:
    assert belts.classify(a, e, i) == cls


def test_selection() -> None:
    orbits = [
        _orbit(number=1, h=3.3),  # in the catalogue
        _orbit(number=10, h=5.4),
        _orbit(h=6.0, arc_days=29),  # arc too short
        _orbit(h=6.1, code2=2),  # eccentricity assumed
        _orbit(h=6.2, code2=8),  # a harmless flag (OQP degraded)
        _orbit(h=6.3, e=0.995),  # near-parabolic
        _orbit(h=float("nan")),
        _orbit(h=4.0, name="bright"),
        _orbit(h=4.0, name="bright, later in astorb"),
    ]
    chosen = belts.select(orbits, exclude={1})
    assert [(o.number, o.name, o.h) for o in chosen] == [
        (None, "bright", 4.0),
        (None, "bright, later in astorb", 4.0),
        (10, "", 5.4),
        (None, "", 6.2),
    ]


def test_round_trip_within_quantisation() -> None:
    rng = random.Random(2013)
    sample = [
        _orbit(
            a_au=rng.uniform(0.5, 300.0),
            e=rng.uniform(0.0, 0.99),
            i_deg=rng.uniform(0.0, 180.0),
            node_deg=rng.uniform(0.0, 360.0),
            peri_deg=rng.uniform(0.0, 360.0),
            m_deg=rng.uniform(0.0, 360.0),
            h=rng.uniform(-2.0, 29.0),
        )
        for _ in range(2000)
    ]
    sample.append(_orbit(node_deg=359.9999, m_deg=0.0, peri_deg=360.0, h=40.0))
    epoch, decoded = belts.decode(belts.encode(sample, 2456500.5))
    assert epoch == 2456500.5
    assert len(decoded) == len(sample)
    turn = 2 * math.pi / 65536
    for o, d in zip(sample, decoded, strict=True):
        assert d.a_au == pytest.approx(o.a_au, rel=6e-8)
        assert abs(d.e - o.e) <= 0.5 / 65535 + 1e-12
        assert abs(d.i - math.radians(o.i_deg)) <= 0.5 * math.pi / 65535 + 1e-12
        for got, deg in ((d.node, o.node_deg), (d.peri, o.peri_deg), (d.m, o.m_deg)):
            assert 0 <= got < 2 * math.pi
            assert abs(math.remainder(got - math.radians(deg), 2 * math.pi)) <= turn / 2 + 1e-12
        assert d.cls == belts.classify(o.a_au, o.e, o.i_deg)
        assert d.h == pytest.approx(min(max(o.h, -2.0), 29.875), abs=1 / 16 + 1e-9)


def test_rejects_other_files_and_orbits() -> None:
    with pytest.raises(ValueError):
        belts.decode(b"ORST" + bytes(20))
    with pytest.raises(ValueError):
        belts.decode(struct.pack("<4sHHIId", b"ORBL", 2, 0, 0, 0, 2456500.5))
    with pytest.raises(ValueError):
        belts.decode(struct.pack("<4sHHIId", b"ORBL", 1, 0, 1, 0, 2456500.5))
    with pytest.raises(ValueError):
        belts.encode([_orbit(e=1.2)], 2456500.5)


def test_catalogue_numbers() -> None:
    numbers = belts.catalogue_numbers()
    assert numbers[1] == "ceres"
    assert numbers[4] == "vesta"
    assert numbers[134340] == "pluto"
    assert numbers[136199] == "eris"


def test_shipped_tiers() -> None:
    last_h = -math.inf
    for tier, size in enumerate(belts.TIERS):
        data = (PUBLIC_DATA_DIR / f"belts-{tier}.bin").read_bytes()
        n = struct.unpack_from("<I", data, 8)[0]
        assert n == size
        assert len(data) == belts.HEADER.size + belts.RECORD_BYTES * n
        epoch, rows = belts.decode(data)
        assert epoch == 2456500.5
        hs = [r.h for r in rows]
        assert hs == sorted(hs), "brightest first"
        assert hs[0] >= last_h, "tiers continue each other"
        last_h = hs[-1]
        assert all(0 < r.a_au < 2000 and 0 <= r.e < belts.MAX_E for r in rows)
        assert all(r.cls < len(belts.CLASS_NAMES) for r in rows)
    assert 15.0 < last_h < 16.0
