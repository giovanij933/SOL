# Progress

Living status file. Update it with every meaningful commit so work can resume cleanly.
Milestones and exit criteria are defined in [PLAN.md](PLAN.md); what comes next, known
issues and cuts are in [ROADMAP.md](ROADMAP.md).

## Status: M3 Daily use done 2026-12-13 (events engine, place and time zones, Today panel, sky view with apparent places, constellations, grid, compass points, night metering, Earth's sky with ozone and multiple scattering, the night sky's own light (moonlight, airglow), links to any view, saved views and curated moments; exit tests pass) · M4 Ship quality: exit criteria met 2026-12-13 (installable, works offline, passes Chrome's installability checks, accessibility reviewed; also dynamic resolution, size budgets and a layout for phones), with quality tiers and trials on real devices waiting for devices · M5 Precision tier done 2026-12-13 (JPL's DE440 in the app, 1890–2101, within 1.2 mm of jplephem; a monthly data refresh) · final report 2026-12-13: [docs/final-report.md](docs/final-report.md), with five proposed upgrades (ROADMAP.md) · upgrade 4, the night sky's missing light (zodiacal light, the Milky Way, earthshine), done 2026-12-18 (below; ADR-0014) · astrology as coordinates (the zodiac's signs in the sky view, a chart for any moment and place), added 2026-12-18 at the user's request (below; ADR-0015) · birth chart readings, added 2026-12-20 at the user's request (below; ADR-0016) · upgrade 5, point the phone at the sky, done 2026-12-24 (below; ADR-0017) · upgrade 2, the moons at JPL's precision, done 2026-12-24 (below; ADR-0018) · upgrade 3, asteroids and comets at JPL's precision, done 2026-12-24 (below; ADR-0019) · the copper Moon in lunar eclipses, done 2026-12-25 (below; ADR-0020) · the belts from the Minor Planet Center, done 2026-12-26 (below; ADR-0012) · Mars's moons, Triton and Charon at JPL's precision, done 2026-12-26 (below; ADR-0018)

### M1 exit criteria

| Criterion                                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test` green with documented tolerances        | 147 unit and accuracy tests pass (`pnpm check`, which also runs typecheck, lint and format). Every tolerance has its measured maximum and reason in `tests/accuracy/tolerances.ts`.                                                                                                                                                                                                                                                            |
| The app shows every v1 body at its correct position | Ephemeris accuracy tests per tier; `tests/e2e/placement.spec.ts`: planets drawn within 0.1 px of their float64 projected positions.                                                                                                                                                                                                                                                                                                            |
| No jitter at 1 m and at 100 AU                      | `tests/e2e/precision.spec.ts`, both depth modes: the horizon reading 1 m above Earth varies by 0.0002 px over 4 frames with time running, 0.0000 px above Eris (96 AU), 0.0000 px on WebGPU; at 100 AU < 0.05 % of pixels change. Resolution (re-measured 2026-12-06): about ⅓ px, since 4× MSAA antialiases a level edge in quarter steps; each run tilts the camera by 0.64 px and checks the reading follows (0.63 px Earth, 0.82 px Eris). |
| Repo and CI                                         | `.github/workflows/ci.yml` (checks, pipeline, e2e, Pages deploy). On GitHub, the default branch is `claude/orrery`; the Pages deploy runs from it once the web checks pass. CI's e2e job runs the functional tests only (`pnpm test:e2e:ci`, 31 tests; 21 took 13 minutes there); the rendering suite runs locally (see Environment notes).                                                                                                    |

### M2 exit criteria

| Criterion                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reviewed screenshots of every hero view | Earth, the Moon, Saturn, Jupiter, the Sun, the overview, Hale–Bopp, Halley and NEOWISE, the ground at 1 m (day, Sun 5° up, civil twilight), on a 1440 × 900 and a 390 × 844 screen, from a production build. What the review found is fixed and tested (below: flights that stopped short, labels over limbs and behind systems, comets' framing and magnification, legibility). Re-checked 2026-12-11 after the fixes: a flight from Saturn ends 36,689 km from Earth with its disk 0.400 of the view height, and Halley opens 29 km from its nucleus, also 0.400, both drawn true to size. |

### Test counts (2026-12-18)

- Vitest: 709 tests in 69 files (unit + accuracy + optics twins).
- Pipeline (pytest): 91 tests; ruff and mypy --strict clean. The Triton calibration test
  needs the raw-data cache (`scripts/fetch-assets`) and is skipped without it, as on CI.
- Playwright: 105 tests (90 on WebGL 2, 15 on WebGPU); CI runs 58 of them
  (`pnpm test:e2e:ci`, in two shards side by side: 12.7 and 22.5 minutes on GitHub's
  runners for the M4 commits). The whole suite ran on the M5 commit's build on 2026-12-13:
  93 of 94 passed in 31.6 minutes on 2 workers. The one failure compared where Saturn
  appears from the ground with astronomy-engine's place, to 7″; DE440's Saturn, which the
  app now uses, is 10.5″ from it that evening. The test now moves astronomy-engine's place
  to DE440's, read from the same chunk in Node, and the sky spec's 6 tests pass against
  the same build (2.4 minutes).
- Slow tests: the three 1 m-above-Earth tests (two precision tests on WebGL 2, one on
  WebGPU) take 3–4 minutes each on the software renderer and have the slow budget
  (9 minutes); the Moon-from-the-ground exposure test takes about 4 (it settles the
  exposure seven times). The place spec's 6 tests take 1.8 minutes, the Today spec's 4
  about a minute, the sky spec's 6 1.9 minutes.

## Done

- **Recon** — current stable versions checked (2026-12-05) and recorded in ADR-0001/0004.
  Data sources (61) fetched into `.cache/raw/` (gitignored) via pinned mirrors; manifest in
  `pipeline/src/orrery_pipeline/manifest.py`.
- **PLAN.md + ADRs 0001–0013**, with implementation notes on 0001, 0002 and 0008.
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

## M2 Visual fidelity — done 2026-12-11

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
    30,000 km (visible 0.501, transmittance 0.837/0.766/0.776 with ozone, 0.889/0.837/0.778
    before it); half behind the Moon (the
    app, the sphere formula and the ellipsoid agree to 10⁻⁶); none at all when hidden.
  - Found on the way and fixed: magnified planets in readable scale set a distant
    planet's exposure (the meter now weighs them 1/S²); orbit lines' antialiased fringes
    leaked into the meter (overlays now write alpha −1024); night sides lit by a starlight
    ambient ten times too strong.
  - Screenshots reviewed: the inner system at the dark-sky exposure, Earth backlit at
    phase 160°, the Sun half set behind Earth's limb, the midnight Sun at 66.9° N, Neptune
    and Saturn backlit, the Moon half across the Sun.

- **Eclipse shadows** (`render/eclipseOptics.ts`; which and where in `sim/shadows.ts`;
  table, twin and occulter test in `core/optics/shadow.ts`; ADR-0011).
  - Every body's shadow on every other, umbra and penumbra. Each occulter is reduced to
    two disks per pixel (as for the glare). The visible fraction of the limb-darkened Sun
    is read from a 257 × 129 half-float table of two ratios, with the kinks on samples and
    square-root spacing towards equal disks: within 4.4·10⁻⁴ of the exact fraction
    everywhere (it was 1.7 % at every solar eclipse with a plain parametrisation).
  - Per frame on the CPU: occulters whose penumbral cone reaches a body (at most four),
    placed a light time back along their paths (38 km for the Moon's shadow on Earth),
    in true geometry whatever the display scale. Surfaces, the air's in-scattering and the
    cloud deck are shadowed; bodies drawn as points are dimmed by the light at their
    centre.
  - Accuracy evidence (`tests/accuracy/eclipses.test.ts`, against NASA's catalogues for
    1901–2100):
    - 264 central solar eclipses with the Sun at least 20° up: the axis meets the ground
      within 10.9 km of greatest eclipse (mean 4.6 km; 47 km without light time);
    - type as catalogued (total, annular, hybrid), the Moon's size against the Sun's
      within 1.0·10⁻³;
    - 166 total lunar eclipses with the Moon's centre dark, 118 deep penumbral ones with
      it partly lit.
  - Unit evidence: 9 tests in `core/optics/shadow.test.ts` (half-float rounding, texel
    addressing, the table against the exact fraction over 40,000 random and real cases,
    Saturn's oblate shadow, the occulter test never dropping a shadowed body) and a
    regression test for the annulus of an annular eclipse seen from its axis in
    `eclipse.test.ts` (it read as totality before the limb direction was made
    perpendicular to the Sun twice).
  - End-to-end evidence (`tests/e2e/shadows.spec.ts`):
    - Io's and Europa's shadows on Jupiter (2026-12-22, a double transit). Every pixel
      with the shadows is predicted from the frame without them and the exact model at
      the point its ray meets. Worst 1.05 of 255 levels, rms 0.3 where shadowed, the light
      taken within 1.1·10⁻⁴ of the model's, the centroid within 0.02 px (WebGL 2) and
      0.04 px (WebGPU).
    - The 2024-04-08 shadow on Earth, through the air and clouds: its core (under 2 % of
      the light) 0.5 % larger than the model's and centred 0.13 px (0.6 km) from it. The
      air over the ground is shadowed along the slanting shadow, which accounts for that.
      The model's own core sits 0.8 km off the axis, because the ground curves away.
    - The Moon black in Earth's umbra on 2025-03-14, and its point magnitude +∞ there.
  - Screenshots reviewed: the 2024 eclipse from 30,000, 14,000, 7000 and 4000 km; the
    double shadow transit on Jupiter in both scales; the 2025 lunar eclipse in its partial
    and total phases.
  - Not done, and why: atmospheres for Venus, Mars and Titan are moved past v1
    (ROADMAP.md, Cuts).
- **Minor-planet belts** (`render/belts.ts`; twin `core/belts/`; data
  `pipeline/.../data/belts.py`; ADR-0012).
  - 150,000 orbits from astorb's 2013-07-27 snapshot, moved on the GPU by two-body motion,
    in two tiers fetched once a view would show them.
  - Dots are tinted by class and dim where their class crowds. Screenshots reviewed from
    1 au inside the belt to 700 au, face-on, oblique and edge-on: the main belt stays a
    belt, the Trojans are in their swarms, and the Kuiper belt shows at 100 au.
  - Evidence:
    - accuracy against Horizons and DE440 (Ceres, Pallas, Juno, Vesta 1.42° within 13 y;
      Bennu 0.59°; Pluto 146″ within 10 y; Trojan swarms within 12.6° of L4 and L5,
      1900–2100);
    - the twin equals the K tier's propagator to 10⁻¹⁰;
    - the shader's float32 arithmetic, simulated step by step, stays within 17,024 km of
      the twin over 1900–2100;
    - `tests/e2e/belts.spec.ts`: every isolated dot drawn within 0.05 px of the twin's
      projection (mean 0.015 px, worst 0.044 px) from 9 au and from inside the belt, on
      WebGL 2 and WebGPU.
  - Found on the way: SwiftShader's sin and cos are off by 1.9 × 10⁻⁴, which put dots up
    to 2 px out. The shader now uses its own polynomial (`render/tslMath.ts`, good to
    8 × 10⁻⁸). Carrying the mean anomaly in [−π, π] cut the worst float32 error, Sedna's
    near perihelion, from 206,000 km to within the 17,024 km bound that holds for every
    orbit.
- **Comets' comae and tails** (`sim/comets.ts`; `render/comets.ts`, `render/splats.ts`;
  ADR-0013).
  - A Finson–Probstein dust tail: grains released every 2.5 days over 150 days, 24 values
    of β from 0.002 to 0.9, each packet moved on its own two-body orbit under μ(1 − β), up
    to 1,464 per comet. An ion tail of 96 packets along the solar wind as the comet meets
    it. A coma of five Gaussians following a 1/ρ profile.
  - Brightness from each comet's total-magnitude law, under the assumptions ADR-0013
    states. Physical light, exposed but left out of the meter.
  - Evidence:
    - `src/sim/comets.test.ts` (15 tests): every packet within 7.2 × 10⁻⁶ km of an
      independent RK4 integration of the same two arcs; dust with β = 0 returns to the
      nucleus; fresh dust lies βg·t²/2 straight away from the Sun; the tail stays in the
      orbital plane, outside the orbit, old dust lagging; it changes continuously as the
      release grid moves on; the ion tail bends by atan(v⊥/w); the dust inside the head
      carries 1.26 times the head's light by the law (the 2.5-day step is coarse against a
      4.1-day residence).
    - `tests/e2e/comets.spec.ts`, WebGL 2 and WebGPU: Hale–Bopp at perihelion from
      1.2 × 10⁸ km, frames with and without its light. Outside the head, 0.46 % less light
      than the model, the centroid 0.35 px from the model's, 120 cells with a median error
      of 0.20 % and at worst 0.51 %, no pixel clipped.
  - Screenshots reviewed: Hale–Bopp at perihelion face-on and from the side (a bright
    head, the straight blue ion tail, the curved dust fan); NEOWISE in July 2020 from
    2 × 10⁶ km and farther; Halley in March 1986.
  - Found on the way:
    - Metered, the coma's core set the exposure, and the tails and the stars vanished.
      Comet light is now kept out of the meter.
    - With the splats' Gaussian cut off with a step at 3.5σ, the worst cell was 1.04 %
      out. Windowed to meet zero there and renormalised, it is 0.51 %.
    - Readable scale magnifies a nucleus like any small body: Halley's, ×47,810 from
      0.4 AU, is drawn wider than its coma and hides it. Fixed in the hero-view review.
- **Hero-view review (M2e-3, done 2026-12-11).** Found by loading the app as a visitor
  would, from a production build under the Pages sub-path (`/SOL/`).
  - An active comet's nucleus stays within 0.05 of its head's radius in readable scale
    (`sim/scale.ts`); an inactive one is magnified like any small body. Unit tests: Halley
    in March 1986 from 6 × 10⁷ km to 1,000 km, and near aphelion in 2026.
  - Focusing an active comet frames it side-on to the Sun, from 30 head radii
    (`sim/camera.ts`). Framed like a planet from 2 × 10⁶ km, the camera sat inside
    Hale–Bopp's 3 × 10⁶ km head and the view was white. Unit tests: the opening view and a
    flight from Earth arrive at 30 head radii and 90° ± 16° from the Sun. Screenshots:
    Hale–Bopp in 1997 (head and both tails), Halley in 1986 (head and dust fan).
  - Labels of bodies far behind the focused system are hidden where they fall within its
    footprint on screen (`render/labels.ts`): Halley, 30 AU beyond Jupiter, was labelled
    between Io's and Europa's orbits. `tests/e2e/labels.spec.ts`.
  - Flights ended far short of their target. Readable scale magnifies a distant body, and
    `framingDistance` used the size the body had from where the camera started: from
    Saturn, the flight to Earth stopped 31 million km out with Earth 7 px across; Halley in
    2026 opened 2,700 km away. A body is now framed at its true size (sim/camera.ts):
    readable scale magnifies only what would look smaller than θmin, far below the
    framing's 0.2·fovY, so on arrival every body is drawn true to size. A jump (reduced
    motion) measured its altitude from the surface magnified for the old viewpoint, and
    landed 1 m above Saturn's clouds; it now measures from the surface as drawn on arrival
    (`ScaleModel.magnificationAt`). Evidence: 16 tests in `sim/camera.test.ts` (8 flights
    and 8 jumps in readable scale, Saturn → Earth to Jupiter → Io, each ending with the
    body at its true size and 0.4 of the view height to 10⁻³; all 16 fail on the old
    code), and the search-flight test in `tests/e2e/app.spec.ts` now checks the same in the
    app.
  - Labels beside a large disk overlapped its limb (16 px of the Sun's, 190 px across):
    the side positions now clear the limb over the label's height.
  - The clock and readouts were hard to read over bright scenes: grey text on a pale sky
    has no contrast for a shadow to outline. Soft dark scrims behind them (pseudo-elements,
    black on black against space), a tight dark edge on every label and readout, and
    `--ink-3` from 4.2:1 to 4.8:1 against black (WCAG AA for small text). Checked over
    the daytime sky from 1 m, the Sun's disk, Hale–Bopp's coma, and against space, on a
    1440 × 900 and a 390 × 844 screen.
  - Reviewed and left as they are: Earth, the Moon, Saturn, Jupiter from 3.2 × 10⁶ km, the
    overview, Hale–Bopp, Halley and NEOWISE; the ground at 1 m in daylight (Sun 69° up),
    with the Sun 5° up, and in civil twilight. The twilight sky is olive-grey above the
    sunset glow where a real one is blue: no ozone (its Chappuis absorption makes the
    twilight zenith blue; Hulburt 1953) and single scattering. Known (ROADMAP.md), and
    scheduled with sky mode in M3, which is where twilight skies will be seen.
- **Start-up screen (public demo).** The demo showed a blank page to its first visitor: the
  Pages site was set to publish the branch, which serves the source files, and they cannot
  run. index.html now carries a start-up screen, a plain inline script that covers the page
  until the interface mounts (`src/ui/boot.ts`). It reports a script that did not download
  or failed, an error that unmounted the interface (React's `onUncaughtError`), a start
  taking over 20 s, and the source-files case with the setting to change. It names the
  build (version and commit), WebGPU and WebGL 2 presence, and the browser.
  `tests/e2e/boot.spec.ts` covers each case but the slow start, which was checked by hand
  (the message at 20 s, then gone once the code arrived at 23 s).

## M3 Daily use — done 2026-12-13

### Exit criteria

| Criterion                             | Evidence                                                                                                                                                                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| USNO rise, set and phase times ±1 min | `tests/accuracy/events.test.ts`: 5,909 rises and sets (all but one within 0.96 min; the last, the Sun grazing the South Pole's horizon, within 1.0″ of altitude), 1,038 Moon phases (0.65 min where ΔT is observed, 1.34 min by 2100). |
| The 2024-04-08 eclipse path           | Same file: the point of greatest eclipse 4.1 km from NASA's, the path 200.6 km wide (NASA 198), totality 271.7 s on the central line (NASA 268), each difference explained by the radii NASA uses (tolerances.ts).                     |

Place and time zones, the Today panel, the sky view's camera, apparent places,
constellations, grid, compass points, the night's metering, Earth's sky (ozone, multiple
scattering), the night sky's own light (moonlight in the air, airglow), links to any
view, saved views and curated moments are done.

### Done

- **Events engine** (`src/events/`, pure like `core/` and `ephemeris/`; ESLint enforces
  it). astronomy-engine with our ΔT, refined where its conventions differ from the
  almanacs':
  - Rise, set and transit (upper limb, 34′ refraction, sea level, as USNO); twilight
    (the Sun's centre at −6°, −12°, −18°); the sky position of any body.
  - Moon phases on apparent ecliptic longitudes. astronomy-engine compares geometric
    longitudes, leaving out the Sun's 20.5″ of aberration: its quarters were 26–49 s late
    (38 s mean) against DE440; refined, 7.3 s at most. The phase and age at any instant;
    lunar perigees and apogees.
  - Equinoxes and solstices; Earth's perihelion and aphelion (of Earth's centre, found
    where the radial velocity crosses zero; quoted to the date).
  - Oppositions and conjunctions with the Sun (apparent longitudes, as the Astronomical
    Almanac; astronomy-engine's search is heliocentric, minutes to hours away), greatest
    elongations, and closest approaches of any two bodies, counted only where the
    separation dips by 0.05° or more (where paths run parallel, the B tier finds
    arcsecond wobbles DE440 does not have).
  - Solar eclipses with their type, greatest eclipse and local circumstances; lunar
    eclipses with their phases' durations. Eight non-central total and annular eclipses
    (|γ| ≈ 1), which astronomy-engine called partial, are classified with its own shadow
    geometry; all 452 of 1901–2100 now match NASA's type.
- **Reference: JPL DE440 for events** (`pipeline/…/fixtures/events_de440.py`). USNO's and
  NASA's tables state the minute and do not always say how they rounded it, which hid the
  38-second phase error. The pipeline now reduces DE440 to apparent places with Skyfield
  (light time, deflection, aberration, IAU 2000A) and finds the same events to the
  millisecond: 1,038 phases, 804 seasons, 36 twilight times, 3,659 conjunctions and
  oppositions, 1,518 greatest elongations and 431 close approaches.
- **Measured** (`tests/accuracy/events.test.ts`, 19 tests; every bound justified in
  `tolerances.ts`):
  - Against DE440: phases 7.3 s, seasons 51 s, twilight 0.13 s, planets' conjunctions and
    oppositions 2.5 (Mercury) to 8.2 min (Neptune), greatest elongations 6.5″ and 11 min,
    close approaches 17″. All limited by the B tier's positions (2–22″).
  - Against USNO: rise and set within the minute; phases 0.65 min and seasons 1.04 min
    where ΔT is observed (USNO rounds); Earth's apsides 131 min (the distance is flat
    there).
  - Against Espenak: lunar perigees and apogees within 34 min. Their distances are 6–24 km
    short of his and of DE440's (which agree to 2 km), a bias of astronomy-engine's lunar
    series.
  - Against NASA: all 452 solar eclipses of 1901–2100 found with their type, the peak
    within 9.0 s, greatest eclipse within 10.1 km (264 central). Lunar eclipses: 457 of
    460, peaks within the minute, phases' durations within 0.9 min. The three missed are
    penumbral, the Moon grazing the penumbra (magnitudes 0.007–0.017). EclipseWise's local
    contacts within 8.9 s on its ΔT.
- **Comets' magnitude far from the Sun.** A comet's magnitude law was used at any distance
  and showed a coma that is not there: Halley at 35 au read +25.6. An inactive comet (the
  tails' threshold) is now its bare nucleus, a Lambert sphere: +29.5, in line with the
  VLT's detection at about 28 from 28 au in 2003. `sim/photometry.test.ts`.
- **Place and time zones** (`src/core/place/`, pure; `src/app/place.ts`; `ui/PlacePanel.tsx`).
  The clock's local time follows the observer's place, which the Today panel and sky mode
  will use too:
  - A first guess with no permission asked: the largest city in the device's time zone
    (generated per zone from GeoNames), Greenwich for UTC. Engines spell some zones
    differently (Chrome: Asia/Calcutta), so zones are compared by the runtime's own
    canonical form.
  - The device's position, rounded to 0.01° (about 1 km: sunrise moves by seconds) and
    named after the nearest city within 50 km; its time zone is the device's.
  - An offline search of 34,005 GeoNames cities (`public/data/cities.json`, 645 kB
    gzipped, fetched on first use): accents and case ignored, exact names first, then
    other names (kept for cities of 300,000 or more: "Wien", "Bombay", "Cologne"), then
    prefixes, larger cities first; Saint/St., Fort/Ft., Mount/Mt. alike; a country or US
    state after a comma. 3 ms a query in Node, 100 ms to index.
  - Coordinates typed in decimal degrees or degrees-minutes-seconds with signs or N S E W,
    or pasted as a pair; the nearest city's zone unless another is chosen from the
    runtime's list.
  - Civil time from the runtime's `Intl` data: offsets to the second (London's local mean
    time, −0:01:15, before 1847), and the start of a local day where clocks jump at
    midnight (Santiago's day begins at 01:00 in September; Samoa skipped 30 December 2011).
  - The place stays in localStorage; a guess is not stored, so it follows a travelling
    device. Tests: `core/place/*.test.ts`, `tests/unit/cities.test.ts` (the shipped file),
    `tests/e2e/place.spec.ts` (guess, search, reload, geolocation granted and refused,
    typed coordinates), reviewed on a 1280 × 800 screen and an iPhone 13.
  - Found on review and fixed: the phone layout's rule that turns toolbar buttons into
    icons also emptied the dialog's buttons and the error screen's Reload; dialogs were
    translucent enough that the info sheet showed through their text (now 97 % opaque).
- **Today panel** (`src/events/today.ts`, pure; `src/events/eventsWorker.ts`;
  `src/app/today.ts`; `ui/TodayPanel.tsx`, `ui/todayText.ts`). A second tab in the info
  panel (T) for the place and the simulated day, in the place's time zone:
  - The Sun: rise and set, highest altitude, length of daylight, the three twilights
    ("none today" where the Sun does not sink that far). The Moon: its phase drawn and
    named (mirrored south of the equator), the fraction lit, its age, rise, set, highest.
  - Tonight runs from civil dusk to civil dawn. Where the Sun stays below −6° all day
    (polar night) the panel describes the local day; where it never gets below −6° it says
    there is no dark sky.
  - Each planet's time above 5° in the dark (sampled every 5 minutes, the crossings
    interpolated), its highest point with a compass direction, its magnitude and
    constellation, and whether binoculars or a telescope is needed; otherwise why it
    cannot be seen: no dark sky, within 15° of the Sun, up only in daylight, or below the
    horizon.
  - The next 30 days: Moon phases; equinoxes and solstices, worded for the hemisphere
    ("Longest day of the year" in Sydney); Earth's perihelion and aphelion; oppositions,
    conjunctions and greatest elongations; the Moon within 4° of a bright planet, two bright
    planets within 3°. Then the next solar and lunar eclipses, and the next ones seen from
    the place if those differ, with what it sees (the share of the Sun covered, whether the
    Sun sets or the Moon is up).
  - Times are shown to the precision measured for them: Moon phases, seasons and eclipses
    to the minute; conjunctions, oppositions, elongations and close approaches to the hour
    ("≈ 18:00"); Earth's apsides to the date.
  - A planet flies the camera there; an event sets the clock to its time and flies to the
    body concerned.
  - Built in a second worker (`eventsWorker.ts`, 118 kB): about 200 ms a report in Node,
    mostly the search for close approaches. It is rebuilt when the place changes, the
    clock moves by more than an hour, a new local day begins or the night's dawn passes. The
    chosen tab is kept in localStorage.
  - Tests: `events/today.test.ts` (16: local days across clock changes, nights at the
    poles, Jupiter at opposition and Venus at elongation, constellations, events, eclipses
    from Paris, Valencia and Rome), `app/today.test.ts` (when to rebuild),
    `ui/todayText.test.ts` (rounding and wording), `tests/e2e/today.spec.ts` (4: Paris on
    2026-12-11, an event that moves the clock, tabs and keys, Sydney). Reviewed on a
    1280 × 800 screen and an iPhone 13.
  - Found on review and fixed: on a phone the camera readout drew over the info sheet (now
    hidden while the sheet is open, and the sheet 94 % opaque); eclipse dates wrapped (no
    weekday when the year is shown); hover stuck on touch screens; every time was shown to
    the minute, though Earth's apsides are good to about two hours and conjunctions to a few
    minutes; a main-thread fallback for the worker added 48 kB to the main bundle and was
    removed (the panel adds 12 kB to it).
- **Sky view, the camera** (`src/sim/sky.ts`, pure; `src/core/math/quat.ts`; wired in
  `app/app.ts` and `app/input.ts`; the Sky button, G or 4, `?mode=sky`):
  - The eye stands 1.7 m above the drawn ellipsoid (IAU radii, not WGS84: 0.4 m apart) at
    the place's geodetic latitude and longitude, turned with Earth as drawn. The place's
    own height is not used, since the ground is a smooth ellipsoid. The view is an azimuth,
    an altitude and a field across the screen's shorter side, from 120° to 0.5°; up on
    screen is the direction of increasing altitude, so the horizon stays level, looking
    straight up included. Dragging keeps the point under the pointer under it.
  - Arriving: from space the camera first flies to above the place (unless it is within
    40 Earth radii and 35° of the zenith), then descends on a path logarithmic in altitude
    (0.3 s per e-fold, 2–5 s), slerping the geocentric direction and turning from the ground
    to the sky over the last 60 %. Leaving reverses it to the space mode and scale it came
    from. Paths are in Earth's frame, so they turn with the ground. Reduced motion jumps.
  - The default look: the chosen body if it is up, else towards the Sun (at most 25° up)
    by day and in twilight, else the equator side at 30°. Choosing a body turns to it.
  - The scene in the sky: true scale always, no orbits or belts, labels only for bodies
    above the horizon and brighter than 6.5 + 4·log₁₀(70°/field), and the ground (Earth)
    never hides or crowds a label (a moon had been hidden as "crowded" by the planet under
    the eye). City lights fade below 50 km. The info panel shows the Today tab when no body
    is chosen. The readout gives the look, the field and the chosen body's altitude and
    azimuth.
  - Tests: `sim/sky.test.ts` (11: the eye on the ellipsoid to 10⁻¹¹, the horizon frame
    against astronomy-engine to 0.1″ at 3 instants × 5 places × 12 directions, drag, zoom,
    turning the shorter way, an arrival from 20,000 km continuous frame to frame, a
    departure); `tests/e2e/sky.spec.ts` (4: the eye's geodetic place to 10⁻⁷° and 1 mm
    from Earth's rotation as the world reports it, the Sun at noon in Paris within 7″ of
    astronomy-engine (1″ measured) and centred to 1 px, Saturn within 36″ from the Today
    tab, labels above the horizon only, entering and leaving by button, G and 4, drag,
    wheel and Home).
  - Reviewed in screenshots (noon, dusk, night in Paris; an arrival from space and a
    departure). Found and fixed: orbits across the sky, labels for bodies below the
    horizon and too faint to see, a beige night from city lights averaged over kilometres,
    a sun path on dry land from the JPEG water mask's ringing, the Moon's label missing,
    and, with reduced motion, a scale switch that did nothing on screen.
  - Known: a ground-level frame costs about 6× a space frame on the software GPU (the
    atmosphere and the lit ground both fill the screen); the day sky is too pale around
    the Sun and the twilight sky grey-green (single scattering, no ozone); the ground is
    one flat colour, the satellite map's pixel. M3d-4 (Earth's sky from lookup tables)
    addresses the first two.
- **Sky view, apparent places** (`src/core/frames/apparent.ts`, pure; `src/sim/apparent.ts`;
  the shaders' half in `src/render/skyOptics.ts`, twinned in float32 by
  `src/core/optics/skyOptics.ts`). From the ground every body is drawn where it is seen,
  not where it is:
  - Light time (the body where it was when the arriving light left it, to first order),
    aberration (SOFA's `iauAb`; the observer moves with Earth and with the turning ground)
    and refraction: Saemundsson's formula, the model Horizons uses, held at its −1° value
    below −1° (29.0′ at the true horizon, 34.4′ for a body seen on it), scaled by the air's
    density at the eye (8.3 km scale height), so it fades as the view climbs into space.
    Light bent by the Sun's gravity is left out: 1.75″ at its limb, under 0.05″ beyond 10°.
  - Written over `scale.displayPos` after the scale model each frame, for every body but
    the ground, so labels, points, picking, the glare, look-at, the readouts and the comets
    follow; lighting and shadows still use true positions. A look chosen between frames
    goes through `seenPos` (on entering the sky the positions are still geometric).
  - In the shaders each body's box stands at its apparent place, and each pixel's ray is
    un-refracted (two Newton steps) to meet the body at its airless place, so a low Sun or
    Moon is flattened as it is seen; the rings likewise. Stars are aberrated and refracted
    in the vertex stage. The GPU's arcsine is too coarse for a test at sub-pixel level, so
    a polynomial (Cephes' asinf) stands in, twinned by `core/math/asin32.ts`.
  - Measured against JPL Horizons' observer tables (`tests/accuracy/topocentric.test.ts`:
    17 tables, 3,262 rows from astronomy-engine's test suite, refracted and airless, rows
    above −1°): the Moon over two days of 2018 from 29° N, 15° N and 30° S and the Sun over
    the 2019 equinox within 0.85″ and 0.81″ (tolerance 1.3″); the tables over 1900–2099
    within the B-tier ephemeris's own error (Sun 4.3″, Moon 4.8″, Mars 8.9″, Saturn
    20.4″, …); refraction's lift alone within 0.22″ of Horizons' from −1° to 10°.
    Against astronomy-engine's apparent places (9 bodies × 3 instants in Paris, with and
    without air): 0.01″ in altitude, 0.17″ in azimuth. The float32 refraction and its
    inverse against float64: 0.021″ and 0.025″.
  - Future dates: past the Earth rotation it knows, Horizons takes UT1 = UTC, while the app
    predicts ΔT's growth; at one clock time the Earth's turning then differs by 36″ by
    2037 and 420″ by 2095. The test compares those rows at Horizons' UT1; the app keeps
    its prediction.
  - e2e (`tests/e2e/sky.spec.ts`, now 5 tests): the view aims at the Sun's and Saturn's
    apparent places, within 7″ of astronomy-engine's (Saturn's test allowed 36″ while the
    geometric place was drawn). New: Paris, 11 December 2026 at 15:45:10 UTC, eight minutes
    before sunset, the Sun 0.300° up without air and 0.742° with it, drawn within 0.5 px
    of astronomy-engine's apparent place at 250 px per degree, its limbs on the predicted
    rows within 1 px (0.06 px at the top, 0.25 px at the bottom, the width to 0.08 px):
    13 % flatter than wide.
  - Reviewed in screenshots with everything drawn (that sunset at 24° and 2.5°, the
    waning Moon rising on 29 December, its lit limb towards the Sun below the northern
    horizon). Found: a night sky under-exposed when the Moon is in view (5 stars in 70°).
    Not this step's doing: the frame drawn with the shaders' optics switched off shows the
    same 5 stars at the same exposure; it is the metering (ROADMAP.md, known issues), for
    Earth's sky to fix.
- **Sky view, constellations, grid and compass points** (`src/sim/constellations.ts` and
  `src/sim/altAzGrid.ts`, pure; `src/render/skyLines.ts`, `src/render/skyText.ts`; data
  `public/data/constellations.json` from `pipeline/src/orrery_pipeline/data/constellations.py`).
  - The 88 figures of d3-celestial (Olaf Frohn, BSD-3; its notice ships in the file and is
    in CREDITS.md), each vertex replaced by the brightest naked-eye star within 1′: 751 of
    757 within 1″ of their star. The other six are named and measured in the step: five
    doubles whose fainter star d3-celestial chose (up to 30.6″, ι Cancri), and ξ UMa
    (7.3″), which HYG places from another catalogue. 743 segments, the longest 25.6°
    (Carina). The file holds star indices, not positions, so the figures move with the
    stars, proper motion included.
  - Drawn in pieces of at most 1° along great circles between the stars as drawn, each end
    through the stars' optics (aberration, refraction): the figures meet the stars wherever
    they appear. Names sit at d3-celestial's label points (each within 7.9° of its figure;
    Puppis the farthest), aberrated and refracted the same way, shown while the point is
    above the horizon, clear of the bodies' labels, the compass points and the panels, and
    whole on screen. The grid: altitude circles every 10° to 80°, azimuth lines every 15°
    (to the zenith for the cardinal points), the horizon brightest; the compass points N
    to NW stand on the horizon whenever labels are on.
  - Sky view only: C toggles the figures (on by default), Z the grid (off). The toolbar now
    offers only the layers each view draws (orbits and belts in space, the constellations
    and the grid from the ground); with every button, a phone's toolbar ran over the
    place line.
  - e2e (`tests/e2e/sky.spec.ts`, now 6 tests). Paris, 11 December 2026, 19:00 UTC, Orion
    rising, a 10° field (72″ a pixel): Betelgeuse and Bellatrix drawn 0.01 and 0.03 px
    from astronomy-engine's apparent places; the line between them, alone, 0.08 px off the
    chord through those places on average and 0.28 px at most over 189 columns. Drawn
    without the air's lift, the line was 3.5 px off and the test failed. The 10° circle
    and the line to the east within 0.25 px of the horizon frame's projection, the horizon
    0.12 px; the compass point E centred on azimuth 90° and standing 4 px above the
    horizon. Over a 90° view half below the horizon, every name placed lies within 0.5 px
    of its point as astronomy-engine sees it, and none of the 12 whose points have set is
    shown. C, Z and the toolbar switch the layers.
  - Reviewed in screenshots (night from Paris at 70° and 90°, the 390 × 844 phone). Found
    and fixed: lines too bright for a dark sky, names cut by the screen's edge, the phone's
    toolbar over the place line. Still: at night from the ground the meter draws few stars
    (known issue, the next step), so a figure can join stars that are not drawn. Fixed in
    the next step.
- **The night from the ground, metered** (`src/sim/exposure.ts`, `src/render/postprocess.ts`,
  `src/render/scene.ts`, `src/render/hdr.ts`; ADR-0010 revised).
  - The cause of the dark nights: from the ground the air joins everything in view into one
    object, which the meter keys on by its bright part, and a rising Moon's few blocks
    were that part (Paris, 29 December 2026, 23:24 UTC: the exposure 445× below the
    dark-sky value, five stars in a 70° view). Not, as the roadmap said, the sky lacking
    light: a moonless night was already exposed at the dark-sky value.
  - Bodies' disks other than the Sun's, drawn a pixel or more in radius, are now found by
    direction and metered apart from the sky, in a channel of their own: their key, on
    their bright part, weighs in by their coverage as an object in space does (none below
    about 20 px across, fully from 40 px). Smaller bodies are point sprites, which clear
    the mask under themselves; listed, their margins alone had pushed a 9-px Moon over the
    threshold.
  - Found on the way: the cleared mask's −1024 never reached the target. three.js clamps a
    node material's output at zero, so lines and markers wrote 0, and their multisampled
    edges over air or a planet read as partly physical, their display value divided by the
    exposure: as the exposure fell they read brighter (zoomed on the Moon at 8°, the
    constellation lines set the key, 6,000× the night sky's). `overlayBlending` now sets
    the value as the material's output node, after the clamp.
  - Unit tests (5 new): a small Moon leaves the night at the dark-sky exposure, where
    metered with the sky it would cost more than 10 magnitudes; the exposure keys on a
    Moon that fills the view, on a crescent's lit part; monotonic in between; a daylight
    sky and the Sun unaffected.
  - e2e (`tests/e2e/exposure.spec.ts`, new test, 800 × 500): a full Moon 67° up at the
    dark-sky exposure in a 70° and a 30° view (where it is a 9-px disk); the rising Moon
    of 29 December too (7.60 × 10⁶, as the dark sky); at dusk (the Sun 8° down, the Moon
    42° up), the exposure the same with the Moon drawn and not (3.761 × 10⁵ both; the Moon
    14 stops brighter than the sky); at 1.5° the exposure keys on the Moon (KEY / its key
    to 2 %, its median pixel 123). The mask read back over the air: of 4,000 pixels in a
    strip, 56 under lines or markers, none partly physical. Mutations: without the disks
    apart, the night at 30° falls to 7.6 × 10⁻⁶ of the dark-sky exposure, the rising
    Moon's to 1/717, and dusk from 3.76 × 10⁵ to 35; without the fix to the mask, 56
    pixels read partly physical.
  - Still: the night sky has no light of its own (no airglow, no moonlight in the air), so
    a moonlit night shows as many stars as a moonless one; the Moon burns out white until
    it is some 40 px across.
- **Earth's sky: ozone and multiple scattering** (`core/optics/atmosphere.ts` and its
  shader half `render/atmosphereOptics.ts`, the table from `pipeline/.../data/sky.py`,
  `public/data/sky-earth.bin`; ADR-0009 amended).
  - Ozone is catalogue data: 300 DU in a tent from 10 to 40 km, vertical optical depths
    0.0108, 0.0266 and 0.00098 at 680, 550 and 440 nm (Serdyuchenko et al. 2014's cross
    sections). Exact along view rays; along sunlight's path, the table's ozone air mass.
  - Multiple scattering: Hillaire's (2020) Ψ_ms = L₂/(1 − f_ms), with the true phase
    functions at the first scattering and the ground's reflection (albedo 0.1), tabulated
    over the Sun's cosine zenith angle and the height (256 × 64, 262 kB, 5 minutes to
    build) and read once per step; dimmed with the sunlight under another body's shadow.
    The file records the catalogue values it was built from: the app ignores a stale one
    and a test fails. One `Airs` registry gives the table to the shell, the lit ground, the
    clouds and the Sun's glare colour at once.
  - Reference: the pipeline's own solver of successive orders of scattering in a flat
    atmosphere (`fixtures/sky_reference.py`, 14 pytest tests: energy conserved to 2 × 10⁻⁵,
    a white ground, the single-scattering closed form, grid convergence). Against it
    (`tests/accuracy/sky.test.ts`, 33 directions × 3 channels, the Sun 0–70° from the
    zenith): single scattering within 0.83 %; the sky as drawn within 14.8 %, 4.5 % on
    average, where single scattering alone was 53 % off (31 %). Replaying the method's two
    approximations inside the reference accounts for what remains: the isotropic source
    (up to +20 % opposite a low Sun, −6 % near the horizon) and the series (−3 to −20 %),
    which partly cancel.
  - Shaders against the twin with the table (`tests/e2e/atmosphere.spec.ts`): within 0.81
    of 255 levels on WebGL 2 and 0.88 on WebGPU from low orbit, 0.53 from inside the air;
    the table moves those pixels by up to 30 levels. End-to-end tests wait for the tables
    (`openApp`), so pixels are not compared across their arrival.
  - The Sun setting behind Earth's limb from 30,000 km now lets through 0.837/0.766/0.776
    (red, green, blue; 0.889/0.837/0.778 before): green, which ozone absorbs 27 times more
    than blue, is now dimmed most. `tests/e2e/glare.spec.ts` asserted green above blue and
    now asserts only red above both.
  - Unit tests (12 new): the tent's columns and air mass, the table's axes and reads, a
    zero table changes nothing, ozone alone dims sunlight by e^(−τm), scale invariance
    with ozone and the table, the file's reader.
  - Reviewed in screenshots from Paris on 11 December 2026, each with and without the
    table: by day the sky away from the Sun is blue and pales towards the horizon (it was
    teal over a grey band); at sunset the sky above the glow is blue to violet over gold
    and pink (it was olive-grey), and the east blue over a peach band (teal over yellow);
    in civil twilight, the Sun 5° down, the west shades from orange through pink to violet
    (it was olive-brown). That violet is likely too red: photographs show a deeper blue
    above the purple glow, the method's isotropic source is too red opposite a low Sun, and
    the reference does not reach a Sun below the horizon (ROADMAP).
  - Still: no airglow or moonlight in the air; the remaining 15 % above; the cost per sky
    pixel rose by four texel reads per step, so the ground view is no cheaper.
- **Provenance corrected.** The twilight table in astronomy-engine's test suite does not
  state its source; against DE440 its times are truncated to the minute and one is a minute
  late. It now seeds the DE440 twilight times only. The 2018 opposition list (geometric
  positions, source unclear) is dropped.
- **The night sky's own light** (a second light in `core/optics/atmosphere.ts`,
  `core/optics/airglow.ts`, `core/optics/colour.ts`; `sim/moonlight.ts`,
  `sim/airglowSpec.ts`; shader halves `render/moonlight.ts`, `render/airglowOptics.ts`;
  ADR-0009 amended).
  - Moonlight: a second light in the sky's integration, single and multiple scattering
    from the Moon's direction at each point (up to 1° of parallax across Earth), times
    its light relative to the Sun's per channel: Allen's phase law (full Moon 2.5 × 10⁻⁶
    of sunlight) and colour (B − V 0.92 against the Sun's 0.653), dimmed in eclipses. It
    lights the ground, the clouds and the sea (its own glint) too. Switched off by day,
    where it cannot show (`MoonlightPlan`); on at night whatever the phase.
  - The phase law is now the Moon's catalogue magnitude model (`phase-polynomial`): the
    info panel showed a Lambert sphere, 1.4 magnitudes too bright at quarter; now within
    0.02 of astronomy-engine's.
  - Airglow: catalogue lines in two shells above the scattering air (85–100 km: O I
    557.7 nm 250 R, Na D 50 R, a continuum of 3 R/nm over 400–700 nm; 200–300 km: O I
    630.0 and 636.4 nm, 60 and 20 R), marked provisional: the papers could not be reached
    from the build sandbox. Colours through the CIE colour-matching functions (Wyman et
    al. 2013's fit) into sunlight-balanced linear sRGB.
  - Accuracy: the moonlit sky against Krisciunas & Schaefer's (1991) model within 0.39 mag
    over 60 directions (0.25 on average, the twin fainter; their counting all extinction as
    scattering explains 0.21). The airglow at the zenith from sea level: 22.57 V
    mag/arcsec² against about 22.5 (a dark site's sky less its zodiacal light and
    starlight; provisional); 21.81 at 75° from the zenith, 25.41 at 89°, extinguished.
  - Shaders against the twin (`tests/e2e/night.spec.ts`): the moonlit sky from 20 km
    within 0.62 levels (101,704 pixels); the airglow over the night limb from 400 km
    within 0.90 on WebGL 2 and 1.00 on WebGPU (76,614 pixels, 25,823 bright). Pixels
    within 2 px of a shell's edge are left out: there the glow rises from nothing as the
    square root of the depth, so the 0–0.02 px by which the shader's rays and the twin's
    differ (measured across five columns) moved one such pixel by 58 levels. The first
    WebGPU run also caught the moonlight switching on between the test's probes as the
    exposure changed: the twin now traces the frame's final state.
  - Unit tests: colour (11), airglow (5), the airglow's catalogue entry (4), moonlight (7),
    the near second light (6 in `atmosphere.test.ts`); accuracy: moonlight (3), airglow
    (2).
  - Reviewed in screenshots from Paris. 9 December, new Moon: the sky is dark olive, the
    colour of the airglow in photographs of a dark site, brightening to an orange band
    5–10° up and darkening at the horizon, under some 40 air masses (mean sRGB 24, 27, 12
    high up; 45, 35, 7 in the band; 6, 1, 0 at the horizon). 23 December, full Moon: a
    pale blue sky with an aureole about the Moon, only the brighter stars, moonlit ground,
    exposed 17 times shorter (5.1 × 10⁵ against 8.7 × 10⁶). From orbit the night limb
    carries the green band and, fainter, the red one above it.
  - Found on the way: on WebGPU, magnified maps were point-sampled (Earth from 400 km was
    blocky; WebGL 2 was smooth). Fixed in the next entry.
  - Still: no zodiacal light, Milky Way or integrated starlight; provisional airglow
    values; the Moon's branch costs a table read per step at night (ROADMAP).

- **WebGPU map sampling fixed** (`render/textures.ts`: `mapSampling`, `mapPlaceholder`).
  Each material starts on a 1 × 1 placeholder until its map loads; on WebGPU the map kept
  the placeholder's sampler (three.js's default for data textures: nearest), so every map
  was point-sampled when magnified, without blended mipmaps or anisotropic filtering.
  Confirmed by experiment: giving the body material's placeholders linear filters smoothed
  the land but not the clouds, whose placeholder is the atmosphere material's. Every
  placeholder (surface, night lights, water, clouds, ring strips) now comes from one helper
  with the maps' own sampler settings.
  - `tests/e2e/sampling.spec.ts` serves a 64 × 32 checkerboard as Mercury's map and views
    it from 1500 km (a square spans about 120 px): the largest step between neighbouring
    pixels was 153 levels on WebGPU before the fix and is 3 on both back-ends now (the
    same range, 28–168). A second test checks that a body without a map (Ceres, drawn with
    the white placeholder for good) is lit, not black: the placeholders now ask for
    mipmaps, and on WebGL 2 a texture that lacks the mipmaps its filter asks for samples
    black (a 1 × 1 texture needs none). Mean sRGB 145, 143, 138 on both. CI runs the
    WebGL 2 half (`test:e2e:ci`).
  - Unit tests (3): the shared settings, the placeholders' equality with a loaded map's,
    the placeholder's colour.
  - Reviewed: Earth from 400 km over the Mediterranean on WebGPU, before (texels as squares, land and
    clouds) and after (smooth, as on WebGL 2).

- **Links, saved views and curated moments** (`sim/viewState.ts`, `sim/moments.ts`,
  `catalog/data/moments.json`; `app/urlSync.ts`, `app/savedViews.ts`, `OrreryApp.captureView`
  and `applyView`; `ui/ViewsPanel.tsx`). Closes M3's scope in PLAN.md.
  - A link holds the view: time (none while the clock follows the present, so a link
    shows its reader's present), rate and pause, body, camera mode, scale, the camera in
    space (`view=az,el,alt[,tilt]`, degrees in the mode's frame, km above the drawn
    surface; in lock mode Earth-fixed longitude and latitude) or the look from the ground
    (`look=az,alt,fov`), a place (`at`, `tz`) and the layers that differ from the defaults.
    Angles are written with as many decimals as the altitude needs: the camera comes back
    within 10⁻³ of its altitude from 1 m above the Moon to 1.5 × 10⁹ km. Links read as
    written (`view=30,20,250000`, `formatQuery`), with '+' kept escaped (`Etc/GMT+5`).
  - Read leniently: links of earlier versions still work; a bad parameter is dropped with
    a note in the console and the rest applies; times without a zone are UTC, a '+' that
    arrived as a space is read back, fractions beyond milliseconds are cut; times and
    cameras out of range are brought into it; a place without a usable zone gets
    `Etc/GMT±N` from its longitude.
  - The address bar follows the view about once a second (`history.replaceState`, never a
    new history entry; not while flying or hidden), the other parameters (`gl`, `debug`)
    kept after the view's. A reload comes back to the same view.
  - Privacy: the address bar never holds the user's own place, only a place that came with
    a link or a moment. The share box ticks "the place" by default only for a view of the
    sky from a city, a zone's guess or a link's place, never for the device's position or
    one typed in. A place from a link is used for that view only: named by its
    coordinates ("from the link") or by its moment, never stored, marked "for this view"
    on the clock, with "Back to …" in the place panel; a view without a place goes back to
    the user's own. A view whose place is the user's own spot (to the link's 5 decimals,
    the zone compared canonically) comes back as theirs, so a saved view of home does not
    put home in the address bar.
  - Views panel (V): copy or share the link with or without the time and the place, save
    views on the device (`orrery.views.v1`, up to 200; named, opened, deleted), open
    moments.
  - Moments, each claim checked (`tests/unit/moments.test.ts`, 18 tests): the 2024 eclipse
    over North America from 15,000 km (totality at Findlay, Ohio: 3 min 45 s in
    EclipseWise's local circumstances, the time within them, total by the engine too, and
    at Mazatlán and Niagara Falls); Hale–Bopp at perihelion from Greenwich (within a day
    of T, 0.91 AU, 24° up in the north-west with the Sun 17° down); 3I/ATLAS passing Mars
    (29.0 million km at 05:00 UTC by an hourly scan, a hyperbolic orbit; provisional
    elements, so marked); Jupiter and Saturn 5.9′ apart from Rome at dusk (the closest
    since 1623, by a scan from 1623 to 2020). Place labels match the city list's nearest
    city and the zone.
  - Unit tests: the codec (13), places from views (3). e2e (`tests/e2e/views.spec.ts`, 6
    tests, in CI's list): a link opens its view and the address bar keeps it across a
    reload; the share box's defaults and link; a saved view survives a reload and is
    deleted; the eclipse moment opens with Findlay's place, the stored place untouched,
    and the place panel goes back to it; the conjunction from the panel puts Jupiter and
    Saturn within 17 px of the centre and 33 px apart (5.95′ at 1.5°); in the sky view the
    address bar holds the look and not the user's place.
  - Reviewed in screenshots: the panel at 1280 × 800 and 390 × 844, a saved view, the
    eclipse moment (the umbra over Ohio, "Findlay · for this view", 15:12:35 EDT), the
    place panel's notice, the conjunction from Rome in twilight with four moons.
  - Found on the way: from the ground the software GPU draws 0.2 frames/s at 1280 × 800
    and a click waits on the frames (57 s; 24 s at 800 × 500): e2e tests click in space or
    in a small window with the air hidden (CLAUDE.md). A total eclipse seen from the ground
    shows a black sky without a corona: that moment is a view from space until both exist
    (ROADMAP, M2 backlog).

## M4 Ship quality — exit criteria met 2026-12-13

Quality tiers and trials on real devices wait for devices (Next, below).

### Done

- **Installable, offline after the first visit (2026-12-13).** `vite-plugin-pwa` writes the
  web manifest (name, icons any and maskable, standalone, black) and a Workbox service
  worker; `app/pwa.ts` registers it and `ui/PwaNotice.tsx` says when the app works offline
  or a new version is ready (ARCHITECTURE.md, "Offline (service worker)").
  - What is kept at install: 70 files, 10.2 MB: the code (1.9 MB with both workers), its
    fonts (255 KiB), the data (5.2 MB: the city list and the belts' 2.3 MB included) and
    every body's first map (2.5 MB). Larger maps are kept as they are first used, from the
    first visit on (the worker takes the page over when it activates), in a cache named
    after the maps' contents: their file names never change, so a changed map gets a new
    cache, and the app deletes the old ones.
  - Verified: `tests/e2e/offline.spec.ts` (25 s, in the CI list): Chrome reports no
    installability problem but the one any automated (incognito-like) window has, and
    the manifest parses without errors; the files above are kept and a larger map is
    kept once used; with the network off, a file never kept fails and the kept map
    loads; a reload offline boots, is served by the worker, draws Earth with its 1024 px
    map, finds Vienna as "wien" and computes Today. Built with the Pages base
    (`VITE_BASE=/SOL/`), the icon and manifest links and the worker carry it.
  - Checked by hand on a copy of the build: the "works offline" line appears about 5 s
    after the first load and goes after 8; with the worker file changed, a reload offers
    the new version, and Reload activates it and comes back to the same view. Screenshots
    at 1280 × 800 and 390 × 844 (on a phone the line covers the open panel's foot until
    it goes or is closed).
  - Found on the way: a map that failed to load was asked for again every frame (now left
    alone for a minute, the next smaller one tried; 2 unit tests); the fonts were not
    kept (no pattern for woff2); a large map seen on the first visit was not kept, as the
    worker only controlled later visits; Chrome's "Failed to load resource" console error
    does not name the file, so the e2e helpers now add its URL; the notice's live region
    now stays in the page (screen readers can miss a region that arrives with its text).
  - An open app looks for a new version hourly. Not yet tried on a real phone.
- **Dynamic resolution and size budgets (2026-12-13).**
  - `render/dynamicResolution.ts`: the share of the device's pixels drawn follows the frame
    rate (ARCHITECTURE.md, "Rendering"): levels 1, 0.8, 0.64 and 0.5 each way, down below
    25 frames/s and up above 50, judged on the median of each second's frames, not in the
    first two seconds after a start or a tab's return. 9 unit tests, among them: a smooth
    60 or a steady 30 frames/s moves nothing; a frame whose cost is all in its pixels
    settles at the level that makes it fast enough, without going back and forth; one
    frame in three taking 200 ms moves nothing; a slow start (shaders compiling) moves
    nothing; 2.9 s frames (the sky view on a software renderer) reach the floor.
  - `res=0.5` fixes the resolution; `debug=1` (every e2e test) implies `res=1`, so no
    pixel comparison moves. The badge beside the help button shows the share drawn when
    it is below full.
  - `scripts/check-budgets.ts` (`pnpm budgets`, run by CI after its build): the main
    bundle 467 KiB gzipped (budget 500), styles 5.5 (8), the orbit worker 98 (110), the
    events worker 47 (55), what the service worker keeps 9.7 MiB (11).
  - Quality tiers are not built: which costs matter on a phone (belt dots, MSAA, the air)
    needs measuring on phones first (ROADMAP).
- **The phone layout (2026-12-13).** `ui/Toolbar.tsx` (out of Shell.tsx): 760 px wide or
  less (`ui/useMediaQuery.ts`), the toolbar keeps search, views, More and the camera
  modes, two rows beside the clock where it took four. More opens the scale, the layers,
  units, info, help and the renderer's badge: a disclosure (`aria-expanded`), which Escape
  closes, giving the focus back, and a press elsewhere closes, going on to what was
  pressed. At 380 px or less the time bar shows a calendar in place of the date (the
  clock shows it; the button keeps the date as its name), the clock is 20 px and the
  controls are a little tighter.
  - Verified: `tests/e2e/phone.spec.ts` (3 tests, 1.2 minutes, in the CI list). At 390 ×
    844 with touch: two rows; More opens, a layer toggled in it stays open, Escape closes
    it with the focus back on More, a tap on Views closes it and opens Views. At 375, 360
    and 320 px: no toolbar control over the clock's text (measured as text: a line's box
    is as wide as the longest), a press between the toolbar's controls reaches the scene,
    every time-bar control inside the bar and "Now" wholly in view; the calendar opens the
    jump to a date. At 1280: no More. Screenshots at 320, 360, 375 and 390 px, 740 × 360
    (landscape), 761 and 1280 reviewed.
  - Found on the way: at 360 px (most Android phones) the time bar ran 14 px past its end,
    at 320 px 54, cutting "Now" off; on phones the toolbar's icon buttons had no names for
    screen readers (the labels were `display: none`, now hidden from sight only); the
    toolbar's empty space, where its rows wrap, caught presses meant for the scene.

- **Accessibility review (2026-12-13).**
  - axe (`@axe-core/playwright` 4.14: WCAG 2.2 A and AA, and axe's best practices) finds
    nothing in Earth's info, Today, search, help, views, the place, no panel, the sky view
    (the air and ground hidden: axe reads the page, not the picture) and a 390 × 844 phone
    with More open (`tests/e2e/a11y.spec.ts`, 7 tests, 1.7 minutes, in the CI list). It
    found two problems: the time controls lay outside every landmark, and each dialog's
    `<header>` counted as a second banner. The landmarks are now the clock (banner), the
    toolbar (navigation), the view (main), the panel (complementary), and the readout and
    the time controls (regions).
  - Contrast: over a canvas behind translucent panels axe can only say "undecided", so
    `tests/e2e/contrast.spec.ts` (local: it reads pixels) measures it. It draws the page
    again with all text transparent. For each run of text it takes the brightest pixel in
    the run's box, the brightest 2 % aside (a star, an edge), and checks the run's colour
    against it. A line half scrolled out of its panel is left out: its box holds what lies
    past the panel's edge. It covers the Moon filling the view and Earth's limb behind the
    clock at 1280 × 720, and the Moon on a phone with More open (2 tests, 1.8 minutes).
    None is below 4.5:1.
    - Lowest per view: over the Moon, the renderer's badge at 4.89:1 (of 73 runs); over
      Earth's limb, the readout's "rel. Sun" at 5.38:1 (of 75); over the Moon on the
      phone, "Views" at 6.25:1 (of 49).
    - Before the fixes, the faintest ink (#6f7a86) was 4.48:1 on the panels' own colour.
      Over a bright limb the clock's and the readout's secondary lines, the place button
      and the renderer's badge also fell below 4.5:1.
    - Now the faintest ink is #8a96a2 (6.5:1 on the panels' colour) and the panels are
      darker (0.82 opaque, the info panel 0.88). Text over the scene without a panel uses
      the second ink. The place button and the badge sit on dark pills.
  - Found measuring it: in Chrome and Firefox the production build's panels had no blur
    and no shade. Given `backdrop-filter` then `-webkit-backdrop-filter`, Lightning CSS
    (Vite 8's minifier) kept only the prefixed one, which those browsers ignore. With the
    prefixed form first, the built CSS has both. Checked in this Chromium: a
    `brightness(0.5)` backdrop over white reads 128.
  - Keyboard: search, help, views and the place keep Tab inside while open and give the
    focus back to what opened them (`ui/useModalFocus.ts`). Checked by hand on all four;
    the spec covers help and search. The search button announces its shortcuts
    (`aria-keyshortcuts`).
  - Screen readers: the canvas is hidden from them. A sentence in the view
    (`SceneDescription` in Shell.tsx) gives the body, what the camera does and the scale,
    or in the sky view the place. The spec checks it as the body, the mode and the scale
    change.
  - Motion: `app.reducedMotion` reads the system setting when it is used, and a change
    sets the camera's and the sky view's inertia at once. Tested with the setting turned
    off (a flight to Mars) and on again (a cut to Jupiter).
  - Touch: with a coarse pointer the help lists the gestures (drag, pinch, two fingers up
    or down, tap) before the keys.
  - Not done: a real screen reader (VoiceOver, TalkBack, NVDA), which needs the devices.

### Next

Real devices (iOS Safari, Android Chrome, desktop Safari and Firefox), with a screen reader
on each; then quality tiers, from what the phones measure. These wait for the devices.

## M5 Precision tier — done 2026-12-13

### Exit criteria

| Criterion                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P-tier tests ≤ 1 m vs DE440   | `tests/accuracy/precision.test.ts` (31 tests): against the DE440 vectors every tier is measured with (jplephem, 124 epochs, 1900–2100, rounded to 0.1 m) every body is within 8.4 × 10⁻⁵ km, that rounding; against JPL Horizons (DE441), Mercury, Venus and Earth within 9.9 × 10⁻⁵ km and the geocentric Moon within 3.5 m; against jplephem, unrounded, at 160 instants (chunk and record edges, 86 ms either side), 1.2 × 10⁻⁶ km and 2.8 × 10⁻¹⁴ km/s. Tolerances: `ephemeris.precision`. |
| The app uses them             | `tests/e2e/ephemeris.spec.ts` (CI): only the manifest and the clock's chunk are fetched at start; the browser's positions match jplephem's within 2 mm; a jump to 1997 fetches that decade's chunk and, with the clock stopped, the Moon drawn becomes DE440's; 1650 is astronomy-engine's, and the information panel says so.                                                                                                                                                                 |
| Offline, the present decade   | `tests/e2e/offline.spec.ts`: the install keeps the manifest and the present chunk, no other; after an offline reload, today's Moon comes from DE440.                                                                                                                                                                                                                                                                                                                                           |
| Scheduled data-refresh Action | `.github/workflows/refresh-data.yml`. Its steps were checked here (shell syntax, a dry run of the pull-request step, the rebuild from cached inputs changing nothing); it has not run on GitHub yet.                                                                                                                                                                                                                                                                                           |

### Done

- **Chunks** (`orrery-pipeline de`, `pipeline/src/orrery_pipeline/de/chunks.py`;
  ADR-0003's notes; format in ARCHITECTURE.md). DE440's own records, cut into 3680-day
  chunks: 21 files from 1890-04-15 to 2101-11-15, 751,024 bytes each, 15.0 MiB in all,
  with a manifest (SHA-256s of the chunks and of de440s.bsp). 12 segments: the Sun,
  Mercury, Venus, the EMB, the Moon from the EMB, and the Mars to Pluto barycentres.
  Earth and the geocentric Moon follow from the Moon by EMRAT; Earth's own segment agrees
  with that to 1.05 × 10⁻¹² km. `pipeline/tests/test_de_chunks.py` (6 tests): the format
  round-trips and refuses bad files; the shipped chunks match the manifest; records join
  up (< 10⁻⁵ km, < 10⁻¹² km/s); the Python evaluator reproduces jplephem (< 2 × 10⁻⁶ km).
- **Edge fixture** (`fixtures/de440_exact.py` → `tests/fixtures/de440/exact.json`):
  jplephem's states, unrounded, at 160 instants: the first and last covered, two chunk
  edges and Moon record edges each 86 ms either side, and seeded random instants.
- **Evaluator** (`src/ephemeris/providers/de440.ts`): parses a chunk (DataView, so any
  alignment), evaluates the Chebyshev recurrence and its derivative. Forming the time
  within a record as jplephem does (whole days first, the day fraction last) took
  Mercury's error from 1.1 mm to 0.02 mm.
- **Loading** (`src/app/precision.ts`, 6 unit tests): the manifest, then the clock's chunk
  and the next one near an edge (2 %, or 30 s at the clock's rate); four held, least
  recently needed dropped; a failure retried after a minute, unreported offline. A
  chunk's arrival clears the composite's memoised states (`invalidate()`). Removing that
  call makes the e2e test fail: the panel keeps "astronomy-engine" with the chunk in.
- **What it changes**: at 1997-06-01 astronomy-engine places Earth and the Moon 1,333 km
  from DE440's barycentric places, together; seen from Earth its Moon is 10 km (0.38″)
  off, Mars 2.8″ and Jupiter 5.9″. The information panel names the source ("JPL DE440",
  "Tier P · numerical integration").
- **Offline**: the service worker keeps the manifest and the build's decade (and its
  neighbour within 2 % of an edge), 0.7 MiB; others as used, in `orrery-de440-<hash>`,
  which `app/pwa.ts` replaces when the manifest changes. Offline 10.5 of 11 MiB; main
  bundle 471 KiB gzipped (+4 KiB).
- **Stable rebuilds**: rebuilding on another day rewrote every generated file, though only
  its date changed (fixtures, TypeScript tables, the small-body elements). A rebuilt text
  file now keeps its date unless its content changed (`pipeline/src/orrery_pipeline/
stable.py`, 5 tests). Checked by rebuilding everything from the cached inputs: every
  file came out unchanged, its earlier date kept.
- **Monthly refresh** (`.github/workflows/refresh-data.yml`): `scripts/fetch-assets
--force --regenerate` (now with the `de` step), then, if anything changed, `pnpm check`,
  the pipeline's checks, the build and its budgets; their results go into a pull request
  from `data-refresh` (one at a time), and CI is dispatched on the branch, since a pull
  request opened with the workflow's token starts no workflow. Needs "Allow GitHub
  Actions to create and approve pull requests" in the repository's settings.
- **Cut**: n-body orbits for named small bodies (ROADMAP.md, Cuts): the reference vectors
  at hand cannot prove them over two centuries.

### Next

The final report is written ([docs/final-report.md](docs/final-report.md)). Next: real
devices (M4), the refresh workflow's first run on GitHub, then the upgrades it proposes
(ROADMAP.md, "Next").

## Upgrade 4: the night sky's missing light — done 2026-12-18

ADR-0014. Gaia, the papers and Pioneer's original data could not be reached from the
build sandbox; the deviations from the final report's plan are below.

- **Zodiacal light** (`core/optics/zodiacal.ts`, `render/diffuseSky.ts`): Leinert et al.
  (1998)'s Table 17 (from EXOSIMS, checked against skysim's transcription), log-bilinear,
  reddened by their eq. 22, near Earth's orbit only. The eight blank cells within about
  15° of the Sun are extrapolated along each row (provisional).
- **The Milky Way** (`pipeline/.../data/milkyway.py` → `public/data/milky-way.bin`,
  139 kB; `core/optics/milkyWay.ts`): where the light lies from AT-HYG (to V ≈ 11; Gaia's
  maps were out of reach), how much from Pioneer 10 (Table 35, via the twilight
  repository's transcription), less the stars the app draws that Pioneer kept. The
  Magellanic Clouds from HyperLeda's photometry (OpenNGC) as exponential disks.
  - Accuracy (`tests/accuracy/milkyWay.test.ts`): 870 cells within 0.11 % of Pioneer's
    (mean 0.02 %); the Small Cloud's cell 1.003 of Pioneer's from the photometry alone;
    the Large Cloud's 0.737 (Pioneer's cell holds about twice HyperLeda's light; a
    second, independent transcription of Table 35 agrees on it, 213). Double counting:
    the map's excess at the drawn stars regressed on their own light, slope 0.0019; the
    same test with the stars brighter than V = 4.5 put back into the map gives 0.958.
  - The two transcriptions of Table 35 differ in 4 of 872 cells, by 2–3 units.
- **Shaders against their twins** (`tests/e2e/diffuse.spec.ts`, `night.spec.ts`): the
  zodiacal light and the Milky Way (towards Carina) in space within 0.54 levels on WebGL 2
  and WebGPU; through the air from the ground, dimmed by it, against the twin.
- **Earthshine** (`sim/planetshine.ts`, `render/bodyMaterial.ts`): the planet's magnitude
  seen from the moon against the Sun's; Earth's magnitude law is now Mallama & Hilton
  (2018)'s phase polynomial (also in the information panel). `tests/e2e/earthshine.spec.ts`
  (flat Moon map, Earth's phase 25°): the dark side within 0.55 levels of a twin written
  from the published formula, over 38,671 pixels, both back-ends. Checked only against
  that law, which is fitted to earthshine measurements, not against separate photometry.
- **Reviewed in screenshots**: the Milky Way over Paranal on a moonless night. From
  Paris on 2027-03-10 (a 6 % crescent 12° up), the crescent sets the exposure and the
  earthshine falls below one 8-bit level, as in a single photograph; the eye would see it.
- Not part of CI's list (pixel tests, like `exposure.spec.ts` and `night.spec.ts`).
- Full e2e suite on the earthshine commit's build (2026-12-18, 2 workers): 100 of 101
  passed in 44.4 minutes, the new specs among them on both back-ends. The one failure, the
  offline test, fails the same way on the last commit CI passed: reloaded offline, the app
  asked for Earth's 2048 and 4096 px maps, which are cached only once used, and the browser
  logged their failed fetches. How large Earth is drawn there follows the date (readable
  scale sizes it by where the Moon is), so it passed on 13 December. The app falls back to
  the 1024 px map, as designed; the test now allows those fetches and still requires the
  kept map to load.
- Found on the way (pre-existing): a tiny, overexposed, fully lit Earth (seen from
  1.5 × 10⁶ km above the subsolar point) drew black. Fixed 2026-12-24: layers each at the
  half-float clamp added to +Inf, which ACES turned into NaN; the output and meter passes
  now clamp what they read (`render/postprocess.ts`; test in `tests/e2e/exposure.spec.ts`).

## Astrology, as coordinates — added 2026-12-18

Asked for by the user, outside the five upgrades. ADR-0015: astrology is shown as a
convention for naming places in the sky, beside the constellations the bodies are really
in, with no interpretations or forecasts.

- **Core** (`src/core/astrology/`, pure): the twelve signs, tropical (from the true
  equinox of date) or sidereal (Lahiri, as Swiss Ephemeris defines it: 23°15′0.658″ on
  1956 March 21 plus the IAU 2006 precession in longitude, applied to the mean equinox);
  the ascendant and midheaven; Placidus, whole-sign and equal houses (Placidus has no
  answer beyond about 66° of latitude, and the panel says so); aspects with the usual
  orbs; the mean lunar node.
- **The chart** (`sim/chart.ts`, `ui/ChartPanel.tsx`): the information panel's third tab
  (A), for the view's moment and place: the Sun to Pluto and the node with sign, degree,
  house, retrograde motion and the constellation each is in (from the events worker); the
  ascendant, midheaven, twelve cusps and aspects. Positions are apparent (light time,
  aberration, nutation) from the same ephemerides as the rest of the app. A link carries
  it (`chart=sidereal,whole-sign`).
- **The zodiac in the sky** (`sim/zodiacBand.ts`, Y or the toolbar's Zodiac): the band
  8° either side of the ecliptic of date, its 30° divisions and the signs' names, beside
  the constellation figures, so the gap between sign and constellation shows.
- **Accuracy** (`tests/accuracy/astrology.test.ts`, fixture
  `pipeline/.../fixtures/astrology_reference.py`, 36 charts at 12 places, 1900–2100):
  longitudes within 0.35″ of Skyfield's apparent places from DE440, the sidereal time
  within 0.002″ of Skyfield's, the angles and Placidus cusps within 0.0002″ of ERFA's
  obliquity and nutation with independent solvers (vectors for the angles, bisection for
  Placidus), all given the same ΔT. On the app's own ΔT the ascendant moves by up to 124″
  (2097, where the two ΔT forecasts part by 5 s). Swiss Ephemeris (AGPL) was not used for
  code or tests; the Lahiri value follows its documentation but is not compared with it.
- **e2e** (`tests/e2e/chart.spec.ts`, on CI's list; a zodiac test in `sky.spec.ts`; the
  chart in the axe test): seven bodies' signs within 1.4′ of astronomy-engine's apparent
  ecliptic longitudes, the ascendant and midheaven from its sidereal time, the sidereal
  shift, whole-sign cusps and the link; the band's names within 0.5 px of where the
  ecliptic of date falls.
- Bundle: main 478.7 KiB of 500 (4.3 KiB more).

## Birth chart readings — added 2026-12-20

Asked for by the user ("an in-depth astrological reading for a given birthday and time"),
reversing ADR-0015's "no interpretations" (ADR-0016). The answer to the request said first
that readings have no predictive validity (Carlson 1985) and would be labelled as a
tradition; the reading says so too.

- **Composer** (`core/astrology/reading.ts`, pure, deterministic): overview (big three,
  chart ruler, elements and modalities, stelliums), each planet by sign, house and
  retrograde motion, the ascendant, the outer planets as a generation, the Midheaven and the
  North Node, the twelve tightest aspects, and a note on what it is.
- **Library** (`core/astrology/text/en/`, about 470 original texts, 66 kB, 25 kB gzipped in
  a lazy chunk with the dialog): tests check every placement has a text naming the right
  sign or house, and that none forecasts health, death or fortune.
- **Birth time** (`sim/reading.ts`, `wallToUtcCandidates` in core/place/zone.ts): read in the
  birthplace's zone; skipped times refused, repeated times either way, a UTC offset can
  override (pre-1970 zone data). Unknown time: noon, no angles or houses, a planet's change
  of sign that day given both ways.
- **Dialog** (`ui/ReadingPanel.tsx`, from the Chart tab): date, time or "unknown", city,
  UTC offset; the reading; "Show this sky". Birth details are never stored or put in the
  address bar (the e2e test checks).
- Tests: 15 unit tests; `tests/e2e/reading.spec.ts` (on CI's list): London, 1990-07-14
  15:30 BST, the big three against astronomy-engine; New York's skipped and repeated hours;
  axe on the dialog with a reading shown. Main bundle 479.3 KiB of 500.

## Upgrade 5: point the phone at the sky — done 2026-12-24

- **Orientation** (`core/orientation/device.ts`, pure): the W3C frame (Earth = Rz(α)·Rx(β)·Ry(γ)
  times the device), the back camera's direction and the screen's up for any screen angle,
  in east–north–up. Unit tests: flat, upright, facing west, tipped back, landscape, random
  angles stay orthonormal.
- **True north** (`core/geomag/wmm.ts`, generated `wmm2025.ts`): the World Magnetic Model
  2025 (degree 12, valid 2025–2030), from two copies that must agree on every number
  (`pipeline/…/tables/wmm.py`). Against NOAA's 100 test values: components within
  7.2 × 10⁻⁴ nT, declination and inclination equal to the printed digits.
- **Sensors** (`app/pointing.ts`): Android's `deviceorientationabsolute`; iOS's
  `webkitCompassHeading`, after its permission prompt; elsewhere a relative heading with a
  note to line it up by dragging. No readings within 2.5 s: a note says the device does not
  report its orientation. The view (`sim/sky.ts`) slerps to the phone's frame; a sideways
  drag turns the compass; "Align" lines it up on the Moon or a bright planet within 20° of
  the centre; letting go levels the view where it faces.
- Tests: 22 unit and accuracy tests; `tests/e2e/pointing.spec.ts` (on CI's list): true north from the
  declination, a tipped and rolled phone where the model points it, the drag offset, Align
  on the Moon, stop and leave the sky. Not yet tried on a real phone (upgrade 1).

## Upgrade 2: the moons at JPL's precision — done 2026-12-24

- **Measured first**: the theories against JPL's ephemerides over 1890–2101 were off by
  290–710 km (L1.2, the Galilean moons), 610–3760 km (TASS 1.7; Hyperion 12 080 km) and
  960–2340 km (GUST86); Mars's moons by 18–25 km (mar097 samples).
- **Data** (`pipeline/…/de/spk_slice.py`, `de/moons.py`): jup365, sat441 and ura111 from
  GitHub mirrors pinned by commit (Git LFS pointers give size and SHA-256). Only the records
  over 1890–2101 are fetched, by range requests, into sparse copies (412 MB of 1.96 GB). The
  jup365 copy matches Horizons to 5 cm. Each moon, from its planet's centre, is fitted with
  Chebyshev series per DE440 chunk, float32, within 1 km on 4N points per interval: 21
  chunks, 55 MiB. ura111 covers 1900–2100, so the first and last chunks leave Uranus's
  moons out.
- **App** (`ephemeris/providers/jplMoons.ts`, a second `PrecisionLoader`): tier P before
  the theories, a decade fetched with DE440's; the service worker keeps a decade once
  used. The panel says "JPL satellite ephemerides".
- Tests: `tests/accuracy/moons.test.ts` (22 + 2: every moon within 0.80 km of JPL at
  2786 samples, chunks meet within 0.44 km, velocities, the theories' errors as
  tolerances, Mars's included from mar097 samples); a loader unit test; the e2e test in
  `ephemeris.spec.ts` (CI's list): only that decade's chunk fetched, Io, Titan, Hyperion
  and Oberon within 1.7 km of JPL in the browser; 4 pipeline tests.
- Found on the way: the eclipse-core e2e test (local) had grown from 2.4 to 3.3 min with
  the night sky's layers, past its limit; marked slow. Headless Chromium now has
  `DeviceOrientationEvent.requestPermission` and refuses unless the sensor permissions are
  granted; the pointing test grants them.

## Upgrade 3: asteroids and comets at JPL's precision — done 2026-12-24

- **Network**: JPL's and the Minor Planet Center's hosts were added for this repository
  (a personal cloud environment named after it, approved by the owner); the Horizons API
  (`ssd.jpl.nasa.gov/api/horizons.api`) and SBDB (`ssd-api.jpl.nasa.gov/sbdb.api`) answer.
- **Measured first**: the two-body orbits against Horizons over 1890–2101 were off by
  0.2–0.8 AU (Ceres to Pallas), 2.3 AU (Bennu), 3.7 AU (Halley), up to 41 AU (Borisov).
- **Data** (`pipeline/…/de/smallbodies.py`): Sun-centred ICRF positions from Horizons,
  daily, hourly near small perihelia and close passes (found by timescale, and wherever a
  23-day segment would not fit: Bennu's and Halley's Earth passes); least-squares
  Chebyshev records in segments that tile each DE440 chunk, float64, to 0.5 km on the
  samples. Checked at 2578 other instants: 0.418 km at worst (Halley). 21 chunks, 2.2 MB;
  Bennu from 1900 (its trajectory's start); every source's solution is in the manifest.
- **App** (`ephemeris/providers/jplSmallBodies.ts`, a third `PrecisionLoader`): tier P
  before the two-body orbits; the present decade's chunk is kept at install (offline
  budget 11,087 of 11,264 KiB). The panel says "JPL Horizons (orbit solution integrated)".
- **Orbit lines**: sampled from the two-body elements, a line missed its body by up to
  1.8 AU (Halley at its 1910 perihelion; Bennu and the large asteroids by 2–160% of their
  distance far from their epochs) and spiked out to it, since the body's place is a vertex
  of its line. Where a chunk places a small body, the line is now the osculating conic
  through that place (`OrbitJob.conicOnly`), within 5 km of Horizons' path near Halley
  (src/sim/orbits.test.ts).
- **Refresh**: `scripts/fetch-assets --force --regenerate` (the monthly workflow) asks
  Horizons again.
- 3I/ATLAS's elements are SBDB's solution 55 (full precision), no longer provisional; its
  Mars moment is checked against the Horizons chunk (29 million km, as it says).
- **CI**: the moons commit's run failed one e2e test on a slow runner (every test 1.7 times
  its last time): `views.spec.ts` "a moment opens with its own place", 3.1 minutes of its 3
  on both tries (2.2 the run before). It and `place.spec.ts`'s typed coordinates (2.8 of 3)
  now have the slow budget, and the e2e jobs may run 60 minutes (that shard took 37.1).
- Tests: `tests/accuracy/smallBodies.test.ts` (21: fit, joins, velocities, refusals,
  fallbacks, the two-body orbits' errors as tolerances); 6 pipeline tests; the e2e test in
  `ephemeris.spec.ts` (Hyakutake's perihelion decade) and the offline test (Ceres from the
  install's chunk).

## The copper Moon — done 2026-12-25

- **Model** (`core/optics/umbra.ts`, ADR-0020): rays grazing Earth traced through the US
  Standard Atmosphere 1976 with Edlén's refractivity (66′ of bending at the ground), dimmed
  by the catalogue's molecules, aerosol and ozone plus a background stratospheric aerosol
  and a cloud screen (both provisional); the light at each depth in the shadow integrated
  over the ring of air and the Sun's limb-darkened disk. Earth occults with 80 km of air.
- **App**: `bentLight` in the body shader, a 512-sample table per receiver built on
  demand; points take the bent light's magnitude and colour. A curated moment: the total
  lunar eclipse of 7 September 2025.
- **Measured**: the Moon's centre at greatest eclipse gets 2.8·10⁻⁵ to 2.7·10⁻⁴ of
  sunlight over NASA's 166 totals of 1901–2100 (9 to 11.5 magnitudes below the full Moon),
  red over green 6 to 30; the umbra's visible edge 1/57 of its radius outside the plain
  one (eclipse timings: 1/85 to 1/50). Not modelled: volcanic aerosol, which darkens real
  eclipses up to a hundredfold.
- Tests: `core/optics/umbra.test.ts` (13: the standard atmosphere, refractivity, bending,
  energy, the airless limit, the cutoff, colours, the edge, the table); the accuracy test
  over NASA's totals; the moment's claims; the e2e test of 2025-03-14 (pixels against the
  twin, the point's magnitude).

## The belts from the Minor Planet Center — done 2026-12-26

- **Data**: MPCORB.DAT from the MPC (now reachable; 1,604,103 orbits), in place of astorb's
  2013 snapshot. Kept: at the standard epoch (2026-06-09), the MPC's uncertainty U ≤ 5, an
  H, 0 ≤ e < 0.995, not a catalogue body; 1,442,531 pass, and the brightest 150,000 ship in
  the same two tiers and format (H ≤ 15.66). Tier 0 holds 4,651 Trojans and 4,013
  trans-Neptunian objects. MPCORB's header ships as `public/data/belts-mpcorb.txt`.
- **Policy**: the tiers are rebuilt when the MPC moves its standard epoch (about every 200
  days) or with `--force`, so the monthly refresh does not churn 2.4 MB of binaries.
- **Measured** (tests/accuracy/tolerances.ts): Ceres, Pallas, Juno, Vesta against Horizons
  within 0.009° a year from the epoch, 1.50° at 13 years (from 2013's elements: 1.42° and
  2.50° over the same years); Bennu 0.074°; Pluto 169″ within 10 years; the Trojan swarms'
  centres within 13.8° of L4 and L5 over 1900–2100 (tolerance widened from 15° to 20°).
  Float32 against the twin: 48,068 km at most (a 2,660 au orbit, e = 0.986, in 2050),
  629 km for the main belt now; the bound is 60,000 km (was 25,000).
- README's two belt images retaken (1600 × 950, 2026-12-26): the Kuiper belt is visibly
  fuller.

## Mars's moons, Triton and Charon at JPL's precision — done 2026-12-26

- **Data**: NAIF's server is reachable now. mar099 (Phobos, Deimos), nep098 part 1
  (Triton) and plu060 (Charon) are fetched in part by range requests (250, 73 and 21 MB),
  pinned by size and NAIF's MD5; every range answer must give the pinned length. Each
  file's moons match Horizons, which reads the same files, within 7.7 × 10⁻⁷ km at a dozen
  epochs; the pipeline refuses a file more than 1 m off. mar097 is no longer used.
- **Chunks**: Triton (40-day intervals) and Charon join the main set: 57.1 MiB, 2.1–2.8 MiB
  a decade. Phobos needs 1.25-day intervals of 36 coefficients (its eccentric 7.7-hour
  orbit): 1.2 MB a decade at 1 km, whatever the interval. Mars's moons are a set of their
  own (`public/data/mars-moons/`, 30.2 MiB, 1.44 MiB a decade), fetched by a third loader
  only while the focus is Mars, Phobos or Deimos; the service worker keeps both sets once
  used. Fits within 0.83 km per axis (Titan) at 3761 samples of 21 moons.
- **Masses**: the catalogue's Charon mass (105.54, derived from DE440's system and Horizons'
  Pluto) put Pluto's centre 11.7 km from plu060's; plu060's masses bring it to 0.40 km.
  Neptune's centre is within 0.10 km. Both are now accuracy tests.
- **Fallbacks**: Charon's place from Pluto's rotation model trailed plu060 by 1.42°; its
  phase is now calibrated like Triton's (1.283°, fitted on 1900–2000, RMS 0.084°, within
  0.44° on 2000–2100; `tables/calibration.py`, checked by pytest): 588 → 150 km. Triton's
  model, calibrated on nep097, is 949 km from nep098 at worst; its mean phase is right, so
  a new constant would not help. Mars's theory is 17 km from mar099 (25 from mar097).
- Tests: the accuracy suite's fit, joins, velocity and theory tests cover both sets; a test
  that the sets share DE440's decades and refuse each other's chunks; the planet-centre
  test; loader unit tests (a loader nothing asked is settled and fetches nothing; the Mars
  set); the e2e moon test now flies to Phobos and checks that only then its chunk comes,
  and compares Triton, Charon, Phobos and Deimos with JPL in the browser; pipeline tests
  for both sets.

## Environment notes

- Primary hosts (ssd.jpl.nasa.gov, hpiers.obspm.fr, maia.usno.navy.mil, SIMBAD, …) are
  blocked in the build sandbox; data came from mirrors pinned by commit and was checked
  against independent sources (DE440s reproduces Horizons DE441 to < 4 m for the Moon,
  0 km for planets; HYG positions checked against Yale BSC5). `scripts/fetch-assets
--force` refetches from primaries where the network allows.
- Headless Chromium: WebGL 2 runs on SwiftShader, Chromium's software fallback; WebGPU
  needs ANGLE on Vulkan too (`--use-angle=vulkan --use-vulkan=swiftshader`), else Chrome
  destroys the device after the first frame. Both are set per project in
  `playwright.config.ts`.
- The build sandbox wraps headless Chromium and drops `--use-angle=swiftshader` from its
  command line, so the suite was only ever run here without it. Stock Chromium on CI
  honoured it, moved all drawing onto SwiftShader, and CI's first e2e run timed out. The
  switch is gone from the config; `CHROMIUM_KEEP_GL_SWITCHES=1` keeps such switches here,
  to reproduce CI.
- Vite 8 refuses a second `vite preview` for the same project while one is running; stop
  stray preview servers before `pnpm test:e2e`.
- GitHub's free runners (2 cores, 4 threads, no GPU) draw the app about five times slower
  than this sandbox (4 cores): 0.6 against 2.8 frames/s at 1280 × 800, and 11.5 against
  2.5 s per screenshot, whatever the graphics switches (measured 2026-12-07 with a probe
  workflow that tried ten sets). WebGPU starts there on SwiftShader, then its device is
  lost ("A valid external Instance reference no longer exists") and the app rebuilds on
  WebGL 2. The full suite on two workers timed out at 45 minutes, so CI runs the
  functional tests (`pnpm test:e2e:ci`, one worker; then 15 tests in 5 minutes) and the
  rendering suite runs here. A slow machine also exposed a fragile test: from 10 AU Earth
  lies 45 px from the Sun, and before the exposure had adapted, the glare there was
  brighter than half of Earth's peak and moved its measured centre 3.4 px; the placement
  test now switches the glare off.
- Runners vary too. On 2026-12-13 the functional list (then 40 tests), which had taken 18
  minutes, ran 1.6 times slower throughout on another runner and was stopped at the job's
  30 minutes, its slowest test (the time controls, 2.4 minutes before) past its own
  three. CI now runs the list in two shards side by side (40 minutes each), and that
  test runs in an 800 × 500 window with the slow budget.
