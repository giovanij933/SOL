"""The belt binaries: MPCORB parsing, selection, encoding round trip, and the shipped tiers."""

import gzip
import math
import random
import struct
from pathlib import Path

import pytest

from orrery_pipeline.data import belts
from orrery_pipeline.paths import PUBLIC_DATA_DIR

# Ceres's record in MPCORB.DAT (Minor Planet Center), as fetched on 2026-12-24.
CERES = (
    "00001    3.34  0.15 K2669 274.41935   73.29420   80.24863   10.58803  0.0796923  0.21430445"
    "   2.7655526  0 E2026-SD4  7376 127 1801-2026 0.82 M-v 30k MPCORBFIT  4000      (1) Ceres"
    "              20260922"
)


def _orbit(**kw: object) -> belts.Orbit:
    base: dict[str, object] = {
        "number": None,
        "designation": "",
        "h": 12.0,
        "u": "0",
        "epoch": "K2669",
        "m_deg": 10.0,
        "peri_deg": 20.0,
        "node_deg": 30.0,
        "i_deg": 5.0,
        "e": 0.1,
        "a_au": 2.7,
    }
    base.update(kw)
    return belts.Orbit(**base)  # type: ignore[arg-type]


def test_parses_a_record() -> None:
    o = belts.parse_record(CERES + "\n")
    assert (o.number, o.designation, o.h, o.u, o.epoch) == (1, "(1) Ceres", 3.34, "0", "K2669")
    assert (o.m_deg, o.peri_deg, o.node_deg, o.i_deg) == (
        274.41935,
        73.29420,
        80.24863,
        10.58803,
    )
    assert (o.e, o.a_au, o.last_obs) == (0.0796923, 2.7655526, "20260922")
    # A provisional designation, without the readable one past column 160.
    unnumbered = belts.parse_record("K15A00A" + CERES[7:160])
    assert (unnumbered.number, unnumbered.designation, unnumbered.last_obs) == (None, "K15A00A", "")
    no_h = belts.parse_record(CERES[:8] + "     " + CERES[13:])
    assert math.isnan(no_h.h)
    with pytest.raises(ValueError):
        belts.parse_record(CERES[:100])


@pytest.mark.parametrize(
    ("packed", "number"),
    [
        ("00001", 1),
        ("99999", 99_999),
        ("A0000", 100_000),
        ("Z9999", 359_999),
        ("a0001", 360_001),
        ("z9999", 619_999),
        ("~0000", 620_000),
        ("~000z", 620_061),
        ("~0010", 620_062),
        ("K15A00A", None),
        ("  ", None),
    ],
)
def test_packed_numbers(packed: str, number: int | None) -> None:
    assert belts.unpack_number(packed) == number


def test_epochs() -> None:
    assert belts.unpack_epoch("K2669") == 2461200.5  # 2026-06-09.0
    assert belts.unpack_epoch("K001A") == 2451553.5  # 2000-01-10.0
    assert belts.unpack_epoch("J96CV") == 2450448.5  # 1996-12-31.0
    assert belts.calendar_jd(2000, 1, 1) == 2451544.5
    for bad in ("K2600", "K26D1", "L2669", "K266"):
        with pytest.raises(ValueError):
            belts.unpack_epoch(bad)
    assert belts.standard_epoch([_orbit(), _orbit(epoch="K25BL"), _orbit()]) == "K2669"


def test_reads_the_file(tmp_path: Path) -> None:
    head = "MINOR PLANET CENTER ORBIT DATABASE (MPCORB)\n\nNotes\n" + "-" * 160 + "\n"
    body = CERES + "\n\n" + "K15A00A" + CERES[7:160] + "\n"
    path = tmp_path / "MPCORB.DAT.gz"
    with gzip.open(path, "wt", encoding="latin-1") as fh:
        fh.write(head + body)
    header, orbits = belts.read_mpcorb(path)
    assert header == head
    assert [o.number for o in orbits] == [1, None]
    with gzip.open(path, "wt", encoding="latin-1") as fh:
        fh.write("no header\n" + CERES + "\n")
    with pytest.raises(ValueError):
        belts.read_mpcorb(path)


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
        _orbit(h=6.0, u="6"),  # too uncertain
        _orbit(h=6.1, u="E"),  # eccentricity assumed
        _orbit(h=6.15, u=" "),  # a one-opposition orbit
        _orbit(h=6.2, u="5"),
        _orbit(h=6.25, epoch="K25BL"),  # not at the standard epoch
        _orbit(h=6.3, e=0.995),  # near-parabolic
        _orbit(h=float("nan")),
        _orbit(h=4.0, designation="bright"),
        _orbit(h=4.0, designation="bright, later in the file"),
    ]
    chosen = belts.select(orbits, exclude={1}, epoch="K2669")
    assert [(o.number, o.designation, o.h) for o in chosen] == [
        (None, "bright", 4.0),
        (None, "bright, later in the file", 4.0),
        (10, "", 5.4),
        (None, "", 6.2),
    ]


def test_round_trip_within_quantisation() -> None:
    rng = random.Random(2026)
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
    epochs = set()
    for tier, size in enumerate(belts.TIERS):
        data = (PUBLIC_DATA_DIR / f"belts-{tier}.bin").read_bytes()
        n = struct.unpack_from("<I", data, 8)[0]
        assert n == size
        assert len(data) == belts.HEADER.size + belts.RECORD_BYTES * n
        epoch, rows = belts.decode(data)
        epochs.add(epoch)
        hs = [r.h for r in rows]
        assert hs == sorted(hs), "brightest first"
        assert hs[0] >= last_h, "tiers continue each other"
        last_h = hs[-1]
        # The widest well-determined orbit is some 2,700 au across: a detached object.
        assert all(0 < r.a_au < 5000 and 0 <= r.e < belts.MAX_E for r in rows)
        assert all(r.cls < len(belts.CLASS_NAMES) for r in rows)
    assert 15.0 < last_h < 16.0
    # One standard epoch, at 0 h TT, since 2020.
    (epoch,) = epochs
    assert epoch % 1 == 0.5 and 2458849.5 <= epoch < 2488070.0
    note = " ".join(belts.SOURCE_NOTE.read_text().split())
    assert "MINOR PLANET CENTER ORBIT DATABASE (MPCORB)" in note
    y, m, d = belts._calendar(epoch)
    assert f"standard epoch, {y:04d}-{m:02d}-{d:02d}.0 TT" in note


def test_keeps_the_tiers_until_the_epoch_moves(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    orbits = [_orbit(h=10 + k / 10, designation=str(k)) for k in range(5)]
    monkeypatch.setattr(belts, "read_mpcorb", lambda: ("HEADER\n", orbits))
    monkeypatch.setattr(belts, "catalogue_numbers", lambda: {})
    monkeypatch.setattr(belts, "PUBLIC_DATA_DIR", tmp_path)
    monkeypatch.setattr(belts, "SOURCE_NOTE", tmp_path / "note.txt")
    monkeypatch.setattr(belts, "TIERS", (2, 3))
    belts.main()
    tier0 = tmp_path / "belts-0.bin"
    assert belts.shipped_epoch(tier0) == 2461200.5
    assert (tmp_path / "note.txt").read_text().endswith("HEADER\n")
    # The same epoch with other orbits: kept.
    orbits[0] = _orbit(h=9.0, designation="new")
    before = tier0.read_bytes()
    belts.main()
    assert tier0.read_bytes() == before
    # Forced, or at a new epoch: rebuilt.
    belts.main(force=True)
    assert tier0.read_bytes() != before
    orbits[:] = [_orbit(h=10 + k / 10, epoch="K27C1") for k in range(5)]
    belts.main()
    assert belts.shipped_epoch(tier0) == belts.unpack_epoch("K27C1")
    # Anything but a tier reads as no epoch.
    tier0.write_bytes(b"ORST" + bytes(20))
    assert belts.shipped_epoch(tier0) is None
    assert belts.shipped_epoch(tmp_path / "missing.bin") is None
