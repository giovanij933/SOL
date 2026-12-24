# ADR-0017: Pointing the phone at the sky, from true north

- Status: Accepted · Date: 2026-12-24

## Context

Upgrade 5 of the final report: in the sky view, hold the phone up and see the part of the
sky it faces. Browsers expose the phone's orientation as the W3C DeviceOrientation event:
Chrome on Android also fires `deviceorientationabsolute`, whose α counts from magnetic
north; iOS Safari counts α from wherever the phone faced when it started and gives a
separate compass heading (`webkitCompassHeading`), after the person allows motion access
from a press. Desktop browsers define the event and never fire it.

A compass finds magnetic north. Where people live, magnetic north lies up to about 20°
from true north (more near the magnetic poles): uncorrected, every star would be off by as
much. The app has no network at run time (invariant 9).

## Options

1. **Ignore the declination**: wrong by up to 20°.
2. **A declination table** (a coarse grid for one year): another generated table, still
   degrees off between cells and wrong in a few years.
3. **The World Magnetic Model 2025** (NOAA NCEI / BGS, public domain): 90 coefficients
   and their yearly rates, a spherical-harmonic sum of degree 12, valid 2025.0–2030.0,
   good to about 0.5° of declination at most places (its stated uncertainty).

## Decision

Option 3.

- The pipeline (`tables/wmm.py`) reads two independent copies of `WMM2025.COF`, pinned
  by commit, which must agree on every number, and writes
  `src/core/geomag/generated/wmm2025.ts` and NOAA's 100 test values as a fixture.
  `core/geomag/wmm.ts` evaluates the model (pure); `tests/accuracy/geomag.test.ts`
  reproduces every test value to 0.001 nT.
- `core/orientation/device.ts` (pure) turns α, β, γ and the screen's rotation into where
  the back camera faces and the screen's up (east, north, up); iOS's α is made absolute
  from its compass heading, the offset smoothed.
- `app/pointing.ts` listens to the sensors, applies the declination at the observer's
  place for today's date (the phone's compass works in real time, whatever the simulated
  date), and hands the orientation to `SkyView.point`, which follows it with the look's
  usual smoothing, as a quaternion (az/alt would spin at the zenith), so the horizon
  tilts with the phone. Sideways drags turn the heading, to line the sky up where the
  compass is off; pointing stops on leaving the sky, on opening a link, or from the button,
  and the view turns level where it faces.
- Without a compass (α relative), the view keeps its heading and a note says to drag it
  into line. Refused permission and a device that reports nothing each have a note.
- The Point button shows only in the sky view and on a touch screen.

## Consequences

- What only a real phone can tell is untested: how far the compass is off indoors or near
  metal, how the readings jitter, whether the smoothing feels right, iOS's permission
  prompt and its compass heading when the phone is held upright. The e2e tests dispatch the
  events themselves (`tests/e2e/pointing.spec.ts`).
- After 2030 the model is extrapolated (`valid: false`); the next release (WMM2030) will
  replace the coefficients through the pipeline.
- Magnetic anomalies (local rocks, steel, cars) are not in any global model: the drag to
  line up is the remedy.
