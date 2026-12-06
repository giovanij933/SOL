"""Texture helpers: sRGB decoding and the area-weighted mean luminance."""

from __future__ import annotations

import math

import pytest
from PIL import Image

from orrery_pipeline.data.textures import mean_luminance, srgb_to_linear


def test_srgb_decoding_matches_the_standard() -> None:
    assert srgb_to_linear(0.0) == 0.0
    assert srgb_to_linear(1.0) == pytest.approx(1.0)
    # Mid-grey 0.5 encodes ~21.4 % linear; the linear segment ends at 0.04045.
    assert srgb_to_linear(0.5) == pytest.approx(0.21404, abs=1e-5)
    assert srgb_to_linear(0.04) == pytest.approx(0.04 / 12.92)


def test_mean_luminance_of_a_uniform_image() -> None:
    img = Image.new("RGB", (1024, 512), (188, 188, 188))
    assert mean_luminance(img) == pytest.approx(srgb_to_linear(188 / 255), rel=1e-12)
    # A colour: Rec. 709 weights on the decoded channels.
    red = Image.new("RGB", (64, 32), (255, 0, 0))
    assert mean_luminance(red) == pytest.approx(0.2126, rel=1e-12)


def test_mean_luminance_decodes_before_averaging() -> None:
    # A fine black-and-white checkerboard reflects half the light. Averaging the encoded
    # values first would give mid-grey, which decodes to 21 %.
    img = Image.new("RGB", (512, 256), (0, 0, 0))
    px = img.load()
    assert px is not None
    for y in range(256):
        for x in range(y % 2, 512, 2):
            px[x, y] = (255, 255, 255)
    assert mean_luminance(img) == pytest.approx(0.5, abs=1e-12)


def test_mean_luminance_weights_rows_by_area() -> None:
    # Northern hemisphere white, southern black: half the area either way.
    img = Image.new("RGB", (512, 256), (0, 0, 0))
    img.paste((255, 255, 255), (0, 0, 512, 128))
    assert mean_luminance(img) == pytest.approx(0.5, abs=1e-12)
    # A white polar cap above 67.5° (32 of 256 rows) holds 1 − sin 67.5° of the hemisphere.
    cap = Image.new("RGB", (512, 256), (0, 0, 0))
    cap.paste((255, 255, 255), (0, 0, 512, 32))
    assert mean_luminance(cap) == pytest.approx((1 - math.sin(math.radians(67.5))) / 2, abs=1e-4)
    # Taller images are processed in blocks of rows: the result must not depend on them.
    tall = cap.resize((64, 1000), Image.Resampling.NEAREST)
    assert mean_luminance(tall) == pytest.approx(mean_luminance(cap), abs=2e-3)
