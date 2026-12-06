"""Body textures: full-resolution public sources → web-sized equirectangular JPEGs.

Writes ``public/textures/<key>-<width>.jpg`` and ``public/textures/manifest.json``. The
manifest is what the app reads: for every key, the available widths (low → high, so the app
can stream), the source and its licence, and ``data: true`` for textures whose values are not
colours (masks, coverage), which the app samples without sRGB decoding. Each file of a colour
texture carries its ``meanLuminance`` (linear, area-weighted, measured on the JPEG as written),
which the app divides out to give the surface the catalogue's albedo (or, for the Sun, its
physical brightness). Formats are detected from content, not file names
(some mirror files are mislabelled, e.g. ``8k_earth_specular_map.tif`` is a JPEG).

KTX2/Basis compression is added on top of these in M2 (see ROADMAP.md).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from ..paths import PUBLIC_TEXTURES_DIR, RAW_DIR
from . import rings

SSS = RAW_DIR / "textures" / "sss"
NASA3D = RAW_DIR / "textures" / "nasa3d"

SSS_LICENSE = "CC BY 4.0 — Solar System Scope (INOVE), based on NASA mission data"
NASA_LICENSE = "Public domain — NASA 3D Resources (USGS/JPL mosaics)"


@dataclass(frozen=True)
class TextureSpec:
    key: str
    path: Path
    widths: tuple[int, ...]
    source: str
    license: str
    note: str = ""
    #: Values are data (a mask, a coverage), not sRGB colours.
    data: bool = False


def _sss(
    key: str,
    file: str,
    widths: tuple[int, ...] = (1024, 2048),
    note: str = "",
    data: bool = False,
) -> TextureSpec:
    return TextureSpec(
        key, SSS / file, widths, f"solarsystemscope.com/textures ({file})", SSS_LICENSE, note, data
    )


def _nasa(key: str, file: str, widths: tuple[int, ...] = (1024,)) -> TextureSpec:
    return TextureSpec(key, NASA3D / file, widths, f"nasa3d.arc.nasa.gov ({file})", NASA_LICENSE)


SPECS: tuple[TextureSpec, ...] = (
    _sss("sun", "8k_sun.jpg", (1024,)),
    _sss("mercury", "8k_mercury.jpg"),
    _sss("venus-atmosphere", "4k_venus_atmosphere.jpg", (1024,)),
    _sss("venus-surface", "8k_venus_surface.jpg", (1024,)),
    _sss("earth", "8k_earth_daymap.jpg", (1024, 2048, 4096)),
    _sss("earth-night", "8k_earth_nightmap.jpg", (1024, 2048)),
    _sss("earth-clouds", "8k_earth_clouds.jpg", (1024, 2048), "cloud coverage", data=True),
    _sss(
        "earth-specular",
        "8k_earth_specular_map.tif",
        (1024,),
        "single channel: ocean mask",
        data=True,
    ),
    _sss("moon", "8k_moon.jpg", (1024, 2048)),
    _sss("mars", "8k_mars.jpg"),
    _sss("jupiter", "8k_jupiter.jpg"),
    _sss("saturn", "8k_saturn.jpg"),
    _sss("uranus", "2k_uranus.jpg", (1024,)),
    _sss("neptune", "2k_neptune.jpg", (1024,)),
    _nasa("phobos", "Mars - Phobos.jpg"),
    _nasa("deimos", "Mars - Deimos.jpg"),
    _nasa("io", "Jupiter - Io (A).jpg"),
    _nasa("europa", "Jupiter - Europa.jpg"),
    _nasa("ganymede", "Jupiter - Ganymede.jpg"),
    _nasa("callisto", "Jupiter - Callisto.jpg"),
    _nasa("mimas", "Saturn - Mimas.jpg"),
    _nasa("enceladus", "Saturn - Enceladus.jpg"),
    _nasa("tethys", "Saturn - Tethys.jpg"),
    _nasa("dione", "Saturn - Dione.jpg"),
    _nasa("rhea", "Saturn - Rhea.jpg"),
    _nasa("titan", "Saturn - Titan.jpg"),
    _nasa("iapetus", "Saturn - Iapetus.jpg"),
    _nasa("miranda", "Uranus - Miranda.jpg"),
    _nasa("ariel", "Uranus - Ariel.jpg"),
    _nasa("umbriel", "Uranus - Umbriel.jpg"),
    _nasa("titania", "Uranus - Titania.jpg"),
    _nasa("oberon", "Uranus - Oberon.jpg"),
    _nasa("triton", "Neptune - Triton.jpg"),
    _nasa("pluto", "Pluto.jpg"),
    _nasa("charon", "Pluto - Charon.jpg"),
)


def _resize(img: Image.Image, width: int) -> Image.Image:
    height = width // 2
    if img.width < width:
        # Never upscale: keep the source resolution.
        width, height = img.width, img.width // 2
    return img.resize((width, height), Image.Resampling.LANCZOS, reducing_gap=3.0)


def srgb_to_linear(c: float) -> float:
    """sRGB-encoded value in [0, 1] → linear (IEC 61966-2-1)."""
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


#: Rec. 709 luminance weights for linear sRGB.
LUMA = (0.2126, 0.7152, 0.0722)


def mean_luminance(img: Image.Image) -> float:
    """Mean linear luminance (0–1) of an equirectangular RGB image, weighted by area: each
    row by the cosine of its latitude. Every pixel is decoded from sRGB before averaging (the
    mean of the decoded values, not the decoded mean: averaging encoded values first reads a
    textured surface too dark)."""
    lut = np.array([srgb_to_linear(v / 255) for v in range(256)])
    luma = lut[:, None] * np.array(LUMA)[None, :]  # (256, 3): each channel's code → luminance
    rgb = np.asarray(img.convert("RGB"))
    h = rgb.shape[0]
    rows = np.empty(h)
    for y0 in range(0, h, 256):
        block = rgb[y0 : y0 + 256]
        lum = luma[block[..., 0], 0] + luma[block[..., 1], 1] + luma[block[..., 2], 2]
        rows[y0 : y0 + len(block)] = lum.mean(axis=1)
    weights = np.cos(np.pi * (0.5 - (np.arange(h) + 0.5) / h))
    return float((rows * weights).sum() / weights.sum())


def build(spec: TextureSpec) -> dict[str, object]:
    with Image.open(spec.path) as src:
        img = src.convert("RGB")
    files: list[dict[str, object]] = []
    for w in spec.widths:
        out = _resize(img, w)
        name = f"{spec.key}-{out.width}.jpg"
        path = PUBLIC_TEXTURES_DIR / name
        out.save(path, "JPEG", quality=86, optimize=True, progressive=True)
        file: dict[str, object] = {"file": name, "width": out.width, "height": out.height}
        if not spec.data:
            # What the app will show: the file as written, after resampling and compression.
            with Image.open(path) as written:
                file["meanLuminance"] = round(mean_luminance(written), 5)
        files.append(file)
    entry: dict[str, object] = {
        "files": files,
        "source": spec.source,
        "license": spec.license,
        "sourceSize": [img.width, img.height],
    }
    if spec.note:
        entry["note"] = spec.note
    if spec.data:
        entry["data"] = True
    return entry


def column_means(img: Image.Image, channel: str) -> list[float]:
    """Mean of one channel (0–255) down each column of an image."""
    w, h = img.size
    data = img.getchannel(channel).tobytes()
    return [sum(data[x::w]) / h for x in range(w)]


def alpha_profile(img: Image.Image) -> list[float]:
    """Mean alpha (0–255) of each column of an RGBA image: its radial opacity profile."""
    return column_means(img, "A")


#: Texels fainter than this (alpha, 0–255) take their colour from the nearest stronger one.
STRIP_MIN_ALPHA = 32
#: Largest colour deviation from grey kept, as a fraction of the mean: the B and A rings'
#: texels deviate 4–7 % (warm), the C ring's up to 12 %; the source tints thin regions up
#: to pure blue, which reads as violet bands when the rings are seen edge-on.
STRIP_MAX_CHROMA = 0.10


def limit_chroma(rgb: tuple[float, float, float], max_chroma: float) -> tuple[float, ...]:
    """Pull a colour towards grey (same mean) until no channel deviates by more than
    `max_chroma` × the mean."""
    m = sum(rgb) / 3
    dev = max(abs(c - m) for c in rgb)
    if dev <= max_chroma * m or dev == 0:
        return rgb
    k = max_chroma * m / dev
    return tuple(m + (c - m) * k for c in rgb)


def radial_strip(img: Image.Image, width: int) -> Image.Image:
    """The ring image's radial profile as a `width` × 1 RGBA strip.

    Colour is meaningless where the source is (nearly) transparent, and this source stores
    pure blue there, and an increasingly saturated violet in thin regions. Filtering would
    bleed it into the rings, and the renderer, which normalises colour by luminance and
    makes faint texels opaque at grazing angles, would show it. So each faint texel gets the
    colour of the nearest texel with alpha ≥ STRIP_MIN_ALPHA ("alpha bleeding"), and every
    colour is held within STRIP_MAX_CHROMA of grey; opacity is untouched.
    """
    w = img.width
    r, g, b, a = (column_means(img, c) for c in "RGBA")
    strong = [x for x in range(w) if a[x] >= STRIP_MIN_ALPHA]
    if not strong:
        raise ValueError("ring image has no opaque texels")
    if w % width:
        raise ValueError(f"strip width {width} must divide the image width {w}")
    rgba: list[tuple[float, float, float, float]] = []
    j = 0  # index into `strong` of the first strong texel at or after x
    for x in range(w):
        while j < len(strong) and strong[j] < x:
            j += 1
        if a[x] >= STRIP_MIN_ALPHA:
            src = x
        else:
            left = strong[j - 1] if j > 0 else None
            right = strong[j] if j < len(strong) else None
            if left is None or (right is not None and right - x < x - left):
                src = right if right is not None else x
            else:
                src = left
        cr, cg, cb = limit_chroma((r[src], g[src], b[src]), STRIP_MAX_CHROMA)
        rgba.append((cr, cg, cb, a[x]))
    # Box filter by hand, in straight alpha: Pillow resizes RGBA premultiplied, which would
    # turn the colour of fully transparent texels back to black.
    f = w // width
    out = bytearray()
    for i in range(width):
        block = rgba[i * f : (i + 1) * f]
        out += bytes(round(sum(t[c] for t in block) / f) for c in range(4))
    return Image.frombytes("RGBA", (width, 1), bytes(out))


def build_ring_profile() -> dict[str, object]:
    """Saturn's ring colour/opacity strip → a 2048 × 1 RGBA PNG, with the radii it spans."""
    with Image.open(SSS / "8k_saturn_ring_alpha.png") as src:
        img = src.convert("RGBA")
    # Fit at full resolution (8.8 km per texel); the shipped strip is 4× coarser.
    ring_fit = rings.fit(alpha_profile(img))
    strip = radial_strip(img, 2048)
    name = "saturn-rings-2048.png"
    strip.save(PUBLIC_TEXTURES_DIR / name, "PNG", optimize=True)
    for f, x, res in ring_fit.residuals:
        print(f"  {f.name:22s} texel {x:8.2f}  residual {res:+6.1f} km")
    return {
        "files": [{"file": name, "width": 2048, "height": 1}],
        "source": "solarsystemscope.com/textures (8k_saturn_ring_alpha.png)",
        "license": SSS_LICENSE,
        "note": (
            "Radial profile: colour and opacity from radiiKm[0] (left) to radiiKm[1] (right), "
            "linear in radius; radii fitted to published ring features (see fit)."
        ),
        "sourceSize": [img.width, img.height],
        **rings.summary(ring_fit),
    }


def main(only: list[str] | None = None, force: bool = False) -> int:
    del force
    PUBLIC_TEXTURES_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = PUBLIC_TEXTURES_DIR / "manifest.json"
    manifest: dict[str, object] = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8")).get("textures", {})
    for spec in SPECS:
        if only and spec.key not in only:
            continue
        if not spec.path.exists():
            print(f"skip {spec.key}: missing {spec.path.name} (run `orrery-pipeline fetch`)")
            continue
        manifest[spec.key] = build(spec)
        print(f"{spec.key}: {[f['width'] for f in manifest[spec.key]['files']]}")  # type: ignore[index]
    if not only or "saturn-rings" in only:
        manifest["saturn-rings"] = build_ring_profile()
    manifest_path.write_text(
        json.dumps({"version": 1, "textures": dict(sorted(manifest.items()))}, indent=2) + "\n",
        encoding="utf-8",
    )
    return 0
