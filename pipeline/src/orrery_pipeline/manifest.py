"""Manifest of every raw input the pipeline consumes.

Each source lists URLs in priority order: the **primary** (authoritative) source first,
then verified mirrors pinned to a commit. `fetch` tries them in order, so a run with full
network access always gets primary data; a restricted environment falls back to mirrors.

Mirrors were verified on 2026-12-05 (see docs/adr/0007-reference-data.md):
* de440s.bsp mirror reproduces JPL Horizons (DE441) vectors to <= 4 m.
* Solar System Scope textures: identical byte sizes across independent repositories.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from urllib.parse import quote

GH = "https://raw.githubusercontent.com"

# Pinned mirror commits (resolved 2026-12-05 with `git ls-remote`).
ASTRONOMY_ENGINE = "865d3da7d8112bbc7911238052c6af4aaf877181"
STELLA_JS = "f02ae15b64902f5dd8ec7df7a698a4ebe484f460"
SPACE_SIM = "7cc4519413d1fb7f5649b3f8ddd65f0a0117347c"
SOLAR_SYSTEM_YP = "a5141acef580fceb06ac8075d6c5e5ef733987ab"
SSS_8K = "ba16b3b95a96f769d8dd71832cf4f5fff6d9b568"
ASTORB_WEBGL = "6f1848b13e6bb269cfef4b7e62d4548a84b9f09a"
NASA_3D = "11ebb4ee043715aefbba6aeec8a61746fad67fa7"
HYG = "c7f7f883fe678cc7680169a50ccd7dcc49b060ce"
D3_CELESTIAL = "7e720a3de062059d4c5400a379146a601d9010e0"
STELLARIUM = "8149c83cd436133d50b093721e875d8027da50ad"
# Resolved 2026-12-14 with `git ls-remote` (the night sky's diffuse light, ADR-0009).
EXOSIMS = "48bd89c52a62ba23eb0b6e4e04460bc0e7c3d88c"
SKYSIM = "5d8bb8cebb7e104b78ca014224b835894eaa0999"
TWILIGHT = "411c293f518f75b8f69c98d5401aa32c87aeb0f6"
ATHYG = "650346e2bc57f664eb411bc5f44ffd94b8006af2"
OPENNGC = "d839b002484f4de9b3c3ead060df2bf12bc1e072"
# Resolved 2026-12-24 with `git ls-remote` (the World Magnetic Model, for the phone's compass).
WMM_BASILISK = "3836875bac9d8161ab7fb6cd22cac6bc931b2036"
WMM_COORDINATESHARP = "38a5a2d00e219ae0abbc015763000816fbd0fe8b"
WMM_PYGEOMAG = "2b8ac57f08bc100ee1f103dbca4e1a8de65ff5e8"


@dataclass(frozen=True)
class Source:
    name: str
    urls: tuple[str, ...]
    license: str
    description: str
    size: int | None = None
    #: For git sources: list of paths to sparse-checkout.
    git_paths: tuple[str, ...] = field(default_factory=tuple)
    git_commit: str | None = None


def _sss(file: str, *mirrors: str) -> Source:
    return Source(
        name=f"textures/sss/{file}",
        urls=(f"https://www.solarsystemscope.com/textures/download/{file}", *mirrors),
        license="CC BY 4.0 (Solar System Scope / INOVE s.r.o., based on NASA imagery)",
        description=f"Solar System Scope texture {file}",
    )


def _nasa3d(folder: str) -> Source:
    path = quote(f"Images and Textures/{folder}/{folder}.jpg")
    return Source(
        name=f"textures/nasa3d/{folder}.jpg",
        urls=(f"{GH}/nasa/NASA-3D-Resources/{NASA_3D}/{path}",),
        license="Public domain (NASA media usage guidelines)",
        description=f"NASA 3D Resources map: {folder}",
    )


SOURCES: tuple[Source, ...] = (
    Source(
        name="de440s.bsp",
        urls=(
            "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp",
            f"{GH}/takashi-cw/Stella_JS/{STELLA_JS}/docs/data/de440s.bsp",
        ),
        size=32_726_016,
        license="Public domain (JPL/NASA)",
        description="JPL DE440 short ephemeris, 1849-2150 (Park et al. 2021)",
    ),
    Source(
        name="astronomy-engine",
        urls=("https://github.com/cosinekitty/astronomy.git",),
        git_commit=ASTRONOMY_ENGINE,
        git_paths=(
            "generate/barystate",
            "generate/heliostate",
            "generate/geostate",
            "generate/horizons",
            "generate/magnitude",
            "generate/axis",
            "generate/jupiter_moons/horizons",
            "generate/riseset",
            "generate/moonphase",
            "generate/seasons",
            "generate/apsides",
            "generate/eclipse",
            "generate/topostate",
            "generate/moon_nodes",
        ),
        license="MIT (repository); data are JPL Horizons / USNO / NASA outputs (public domain)",
        description="Genuine JPL Horizons, USNO and NASA eclipse outputs used as reference fixtures",
    ),
    Source(
        name="pyerfa-2.0.1.5.tar.gz",
        urls=(
            "https://files.pythonhosted.org/packages/71/39/63cc8291b0cf324ae710df41527faf7d331bce573899199d926b3e492260/pyerfa-2.0.1.5.tar.gz",
        ),
        license="BSD-3-Clause (ERFA, derived from IAU SOFA)",
        description="ERFA C sources: IAU 2000B nutation series, IAU 2006 precession, TAI-UTC drift table",
    ),
    Source(
        # sha256 b830e8942f2d58c7e68782dcf4dff2ffe8c4104a35ee881ed1ad4023cefcdba4
        name="geonamescache-3.0.2-py3-none-any.whl",
        urls=(
            "https://files.pythonhosted.org/packages/48/c2/52f1b29de8839b4b55cd2641dfd722a6a94953d74fa82514e26084a92318/geonamescache-3.0.2-py3-none-any.whl",
        ),
        size=35_000_667,
        license="MIT (geonamescache); data CC BY 4.0 (GeoNames, geonames.org)",
        description="GeoNames cities of 15,000 people or more, with IANA time zones",
    ),
    Source(
        name="iers/Leap_Second.dat",
        urls=(
            "https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat",
            f"{GH}/astropy/astropy-iers-data/main/astropy_iers_data/data/Leap_Second.dat",
        ),
        license="IERS data (free to use with attribution)",
        description="IERS leap second table",
    ),
    Source(
        name="iers/eopc04.1962-now",
        urls=(
            "https://hpiers.obspm.fr/iers/eop/eopc04/eopc04.1962-now",
            f"{GH}/astropy/astropy-iers-data/main/astropy_iers_data/data/eopc04.1962-now",
        ),
        license="IERS data (free to use with attribution)",
        description="IERS EOP C04 series (UT1-UTC since 1962)",
    ),
    Source(
        name="iers/finals2000A.all",
        urls=(
            "https://datacenter.iers.org/data/9/finals2000A.all",
            f"{GH}/astropy/astropy-iers-data/main/astropy_iers_data/data/finals2000A.all",
        ),
        license="IERS data (free to use with attribution)",
        description="IERS Bulletin A rapid service + predictions (UT1-UTC)",
    ),
    Source(
        name="hygdata_v41.csv",
        urls=(f"{GH}/astronexus/HYG-Database/{HYG}/hyg/CURRENT/hygdata_v41.csv",),
        license="CC BY-SA 4.0 (David Nash, astronexus.com)",
        description="HYG v4.1 star catalog (Hipparcos, Yale BSC, Gliese)",
    ),
    Source(
        name="athyg/athyg_32_reduced_m11.csv.gz",
        urls=(f"{GH}/astronexus/ATHYG-Database/{ATHYG}/data/subsets/athyg_32_reduced_m11.csv.gz",),
        license="CC BY-SA 4.0 (David Nash, astronexus.com)",
        description="AT-HYG v3.2 to V (VT for Tycho-2) 11: Tycho-2, Hipparcos and Gliese with Gaia DR3",
        size=70_833_346,
    ),
    Source(
        name="openngc/NGC.csv",
        urls=(f"{GH}/mattiaverga/OpenNGC/{OPENNGC}/database_files/NGC.csv",),
        license="CC BY-SA 4.0 (Mattia Verga, OpenNGC); galaxy photometry from HyperLeda",
        description="NGC/IC objects; the Small Magellanic Cloud (NGC 292): B, V, D25, PA",
    ),
    Source(
        name="openngc/addendum.csv",
        urls=(f"{GH}/mattiaverga/OpenNGC/{OPENNGC}/database_files/addendum.csv",),
        license="CC BY-SA 4.0 (Mattia Verga, OpenNGC); galaxy photometry from HyperLeda",
        description="Objects outside NGC/IC; the Large Magellanic Cloud (ESO 56-115): B, V, D25, PA",
    ),
    Source(
        name="leinert1998/table17-exosims.txt",
        urls=(f"{GH}/dsavransky/EXOSIMS/{EXOSIMS}/EXOSIMS/ZodiacalLight/Leinert98_table17.txt",),
        license="BSD-3-Clause (EXOSIMS); the values are Leinert et al. (1998)'s Table 17",
        description="Zodiacal light at 500 nm by helioecliptic longitude and latitude (W m-2 sr-1 um-1 / 1e-8)",
    ),
    Source(
        name="leinert1998/zodiacal-skysim.py",
        urls=(f"{GH}/dkirkby/skysim/{SKYSIM}/skysim/zodiacal.py",),
        license="BSD-3-Clause (David Kirkby); the values are Leinert et al. (1998)'s Table 17",
        description="A second transcription of the same table, read as text to cross-check the first",
    ),
    Source(
        name="leinert1998/tables-twilight.json",
        urls=(f"{GH}/Muno459/twilight/{TWILIGHT}/tools/leinert1998_tables.json",),
        license=(
            "No licence stated; the numbers are Leinert et al. (1998)'s published measurements "
            "(Tables 16 and 35), transcribed by the repository's author"
        ),
        description="Leinert Table 35: Pioneer 10 background starlight at 440 nm in galactic cells",
    ),
    Source(
        name="d3-celestial/constellations.lines.json",
        urls=(f"{GH}/ofrohn/d3-celestial/{D3_CELESTIAL}/data/constellations.lines.json",),
        license="BSD-3-Clause (Olaf Frohn)",
        description="Constellation stick figures (RA/Dec polylines)",
    ),
    Source(
        name="d3-celestial/constellations.json",
        urls=(f"{GH}/ofrohn/d3-celestial/{D3_CELESTIAL}/data/constellations.json",),
        license="BSD-3-Clause (Olaf Frohn)",
        description="Constellation names and label positions",
    ),
    Source(
        name="d3-celestial/LICENSE",
        urls=(f"{GH}/ofrohn/d3-celestial/{D3_CELESTIAL}/LICENSE",),
        license="BSD-3-Clause (Olaf Frohn)",
        description="d3-celestial's licence, whose notice ships with the figures derived from it",
    ),
    Source(
        name="d3-celestial/mw.json",
        urls=(f"{GH}/ofrohn/d3-celestial/{D3_CELESTIAL}/data/mw.json",),
        license="BSD-3-Clause (Olaf Frohn)",
        description="Milky Way isophote outlines (5 brightness levels)",
    ),
    Source(
        name="astorb.dat.gz",
        urls=(
            "https://ftp.lowell.edu/pub/elgb/astorb.dat.gz",
            f"{GH}/jwshaffstall/asteroid-orbit-3d-webgl/{ASTORB_WEBGL}/astorb/astorb.dat.gz",
        ),
        license="Lowell Observatory astorb (free use with acknowledgement; NASA-funded)",
        description="Lowell Observatory Asteroid Orbital Elements Database (Lowell's live file, ~1.4 M orbits; the pinned mirror is the 2013-07-27 snapshot, 623,669 orbits, which the shipped belts use)",
    ),
    Source(
        name="astorb.txt",
        urls=(f"{GH}/jwshaffstall/asteroid-orbit-3d-webgl/{ASTORB_WEBGL}/astorb/astorb.txt",),
        license="Lowell Observatory",
        description="astorb.dat format description",
    ),
    Source(
        name="stellarium/ssystem_minor.ini",
        urls=(f"{GH}/Stellarium/stellarium/{STELLARIUM}/data/ssystem_minor.ini",),
        license="GPL-2.0-or-later (Stellarium file); orbital elements are MPC data (free use with acknowledgement)",
        description="Minor Planet Center osculating elements for dwarf planets and comets, as distributed by Stellarium",
    ),
    Source(
        name="wmm/WMM2025.COF",
        urls=(f"{GH}/AVSLab/basilisk/{WMM_BASILISK}/supportData/MagneticField/WMM2025.COF",),
        license="Public domain (NOAA NCEI / British Geological Survey, World Magnetic Model)",
        description="World Magnetic Model 2025 coefficients (NOAA's WMM2025COF.zip, as copied by Basilisk)",
    ),
    Source(
        name="wmm/WMM2025-check.COF",
        urls=(
            f"{GH}/Tronald/CoordinateSharp/{WMM_COORDINATESHARP}/CoordinateSharp.Magnetic/Documents/2025/WMM2025.COF",
        ),
        license="Public domain (NOAA NCEI / British Geological Survey, World Magnetic Model)",
        description="World Magnetic Model 2025 coefficients, an independent copy (CoordinateSharp) that must agree",
    ),
    Source(
        name="wmm/WMM2025_TEST_VALUES.txt",
        urls=(f"{GH}/boxpet/pygeomag/{WMM_PYGEOMAG}/test/test_values/WMM2025_TEST_VALUES.txt",),
        license="Public domain (NOAA NCEI / British Geological Survey, World Magnetic Model)",
        description="World Magnetic Model 2025 official test values (NOAA's WMM2025COF.zip, as copied by pygeomag)",
    ),
    *(
        Source(
            name=f"planetsephems/{f}",
            urls=(f"{GH}/Stellarium/stellarium/{STELLARIUM}/src/core/planetsephems/{f}",),
            license="MIT (Johannes Gajdosik's compilation; theories by their authors)",
            description=f"Moon theory reference C code: {f}",
        )
        for f in (
            "tass17.c",
            "tass17.h",
            "gust86.c",
            "gust86.h",
            "marssat.c",
            "marssat.h",
            "calc_interpolated_elements.c",
            "calc_interpolated_elements.h",
            "elliptic_to_rectangular.c",
            "elliptic_to_rectangular.h",
        )
    ),
    # --- Textures --------------------------------------------------------------------
    _sss(
        "8k_earth_daymap.jpg",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_earth_daymap.jpg",
    ),
    _sss(
        "8k_earth_nightmap.jpg",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_earth_nightmap.jpg",
    ),
    _sss(
        "8k_earth_clouds.jpg",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_earth_clouds.jpg",
    ),
    _sss(
        "8k_earth_specular_map.tif",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_earth_specular.jpg",
    ),
    _sss(
        "8k_earth_normal_map.tif",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_earth_normal.jpg",
    ),
    _sss("8k_moon.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_moon.jpg"),
    _sss("8k_mars.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_mars.jpg"),
    _sss("8k_jupiter.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_jupiter.jpg"),
    _sss("8k_saturn.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_saturn.jpg"),
    _sss(
        "8k_saturn_ring_alpha.png",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_saturn_ring_alpha.png",
    ),
    _sss(
        "8k_stars_milky_way.jpg",
        f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_stars_milky_way.jpg",
    ),
    _sss("8k_sun.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/8k_sun.jpg"),
    _sss("8k_mercury.jpg", f"{GH}/astrabros/solarsystem-textures-8k/{SSS_8K}/8k_mercury.jpg"),
    _sss(
        "8k_venus_surface.jpg",
        f"{GH}/astrabros/solarsystem-textures-8k/{SSS_8K}/8k_venus_surface.jpg",
    ),
    _sss(
        "4k_venus_atmosphere.jpg",
        f"{GH}/yennam-praveen/solar-system/{SOLAR_SYSTEM_YP}/public/textures/2k_venus_atmosphere.jpg",
    ),
    _sss("2k_uranus.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/2k_uranus.jpg"),
    _sss("2k_neptune.jpg", f"{GH}/DrSeedon/space-sim/{SPACE_SIM}/assets/textures/2k_neptune.jpg"),
    *(
        _nasa3d(folder)
        for folder in (
            "Jupiter - Io (A)",
            "Jupiter - Europa",
            "Jupiter - Ganymede",
            "Jupiter - Callisto",
            "Saturn - Mimas",
            "Saturn - Enceladus",
            "Saturn - Tethys",
            "Saturn - Dione",
            "Saturn - Rhea",
            "Saturn - Titan",
            "Saturn - Iapetus",
            "Uranus - Miranda",
            "Uranus - Ariel",
            "Uranus - Umbriel",
            "Uranus - Titania",
            "Uranus - Oberon",
            "Neptune - Triton",
            "Pluto",
            "Pluto - Charon",
            "Mars - Phobos",
            "Mars - Deimos",
        )
    ),
)


def by_name(name: str) -> Source:
    for s in SOURCES:
        if s.name == name:
            return s
    raise KeyError(name)
