"""Saturn's ring strip: the fitted radii put published ring features where they belong."""

import json

import pytest
from PIL import Image

from orrery_pipeline.data import rings, textures
from orrery_pipeline.paths import PUBLIC_TEXTURES_DIR


def _profile(r0: float, k: float, width: int, edges: list[tuple[float, float]]) -> list[float]:
    """Synthetic opacity profile: alpha changes to `level` at each edge radius."""
    out = []
    for i in range(width):
        r = r0 + k * (i + 0.5)
        level = 0.0
        for radius, value in edges:
            if r >= radius:
                level = value
        out.append(level)
    return out


def test_fit_recovers_a_known_scale() -> None:
    r0, k, w = 70_000.0, 10.0, 7000  # 70,000–140,000 km
    alpha = _profile(r0, k, w, [(80_000, 50), (100_000, 230), (117_000, 40), (125_000, 200)])
    feats = [
        rings.RingFeature("rise", 100_000.0, "rise", (100_000 - r0) / (k * w)),
        rings.RingFeature("fall", 117_000.0, "fall", (117_000 - r0) / (k * w)),
        rings.RingFeature("rise 2", 125_000.0, "rise", (125_000 - r0) / (k * w)),
    ]
    result = rings.fit(alpha, feats)
    assert result.inner_km == pytest.approx(r0, abs=1.0)
    assert result.outer_km == pytest.approx(r0 + k * w, abs=1.0)
    assert all(abs(res) < 1.0 for _, _, res in result.residuals)


def test_fit_rejects_a_feature_off_the_line() -> None:
    r0, k, w = 70_000.0, 10.0, 7000
    alpha = _profile(r0, k, w, [(100_000, 230), (117_000, 40), (125_000, 200)])
    feats = [
        rings.RingFeature("rise", 100_000.0, "rise", 30_000 / 70_000),
        rings.RingFeature("fall", 117_000.0, "fall", 47_000 / 70_000),
        # Published 300 km from where the texture has it.
        rings.RingFeature("rise 2", 125_300.0, "rise", 55_000 / 70_000),
    ]
    with pytest.raises(ValueError, match="rejected"):
        rings.fit(alpha, feats)


def test_missing_feature_is_an_error() -> None:
    flat = [100.0] * 4096
    with pytest.raises(ValueError):
        rings.locate(flat, rings.RingFeature("edge", 1.0, "fall", 0.5))


def test_shipped_strip_and_manifest_agree() -> None:
    """The 2048-texel strip the app loads, mapped with the manifest's radii."""
    manifest = json.loads((PUBLIC_TEXTURES_DIR / "manifest.json").read_text(encoding="utf-8"))
    entry = manifest["textures"]["saturn-rings"]
    inner, outer = entry["radiiKm"]
    with Image.open(PUBLIC_TEXTURES_DIR / entry["files"][0]["file"]) as im:
        alpha = textures.alpha_profile(im.convert("RGBA"))
    k = (outer - inner) / len(alpha)
    assert k == pytest.approx(35.0, abs=0.1)  # km per strip texel
    for f in rings.FEATURES:
        if f.name == "Keeler gap":
            continue  # 42 km wide: about one strip texel, too shallow to locate here
        r = inner + k * rings.locate(alpha, f)
        assert abs(r - f.radius_km) < max(f.tolerance_km, 1.5 * k), f.name


def test_shipped_strip_has_no_colour_noise_under_transparent_texels() -> None:
    """Every texel is a ring colour (beige-grey), however faint: no source garbage."""
    with Image.open(PUBLIC_TEXTURES_DIR / "saturn-rings-2048.png") as im:
        strip = im.convert("RGBA")
    for x in range(strip.width):
        r, g, b, a = strip.getpixel((x, 0))  # type: ignore[misc]
        mean = (r + g + b) / 3
        assert mean > 20, (x, r, g, b, a)
        assert max(abs(r - mean), abs(g - mean), abs(b - mean)) < 0.35 * mean, (x, r, g, b, a)


def test_radial_strip_bleeds_colour_into_faint_texels() -> None:
    src = Image.new("RGBA", (8, 2))
    # Opaque colours within the chroma limit, so they pass through unchanged.
    cols = [(0, 0, 255, 0), (0, 0, 255, 10), (200, 190, 180, 200), (190, 180, 170, 220)]
    cols += [(0, 0, 255, 5), (0, 0, 255, 5), (0, 0, 255, 5), (100, 95, 90, 100)]
    for x, c in enumerate(cols):
        for y in range(2):
            src.putpixel((x, y), c)
    strip = textures.radial_strip(src, 8)
    got = [strip.getpixel((x, 0)) for x in range(8)]
    assert all(isinstance(c, tuple) for c in got)
    assert got[0] == (200, 190, 180, 0)  # nearest strong texel is x = 2
    assert got[1] == (200, 190, 180, 10)
    assert got[4] == (190, 180, 170, 5)  # x = 3 is nearer than x = 7
    assert got[6] == (100, 95, 90, 5)
    assert [c[3] for c in got if isinstance(c, tuple)] == [c[3] for c in cols]  # opacity kept


def test_limit_chroma_keeps_the_mean_and_caps_the_tint() -> None:
    assert textures.limit_chroma((100.0, 98.0, 94.0), 0.15) == (100.0, 98.0, 94.0)
    r, g, b = textures.limit_chroma((14.0, 12.0, 46.0), 0.15)
    assert (r + g + b) / 3 == pytest.approx(24.0)
    assert max(abs(c - 24.0) for c in (r, g, b)) == pytest.approx(0.15 * 24.0)
