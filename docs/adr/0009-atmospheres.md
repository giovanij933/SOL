# ADR-0009: Atmospheres: per-pixel single scattering, tested against a twin

- Status: Accepted · Date: 2026-12-06

## Context

Earth needs a sky: the blue limb from space, haze towards the horizon, a reddened
terminator, a sky to stand under at 1 m. Venus, Mars and Titan follow. The scene's
constraints differ from a game's:

- Any viewpoint from 1 m above the ground to 100 AU away, with exact ray-traced ellipsoids
  (ADR-0002); the atmosphere must sit on the same exact surface, oblate included.
- Readable scale magnifies a planet, and its air, by a factor S that changes continuously
  (ADR-0008); colours must not change with S.
- Bodies are data (catalogue): a new atmosphere should be a catalogue entry, not code or a
  precomputation step.
- Correctness is tested: every shader has a plain-math twin checked in Node.

## Options

1. **Precomputed scattering tables** (Bruneton 2017; Hillaire 2020's transmittance,
   multiple-scattering and sky-view LUTs). Fast at run time and include multiple
   scattering. But the tables are per atmosphere and per scale: a magnified planet needs
   new tables or a rescaled lookup; they are built on the GPU at start-up, which is code
   paths and memory per planet; and their output is only as exact as their resolution
   near the horizon, the place this app looks most closely (1 m above the ground).
2. **Per-pixel ray march with a nested loop to the Sun** (O'Neil, GPU Gems 2). Simple,
   but N × M exponentials per pixel.
3. **Per-pixel single scattering with a closed-form path to the Sun.** One loop along the
   view ray; the slant column to the Sun from a Chapman-function approximation; exact
   geometry; no tables.

## Decision

Option 3, in `core/optics/atmosphere.ts` (twin) and `render/atmosphereOptics.ts` (TSL,
line for line):

- Two exponential species from the catalogue (molecules, aerosols), each as a vertical
  optical depth per colour channel plus a scale height. Readable scale multiplies lengths
  by S and divides coefficients by S, so every optical depth, and so every colour, is
  unchanged.
- 20 steps per view ray, spaced quadratically about the ray's lowest point, log-mean
  densities per step, in-step attenuation (1 − e^(−Δτ))/Δτ.
- The same integration returns cumulative values at split points (the cloud deck, the
  tangent point of a limb pixel) for the cost of one extra partial step each.
- Drawn as two passes over a ray-traced shell (three.js has no dual-source blending): the
  first multiplies what is behind by the transmittance, the second adds the scattered
  light. Clouds are one deck inside the shell, composited exactly in those two passes.

## Consequences

- Any atmosphere is catalogue data; nothing is precomputed; the twin is checked against
  brute-force integration, and an end-to-end test compares rendered sky pixels with the
  twin (within 1 of 255 levels, on WebGL 2 and WebGPU).
- **No multiple scattering**: twilight and the sky just past the terminator are too dark,
  and the sky near the horizon lacks some brightness. A multiple-scattering term (a small
  LUT, as in Hillaire 2020) can be added to the same integration later without changing
  the geometry.
- **Cost**: one 20-step loop per pixel for the light pass (the transmittance pass skips
  the sunlight term). Fine on desktop GPUs; full-screen sky on a mid-range phone is the
  risk. Mitigations, if measurements on devices call for them (M4): the sky at half
  resolution, or a transmittance LUT in place of the per-step Chapman terms.
- No ozone, no refraction, three wavelengths rather than a spectrum.
