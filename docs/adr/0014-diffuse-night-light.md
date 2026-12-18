# ADR-0014: The night sky's diffuse light: Leinert's tables, a map calibrated to Pioneer, earthshine from the phase law

- Status: Accepted · Date: 2026-12-18

## Context

ADR-0009 left out the rest of a dark sky's light: the zodiacal light and the integrated
light of the stars too faint to draw one by one (the Milky Way), together about as bright
as the airglow, and earthshine on the Moon. The stars are drawn one by one to V = 8 (HYG
v4.1). The reference for all of it is Leinert et al. (1998), which the airglow already
cites. The build sandbox reaches GitHub and package registries, not the archives that hold
Gaia, the papers or the original Pioneer data.

## Options

**The Milky Way's map.**

1. A published all-sky photograph (Mellinger, ESO, Gaia's flux map): it holds the
   stars the app draws, so they would be counted twice, and its calibration is in camera
   units. Gaia's maps cannot be reached from the sandbox.
2. Built from a star catalogue alone: AT-HYG (Tycho-2, Hipparcos and Gliese with Gaia DR3)
   reaches V ≈ 11, which holds only about a third of the light: the rest is stars too
   faint for it.
3. **The catalogue for where the light lies, Pioneer 10 for how much** (Leinert's Table
   35, measured from beyond the zodiacal light, its 12,457 brightest stars taken out): the
   faint stars' density traces the light no catalogue here holds, scaled so that each of
   Pioneer's cells holds what Pioneer measured, less the stars the app draws that Pioneer
   kept.

**Zodiacal light.** Leinert's Table 17 (annual mean, by helioecliptic longitude and
latitude, at 1 au) or a 3-D dust model (Kelsall et al. 1998). The table is the measurement
and is what the tests can compare; a dust model would be needed only away from 1 au.

**Earthshine.** Earth's albedo and a Lambert sphere, or Earth's phase law (Mallama &
Hilton 2018, fitted to earthshine measurements).

## Decision

- **Zodiacal light from Table 17**, interpolated log-bilinearly, reddened by eq. 22, drawn
  only near Earth's orbit and the ecliptic plane, where the table holds; the blank cells
  near the Sun are extrapolated along each row (provisional).
- **The Milky Way from option 3**, a 1024 × 512 galactic map with a coarser colour map,
  built by the pipeline. The Magellanic Clouds, which a 10° cell cannot shape, come from
  HyperLeda's photometry (via OpenNGC) as exponential disks with their D25 isophote's shape.
  Their home cells are not held to Pioneer.
- **Earthshine from the phase law**: the planet's apparent magnitude seen from the moon,
  against the Sun's, is the planetshine's share of sunlight; the same for every moon and
  its planet.
- **Drawn as physical light kept out of the meter**, like the comets' (ADR-0013): a box at
  the stars' distance in space; through the air's two passes in the sky view.

## Consequences

- Each of Pioneer's 870 cells is matched within 0.11 %, and a regression of the map's
  excess on what the drawn stars would add shows no double counting (slope 0.002; 0.96 on
  a control with the bright stars added on purpose).
- The Large Magellanic Cloud's cell lands at 0.74 of Pioneer's value: Pioneer's cell
  holds about twice the light HyperLeda gives the Cloud. The Small Cloud's lands within 0.3 %,
  from the photometry alone. Two transcriptions of Table 35 agree on the LMC's cell; the
  difference is not explained here.
- The zodiacal light is not modelled away from Earth's orbit, nor its seasonal change, the
  gegenschein's fine shape beyond the table's 5° steps, or the F-corona.
- Earthlight is drawn in sunlight's colour (its blue is not modelled). With one exposure
  for the frame, a bright crescent sets it and the earthshine beside it can fall below one
  8-bit level, which the eye, adapting across the field, would see.
- One more file (139 kB, kept offline), a texture read per pixel of the sky box, and a
  term in the body shader of moons.
