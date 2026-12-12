"""Constellation figures: snapping to the star tier, merging parts, and the shipped file."""

import itertools
import json
import math
import struct

import pytest

from orrery_pipeline.data import constellations as con
from orrery_pipeline.data import stars
from orrery_pipeline.paths import PUBLIC_DATA_DIR

ARCSEC = math.radians(1 / 3600)


def _star(hyg_id: int, ra_deg: float, dec_deg: float, vmag: float) -> stars.Star:
    return stars.Star(hyg_id, math.radians(ra_deg), math.radians(dec_deg), 0, 0, vmag, 0.6, "")


def test_snap_takes_the_brightest_star_within_the_radius() -> None:
    tier = [
        _star(1, 10.0, 20.0, 5.6),  # where the vertex is
        _star(2, 10.0, 20.0 + 19 / 3600, 2.9),  # 19″ away, brighter: the line ends here
        _star(3, 10.0, 20.0 + 90 / 3600, 1.0),  # brighter still, but beyond 60″
    ]
    s = con.Snapper(tier).snap(10.0, 20.0)
    assert s.index == 1
    assert s.nearest == 0
    assert s.arcsec == pytest.approx(19.0, abs=1e-6)


def test_snap_works_across_ra_zero_and_near_the_pole() -> None:
    tier = [_star(1, 359.99, 0.0, 3.0), _star(2, 180.0, 89.995, 2.0)]
    snapper = con.Snapper(tier)
    assert snapper.snap(-0.005, 0.0).index == 0  # RA −0.005° is 359.995°: 18″ away
    assert snapper.snap(0.0, 89.998).index == 1  # 25″ across the pole


def test_snap_fails_when_no_star_is_near() -> None:
    with pytest.raises(ValueError, match="no star"):
        con.Snapper([_star(1, 10.0, 20.0, 3.0)]).snap(10.0, 20.1)


def test_parts_sharing_an_id_merge() -> None:
    def line(ra: float, dec: float) -> list[list[float]]:
        return [[ra, dec], [ra + 1, dec]]

    lines = {
        "features": [
            {"id": "Ser", "geometry": {"coordinates": [line(-120, 10)]}},
            {"id": "Ser", "geometry": {"coordinates": [line(-80, -5)]}},
        ]
    }
    names = {
        "features": [
            {
                "id": "Ser",
                "properties": {"name": "Serpens", "rank": "2"},
                "geometry": {"coordinates": [-125.5, 12]},
            },
            {
                "id": "Ser",
                "properties": {"name": "Serpens", "rank": "2"},
                "geometry": {"coordinates": [-82, -8]},
            },
        ]
    }
    (fig,) = con.read_figures(lines, names)
    assert (fig.id, fig.name, fig.rank) == ("Ser", "Serpens", 2)
    assert len(fig.lines) == 2
    # Right ascension into [0°, 360°).
    assert fig.labels == [(234.5, 12.0), (278.0, -8.0)]


def test_build_indexes_the_tier_and_drops_repeats() -> None:
    tier = [_star(1, 10.0, 0.0, 1.0), _star(2, 11.0, 0.0, 2.0), _star(3, 12.0, 0.0, 3.0)]
    fig = con.Figure("Tst", "Test", 1, [(11.0, 1.0)], [[(10.0, 0.0), (11.0, 0.0), (12.0, 0.0)]])
    doc, snaps = con.build([fig], tier)
    assert doc["constellations"][0]["lines"] == [[0, 1, 2]]
    assert len(snaps) == 3
    collapsed = con.Figure("Tst", "Test", 1, [(11.0, 1.0)], [[(10.0, 0.0), (10.0, 1 / 3600)]])
    with pytest.raises(ValueError, match="collapses"):
        con.build([collapsed], tier)


def _tier0() -> tuple[int, list[tuple[float, float, float]]]:
    data = (PUBLIC_DATA_DIR / "stars-0.bin").read_bytes()
    (n,) = struct.unpack_from("<I", data, 8)
    return n, [(ra, dec, vmag) for ra, dec, vmag, _ in stars.decode(data)]


def test_shipped_file_indexes_the_naked_eye_tier() -> None:
    doc = json.loads((PUBLIC_DATA_DIR / "constellations.json").read_text(encoding="utf-8"))
    assert doc["version"] == 1 and doc["stars"] == "stars-0.bin"
    # BSD-3-Clause: the copyright notice, the conditions and the disclaimer go with the data.
    assert doc["notice"].startswith("Copyright (c) 2015, Olaf Frohn")
    assert "Redistributions in binary form must reproduce" in doc["notice"]
    assert doc["notice"].endswith("EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.")
    figures = doc["constellations"]
    assert len(figures) == 88
    assert len({f["id"] for f in figures}) == 88
    n, tier = _tier0()
    segments = 0
    for f in figures:
        assert f["name"] and 1 <= f["rank"] <= 3
        assert len(f["labels"]) == (2 if f["id"] == "Ser" else 1)
        for ra, dec in f["labels"]:
            assert 0 <= ra < 360 and -90 <= dec <= 90
        for line in f["lines"]:
            assert len(line) >= 2
            assert all(0 <= i < n for i in line)
            assert all(a != b for a, b in itertools.pairwise(line))
            segments += len(line) - 1
            # A stick figure joins stars, not points across the sky: no segment spans more
            # than 45° (the longest, in Carina, is 25.6°, then Ophiuchus 21.9° and Hydra 21.7°).
            for a, b in itertools.pairwise(line):
                (ra1, d1, _), (ra2, d2, _) = tier[a], tier[b]
                c = math.sin(d1) * math.sin(d2) + math.cos(d1) * math.cos(d2) * math.cos(ra1 - ra2)
                assert math.degrees(math.acos(min(1.0, c))) < 45
    assert segments == 743


@pytest.mark.skipif(
    not (con.LINES.exists() and con.NAMES.exists() and con.LICENCE.exists() and stars.HYG.exists()),
    reason="needs the raw-data cache (scripts/fetch-assets)",
)
def test_vertices_lie_on_their_stars() -> None:
    figures = con.read_figures(
        json.loads(con.LINES.read_text(encoding="utf-8")),
        json.loads(con.NAMES.read_text(encoding="utf-8")),
    )
    tier = stars.tiers(stars.read_hyg())[0]
    doc, snaps = con.build(figures, tier, con.LICENCE.read_text(encoding="utf-8").strip())
    assert all(s.arcsec <= con.SNAP_RADIUS_ARCSEC for s in snaps)
    # d3-celestial rounds to 0.0001° (0.18″ in declination): all but the six doubles and
    # catalogue differences named in the module are on their star.
    far = sorted((s.arcsec for s in snaps if s.arcsec >= 1.0), reverse=True)
    assert len(snaps) == 757 and len(far) == 6
    assert far[0] < 31
    # The shipped file is what the step makes now.
    shipped = json.loads((PUBLIC_DATA_DIR / "constellations.json").read_text(encoding="utf-8"))
    assert shipped == json.loads(json.dumps(doc))
