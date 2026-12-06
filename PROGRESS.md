# Progress

Living status file. Update it with every meaningful commit so work can resume cleanly.
Milestones and exit criteria are defined in [PLAN.md](PLAN.md); what comes next, known
issues and cuts are in [ROADMAP.md](ROADMAP.md).

## Status: M2 Visual fidelity in progress (Saturn's rings, Earth, HDR, the Sun's glare done) · next: atmospheres for Venus, Mars and Titan

### M1 exit criteria

| Criterion                                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test` green with documented tolerances        | 147 unit and accuracy tests pass (`pnpm check`, which also runs typecheck, lint and format). Every tolerance has its measured maximum and reason in `tests/accuracy/tolerances.ts`.                                                                                                                                                                                                                                                            |
| The app shows every v1 body at its correct position | Ephemeris accuracy tests per tier; `tests/e2e/placement.spec.ts`: planets drawn within 0.1 px of their float64 projected positions.                                                                                                                                                                                                                                                                                                            |
| No jitter at 1 m and at 100 AU                      | `tests/e2e/precision.spec.ts`, both depth modes: the horizon reading 1 m above Earth varies by 0.0002 px over 4 frames with time running, 0.0000 px above Eris (96 AU), 0.0000 px on WebGPU; at 100 AU < 0.05 % of pixels change. Resolution (re-measured 2026-12-06): about ⅓ px, since 4× MSAA antialiases a level edge in quarter steps; each run tilts the camera by 0.64 px and checks the reading follows (0.63 px Earth, 0.82 px Eris). |
| Repo and CI                                         | `.github/workflows/ci.yml` (checks, pipeline, e2e, Pages deploy). Checked locally; not yet run on GitHub (no remote).                                                                                                                                                                                                                                                                                                                          |

### Test counts (2026-12-06)

- Vitest: 280 tests in 21 files (unit + accuracy + optics twins).
- Pipeline (pytest): 30 tests; ruff and mypy --strict clean.
- Playwright: 32 tests (26 on WebGL 2, 6 on WebGPU), 8.6 minutes on 2 workers; the two
  1 m-above-Earth precision tests take 2.5 minutes each on the software renderer.

## Done

- **Recon** — current stable versions checked (2026-12-05) and recorded in ADR-0001/0004.
  Data sources (61) fetched into `.cache/raw/` (gitignored) via pinned mirrors; manifest in
  `pipeline/src/orrery_pipeline/manifest.py`.
- **PLAN.md + ADRs 0001–0010**, with implementation notes on 0001, 0002 and 0008.
- **Toolchain** — pnpm, Vite 8, TypeScript 6 (strict), ESLint 10 with layer rules, Prettier
  (checked), Vitest 5, Playwright 1.63; Python pipeline with uv, ruff, mypy --strict.
- **core/** — time scales, ΔT, frames, math. Verified against ERFA.
- **ephemeris/** — provider interface, composite router, tiers B (astronomy-engine),
  M (TASS 1.7, GUST86, MarsSat ports), synchronous Charon/Triton, K (Kepler, any e).
- **catalog/** — zod schema, 47 bodies + 7 barycentres, every number sourced; generated
  two-body elements.
- **sim/** — clock (1600–2400, rates to 10 yr/s, reverse), world state, camera modes and
  flights, readable scale, orbit sampling in a worker, zustand store.
- **render/** — WebGPU/WebGL 2 engine with device-loss recovery, ray-traced ellipsoids,
  point sprites with photometry, orbit lines, stars (HYG, corrected RA), DOM labels.
- **ui/** — toolbar, info panel with sources, search, time bar, HUD, help with credits.
- **Data pipeline** — fetch (primary then mirror, provenance log with SHA-256), tables,
  fixtures, star data, textures; byte-for-byte reproducible from the cached inputs.
- **Docs** — README, ARCHITECTURE, ROADMAP, CHANGELOG, CREDITS, LICENSE, CLAUDE.md.

## M2 Visual fidelity — in progress

### Done

- **Saturn's rings** (`render/rings.ts`, `ringMaterial.ts`, `ringOptics.ts`; twin
  `core/optics/rings.ts`). Ray-traced annulus with exact depth; single-scattering
  reflection and diffuse transmission; Saturn's shadow on the rings and the rings' shadow
  on Saturn. The strip's radial scale is fitted by the pipeline to published ring edges
  (`pipeline/.../data/rings.py`, residuals ≤ 17 km; the Maxwell ringlet, not used in the
  fit, lands 10 km off). Evidence: 19 twin tests (limits, energy conservation, shadow
  tangency on the oblate limb); `tests/e2e/rings.spec.ts` finds the shadow edges in the
  frame within 0.2 px of the float64 prediction on WebGL 2 and WebGPU; screenshots
  reviewed at the 2017 solstice (lit face, phase 150°, unlit face), edge-on, 10 km and 1 m
  above the B ring, and at 8 AU in readable scale.

- **Earth** (`render/atmosphere.ts`, `atmosphereMaterial.ts`, `atmosphereOptics.ts`,
  `equirect.ts`, `sunlight.ts`; twins `core/optics/atmosphere.ts` and
  `core/optics/ocean.ts`; ADR-0009). Single-scattering atmosphere over the oblate Earth
  (molecules and aerosols from catalogue optical depths), one cloud deck composited
  inside it with shadows on the ground, Cook–Torrance sun glint with Cox–Munk slopes, and
  city lights across the terminator. Evidence: 42 twin tests (brute-force integration
  with 8000 steps, published optical depths, split points against direct integration,
  Beckmann normalisation, albedo ≤ 1); `tests/e2e/atmosphere.spec.ts` compares rendered
  sky with the twin pixel by pixel, worst 0.96 of 255 levels from low orbit (WebGL 2 and
  WebGPU) and 0.57 from 20 km up; the glint, switched off and on, is centred within 10 px
  of its predicted place. Screenshots reviewed: full disk, crescent with city lights,
  limb from 400 km, 600 km over clouds, the terminator from 800 km, 2 m above the sea,
  the ground at noon and at sunset.

- **HDR and automatic exposure** (`render/hdr.ts`, `postprocess.ts`; logic in
  `sim/exposure.ts`; ADR-0010).
  - Physical light: bodies lit by the sunlight at their distance; the Sun's disk at
    (1 au / R☉)² with limb darkening; city lights at about 1 cd/m².
  - The frame: a half-float, 4× MSAA scene pass, then ACES, sRGB and a fixed ±1-level
    dither.
  - The meter: 128 × 64 blocks read back asynchronously. It keys on the largest connected
    lit object, ignores a scatter of small disks and a small Sun, and otherwise rests at
    the dark-sky exposure. The stars dim linearly below that exposure.
  - Unit evidence: 23 tests in `sim/exposure.test.ts`:
    - the Sun's luminance (1.88 Gcd/m²) and the limb-darkening mean, by integration;
    - star sprites carry their physical flux at the dark-sky exposure;
    - metering of planets, terminators, scatters, small and large Suns;
    - Sirius below 0.01 level of a noon sky and visible at dusk;
    - Neptune exposed 900 times Earth.
  - Albedo: maps scaled to the Lambert albedo 3p/2 of the catalogue's geometric albedo by
    each file's exact linear mean (pipeline, 4 tests); `nearFieldFactor` for a Lambert
    sphere seen from close by, checked against its closed form and brute force.
  - End-to-end evidence (`tests/e2e/exposure.spec.ts`):
    - the meter's Sun cone matches float64 geometry, close up and off to the side, with no
      Sun-bright pixel outside it, on WebGL 2 and WebGPU;
    - no star pixels by day from the ground, hundreds at night;
    - the dark-sky exposure in deep space;
    - Neptune exposed about 900 times Earth and as bright on screen;
    - a planet's disk carries the light its magnitude says: Mercury to 0.04 %, Neptune to
      0.56 % (its flattening), with flat maps and the near-field factor.
  - The sky twin test still matches with the exposure folded in (sunlight at 0.986 au).
  - Screenshots reviewed: the boot view of Earth, Saturn, Neptune, the overview from 8 AU
    with stars, the ground at noon, sunset and night, the Sun up close, a backlit Earth.

- **The Sun's glare** (`render/glare.ts`; logic in `sim/glare.ts`; the Sun past bodies and
  air in `core/optics/eclipse.ts`; ADR-0010).
  - A Moffat profile about the Sun's disk, added in the output pass after metering, so it
    never moves the exposure. Its energy is compressed from the Sun's brightness at the
    frame's exposure and starts where the night style stops growing a star, so a distant
    Sun swells continuously into a glare.
  - Dimmed by the visible fraction of the limb-darkened disk behind every displayed
    ellipsoid (an exact reduction of the ellipsoid to a sphere, with the stretch of the
    Sun's radius across the limb), and by the transmittance of the air averaged over the
    part of the disk seen: 32 rings across the disk, spaced in log height above the limb.
    One ray to the Sun's centre would not do: half set behind the limb, it crosses the
    whole atmosphere while the upper half is clear.
  - Unit evidence: 28 tests in `core/optics/eclipse.test.ts` (overlap areas, the
    limb-darkened fraction against brute force, the ellipsoid against ray casting to
    6·10⁻⁴ for Saturn's polar limb, the transmittance over the disk against a 900² sum
    to 3·10⁻⁴); 7 in `sim/glare.test.ts` (onset without a jump, energy, profile
    normalisation, size).
  - End-to-end evidence (`tests/e2e/glare.spec.ts`): the glare photographed with and
    without it and compared with the model: energy equal to the state's, brightness per
    channel within 3·10⁻⁴, rms 0.5 % (8-bit rounding), centroid within 0.002 px, colour
    within 10⁻⁴. Beside Earth on WebGL 2 and WebGPU; half set behind Earth's limb from
    30,000 km (visible 0.501, transmittance 0.889/0.837/0.778); half behind the Moon (the
    app, the sphere formula and the ellipsoid agree to 10⁻⁶); none at all when hidden.
  - Found on the way and fixed: magnified planets in readable scale set a distant
    planet's exposure (the meter now weighs them 1/S²); orbit lines' antialiased fringes
    leaked into the meter (overlays now write alpha −1024); night sides lit by a starlight
    ambient ten times too strong.
  - Screenshots reviewed: the inner system at the dark-sky exposure, Earth backlit at
    phase 160°, the Sun half set behind Earth's limb, the midnight Sun at 66.9° N, Neptune
    and Saturn backlit, the Moon half across the Sun.

### Next

Order of work (see ROADMAP.md for the full list):

1. Atmospheres for Venus, Mars and Titan (catalogue optical depths, the same
   single-scattering shell as Earth's).
2. Eclipse shadows (umbra and penumbra) with a core twin.
3. Belts, comet tails, label decluttering; Milky Way and constellation lines.
4. Screenshot review of every hero view (Earth, Moon, Saturn, Jupiter, Sun, overview,
   a comet at perihelion, 1 m above a surface): the M2 exit.

## Environment notes

- Primary hosts (ssd.jpl.nasa.gov, hpiers.obspm.fr, maia.usno.navy.mil, SIMBAD, …) are
  blocked in the build sandbox; data came from mirrors pinned by commit and was checked
  against independent sources (DE440s reproduces Horizons DE441 to < 4 m for the Moon,
  0 km for planets; HYG positions checked against Yale BSC5). `scripts/fetch-assets
--force` refetches from primaries where the network allows.
- Headless Chromium: WebGL 2 runs on SwiftShader through ANGLE; WebGPU needs ANGLE on
  Vulkan too (`--use-angle=vulkan --use-vulkan=swiftshader`), else Chrome destroys the
  device after the first frame. Both are set per project in `playwright.config.ts`.
- Vite 8 refuses a second `vite preview` for the same project while one is running; stop
  stray preview servers before `pnpm test:e2e`.
