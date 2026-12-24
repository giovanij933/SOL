# ADR-0019: Asteroids and comets at JPL's precision, fitted to Horizons

- Status: Accepted · Date: 2026-12-24

## Context

Upgrade 3 of the final report. The catalogue's fifteen small bodies (Ceres, Pallas, Juno,
Vesta, Bennu, Eris, Haumea, Makemake, and the comets Halley, Hale–Bopp, Hyakutake,
NEOWISE, ʻOumuamua, Borisov and 3I/ATLAS) moved on two-body orbits from osculating elements
(tier K, ADR-0007). Near their elements' epoch they are good to about an arcminute. Far
from it they ignore a century of planetary pulls and, for comets, the outgassing that
JPL's solutions fit. Measured now against JPL Horizons over 1890–2101
(tests/accuracy/smallBodies.test.ts), the worst errors were:

| Bodies                                        | Worst error        |
| --------------------------------------------- | ------------------ |
| Ceres, Pallas, Juno, Vesta                    | 0.2–0.8 AU         |
| Eris, Haumea, Makemake (slow, far)            | 350,000–640,000 km |
| Bennu                                         | 2.3 AU             |
| Halley (its 1910 apparition months off)       | 3.7 AU             |
| Hale–Bopp, Hyakutake, NEOWISE                 | 1.6–2.9 AU         |
| ʻOumuamua, Borisov (10¹⁰–10¹¹ km out in 1890) | 13 AU and 41 AU    |

3I/ATLAS's elements were recalled rather than read, because SBDB could not be reached.

JPL's Horizons API serves each body's own orbit solution, integrated with DE441's planets
and Moon and 16 large asteroids (SB441-N16), with a comet's non-gravitational forces, as
its answers' headers say. Bennu is the exception: Horizons serves the OSIRIS-REx team's
trajectory (343 perturbing asteroids, the Yarkovsky effect), from 1900 on. Horizons will
not write an SPK file for some bodies (Bennu, for one), but it gives positions for any
instant.

## Options

1. **Refresh the elements more often**: still two-body, wrong away from each epoch.
2. **Integrate in the app** (an n-body integrator with the planets): cut in the plan for
   cost, and it would still lack the comets' non-gravitational forces.
3. **Fit Chebyshev series to Horizons' positions**, chunk for chunk with DE440's, as the
   moons are (ADR-0018).

## Decision

Option 3, at 1 km.

- **Sampling** (`pipeline/…/de/smallbodies.py`): Sun-centred ICRF positions (TDB, km),
  daily over 1890–2101. They are hourly where the motion's timescale (√(d³/GM) from the
  Sun, Earth or Jupiter) is under 30 days: a comet near a small perihelion, a close pass.
  They are also hourly wherever a 23-day segment still will not fit; that is how Bennu's
  Earth passes were found. Horizons says where a solution stops ("No ephemeris … prior to
  1900-01-02" for Bennu): decades a body does not fill are left to its two-body orbit.
- **Fit**: each 3680-day chunk is cut into segments, halves down to 115 days and then
  fifths of those (23 days). Each segment holds uniform records fitted by least squares to
  its samples, with at least twice as many samples as coefficients, to 0.5 km. The
  cheapest layout that fits wins. Coefficients are float64: Eris is 10¹⁰ km out, where
  float32 rounds by hundreds of km. A body may have several segments per chunk, so the
  format ("ORSB") gives each block its start.
- **Check**: Horizons' positions at instants the fit never saw (each chunk's edges, seeded
  instants, and more in the hourly windows), 2578 in all. The step fails above 1 km. The
  same positions are the fixture.
- **App** (`ephemeris/providers/jplSmallBodies.ts`, a third `PrecisionLoader`): tier P,
  before the two-body orbits. The present decade's chunk (108 KiB) is kept at install,
  others once used.
- **Orbit lines**: the orbit worker holds no chunks, and a line sampled from the two-body
  elements would miss the body by up to 1.8 AU (Halley in 1910) and spike out to it. Where
  a chunk places a small body, its line is the osculating conic through that place
  (`OrbitJob.conicOnly`), replanned within half a sample spacing as the clock moves.
- **Refresh**: comet solutions change as observations come in (3I/ATLAS's monthly), so
  `scripts/fetch-assets --force --regenerate`, and with it the monthly workflow, asks
  Horizons again.
- 3I/ATLAS's two-body elements are now SBDB's solution 55, read at full precision: they
  stand in offline for decades not yet visited.

## Consequences

- Every small body is within 0.42 km of Horizons (measured), down from up to 41 AU.
- 2.2 MB for 21 chunks, about 105 KiB each; the offline budget keeps 177 KiB of headroom.
- The fit is faithful to Horizons, not to the sky. A comet's solution far from its
  observed arc (Hyakutake's, from 1996 alone, carried to 1890) is Horizons' best
  extrapolation, and its true uncertainty is far larger than 1 km. The panel names the
  source.
- Halley uses one solution (SBDB's, fitted to 1835–1994), so there is no seam between
  apparitions.
- A monthly refresh can change every chunk by a little. The pull request shows it, and the
  tests check it.
