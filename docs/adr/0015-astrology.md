# ADR-0015: Astrology as coordinates: signs, charts and houses, checked like the rest, without interpretations

- Status: Accepted · Date: 2026-12-18 · Its "no interpretations" superseded by ADR-0016 (2026-12-20)

## Context

Users asked for astrology in the app. Orrery's promise is that what it shows is checked
against JPL, USNO and ERFA. Astrology's claims about people have no support in evidence,
but its coordinates are well defined: a sign is 30° of ecliptic longitude, a chart is a
set of apparent places at a moment and place, and its houses are defined geometrically.
Those can be computed and tested like anything else here. The sky also shows a fact worth
seeing: the signs are about 24° from the constellations they are named after.

## Options

1. **Leave it out.**
2. **Coordinates only**: the signs on the sky, a chart's positions, angles, houses and
   aspects, named for what they are; no interpretations.
3. **Coordinates and interpretations** (what a sign or an aspect "means"): text that
   presents claims without support as if they were the app's.

**Reference.** Swiss Ephemeris is astrology's standard, but it is AGPL. Its definitions can
be followed (the Lahiri ayanamsa, the Placidus method) without its code. The positions are
astronomy and can be checked against DE440 reduced by Skyfield; the angles and houses
against independent solvers.

## Decision

Option 2.

- `core/astrology` (pure): signs, the Lahiri ayanamsa (Swiss Ephemeris's definition,
  carried by the IAU 2006 precession), the ascendant and midheaven, whole-sign, equal and
  Placidus houses (none where Placidus is undefined, beyond the polar circles), aspects with
  stated orbs, the Moon's mean node.
- `sim/chart.ts`: apparent geocentric places from the app's own ephemeris (DE440 where held),
  on the true ecliptic and equinox of date.
- The sky view draws the zodiac's band, the signs' bounds and names (Y), beside the
  constellation figures. The Chart tab (A) lists the positions, the constellation each body
  is actually in, the angles, houses and aspects. A link carries `chart=zodiac,houses`.
- The interface calls them "astrological positions: a convention, not a forecast" and
  carries no interpretations.
- Swiss Ephemeris is neither shipped nor run.

## Consequences

- Positions agree with Skyfield's reduction of DE440 to 0.35″ (36 charts, 1900–2100); the
  angles and Placidus cusps with the independent solvers to 0.0002″ from the same sidereal
  time. A chart's angles are only as good as ΔT: the app's and Skyfield's models part by
  5 s by 2097, two arcminutes of ascendant.
- Not checked against Swiss Ephemeris itself: its ayanamsa is followed by definition
  (23.245524743° on JD 2435553.5), not compared.
- Other house systems (Koch, Regiomontanus, …), other ayanamsas, the true node and minor
  aspects are not offered.
- The astronomy claims in README's accuracy table stay apart from this layer.
