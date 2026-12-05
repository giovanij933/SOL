"""Star catalogue for rendering: HYG v4.1 → compact little-endian binaries.

Two tiers so the first frame needs only the naked-eye sky:

* ``public/data/stars-0.bin``: V ≤ 6.5 (≈ 9 000 stars, loaded at start-up)
* ``public/data/stars-1.bin``: 6.5 < V ≤ 8.0 (loaded after the first frame)

Format (version 1, struct of arrays, all little-endian, documented in ARCHITECTURE.md):

    offset 0   magic  b"ORST"
           4   u16    version = 1
           6   u16    reserved = 0
           8   u32    count N
          12   f32    epoch, Julian years (2000.0): positions are ICRS at this epoch
          16   f32[N] right ascension, radians
               f32[N] declination, radians
               i16[N] proper motion μα* = μα·cos δ, mas/yr (clamped to ±32767)
               i16[N] proper motion μδ, mas/yr
               u8[N]  V magnitude, encoded round((V + 1.5) · 20)  → 0.05 mag steps
               i8[N]  B−V colour index, encoded round(B−V · 50)    → 0.02 mag steps
               u32[N] HYG id (to join names and future Gaia cross-matches)

Plus ``public/data/star-names.json``: proper names of the stars in the binaries.
"""

from __future__ import annotations

import csv
import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path

from ..paths import PUBLIC_DATA_DIR, RAW_DIR

HYG = RAW_DIR / "hygdata_v41.csv"
TIERS: tuple[tuple[float, float], ...] = ((-30.0, 6.5), (6.5, 8.0))
DEFAULT_BV = 0.65  # solar-type colour when the catalogue has none


@dataclass(frozen=True)
class Star:
    hyg_id: int
    ra: float
    dec: float
    pm_ra: float
    pm_dec: float
    vmag: float
    bv: float
    name: str


def read_hyg(path: Path = HYG) -> list[Star]:
    stars: list[Star] = []
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["proper"] == "Sol" or not row["mag"]:
                continue
            ci = row["ci"].strip()
            stars.append(
                Star(
                    hyg_id=int(row["id"]),
                    ra=float(row["rarad"]),
                    dec=float(row["decrad"]),
                    pm_ra=float(row["pmra"] or 0.0),
                    pm_dec=float(row["pmdec"] or 0.0),
                    vmag=float(row["mag"]),
                    bv=float(ci) if ci else DEFAULT_BV,
                    name=row["proper"].strip(),
                )
            )
    return stars


def _clamp(x: float, lo: int, hi: int) -> int:
    return max(lo, min(hi, round(x)))


def encode(stars: list[Star]) -> bytes:
    n = len(stars)
    out = bytearray(b"ORST")
    out += struct.pack("<HHIf", 1, 0, n, 2000.0)
    out += struct.pack(f"<{n}f", *(s.ra % (2 * math.pi) for s in stars))
    out += struct.pack(f"<{n}f", *(s.dec for s in stars))
    out += struct.pack(f"<{n}h", *(_clamp(s.pm_ra, -32767, 32767) for s in stars))
    out += struct.pack(f"<{n}h", *(_clamp(s.pm_dec, -32767, 32767) for s in stars))
    out += struct.pack(f"<{n}B", *(_clamp((s.vmag + 1.5) * 20, 0, 255) for s in stars))
    out += struct.pack(f"<{n}b", *(_clamp(s.bv * 50, -127, 127) for s in stars))
    out += struct.pack(f"<{n}I", *(s.hyg_id for s in stars))
    return bytes(out)


def decode(data: bytes) -> list[tuple[float, float, float, float]]:
    """(ra, dec, vmag, bv) per star: used by the tests to prove the round trip."""
    if data[:4] != b"ORST":
        raise ValueError("not an ORST file")
    version, _, n, _epoch = struct.unpack_from("<HHIf", data, 4)
    if version != 1:
        raise ValueError(f"unsupported version {version}")
    off = 16
    ra = struct.unpack_from(f"<{n}f", data, off)
    off += 4 * n
    dec = struct.unpack_from(f"<{n}f", data, off)
    off += 4 * n + 4 * n  # skip proper motions
    mag = struct.unpack_from(f"<{n}B", data, off)
    off += n
    bv = struct.unpack_from(f"<{n}b", data, off)
    return [(ra[i], dec[i], mag[i] / 20 - 1.5, bv[i] / 50) for i in range(n)]


def main() -> None:
    stars = read_hyg()
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    names: list[dict[str, object]] = []
    for tier, (lo, hi) in enumerate(TIERS):
        chosen = sorted((s for s in stars if lo < s.vmag <= hi), key=lambda s: s.vmag)
        (PUBLIC_DATA_DIR / f"stars-{tier}.bin").write_bytes(encode(chosen))
        for index, s in enumerate(chosen):
            if s.name:
                names.append({"name": s.name, "tier": tier, "index": index, "hyg": s.hyg_id})
        print(f"stars-{tier}.bin: {len(chosen)} stars ({lo} < V ≤ {hi})")
    names.sort(key=lambda n: str(n["name"]))
    (PUBLIC_DATA_DIR / "star-names.json").write_text(
        json.dumps(
            {
                "source": "HYG v4.1 (David Nash, CC BY-SA 4.0)",
                "names": names,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"star-names.json: {len(names)} named stars")
