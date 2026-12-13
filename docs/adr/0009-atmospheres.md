# ADR-0009: Atmospheres: per-pixel single scattering, tested against a twin

- Status: Accepted · Date: 2026-12-06 · Amended 2026-12-12 (ozone and multiple scattering)
  and 2026-12-13 (the night sky's own light: moonlight and airglow), below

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

## Amendment (2026-12-12): ozone, and multiple scattering from a table

### Context

From the ground (the sky view, M3d) single scattering is not enough: against a solution of
every order of scattering the sky is up to 53 % too dark (31 % on average) with the Sun
20–90° up, and twilight is olive-grey where a real one is blue, because the zenith's blue
after sunset is ozone's absorption of orange light (Chappuis bands; Hulburt 1953), which
the air did not have.

Precomputed tables were turned down above because they would be per atmosphere and per
display scale, built on the GPU at start-up, and only as exact as their resolution near
the horizon. Hillaire's (2020) multiple-scattering table escapes all three: it holds
ratios (radiance per unit solar irradiance) on axes relative to the top, so one table
serves every display scale; it varies smoothly, so a small one is enough; and it only
adds the light of the second and later orders to the exact single scattering, so the
horizon keeps its per-pixel geometry. It can be built offline, like the star catalogue.

### Decision

- **Ozone** is catalogue data: an absorbing layer whose density is a tent from 10 to 40 km
  (Bruneton 2017's profile), with a vertical optical depth per channel (300 DU, cross
  sections from Serdyuchenko et al. 2014). Along a view ray each step's ozone column is
  exact (the tent's antiderivative); along sunlight's path it is the vertical depth times an
  ozone air mass read from the table (a tent on a sphere has no closed form like
  Chapman's).
- **Multiple scattering**: Ψ_ms(h, μ_s) = L₂ / (1 − f_ms) (Hillaire 2020), the mean light of
  the second and later orders at height h with the Sun at cosine zenith μ_s; each step of a
  view ray adds σ_s·Ψ_ms, dimmed with the sunlight under another body's shadow. L₂ uses
  the true phase functions at the first scattering (Hillaire's uses an isotropic one) and
  the ground's Lambertian reflection (the catalogue's albedo).
- **The table**, `public/data/sky-<id>.bin`, written by the pipeline step `sky`
  (`orrery_pipeline/data/sky.py`, which documents the method; file format in
  `core/optics/skyTable.ts`): 256 × 64 RGBA float32 samples (262 kB for Earth); u = (1 +
  sign μ·√|μ|)/2, v = √(h/top); RGB = Ψ_ms, A = ozone air mass. It records the catalogue
  values it was built from: the app ignores a table that no longer matches them, and a
  test fails. The shaders read it with four texel fetches and blend them as the twin does,
  not with the GPU's filtering.
- **Validation**: the pipeline's own solver of successive orders of scattering in a
  plane-parallel atmosphere (`fixtures/sky_reference.py`: exact transfer between levels,
  true phase functions, energy conserved to 10⁻⁵), for 33 directions of the sky with the
  Sun 0–70° from the zenith (`tests/accuracy/sky.test.ts`). Single scattering agrees within
  0.83 %; the sky as drawn within 14.8 % (4.5 % on average). The remainder is the method's,
  measured by replaying its two approximations in the reference: scattering the diffuse
  light isotropically towards the eye makes the sky up to 20 % too bright opposite a low
  Sun (red, the aerosols' forward peak) and 6 % too dark near the horizon (blue), while the
  series' estimate of the mean diffuse light is 3–20 % low; the two partly cancel.

### Consequences

- Twilight has its blue and the day sky most of its brightness; the end-to-end test holds
  the shaders to the twin with the table (within 2 of 255 levels, WebGL 2 and WebGPU).
- Changing an atmosphere in the catalogue now needs `orrery-pipeline data --only sky`
  (about 5 minutes for Earth).
- Cost: one table read (four texel fetches) per step, 80 fetches per pixel more.
- Still missing: refraction of the light's path, polarisation, a spectrum (three
  wavelengths), the sky's light on the ground and the clouds, and ozone in the colour of
  Earth's umbra on the Moon.
- A table of the diffuse light's angular moments (l ≤ 2, which is exact for molecules)
  from an exact solution in a spherical atmosphere would remove most of the remaining
  error (ROADMAP).

## Amendment (2026-12-13): the night sky's own light, moonlight and airglow

### Context

At night the air scattered nothing: it held only sunlight, so a full-Moon night was exposed
like a moonless one and showed as many stars, and a moonless sky had none of the faint glow
of the upper atmosphere, which is about half of a dark site's sky in V. From orbit the night
side's limb lacked its thin green band.

### Decision

- **Moonlight** is a second light in the same integration: the scattering of sunlight
  arriving from the Moon's direction, single and multiple (the same table: it holds
  ratios to the light's irradiance), times the Moon's irradiance relative to the Sun's per
  channel (`SecondLight` in core/optics/atmosphere.ts). The sky's response is linear in
  its light, so this is exact for a light of the Moon's colour.
  - Brightness: the Moon's phase law, V = −12.73 + 0.026·|α| + 4·10⁻⁹·α⁴ at its mean distance
    (Allen, via Krisciunas & Schaefer 1991), now the catalogue's `phase-polynomial`
    magnitude model, which the info panel uses too (it showed a Lambert sphere, 1.4
    magnitudes too bright at quarter). Colour: sunlight reddened by the Moon's B − V (0.92
    against the Sun's 0.653). In a lunar eclipse it is dimmed by the share of sunlight
    reaching the Moon's centre (sim/shadows.ts).
  - Direction: taken from each point, as the twin does (`position`): the Moon is near, and
    its direction changes by up to 1° across Earth.
  - It lights the ground, the clouds and the sea (its own glint) through the air, past the
    clouds' shadows.
  - Where it could not show at the frame's exposure (by day) the CPU switches it off
    (render/moonlight.ts) and the shaders skip it: their cost is then unchanged. At night
    it stays on whatever the phase: the phase law leaves even a new Moon 10⁻⁹ of the Sun's
    light, which a moonless night's exposure could show where the Moon is up. Only a
    totally eclipsed Moon goes out (the shadows leave it dark).
  - Checked against Krisciunas & Schaefer's (1991) empirical model of the moonlit sky
    (tests/accuracy/moonlight.test.ts): within 0.39 mag over 60 directions, 0.25 on
    average, the twin fainter. Most of it is explained: K&S count all extinction as
    scattering (0.21 mag), and their fit holds Mauna Kea's clean air.
- **Airglow** is catalogue data (`render.atmosphere.airglow`): shells of uniform emission
  between two heights above the scattering air, with their lines and continua in rayleighs
  at the zenith (Leinert et al. 1998; provisional: see below). The light's colour comes
  from its spectrum through the CIE 1931 functions (Wyman et al.'s 2013 fit) into the
  renderer's sunlight-balanced RGB, clipped to the gamut with its luminance kept
  (core/optics/colour.ts). Along a ray: the emission per km times the path in each shell.
  The shells lie above the air, so their near parts are added as they are, their far parts
  dimmed by the air's transmittance and the clouds and hidden behind the ground; the van
  Rhijn brightening towards the horizon and the band over the limb follow from the
  geometry. Rays that pass above the air but through a shell are drawn too.
  - Checked against a dark site's sky budget (tests/accuracy/airglow.test.ts): 22.57 V
    mag/arcsec² at the zenith from sea level against about 22.5. That reference, like the
    catalogue's values, could not be checked against the papers where this was written
    (no access to them): both are marked provisional, and the test's tolerance (0.6 mag)
    is the glow's own night-to-night range, which catches slips of units, not tenths.
- **Validation**: the end-to-end test holds the shaders to the twin, the moonlit sky from
  20 km up (WebGL 2) and the airglow over the night limb from 400 km (WebGL 2 and WebGPU),
  each within 2 of 255 levels (tests/e2e/night.spec.ts). Measured: 0.62 levels over
  101,704 pixels of moonlit sky; 0.90 (WebGL 2) and 1.00 (WebGPU) over 76,614 pixels of
  the limb, 25,823 of them bright. Pixels within 2 px of a shell's silhouette are left
  out: there the glow rises from nothing as the square root of the depth below the edge,
  so the 0.02 px by which the shader's rays and the twin's differ moves such a pixel by
  tens of levels (58 at worst, with the edges measured 0 to 0.02 px apart).

### Consequences

- A full-Moon night is exposed about ten times shorter than a moonless one, so the fainter
  stars drop out, as they do for the eye and the camera.
- Cost, at night: a second table read and transmittance per step of the sky's
  integration, and one more at the ground, the clouds and the water; the airglow: four
  ray–ellipsoid tests per pixel of the air's proxy box, which grows to hold the shells
  (300 km).
- Not modelled: zodiacal light and the integrated light of stars and galaxies (the rest of
  a dark sky's light); the airglow's near-infrared bands, its waves, and its changes with
  the solar cycle, the season and the night; its light scattered by the air below it; the
  Moon's opposition surge and the eclipsed Moon's copper glow; earthshine on the Moon.
