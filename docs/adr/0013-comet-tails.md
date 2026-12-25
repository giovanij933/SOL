# ADR-0013: Comets' comae and tails: dust moved by radiation pressure, light from the magnitude law

- Status: Accepted · Date: 2026-12-06

## Context

The catalogue has seven comets and interstellar objects: Halley, Hale–Bopp, Hyakutake,
NEOWISE, ʻOumuamua, Borisov and 3I/ATLAS. Until now each was a point (Halley, up close, a
nucleus 8 km long). A comet near the Sun is mostly what it gives off:

- a coma about 10⁵ km across;
- a curved dust tail and a straight ion tail, each 10⁷ to 10⁸ km long.

What the app needs:

- **Geometry from physics.** The tails' directions and the dust tail's curve follow from the
  comet's orbit and the Sun. A tail drawn as a cone pointing away from the Sun gets the dust
  tail wrong, since it lags in the orbital plane and curves.
- **Brightness tied to measurement.** The catalogue's comets carry a total-magnitude law,
  m = M1 + 5 log Δ + K1 log r. The renderer's light is physical (ADR-0010), so a tail's
  surface brightness must come from somewhere stated.
- **Cheap.** Up to a few comets active at once, on a phone.
- **Invariant 1.** Positions in float64 on the CPU, camera-relative on the GPU.

## Options

1. **Billboard cones**: a textured cone pointing away from the Sun.
   - Cheap.
   - Wrong for the dust tail, and its brightness is arbitrary.
2. **The Finson–Probstein model**, in float64 on the CPU, drawn as blobs of light.
   - Grains leave the nucleus and move under the Sun's gravity, reduced by radiation
     pressure to μ(1 − β).
   - Each (release time, β) pair is one two-body arc: exact, with no integration.
3. **Particles integrated on the GPU.**
   - Detailed, but float32 and hard to test.
   - It would be a second exception to invariant 1.

## Decision

Option 2 (`src/sim/comets.ts`), drawn as physical Gaussian splats (`src/render/splats.ts`,
`src/render/comets.ts`).

- **Dust.**
  - Release dates sit on a fixed grid, every 2.5 days, for up to 150 days back.
  - Each release has 24 packets, with β log-spaced from 0.002 to 0.9. β is about
    0.57/(ρ s) for grains of density ρ (g/cm³) and radius s (µm): at 1 g/cm³, radii from
    0.3 mm down to 0.6 µm.
  - A packet's position comes from two arcs:
    - the comet's two-body orbit moved back to its release, with μ☉;
    - then the grain's orbit moved forward to now, with μ☉(1 − β).
  - The grid is fixed in time, so a packet keeps its identity as time runs. It fades in as it
    leaves the head and fades out at the oldest ages, so nothing pops.
  - A packet's width is its ejection speed, 0.6 km/s·√β·r^−½ (r in au), times its age, and
    at least 0.6 of the spacing to its neighbours on the grid, so the tail reads as a sheet.
- **Ion tail.**
  - It runs along the solar wind as the comet meets it: 400 km/s radially, less the comet's
    velocity. That bends it a few degrees from anti-solar, against the comet's motion.
  - Its light falls along it as exp(−s / 2 × 10⁷ km), out to four e-folding lengths.
  - Its width σ is 0.04 of the distance from the nucleus: it opens at about 2.3°.
- **Head.**
  - A 1/ρ coma out to R_c, drawn as five Gaussians whose widths step by 3 and whose fluxes
    are proportional to their widths.
  - R_c = 10⁵ km × 10^(−0.2(H − 5)), clamped to [2 × 10⁴, 3 × 10⁶] km. The edge of a 1/ρ
    coma at a fixed surface brightness lies at a radius proportional to the square root of
    its light.
- **Brightness.** Each assumption is stated in the module.
  - The head's light is H(r) = M1 + K1 log r at Δ = 1 au. It is taken to be all dust, so
    the head's dust cross-section is that light times r².
  - Dust is made at a steady rate, for the head's light at the time it is made. It stays in
    the head for τ: the time each β needs to leave R_c, moving out at its ejection speed and
    pushed by radiation pressure, averaged over the grains. τ is about 4 days at 1 au. So the
    rate is the head's cross-section divided by τ, and the head in the model holds the head's
    light. A unit test checks this to within the grid's coarseness (1.26 for a 2.5-day step
    against τ = 4.1 days).
  - Grain sizes follow dN/ds ∝ s^−3.5, so the cross-section per interval of ln β grows as
    β^0.5.
  - Grains scatter with no phase dependence, as the magnitude law assumes.
  - The ion tail carries 0.1 of the head's light. CO⁺ emits in the blue, where luminance is
    low: to the eye a great comet's dust tail outshines its ion tail.
  - Tails are drawn only for heads brighter than magnitude 13 at Δ = 1 au. A fainter head's
    tails would lie far below the sky's brightness.
- **Splats.**
  - Each packet is a 3D Gaussian of emission, seen as a 2D Gaussian of width σ/d.
  - Its luminance peaks at J/(2σ²) whatever the distance, as surface brightness does, and
    it integrates to its flux. Below 0.7 px it is drawn wider and dimmer, flux kept.
  - The profile is windowed to meet zero at 3.5σ without a step, and renormalised.
  - Colour: dust is sunlight, slightly reddened; ions are CO⁺'s blue.
- **Not metered.** Comet light is exposed like all physical light but left out of the meter,
  as starlight is.
  - Metered, a comet is one object: a few bright pixels of inner coma joined to a wide, faint
    halo and tails. The meter would expose for the core, and the stars and the tails would
    vanish.
  - The eye keeps its dark adaptation instead.
  - Close to a nucleus, the meter keys on the nucleus, about a thousand times brighter than
    the coma around it.
- **Cost.** About 1,500 two-body arcs per active comet, some 2.5 ms.
  - A tail is recomputed once time has moved 86 s since the last, and once more as soon as
    time stops, so a paused frame is exact.

## Consequences

- **Evidence.**
  - Unit tests (`src/sim/comets.test.ts`):
    - every packet agrees with a fixed-step RK4 integration of the same two arcs (worst
      7 mm);
    - grains with β = 0 return to the nucleus;
    - fresh dust moves straight away from the Sun by βg·t²/2;
    - the dust stays in the orbital plane, outside the orbit, with old dust lagging;
    - the tail changes continuously as the release grid moves on;
    - the ion tail's bend is atan(v⊥ / 400 km/s);
    - the head's light normalisation holds.
  - End to end (`tests/e2e/comets.spec.ts`, WebGL 2 and WebGPU):
    - Hale–Bopp at perihelion, from 1.2 × 10⁸ km, with frames with and without the comet's
      light;
    - outside the head, the frame carries 0.46 % less light than the model;
    - the centroid is 0.35 px from the model's;
    - cells holding at least 5 % of the brightest one's light agree to a median of 0.20 % and
      at worst 0.51 %.
- **What it looks like.**
  - At the dark-sky exposure, Hale–Bopp shows both tails and a bright head, as it did to the
    naked eye.
  - NEOWISE and Halley (1986) show a short faint fan. Their tails were modest to the eye too;
    the images people remember are long exposures.
  - **Framing** (`sim/camera.ts`). An active comet, one with tails, opens side-on to the
    Sun–comet line, from 30 times its head's radius: Hale–Bopp in 1997 from 9 × 10⁷ km, its
    head and both tails in view; Halley in 1986 from 3 × 10⁶ km, its head and dust fan.
    Framed like a planet, from 2 × 10⁶ km, the camera sat inside Hale–Bopp's head and the
    view was white. An inactive comet is framed like any small body, and in readable scale
    an active comet's nucleus is kept small inside its head (ADR-0008).
- **Limitations.**
  - **The brightness is an estimate.** It is tied to the measured magnitude law, but rests on
    the assumptions above. It is uncertain by a factor of a few.
  - **No phase function.** Dust scatters forward strongly. Seen with the Sun behind them,
    tails brighten many times (C/2006 P1, McNaught), which is not modelled.
  - **No outbursts, jets, striae, neck-lines or ion-tail disconnections.** Activity is
    steady.
  - **No grains with β > 1.** Grains that radiation pressure pushes harder than gravity pulls
    are left out.
  - **The law is extrapolated.** Far from the Sun it is applied as fitted, so a faint
    residual coma remains. It is invisible except very close.
  - **Which comets have heads.** Those whose catalogue entry has a total-magnitude law:
    Halley, Hale–Bopp, Hyakutake, NEOWISE, Borisov and 3I/ATLAS. Borisov's head never
    reaches magnitude 13 at Δ = 1 au, so it has no tails. ʻOumuamua showed no coma and has
    an asteroid's magnitude law.
  - **3I/ATLAS's law** (added 2026-12-25, provisional) is the Minor Planet Center's, H = 8.0
    with its usual assumed slope n = 4. The 87 total magnitudes reported to the MPC ran 0.8
    mag fainter than it before perihelion and 1.6 to 2.8 mag brighter after it. JPL's SBDB
    has a fainter automatic fit (M1 = 11.8, K1 = 7.5), 1.6 to 5.3 mag fainter than those
    reports; the same fitter reads 5 to 6 mag too faint at perihelion for Hale–Bopp and
    NEOWISE, whose peaks were well observed.
  - **No exposure control.** At the eye's exposure, faint tails stay faint. A user-set
    exposure compensation, a long exposure, would show them, and is on the roadmap.
