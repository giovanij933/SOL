"""Body textures: full-resolution public sources → web-sized equirectangular JPEGs.

Writes ``public/textures/<key>-<width>.jpg`` and ``public/textures/manifest.json``. The
manifest is what the app reads: for every key, the available widths (low → high, so the app
can stream), the source and its licence. Formats are detected from content, not file names
(some mirror files are mislabelled, e.g. ``8k_earth_specular_map.tif`` is a JPEG).

KTX2/Basis compression is added on top of these in M2 (see ROADMAP.md).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

from ..paths import PUBLIC_TEXTURES_DIR, RAW_DIR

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


def _sss(
    key: str, file: str, widths: tuple[int, ...] = (1024, 2048), note: str = ""
) -> TextureSpec:
    return TextureSpec(
        key, SSS / file, widths, f"solarsystemscope.com/textures ({file})", SSS_LICENSE, note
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
    _sss("earth-clouds", "8k_earth_clouds.jpg", (1024, 2048)),
    _sss("earth-specular", "8k_earth_specular_map.tif", (1024,), "single channel: ocean mask"),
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


def build(spec: TextureSpec) -> dict[str, object]:
    with Image.open(spec.path) as src:
        img = src.convert("RGB")
    files: list[dict[str, object]] = []
    for w in spec.widths:
        out = _resize(img, w)
        name = f"{spec.key}-{out.width}.jpg"
        out.save(PUBLIC_TEXTURES_DIR / name, "JPEG", quality=86, optimize=True, progressive=True)
        files.append({"file": name, "width": out.width, "height": out.height})
    entry: dict[str, object] = {
        "files": files,
        "source": spec.source,
        "license": spec.license,
        "sourceSize": [img.width, img.height],
    }
    if spec.note:
        entry["note"] = spec.note
    return entry


def build_ring_profile() -> dict[str, object]:
    """Saturn's ring colour/opacity strip → a 2048 × 1 RGBA PNG (radial profile)."""
    with Image.open(SSS / "8k_saturn_ring_alpha.png") as src:
        img = src.convert("RGBA")
    strip = img.resize((2048, 1), Image.Resampling.BOX)
    name = "saturn-rings-2048.png"
    strip.save(PUBLIC_TEXTURES_DIR / name, "PNG", optimize=True)
    return {
        "files": [{"file": name, "width": 2048, "height": 1}],
        "source": "solarsystemscope.com/textures (8k_saturn_ring_alpha.png)",
        "license": SSS_LICENSE,
        "note": "Radial profile from the inner edge (left) to the outer edge (right).",
        "sourceSize": [img.width, img.height],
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
