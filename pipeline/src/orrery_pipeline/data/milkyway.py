"""The Milky Way's diffuse light → ``public/data/milky-way.bin``.

The light of the stars the app does not draw one by one (HYG v4.1 to V = 8.0, data/stars.py),
as an all-sky map in galactic coordinates, calibrated to what Pioneer 10 measured from beyond
the zodiacal light (Leinert et al. 1998, Table 35: 440 nm, its 12 457 brightest stars taken
out, the diffuse galactic light in).

Method
------
1. **What each cell of Pioneer's grid must hold** (10° of longitude by 4°–15° of latitude):
   Pioneer's brightness in V, less the light of the stars the app draws that Pioneer kept.

   * 440 nm → V: × 10^(0.4·(B−V − 0.65)), B−V the colour of the cell's starlight (step 3's
     map, averaged over the cell). Pioneer's S10☉ is relative to sunlight at 440 nm, whose
     B−V is 0.65.
   * Pioneer took out the 12 457 brightest stars of its catalogue: here, the HYG stars to
     V = 6.80, HYG's 12 457th. The drawn stars fainter than that (to V = 8.0) are taken
     from the cell, in the magnitudes the app draws them at (0.05 mag steps).

2. **Where the light lies inside a cell**: from AT-HYG (Tycho-2 with Hipparcos and Gliese,
   to V ≈ 11), the stars that are not drawn (by HYG id, then by place and brightness for
   any without one), in two parts:

   * their own light, smoothed (``F``);
   * the light of the stars too faint for any catalogue here (most of it: some 60 % far from
     the plane, 70 % in it), taken to lie as the faint stars AT-HYG does hold
     (8.5 < V ≤ 10.8, their density ``N``), times a factor ``k`` that changes smoothly over
     the sky (bilinear between the cells' centres) and is set, by iteration, so that each
     cell holds what step 1 asks of it.

   Smoothing: a Gaussian 0.4° wide near the plane, widening to 1.5° from |b| = 45° on, where
   the stars are few. The cells Pioneer did not map (28) take their ``k`` from their row's
   neighbours; beyond |b| = 80° it eases to its row's mean, so the poles meet smoothly.

3. **Colour**: the flux-weighted B−V of the same stars, smoothed over 3°, on a coarser grid.
   The light of the fainter stars is taken to have their colour.

4. **The Magellanic Clouds** come from HyperLeda's photometry (via OpenNGC): each Cloud's
   whole light (V_T) as an exponential disk centred where it lies, with the axis ratio and
   position angle of its 25 B mag/arcsec² isophote (D25), and the scale length that puts
   that isophote there for its B_T (1.69° for the Large Cloud, 0.73° for the Small: close
   to the disks' published scale lengths). The light of each Cloud's own catalogued stars
   (what step 2 put inside D25, above a ring around it: about 3 %) is taken off its disk.
   Their colour is HyperLeda's B−V, mixed into the colour map by their share of the light.
   Each Cloud's home cell takes ``k`` from its row's neighbours and is not held to Pioneer.
   Spread like the rest, a Cloud would take its 10° cell's square shape; and the Large
   Cloud's cell holds twice the light HyperLeda gives it (two transcriptions of Table 35
   agree on its 213), so it lands at 74 % of Pioneer's value. The Small Cloud's lands
   within 2 % of Pioneer's, from the photometry alone.

Tycho-2 magnitudes are turned into Johnson's with ESA's (1997) linear relations:
V = VT − 0.090 (BT − VT), B − V = 0.850 (BT − VT).

Format (version 1; the whole file gzip-compressed, little-endian inside):

    offset 0   magic  b"ORMW"
           4   u16    version = 1
           6   u16    reserved = 0
           8   u32    width W, 12  u32 height H       (the brightness map)
          16   f32    log₁₀ S10☉ of code 0, 20  f32  log₁₀ step per code
          24   u32    width Wc, 28  u32 height Hc     (the colour map)
          32   f32    B−V of code 0, 36  f32  B−V step per code
          40   u8[W·H]    brightness codes, row by row from b = +90°, each row from l = 0°
                          (pixel centres at l = (i + ½)·360°/W, b = 90° − (j + ½)·180°/H),
                          each code stored as its difference from the one before it in the
                          row (mod 256; the first as it is)
               u8[Wc·Hc]  colour codes, the same layout, stored the same way

The brightness is V-band S10☉ (solar-type stars of V = 10 per square degree).
"""

from __future__ import annotations

import csv
import gzip
import math
import struct
from dataclasses import dataclass
from pathlib import Path

import erfa
import numpy as np
import numpy.typing as npt

from ..paths import PUBLIC_DATA_DIR, RAW_DIR
from ..tables import leinert
from ..tables.galactic import icrs_to_galactic
from . import stars as hyg

F = npt.NDArray[np.float64]
Ints = npt.NDArray[np.int64]

ATHYG = RAW_DIR / "athyg" / "athyg_32_reduced_m11.csv.gz"
OUT = PUBLIC_DATA_DIR / "milky-way.bin"

WIDTH, HEIGHT = 1024, 512
COLOUR_WIDTH, COLOUR_HEIGHT = 256, 128
#: Stars Pioneer took out (Leinert et al. 1998, Table 35's caption).
PIONEER_BRIGHT = 12457
SOLAR_BV = 0.65
#: V range of the stars whose density traces the fainter stars' light.
TRACER_V = (8.5, 10.8)
#: Smoothing (degrees): near the plane, far from it, and the latitudes between.
SIGMA_PLANE, SIGMA_HIGH, SIGMA_FROM, SIGMA_TO = 0.4, 1.5, 10.0, 45.0
SIGMA_COLOUR = 3.0
BV_STEP = 0.01
#: The Magellanic Clouds in OpenNGC: (file, name).
CLOUDS: tuple[tuple[str, str], ...] = (
    ("addendum.csv", "ESO056-115"),
    ("NGC.csv", "NGC0292"),
)
OPENNGC = RAW_DIR / "openngc"
#: The isophote HyperLeda's D25 diameters are measured at (B mag per square arcsecond),
#: and S10☉'s own surface brightness (V = 10 per square degree, in mag per square arcsecond).
MU_25, MU_S10 = 25.0, 27.78
#: A star with no HYG id of a drawn star is the same star if this near and this alike.
MATCH_ARCSEC, MATCH_MAG = 20.0, 1.0


@dataclass(frozen=True)
class Stars:
    """Positions (radians, ICRS J2000), V and B−V (NaN where unknown)."""

    ra: F
    dec: F
    v: F
    bv: F


def quantised(v: F) -> F:
    """The magnitudes the app draws: data/stars.py's 0.05 mag code."""
    return np.round((v + 1.5) * 20) / 20 - 1.5


def drawn_stars() -> tuple[set[int], Stars]:
    """The stars the app draws (HYG ids, and the stars themselves)."""
    chosen = [s for tier in hyg.tiers(hyg.read_hyg()) for s in tier]
    ids = {s.hyg_id for s in chosen}
    return ids, Stars(
        ra=np.array([s.ra for s in chosen]),
        dec=np.array([s.dec for s in chosen]),
        v=quantised(np.array([s.vmag for s in chosen])),
        bv=np.array([s.bv for s in chosen]),
    )


def read_athyg(path: Path = ATHYG) -> tuple[npt.NDArray[np.int64], Stars]:
    """AT-HYG: HYG id (−1 for none) and the stars, magnitudes in Johnson V and B−V."""
    hyg_id: list[int] = []
    ra: list[float] = []
    dec: list[float] = []
    mag: list[float] = []
    ci: list[float] = []
    tycho: list[bool] = []
    with gzip.open(path, "rt", newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["proper"] == "Sol" or not row["mag"]:
                continue
            hyg_id.append(int(row["hyg"]) if row["hyg"] else -1)
            ra.append(math.radians(float(row["ra"]) * 15))
            dec.append(math.radians(float(row["dec"])))
            mag.append(float(row["mag"]))
            ci.append(float(row["ci"]) if row["ci"] else math.nan)
            tycho.append(row["mag_src"] == "T")
    m, c, t = np.array(mag), np.array(ci), np.array(tycho)
    # Tycho's VT and BT − VT → Johnson (ESA 1997); a Tycho star with no colour, as a G star.
    v = np.where(t, m - 0.090 * np.where(np.isnan(c), 0.75, c), m)
    bv = np.where(t, 0.850 * c, c)
    return np.array(hyg_id), Stars(np.array(ra), np.array(dec), v, bv)


def _unit(ra: F, dec: F) -> F:
    return np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], axis=-1)


def undrawn(
    ids: npt.NDArray[np.int64], cat: Stars, drawn_ids: set[int], drawn: Stars
) -> npt.NDArray[np.bool_]:
    """True for each catalogue star the app does not draw."""
    by_id = np.array([i in drawn_ids for i in ids.tolist()])
    # Stars without a drawn star's id but as bright as the drawn ones: the same star if one
    # lies this near and is this alike.
    cand = np.flatnonzero(~by_id & (cat.v <= 8.0 + MATCH_MAG))
    cell = math.radians(MATCH_ARCSEC / 3600) * 4
    dv = _unit(drawn.ra, drawn.dec)
    buckets: dict[tuple[int, int, int], list[int]] = {}
    for k, key in enumerate(map(tuple, np.floor(dv / cell).astype(np.int64).tolist())):
        buckets.setdefault(key, []).append(k)
    cv = _unit(cat.ra[cand], cat.dec[cand])
    near = math.radians(MATCH_ARCSEC / 3600)
    same = np.zeros(len(cat.v), dtype=bool)
    for n, idx in enumerate(cand.tolist()):
        x, y, z = (math.floor(c / cell) for c in cv[n])
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for k in buckets.get((x + dx, y + dy, z + dz), ()):
                        sep = float(np.linalg.norm(dv[k] - cv[n]))
                        if sep < near and abs(drawn.v[k] - cat.v[idx]) < MATCH_MAG:
                            same[idx] = True
    return ~(by_id | same)


def galactic(ra: F, dec: F) -> tuple[F, F]:
    """ICRS → galactic (l, b), degrees, l in [0, 360)."""
    lon, lat = erfa.icrs2g(ra, dec)
    return np.degrees(lon) % 360.0, np.degrees(lat)


def grid(width: int, height: int) -> tuple[F, F]:
    """Pixel centres: l (columns) and b (rows, from the north), degrees."""
    return (np.arange(width) + 0.5) * 360.0 / width, 90.0 - (
        np.arange(height) + 0.5
    ) * 180.0 / height


def splat(lon: F, lat: F, w: F, width: int, height: int) -> F:
    """Sum of `w` per square degree, pixel by pixel."""
    d = 360.0 / width
    i = np.floor(lon / d).astype(np.int64) % width
    j = np.clip(np.floor((90.0 - lat) / (180.0 / height)).astype(np.int64), 0, height - 1)
    out = np.zeros((height, width))
    np.add.at(out, (j, i), w)
    _, b = grid(width, height)
    area = d * (180.0 / height) * np.cos(np.radians(b))
    return out / area[:, None]


def sigma_at(lat: F) -> F:
    """The smoothing width at each latitude (degrees)."""
    t = np.clip((np.abs(lat) - SIGMA_FROM) / (SIGMA_TO - SIGMA_FROM), 0.0, 1.0)
    return SIGMA_PLANE + (SIGMA_HIGH - SIGMA_PLANE) * t * t * (3 - 2 * t)


def smooth(density: F, sigma: F) -> F:
    """A per-square-degree map smoothed by a Gaussian of `sigma[j]` degrees at each row.

    Along each row, by FFT (the row wraps), the width in pixels growing as 1/cos b so that
    it is the same on the sky; then across the rows, weighted by each row's area.
    """
    height, width = density.shape
    _, b = grid(width, height)
    d = 360.0 / width
    sx = sigma / (np.maximum(np.cos(np.radians(b)), 1e-6) * d)
    f = np.fft.rfftfreq(width)
    rows = np.fft.irfft(
        np.fft.rfft(density, axis=1) * np.exp(-2 * (np.pi * sx[:, None] * f[None, :]) ** 2),
        n=width,
        axis=1,
    )
    area = np.cos(np.radians(b))
    w = np.exp(-0.5 * ((b[:, None] - b[None, :]) / sigma[:, None]) ** 2) * area[None, :]
    w /= w.sum(axis=1, keepdims=True)
    return np.asarray(w @ rows)


@dataclass(frozen=True)
class Cells:
    """Pioneer's grid: node latitudes and longitudes, edges, values (NaN unmapped)."""

    lat: F
    lon: F
    lat_edges: F
    s10_440: F

    def index(self, lon: F, lat: F) -> tuple[Ints, Ints]:
        """Row and column of the cell holding each (l, b), degrees."""
        col = np.floor(((lon + 5.0) % 360.0) / 10.0).astype(np.int64) % len(self.lon)
        row = np.clip(np.searchsorted(self.lat_edges, lat, side="right") - 1, 0, len(self.lat) - 1)
        return row.astype(np.int64), col


def pioneer() -> Cells:
    t = leinert.starlight_table()
    lat = np.array(t["latDeg"], dtype=np.float64)
    lon = np.array(t["lonDeg"], dtype=np.float64)
    if not np.allclose(lon, np.arange(36) * 10.0):
        raise ValueError("Table 35: expected longitudes 0, 10, …, 350")
    edges = np.concatenate(([-90.0], (lat[1:] + lat[:-1]) / 2, [90.0]))
    v = np.array([[np.nan if x is None else float(x) for x in row] for row in t["s10"]])
    return Cells(lat, lon, edges, v)


def cell_means(img: F, cells: Cells) -> F:
    """Area-weighted mean of a map over each cell (pixel centres decide the cell)."""
    height, width = img.shape
    lon, lat = grid(width, height)
    row, col = cells.index(lon[None, :].repeat(height, 0), lat[:, None].repeat(width, 1))
    flat = (row * len(cells.lon) + col).ravel()
    w = np.cos(np.radians(lat))[:, None].repeat(width, 1).ravel()
    n = len(cells.lat) * len(cells.lon)
    num = np.bincount(flat, weights=img.ravel() * w, minlength=n)
    den = np.bincount(flat, weights=w, minlength=n)
    return np.asarray(num / den).reshape(len(cells.lat), len(cells.lon))


def _ease(t: F) -> F:
    return t * t * (3 - 2 * t)


def nodes_to_map(k: F, cells: Cells, width: int, height: int) -> F:
    """A value per cell, blended between the cells' centres (wrapping in l) by smoothstep
    weights, which keep most of each cell to its own value; beyond the last rows it eases
    to the row's mean by the pole."""
    lon, lat = grid(width, height)
    x = lon / 10.0
    i0 = np.floor(x).astype(np.int64) % len(cells.lon)
    i1 = (i0 + 1) % len(cells.lon)
    fx = _ease(x - np.floor(x))
    b = np.clip(lat, cells.lat[0], cells.lat[-1])
    r0 = np.clip(np.searchsorted(cells.lat, b, side="right") - 1, 0, len(cells.lat) - 2)
    fy = _ease((b - cells.lat[r0]) / (cells.lat[r0 + 1] - cells.lat[r0]))
    top = k[r0][:, i0] * (1 - fx)[None, :] + k[r0][:, i1] * fx[None, :]
    bottom = k[r0 + 1][:, i0] * (1 - fx)[None, :] + k[r0 + 1][:, i1] * fx[None, :]
    out = top * (1 - fy)[:, None] + bottom * fy[:, None]
    for row, sign in ((0, -1.0), (len(cells.lat) - 1, 1.0)):
        cap = sign * lat > abs(cells.lat[row])
        t = ((np.abs(lat[cap]) - abs(cells.lat[row])) / (90.0 - abs(cells.lat[row])))[:, None]
        out[cap] = out[cap] * (1 - t) + k[row].mean() * t
    return np.asarray(out)


def fill_rows(k: F) -> F:
    """Unmapped cells (NaN) from their row's mapped neighbours, linearly in longitude."""
    out = k.copy()
    n = k.shape[1]
    for r in range(k.shape[0]):
        ok = np.flatnonzero(~np.isnan(k[r]))
        if len(ok) == n:
            continue
        x = np.concatenate((ok - n, ok, ok + n)).astype(np.float64)
        y = np.concatenate((k[r, ok], k[r, ok], k[r, ok]))
        miss = np.flatnonzero(np.isnan(k[r]))
        out[r, miss] = np.interp(miss.astype(np.float64), x, y)
    return out


@dataclass(frozen=True)
class MilkyWay:
    """The map (V S10☉, per pixel), its colour map (B−V) and what built them."""

    s10: F
    bv: F
    target: F
    residual: F
    k: F
    iterations: int
    #: Each Cloud's light added as its disk, S10☉ · deg² (V).
    clouds: F
    #: The cells held to Pioneer.
    held: npt.NDArray[np.bool_]


def colour_map(lon: F, lat: F, v: F, bv: F) -> F:
    ok = ~np.isnan(bv)
    flux = 10 ** (-0.4 * (v[ok] - 10.0))
    s = np.full(COLOUR_HEIGHT, SIGMA_COLOUR)
    num = smooth(splat(lon[ok], lat[ok], flux * bv[ok], COLOUR_WIDTH, COLOUR_HEIGHT), s)
    den = smooth(splat(lon[ok], lat[ok], flux, COLOUR_WIDTH, COLOUR_HEIGHT), s)
    return np.clip(np.round(num / den / BV_STEP) * BV_STEP, 0.0, 255 * BV_STEP)


@dataclass(frozen=True)
class Cloud:
    """A Magellanic Cloud as HyperLeda measured it (via OpenNGC)."""

    name: str
    ra: float  # radians
    dec: float
    b_mag: float  # B_T, V_T: the whole galaxy's light
    v_mag: float
    major_deg: float  # D25, at the 25 B mag/arcsec² isophote
    minor_deg: float
    pa_deg: float  # the major axis, from north through east

    @property
    def scale_deg(self) -> float:
        """The scale length of an exponential disk of this light and these isophotes.

        L = 2π q h² I₀ and I(R25) = I₀ e^(−R25/h) = I₂₅, so 2π q h² I₂₅ e^(R25/h) = L,
        which grows as h falls below R25/2: the root below that, by bisection.
        """
        light = 10 ** (0.4 * (10.0 - self.b_mag))  # S10☉ · deg², in B
        i25 = 10 ** (0.4 * (MU_S10 - MU_25))
        r25, q = self.major_deg / 2, self.minor_deg / self.major_deg

        def excess(h: float) -> float:
            return math.log(2 * math.pi * q * h * h * i25) + r25 / h - math.log(light)

        lo, hi = r25 / 50, r25 / 2
        if excess(lo) < 0 or excess(hi) > 0:
            raise ValueError(f"{self.name}: no exponential disk fits B_T and D25")
        for _ in range(100):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if excess(mid) > 0 else (lo, mid)
        return (lo + hi) / 2


def _sexagesimal(text: str) -> float:
    sign = -1.0 if text.strip().startswith("-") else 1.0
    d, m, sec = (abs(float(x)) for x in text.split(":"))
    return sign * (d + m / 60 + sec / 3600)


def read_clouds(folder: Path = OPENNGC) -> list[Cloud]:
    out: list[Cloud] = []
    for file, name in CLOUDS:
        with (folder / file).open(newline="", encoding="utf-8") as fh:
            row = next((r for r in csv.DictReader(fh, delimiter=";") if r["Name"] == name), None)
        if row is None:
            raise ValueError(f"OpenNGC: {name} not in {file}")
        sources = dict(x.split(":") for x in row["Sources"].split("|"))
        if any(sources.get(k) != "3" for k in ("B-Mag", "V-Mag", "MajAx", "MinAx", "PosAng")):
            raise ValueError(f"OpenNGC: {name}'s photometry is not HyperLeda's")
        out.append(
            Cloud(
                name=row["Common names"].split(",")[0],
                ra=math.radians(_sexagesimal(row["RA"]) * 15),
                dec=math.radians(_sexagesimal(row["Dec"])),
                b_mag=float(row["B-Mag"]),
                v_mag=float(row["V-Mag"]),
                major_deg=float(row["MajAx"]) / 60,
                minor_deg=float(row["MinAx"]) / 60,
                pa_deg=float(row["PosAng"]),
            )
        )
    return out


def cloud_radius(c: Cloud, width: int, height: int) -> F:
    """Each pixel's elliptical radius from the Cloud's centre in degrees along the major
    axis (azimuthal-equidistant about the centre, the ellipse in RA/Dec)."""
    lon, lat = grid(width, height)
    lo, la = np.radians(lon)[None, :], np.radians(lat)[:, None]
    gal = np.stack(
        np.broadcast_arrays(np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)), -1
    )
    v = gal @ icrs_to_galactic()  # rows of M are galactic axes in ICRS: v_icrs = Mᵀ v_gal
    centre = _unit(np.array(c.ra), np.array(c.dec))
    east = np.cross([0.0, 0.0, 1.0], centre)
    east /= np.linalg.norm(east)
    north = np.cross(centre, east)
    rho = np.degrees(np.arccos(np.clip(v @ centre, -1.0, 1.0)))
    theta = np.arctan2(v @ east, v @ north) - math.radians(c.pa_deg)
    q = c.minor_deg / c.major_deg
    return np.asarray(rho * np.hypot(np.cos(theta), np.sin(theta) / q))


def cloud_profile(c: Cloud, width: int, height: int) -> F:
    """The Cloud's exponential disk, per square degree, its integral 1."""
    p = np.exp(-cloud_radius(c, width, height) / c.scale_deg)
    _, lat = grid(width, height)
    area = (360.0 / width) * (180.0 / height) * np.cos(np.radians(lat))[:, None]
    return np.asarray(p / float(np.sum(p * area)))


def members(m: F, c: Cloud, radius: F) -> float:
    """The light of a Cloud's own stars already in a map (S10☉ · deg²): what lies inside
    its D25 ellipse above the mean of a ring around it (1.25–2 × D25)."""
    height, width = m.shape
    _, lat = grid(width, height)
    area = (360.0 / width) * (180.0 / height) * np.cos(np.radians(lat))[:, None]
    area = np.broadcast_to(area, m.shape)
    r25 = c.major_deg / 2
    inside, ring = radius <= r25, (radius > 1.25 * r25) & (radius <= 2 * r25)
    background = float(np.sum(m[ring] * area[ring]) / np.sum(area[ring]))
    return float(np.sum((m[inside] - background) * area[inside]))


def build() -> MilkyWay:
    drawn_ids, drawn = drawn_stars()
    ids, cat = read_athyg()
    keep = undrawn(ids, cat, drawn_ids, drawn)
    lon, lat = galactic(cat.ra[keep], cat.dec[keep])
    v, bv = cat.v[keep], cat.bv[keep]
    cells = pioneer()

    # 3. Colour, then Pioneer in V (step 1), with the colour that ships: the Clouds' mixed
    # in once their light is known (the second pass; a third changes nothing).
    stars_colour = colour_map(lon, lat, v, bv)
    colour = stars_colour
    order = np.sort(drawn.v)
    cut = order[PIONEER_BRIGHT - 1]
    kept = drawn.v > cut
    dl, db = galactic(drawn.ra[kept], drawn.dec[kept])
    row, col = cells.index(dl, db)
    d = np.zeros_like(cells.s10_440)
    np.add.at(d, (row, col), 10 ** (-0.4 * (drawn.v[kept] - 10.0)))
    d /= cell_area(cells)

    def target_for(colour: F) -> F:
        return np.asarray(cells.s10_440 * 10 ** (0.4 * (cell_means(colour, cells) - SOLAR_BV)) - d)

    target = target_for(colour)

    # 2. Where it lies.
    _, b = grid(WIDTH, HEIGHT)
    sigma = sigma_at(b)
    f_map = smooth(splat(lon, lat, 10 ** (-0.4 * (v - 10.0)), WIDTH, HEIGHT), sigma)
    tracer = (v > TRACER_V[0]) & (v <= TRACER_V[1])
    n_map = smooth(splat(lon[tracer], lat[tracer], np.ones(tracer.sum()), WIDTH, HEIGHT), sigma)
    mapped = ~np.isnan(target)
    f_mean = cell_means(f_map, cells)
    n_mean = cell_means(n_map, cells)
    if np.any(target[mapped] <= f_mean[mapped]):
        raise ValueError("a cell's catalogued stars outshine what Pioneer saw there")
    # The Clouds: HyperLeda's light, as exponential disks of its isophotes' shape, less
    # what their own catalogued stars already bring. Each one's home cell takes k from its
    # row's neighbours and is not held to Pioneer (see the module's notes).
    clouds = read_clouds()
    radii = [cloud_radius(c, WIDTH, HEIGHT) for c in clouds]
    profiles = [cloud_profile(c, WIDTH, HEIGHT) for c in clouds]
    profile_means = [cell_means(p, cells) for p in profiles]
    homes = [cells.index(*galactic(np.array([c.ra]), np.array([c.dec]))) for c in clouds]
    held = mapped.copy()
    for r, c in homes:
        held[r[0], c[0]] = False
    amount = np.zeros(len(clouds))
    k = fill_rows(np.where(held, (target - f_mean) / n_mean, np.nan))
    iterations = 0
    m = f_map
    for colour_pass in range(2):
        if colour_pass:
            cloud_light = sum(
                (a * p for a, p in zip(amount, profiles, strict=True)), np.zeros_like(m)
            )
            colour = blend_colour(stars_colour, m, cloud_light, clouds, profiles, amount)
            target = target_for(colour)
        k, m, amount, n = _solve(
            k, target, held, f_map, n_map, f_mean, cells, clouds, radii, profiles, profile_means
        )
        iterations += n
    residual = cell_means(m, cells) / target - 1
    return MilkyWay(m, colour, target, residual, k, iterations, amount, held)


def _solve(
    k: F,
    target: F,
    held: npt.NDArray[np.bool_],
    f_map: F,
    n_map: F,
    f_mean: F,
    cells: Cells,
    clouds: list[Cloud],
    radii: list[F],
    profiles: list[F],
    profile_means: list[F],
) -> tuple[F, F, F, int]:
    """Iterate k (and the Clouds' share of their own stars' light) until every held cell
    holds its target within 0.1 %: (k, the map, the Clouds' disks' light, iterations)."""
    m = f_map
    amount = np.zeros(len(clouds))
    iterations = 0
    for iterations in range(1, 501):  # noqa: B007 (reported)
        spread = f_map + nodes_to_map(k, cells, WIDTH, HEIGHT) * n_map
        amount = np.array(
            [
                max(0.0, 10 ** (0.4 * (10.0 - c.v_mag)) - members(spread, c, r))
                for c, r in zip(clouds, radii, strict=True)
            ]
        )
        known_mean = f_mean + sum(
            (a * p for a, p in zip(amount, profile_means, strict=True)), np.zeros_like(f_mean)
        )
        m = spread + sum(
            (a * p for a, p in zip(amount, profiles, strict=True)), np.zeros_like(f_map)
        )
        mean = cell_means(m, cells)
        if np.nanmax(np.abs(mean[held] / target[held] - 1)) < 1e-3:
            break
        ratio = np.maximum((target - known_mean) / (mean - known_mean), 0.0)
        k = fill_rows(np.where(held, k * ratio, np.nan))
    return k, m, amount, iterations


def blend_colour(
    colour: F, m: F, cloud_light: F, clouds: list[Cloud], profiles: list[F], amount: F
) -> F:
    """The colour map with the Clouds' own colour (HyperLeda's B−V) mixed in by their share
    of the light, on the colour map's coarser grid."""
    fy, fx = HEIGHT // COLOUR_HEIGHT, WIDTH // COLOUR_WIDTH

    def coarse(x: F) -> F:
        return np.asarray(x.reshape(COLOUR_HEIGHT, fy, COLOUR_WIDTH, fx).mean(axis=(1, 3)))

    total = coarse(m)
    out = colour * coarse(m - cloud_light) / total
    for c, p, a in zip(clouds, profiles, amount, strict=True):
        out = out + (c.b_mag - c.v_mag) * coarse(a * p) / total
    return np.clip(np.round(out / BV_STEP) * BV_STEP, 0.0, 255 * BV_STEP)


def cell_area(cells: Cells) -> F:
    """Square degrees of each cell."""
    band = np.degrees(
        np.sin(np.radians(cells.lat_edges[1:])) - np.sin(np.radians(cells.lat_edges[:-1]))
    )
    return np.repeat((10.0 * band)[:, None], len(cells.lon), axis=1)


def _deltas(codes: npt.NDArray[np.uint8]) -> bytes:
    d = codes.astype(np.int16)
    d[:, 1:] -= codes[:, :-1].astype(np.int16)
    return (d % 256).astype(np.uint8).tobytes()


def encode(mw: MilkyWay) -> bytes:
    log = np.log10(mw.s10)
    lo = math.floor(float(log.min()) * 100) / 100
    hi = math.ceil(float(log.max()) * 100) / 100
    step = (hi - lo) / 255
    codes = np.clip(np.round((log - lo) / step), 0, 255).astype(np.uint8)
    bv_codes = np.clip(np.round(mw.bv / BV_STEP), 0, 255).astype(np.uint8)
    head = b"ORMW" + struct.pack(
        "<HHIIffIIff", 1, 0, WIDTH, HEIGHT, lo, step, COLOUR_WIDTH, COLOUR_HEIGHT, 0.0, BV_STEP
    )
    return gzip.compress(head + _deltas(codes) + _deltas(bv_codes), compresslevel=9, mtime=0)


def decode(data: bytes) -> tuple[F, F]:
    """(S10☉ map, B−V map) as the app reads them: for the tests."""
    raw = gzip.decompress(data)
    if raw[:4] != b"ORMW":
        raise ValueError("not a Milky Way map")
    version, _, w, h, lo, step, wc, hc, bv0, bv_step = struct.unpack_from("<HHIIffIIff", raw, 4)
    if version != 1:
        raise ValueError(f"unsupported version {version}")

    def undelta(off: int, width: int, height: int) -> npt.NDArray[np.int64]:
        d = np.frombuffer(raw, dtype=np.uint8, count=width * height, offset=off)
        return np.cumsum(d.reshape(height, width).astype(np.int64), axis=1) % 256

    codes = undelta(40, w, h)
    bv = undelta(40 + w * h, wc, hc)
    return 10 ** (np.float64(lo) + codes * np.float64(step)), bv0 + bv * np.float64(bv_step)


def main() -> None:
    mw = build()
    data = encode(mw)
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(data)
    ok = mw.held
    print(
        f"milky-way.bin: {len(data) // 1024} KiB, {WIDTH}×{HEIGHT}, "
        f"{float(mw.s10.min()):.1f}–{float(mw.s10.max()):.0f} S10☉; "
        f"{mw.iterations} iterations, cells within {float(np.max(np.abs(mw.residual[ok]))):.2%}"
    )
