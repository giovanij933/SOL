# Credits and licences

Orrery's own code is MIT-licensed (see [LICENSE](LICENSE)). Everything below keeps its own
licence. Physical constants in the catalogue each carry a citation in
[`src/catalog/data/sources.json`](src/catalog/data/sources.json); the app lists the ones
behind each body under **Sources** in its info panel.

## Shipped in the app

### Imagery

| Files                                                                                                                                | Source                                                                                                      | Licence                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `public/textures/` Sun, Mercury, Venus, Earth (day, night, clouds, specular), Moon, Mars, Jupiter, Saturn (+ rings), Uranus, Neptune | [Solar System Scope](https://www.solarsystemscope.com/textures/) (INOVE s.r.o.), based on NASA mission data | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `public/textures/` moons of Mars, Jupiter, Saturn, Uranus and Neptune; Pluto, Charon                                                 | [NASA 3D Resources](https://nasa3d.arc.nasa.gov/) (USGS / JPL mosaics)                                      | Public domain (NASA media guidelines)                     |

Textures are resized and re-encoded by `pipeline/src/orrery_pipeline/data/textures.py`;
`public/textures/manifest.json` records the source file and licence of each one.

Saturn's ring strip (`saturn-rings-2048.png`) is the radial colour and opacity profile of
Solar System Scope's ring image, with colour under transparent texels bled from the
nearest ring texel and tints limited to 10 % of grey. Its radial scale is fitted to ring
radii from NASA's [NSSDCA planetary fact sheets](https://nssdc.gsfc.nasa.gov/planetary/planetfact.html)
(public domain), read from the table in
[planetmapper](https://github.com/ortk95/planetmapper) 1.14.1 by Oliver King (MIT); see
`pipeline/src/orrery_pipeline/data/rings.py`.

### Star catalogue

`public/data/stars-0.bin`, `stars-1.bin` and `star-names.json` are derived from the
[HYG Database](https://github.com/astronexus/HYG-Database) v4.1 by David Nash
(astronexus.com), itself compiled from Hipparcos, the Yale Bright Star Catalog and Gliese.
They are distributed under the same licence,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Changes from the original: converted to a compact binary format, limited to V ≤ 8, and the
right ascensions of the Hipparcos stars corrected. HYG v4.1 moved them from the Hipparcos
epoch (J1991.25) to J2000 without the 1/cos δ factor, which put them up to 15″ from their
J2000 places; the pipeline restores it (`pipeline/src/orrery_pipeline/data/stars.py`).

### The Milky Way's light

`public/data/milky-way.bin` is derived from:

- [AT-HYG](https://github.com/astronexus/ATHYG-Database) v3.2 by David Nash
  (astronexus.com), compiled from Tycho-2, Hipparcos and Gliese with Gaia DR3
  ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)): where the faint
  stars lie and their colour;
- [OpenNGC](https://github.com/mattiaverga/OpenNGC) by Mattia Verga
  ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), for HyperLeda's
  photometry of the Magellanic Clouds (V_T, B_T, D25, position angle);
- Pioneer 10's measurements of the integrated starlight, Leinert et al. (1998), Table 35,
  as transcribed in the [twilight](https://github.com/Muno459/twilight) repository (no
  licence stated; the numbers are the paper's).

The map is distributed under the same licence, CC BY-SA 4.0. Changes from the originals:
the stars are summed into a smoothed all-sky map in galactic coordinates, without those
the app draws, scaled to Pioneer's values and stored in a compact binary format
(`pipeline/src/orrery_pipeline/data/milkyway.py`).

The zodiacal light's table (`src/core/optics/generated/zodiacal.ts`) is Leinert et al.
(1998)'s Table 17, read from [EXOSIMS](https://github.com/dsavransky/EXOSIMS)
(BSD-3-Clause) and checked against a second transcription in
[skysim](https://github.com/dkirkby/skysim) (BSD-3-Clause).

### Constellation figures

`public/data/constellations.json` is derived from
[d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn (data files
`constellations.lines.json` and `constellations.json`), under the BSD 3-Clause licence.

Changes from the original: each vertex of the stick figures replaced by the index of the
brightest naked-eye star within 1′ of it (`pipeline/src/orrery_pipeline/data/constellations.py`);
names, ranks and label points kept. The file carries the notice below in full, as the
licence asks.

> Copyright (c) 2015, Olaf Frohn
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification, are
> permitted provided that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of
>    conditions and the following disclaimer.
> 2. Redistributions in binary form must reproduce the above copyright notice, this list of
>    conditions and the following disclaimer in the documentation and/or other materials
>    provided with the distribution.
> 3. Neither the name of the copyright holder nor the names of its contributors may be used
>    to endorse or promote products derived from this software without specific prior
>    written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS
> OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
> MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
> COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
> EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
> SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
> HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
> TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
> SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### Minor-planet belts

`public/data/belts-0.bin` and `belts-1.bin` hold the orbits of 150 000 asteroids, Trojans,
Hildas, Centaurs and trans-Neptunian objects from **MPCORB**, the orbit database of the
International Astronomical Union's [Minor Planet Center](https://minorplanetcenter.net/)
(fetched 2026-12-26; new versions are published daily at
<https://minorplanetcenter.net/iau/MPCORB.html>). This research has made use of data and
services provided by the IAU's Minor Planet Center. Credit to the orbit computers is
implicit in the reference and computer name on each orbit record, and to the observers in
the references to the publication of their observations. MPCORB's header, which the MPC asks
to accompany its data, is shipped beside the belts as `public/data/belts-mpcorb.txt`.

Changes from the original: the brightest well-determined orbits at the MPC's standard epoch
only, minus the bodies the catalogue draws itself, quantised to a compact binary format
(`pipeline/src/orrery_pipeline/data/belts.py`). Until 2026-12-26 the belts came from Lowell
Observatory's astorb.dat (Dr. Edward Bowell; funded by NASA grant NAG5-4741 and the Lowell
Observatory endowment).

### Cities

`public/data/cities.json` and `src/core/place/generated/zonePlaces.ts` are derived from
[GeoNames](https://www.geonames.org/) (`cities15000`: places of 15,000 people or more, and
capitals), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as
packaged in [geonamescache](https://github.com/yaph/geonamescache) 3.0.2 (MIT).

Changes from the original: names, countries, US states, coordinates rounded to 0.001°,
populations and time zones only; other names kept for cities of 300,000 or more, written
in the Latin alphabet; one entry left out, a house listed as a populated place
(`pipeline/src/orrery_pipeline/data/cities.py`).

### Ephemerides and theories

| What                                                                                                                                                                                                            | By                                                                                                                                                                                                                                                                                                           | Licence                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| [astronomy-engine](https://github.com/cosinekitty/astronomy) (planets, Moon; tier B)                                                                                                                            | Don Cross                                                                                                                                                                                                                                                                                                    | MIT                                                    |
| TASS 1.7 (Saturn I–VIII)                                                                                                                                                                                        | A. Vienne & L. Duriez (1995, A&A 297, 588); C compilation by J. Gajdosik                                                                                                                                                                                                                                     | MIT (compilation, notice below)                        |
| GUST86 (Uranus I–V)                                                                                                                                                                                             | J. Laskar & R. A. Jacobson (1987, A&A 188, 212); C compilation by J. Gajdosik                                                                                                                                                                                                                                | MIT (compilation, notice below)                        |
| Martian satellites (Phobos, Deimos)                                                                                                                                                                             | V. Lainey, V. Dehant & M. Pätzold (2007, A&A 465, 1075); C compilation by J. Gajdosik                                                                                                                                                                                                                        | MIT (compilation, notice below)                        |
| IAU 2006/2000B precession–nutation series                                                                                                                                                                       | IAU SOFA, via [ERFA](https://github.com/liberfa/erfa) (NumFOCUS)                                                                                                                                                                                                                                             | BSD-3-Clause (notice below)                            |
| Leap seconds, UT1−UTC (ΔT tables)                                                                                                                                                                               | [IERS](https://www.iers.org/) Earth Orientation Centre                                                                                                                                                                                                                                                       | Free to use with attribution                           |
| Two-body elements and magnitude laws of comets and small bodies                                                                                                                                                 | [Minor Planet Center](https://minorplanetcenter.net/) (via Stellarium's `ssystem_minor.ini`, numbers only) and [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/)                                                                                                                                            | MPC: free use with acknowledgement; JPL: public domain |
| Rotation models                                                                                                                                                                                                 | IAU WGCCRE (Archinal et al. 2018, Celest. Mech. Dyn. Astron. 130:22)                                                                                                                                                                                                                                         | Published reference                                    |
| JPL DE440's Chebyshev records, 1890–2101 (`public/data/de440/`: planets, Moon; tier P)                                                                                                                          | JPL (R. S. Park, W. M. Folkner, J. G. Williams & D. H. Boggs 2021, AJ 161:105), from `de440s.bsp`                                                                                                                                                                                                            | Public domain                                          |
| JPL's satellite ephemerides, fitted with Chebyshev series, 1890–2101 (`public/data/moons/`: the moons of Jupiter, Saturn, Uranus and Neptune, and Charon; `public/data/mars-moons/`: Phobos and Deimos; tier P) | JPL Solar System Dynamics: jup365, sat441 and ura111 (R. A. Jacobson), from mirrors on GitHub pinned by commit; mar099, nep098 and plu060, from NAIF's generic kernels, pinned by size and NAIF's MD5. Fetched in part (`pipeline/src/orrery_pipeline/de/moons.py`). Pluto's and Charon's masses from plu060 | Public domain                                          |
| JPL Horizons' small-body positions, fitted with Chebyshev series, 1890–2101 (`public/data/smallbodies/`: the catalogue's asteroids, dwarf planets beyond Neptune and comets; tier P)                            | JPL Solar System Dynamics: each body's orbit solution (named in the chunks' manifest) integrated by Horizons with DE441 and SB441-N16; Bennu's is the OSIRIS-REx mission's trajectory, as Horizons serves it                                                                                                 | Public domain                                          |
| 3I/ATLAS's elements                                                                                                                                                                                             | JPL Small-Body Database, solution 55 (D. Farnocchia)                                                                                                                                                                                                                                                         | Public domain                                          |
| 3I/ATLAS's magnitude law (absolute magnitude and slope)                                                                                                                                                         | Minor Planet Center, CometEls.txt (read 2026-12-25)                                                                                                                                                                                                                                                          | MPC data: free use with acknowledgement                |
| GMs from DE440                                                                                                                                                                                                  | JPL (Park et al. 2021, AJ 161:105)                                                                                                                                                                                                                                                                           | Public domain                                          |
| Kepler's equation's starting value, in the belts' shader                                                                                                                                                        | S. Mikkola (1987, Celest. Mech. 40, 329)                                                                                                                                                                                                                                                                     | Published method                                       |
| Polynomial sine and cosine, in the belts' shader                                                                                                                                                                | Coefficients of `sinf` and `cosf` from S. L. Moshier's Cephes Math Library; range reduction after W. J. Cody & W. Waite (1980)                                                                                                                                                                               | Cephes: "may be used freely"                           |
| Comets' dust tails: grains released over time, each on its own orbit under radiation pressure                                                                                                                   | M. L. Finson & R. F. Probstein (1968, ApJ 154, 327)                                                                                                                                                                                                                                                          | Published method                                       |

The three moon theories were compiled into C by Johannes Gajdosik; Orrery's TypeScript
ports keep his notice:

> Copyright (c) 2005–2006 Johannes Gajdosik
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this
> software and associated documentation files (the "Software"), to deal in the Software
> without restriction, including without limitation the rights to use, copy, modify, merge,
> publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
> to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
> INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
> PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
> FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
> DEALINGS IN THE SOFTWARE.

As he notes, his copyright covers the compilation, not the theories, which belong to
their authors.

ERFA notice (for the IAU 2000B nutation series in `src/core/frames/generated/nutation2000b.ts`, and the TAI−UTC drift table):

> Copyright (C) 2013-2021, NumFOCUS Foundation. All rights reserved. This library is
> derived, with permission, from the International Astronomical Union's "Standards of
> Fundamental Astronomy" library, available from http://www.iausofa.org. Redistribution and
> use in source and binary forms, with or without modification, are permitted provided
> that the conditions of the BSD 3-Clause licence are met (see
> [ERFA's LICENSE](https://github.com/liberfa/erfa/blob/master/LICENSE)). SOFA is not
> responsible for any errors in this version.

### Light and atmosphere models

Published results the shaders and their twins (`src/core/optics/`) are built from; the
catalogue cites the numbers' sources per value (`src/catalog/data/sources.json`).

| What                                                                                                                                                                | From                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Density of Earth's air with height, for the sunlight bent into its shadow                                                                                           | NOAA, NASA & USAF (1976), U.S. Standard Atmosphere, 1976 (NOAA-S/T 76-1562)                                                                              |
| Refractivity of standard air                                                                                                                                        | B. Edlén (1966), The refractive index of air, Metrologia 2:71                                                                                            |
| The stratosphere's background aerosol (provisional: recalled, not checked against the paper)                                                                        | L. W. Thomason et al. (2008), SAGE II measurements of stratospheric aerosol properties at non-volcanic levels, Atmos. Chem. Phys. 8:983                  |
| Rayleigh optical depth of Earth's atmosphere                                                                                                                        | J. E. Hansen & L. D. Travis (1974), Space Sci. Rev. 16:527                                                                                               |
| Scale heights, the ozone layer's profile, aerosol single-scattering albedo and asymmetry, ground albedo                                                             | E. Bruneton (2017), [Precomputed Atmospheric Scattering](https://ebruneton.github.io/precomputed_atmospheric_scattering/) (constants only; no code used) |
| Ozone absorption cross sections                                                                                                                                     | A. Serdyuchenko, V. Gorshelev, M. Weber, W. Chehade & J. P. Burrows (2014), Atmos. Meas. Tech. 7:625                                                     |
| Ozone's part in the twilight sky's blue                                                                                                                             | E. O. Hulburt (1953), J. Opt. Soc. Am. 43:113                                                                                                            |
| Multiple scattering as an isotropic source from a table                                                                                                             | S. Hillaire (2020), A scalable and production ready sky and atmosphere rendering technique, Comput. Graph. Forum 39(4):13                                |
| Successive orders of scattering (the sky's reference solution)                                                                                                      | J. Lenoble, ed. (1985), Radiative Transfer in Scattering and Absorbing Atmospheres: Standard Computational Procedures (A. Deepak)                        |
| Aerosol optical depth (clean continental)                                                                                                                           | M. Hess, P. Koepke & I. Schult (1998), OPAC, Bull. Am. Meteorol. Soc. 79:831                                                                             |
| Aerosol phase function                                                                                                                                              | W. M. Cornette & J. G. Shanks (1992), Appl. Opt. 31:3152                                                                                                 |
| Energy-conserving in-step scattering                                                                                                                                | S. Hillaire (2015), Physically based and unified volumetric rendering in Frostbite (SIGGRAPH course)                                                     |
| Sea-surface slope statistics                                                                                                                                        | C. Cox & W. Munk (1954), J. Opt. Soc. Am. 44:838                                                                                                         |
| Microfacet reflection (Beckmann distribution, shadowing, Fresnel)                                                                                                   | R. L. Cook & K. E. Torrance (1982), ACM Trans. Graph. 1:7; C. Schlick (1994), Comput. Graph. Forum 13:233                                                |
| Seam-free mip selection on equirectangular maps                                                                                                                     | M. Tarini (2012), Cylindrical and toroidal parameterizations without vertex seams, J. Graph. Tools 16:144                                                |
| The Moon's brightness with its phase (Allen's law, eqs. 8–9) and the moonlit sky's model the twin is checked against                                                | K. Krisciunas & B. E. Schaefer (1991), A model of the brightness of moonlight, Publ. Astron. Soc. Pac. 103:1033                                          |
| The Moon's colour index (B − V = 0.92)                                                                                                                              | A. N. Cox, ed. (2000), Allen's Astrophysical Quantities, 4th ed. (Springer)                                                                              |
| The Sun's colour index (B − V = 0.653)                                                                                                                              | I. Ramírez et al. (2012), The UBV(RI)C colors of the Sun, Astrophys. J. 752:5                                                                            |
| Airglow: the layers' heights and their lines' and continuum's zenith intensities (provisional)                                                                      | Ch. Leinert et al. (1998), The 1997 reference of diffuse night sky brightness, Astron. Astrophys. Suppl. 127:1                                           |
| Zodiacal light: brightness by helioecliptic longitude and ecliptic latitude (Table 17), its reddening (eq. 22); the integrated starlight from Pioneer 10 (Table 35) | Ch. Leinert et al. (1998), The 1997 reference of diffuse night sky brightness, Astron. Astrophys. Suppl. 127:1                                           |
| Tycho-2 to Johnson magnitudes                                                                                                                                       | ESA (1997), The Hipparcos and Tycho Catalogues, ESA SP-1200, Vol. 1, §1.3                                                                                |
| A star's colour temperature from B − V                                                                                                                              | F. J. Ballesteros (2012), New insights into black bodies, EPL 97:34008                                                                                   |
| The Lahiri ayanamsa's definition (23.245524743° on JD 2435553.5) and the Placidus method, followed (no code used)                                                   | Swiss Ephemeris documentation, Astrodienst AG (D. Koch & A. Treindl)                                                                                     |
| General precession in longitude (the ayanamsa's rate)                                                                                                               | N. Capitaine, P. T. Wallace & J. Chapront (2003), Astron. Astrophys. 412:567                                                                             |
| The Moon's mean node; the ascendant and midheaven                                                                                                                   | J. Meeus (1998), Astronomical Algorithms, 2nd ed. (Willmann-Bell), eq. 47.7 and ch. 13                                                                   |
| Earth's brightness with its phase (earthshine)                                                                                                                      | A. Mallama & J. L. Hilton (2018), Computing apparent planetary magnitudes for The Astronomical Almanac, Astron. Comput. 25:10                            |
| Nanolamberts to magnitudes per square arcsecond (the moonlit-sky check)                                                                                             | R. H. Garstang (1986), Model for artificial night-sky illumination, Publ. Astron. Soc. Pac. 98:364                                                       |
| CIE 1931 colour-matching functions (analytic fit), for the airglow's colour                                                                                         | C. Wyman, P.-P. Sloan & P. Shirley (2013), Simple analytic approximations to the CIE XYZ color matching functions, J. Comput. Graph. Tech. 2(2):1        |
| XYZ to linear sRGB                                                                                                                                                  | IEC 61966-2-1:1999                                                                                                                                       |

### Earth's magnetic field

The phone's compass is turned to true north with the World Magnetic Model 2025
(A. Chulliat et al., NOAA National Centers for Environmental Information and the British
Geological Survey, 2025; public domain): its coefficients (`WMM2025.COF`) and official
test values, from copies pinned in the pipeline's manifest (Basilisk, CoordinateSharp,
pygeomag), which agree on every number.

### Astrological readings

The reading's texts (`src/core/astrology/text/en/`) were written for Orrery from the
tradition's common meanings of signs, houses and aspects; none is copied from an
astrologer's book or software, and they are under the project's licence. The reading's
closing note cites S. Carlson (1985), A double-blind test of astrology, Nature 318:419–425.

### Software

| Package                                                  | Licence |
| -------------------------------------------------------- | ------- |
| [three.js](https://threejs.org/) (three.js authors)      | MIT     |
| [React](https://react.dev/) (Meta Platforms)             | MIT     |
| [zustand](https://github.com/pmndrs/zustand)             | MIT     |
| [zod](https://zod.dev/)                                  | MIT     |
| [idb](https://github.com/jakearchibald/idb)              | ISC     |
| [tz-lookup](https://github.com/photostructure/tz-lookup) | CC0-1.0 |

### Fonts

[IBM Plex Sans and Mono](https://github.com/IBM/plex) (IBM Corp.), via Fontsource, under the
[SIL Open Font License 1.1](https://openfontlicense.org/).

## Used for validation only (not shipped)

- **JPL DE440** (`de440s.bsp`, Park et al. 2021): besides the records shipped above,
  reference vectors in `tests/fixtures/`, evaluated with
  [jplephem](https://github.com/brandon-rhodes/python-jplephem) (MIT). Public domain.
- **JPL Horizons, USNO and NASA eclipse catalogue outputs**: reference fixtures for the
  accuracy tests. Public domain.
- **ERFA** (BSD-3-Clause): the C library, run by the pipeline to produce reference values
  for the time and frame tests, and the astrology charts' obliquity.
- **Skyfield** (MIT): reduces DE440 to apparent places for the events and astrology
  fixtures.
- **Gajdosik's C sources** (MIT): compiled and run to produce reference outputs the ports are checked against (bit-close).
- **DESI's specsim** (BSD-3-Clause, `specsim.atmosphere.krisciunas_schaefer`): its worked
  example of Krisciunas & Schaefer's moonlit sky, which the accuracy test's own
  implementation reproduces (19.855 mag/arcsec²). No code is used.

Raw inputs live in `.cache/raw/` (never committed); `scripts/fetch-assets` and
`pipeline/src/orrery_pipeline/manifest.py` record where each came from, pinned by commit.
