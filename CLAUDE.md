# CLAUDE.md — handoff for AI sessions

Read this first, then [PROGRESS.md](PROGRESS.md) (current state) and
[ARCHITECTURE.md](ARCHITECTURE.md) (module map, how to add a body or a feature).
[PLAN.md](PLAN.md) and [docs/adr/](docs/adr/) explain why things are the way they are.

## Commands

| Task                          | Command                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Install                       | `pnpm install`                                                               |
| Dev server                    | `pnpm dev`                                                                   |
| All checks (CI equivalent)    | `pnpm check` (typecheck + lint + format + test)                              |
| Unit + accuracy tests         | `pnpm test`                                                                  |
| Accuracy tests only           | `pnpm test:accuracy`                                                         |
| Print measured errors         | `ACCURACY_REPORT=1 pnpm vitest run tests/accuracy --reporter=verbose`        |
| Visual / e2e tests            | `pnpm test:e2e`                                                              |
| e2e tests CI runs             | `pnpm test:e2e:ci` (functional tests, WebGL 2, one worker)                   |
| Production build              | `pnpm build` then `pnpm preview`                                             |
| Pipeline: fetch raw data      | `scripts/fetch-assets` (`--force` refetches; log in `.cache/raw/`)           |
| Refresh all data, see diff    | `scripts/fetch-assets --force --regenerate`                                  |
| Pipeline: regenerate tables   | `cd pipeline && uv run orrery-pipeline tables`                               |
| Pipeline: regenerate fixtures | `cd pipeline && uv run orrery-pipeline fixtures`                             |
| Pipeline: DE440 chunks        | `cd pipeline && uv run orrery-pipeline de` (needs `.cache/raw/de440s.bsp`)   |
| Pipeline: JPL moon chunks     | `cd pipeline && uv run orrery-pipeline moons` (fetches ~760 MB of slices)    |
| Pipeline: small-body chunks   | `cd pipeline && uv run orrery-pipeline smallbodies` (asks JPL Horizons)      |
| Pipeline: rebuild the belts   | `cd pipeline && uv run orrery-pipeline data --only belts --force`            |
| Pipeline checks               | `cd pipeline && uv run ruff check && uv run mypy src tests && uv run pytest` |

## Invariants — never break these

1. **Positions are float64 on the CPU, in kilometres, ICRF axes.** Never store a world
   position in a `Float32Array`, a three.js `Vector3` that lives across frames, or a GPU
   buffer. The GPU only sees positions relative to the camera (floating origin), computed
   in float64 and rounded once. One documented exception: the minor-planet belts
   (ADR-0012) move 150,000 dots on the GPU in float32 from orbital elements, within a
   bound that `tests/unit/belts.test.ts` checks. Nothing else may follow that pattern
   without an ADR of its own.
2. **Time is a two-part Julian date** (`JulianDate {jd1, jd2}`) carried as an `Instant`.
   Never collapse to a single float for anything but display or low-precision models. TT is
   the internal scale; UTC is for I/O only; TDB feeds ephemerides.
3. **`src/core` and `src/ephemeris` are pure**: no DOM, no three.js, no React, no `sim`.
   ESLint enforces this. They must run in a Web Worker and in Node tests.
4. **Accuracy tolerances live in `tests/accuracy/tolerances.ts`**, each with a
   justification and the measured maximum. Never loosen one to make a test pass without
   writing down why next to the number. Never hard-code outputs to make a test pass.
5. **Fixtures are generated, never hand-edited.** They come from the pipeline
   (`pipeline/src/orrery_pipeline/fixtures/`) from primary sources (ERFA, JPL DE440,
   Horizons, USNO, NASA eclipse catalogues). Regenerate rather than patch.
6. **Generated TypeScript (`src/**/generated/`) is never edited by hand.** Change the
   generator and rerun it.
7. **Bodies are data.** Adding a moon or comet means adding catalogue data, not code. Every
   physical number in the catalogue carries a `source`; unverified values carry
   `"provisional": true` (ADR-0007).
8. **No per-frame React renders.** The render loop and simulation state live outside React;
   the UI subscribes to the store with selectors and throttles; per-frame telemetry is
   written to the DOM directly (ADR-0005).
9. **No runtime network dependencies.** No backend, no API keys. Data ships as static files
   produced by the pipeline.

## Conventions

- TypeScript strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
  Import with the `@/` alias for `src/`.
- Units are in names where ambiguous: `distKm`, `altDeg`, `rateRadPerDay`. Angles are
  radians unless the name says `Deg`.
- Matrices are row-major 3×3 tuples with SOFA conventions (`rotX/rotY/rotZ` rotate the
  _frame_). `chain(a, b, c)` applies `c` first.
- Conventional commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `perf:`, `refactor:`).
  Update CHANGELOG.md under "Unreleased" for user-visible changes.
- Python: `uv`, typed (`mypy --strict`), `ruff`, `pytest`. The pipeline never runs in the
  browser; it writes static files to `public/data/`, fixtures to `tests/fixtures/` and
  tables to `src/**/generated/`.

## Gotchas

- The sandbox this project was started in could not reach JPL/IERS/USNO directly; data was
  fetched from mirrors pinned by commit (see `pipeline/src/orrery_pipeline/manifest.py`).
  Some mirror files are mislabelled (e.g. `8k_earth_specular_map.tif` is a JPEG): detect
  formats by content.
- Horizons planet _centres_ differ from DE440 _barycentres_ by up to ~430 km (Saturn) and
  show a constant ~118 km offset for Mars (Horizons' mar097 chain). Barycentre tests use
  DE440 directly; centre tests have their own tolerances.
- astronomy-engine uses its own ΔT unless told otherwise; the baseline provider installs
  ours with `Astronomy.SetDeltaTFunction`.
- three.js `reversedDepthBuffer` needs `EXT_clip_control` on WebGL2; without it the
  renderer falls back to a logarithmic depth buffer.
- Typecheck with `pnpm typecheck` (`tsc -b`). The root `tsconfig.json` only holds project
  references, so `tsc --noEmit -p .` checks nothing and reports success.
- Physical shaders write relative luminance through `expose()` (render/hdr.ts); overlays
  write display values, use `overlayBlending` and output `overlayAlpha(mask)` as their
  alpha so the meter ignores them, fringes included (ADR-0010). three.js clamps a node
  material's output at zero: a negative value meant for the target (the cleared mask's
  −1024) must be set as the material's `outputNode`, as `overlayBlending` does; an overlay
  that sets its own `outputNode` must keep that alpha. The scene pass's alpha is
  the meter's mask, not coverage. Anything that must not move the exposure and lies over
  the whole frame (the Sun's glare) goes in the output pass (`HdrOutput.setOverlay`),
  after metering, not into the scene.
- Pixel comparisons in e2e tests hold the exposure (`engine.hdr.fixedExposure`) and turn
  the dither off (`engine.hdr.dither = false`). Tests that need the automatic exposure
  wait for it with `settleExposure()` (tests/e2e/helpers.ts): it adapts over about a
  second, and a frame compared mid-way differs everywhere. To isolate one effect, compare
  frames with it and without: `scene.glare.enabled`, `scene.shadows.enabled`.
- GPUs' own `sin`, `cos` and other transcendental functions vary: SwiftShader's sin is
  off by 1.9 × 10⁻⁴, and WGSL allows 4.9 × 10⁻⁴. A shader whose output a test compares with
  a float64 twin at sub-pixel level uses `sinCos` from `render/tslMath.ts` (a polynomial
  good to 8 × 10⁻⁸), whose float32 twin is `core/math/sinCos32.ts`.
- In the cloud sandbox this project is built in, headless Chromium is wrapped and drops
  `--use-angle=swiftshader` and `--use-gl=…` from its command line: tests there run WebGL on
  SwiftShader with the page composited on the CPU. Stock Chromium on CI honours the switch,
  which moves all drawing onto SwiftShader, several times slower (CI's first e2e run timed
  out). Keep it out of `playwright.config.ts`; `CHROMIUM_KEEP_GL_SWITCHES=1` keeps such
  switches in the sandbox, to reproduce CI exactly.
- GitHub's free runners draw the app about five times slower than the build sandbox, and
  their WebGPU device is lost at start-up: CI runs only `pnpm test:e2e:ci` (functional
  tests, WebGL 2, one worker, split in two shards that run side by side; a runner can be
  1.6 times slower than the last). Run the whole suite (`pnpm test:e2e`) locally before
  pushing a rendering change, and add any new functional spec to the CI list in
  package.json. A test that reads pixels must not depend on how far the automatic
  exposure has adapted: hold it, wait with `settleExposure()`, or switch off what it
  lights (the glare).
- The resolution follows the frame rate (`render/dynamicResolution.ts`), except with
  `debug=1`, which every e2e test uses: there it is full unless the URL says `res=auto` or
  a number. On the software renderer an automatic resolution would drop to half within
  seconds and move every pixel a test measures.
- e2e tests that measure pixels hide the interface (`hideInterface`): the bars' translucent
  panels blur what lies beneath them. `clearScreen` hides the belts unless asked: from afar
  their dots crowd any body being measured.
- Lighting and shadows use true positions and sizes whatever the display scale
  (`render/sunlight.ts`, `sim/shadows.ts`): a shaded point is mapped back to true km by
  1/S. Anything new that depends on where the Sun or another body really is must do the
  same, or it will move when readable scale magnifies a body.
- Time zones come from the runtime's `Intl` data, and engines spell some differently:
  Chrome and Node report India's zone as "Asia/Calcutta" where the IANA database and
  Firefox say "Asia/Kolkata". Compare zones with `canonicalZone()` (`core/place/zone.ts`),
  never by name. Dates before 1970 are only as good as the runtime's data: since tzdata
  2022 several zones share a neighbour's pre-1970 history (Amsterdam reads +0 in 1930).
- The Today report (`events/today.ts`) is built in the events worker and crosses
  `postMessage`: it holds plain data, times as Unix ms, never an `Instant` (a class does
  not survive structured cloning). UI code imports only types from `@/events/*`: one value
  import pulls astronomy-engine's searches and constellation tables into the main bundle
  (48 kB), which is also why the worker has no main-thread fallback.
- In the sky view `scale.displayPos` holds apparent places for every body but the ground
  (`sim/apparent.ts`: light time, aberration, refraction), rewritten after the scale
  model each frame; `app.apparent.airless` holds them before refraction, for the shaders
  that un-refract their rays. Anything drawn or picked where a body appears reads
  `displayPos`; anything physical (lighting, shadows) reads `state`. A look chosen between
  frames goes through `seenPos` (app.ts): on entering the sky the displayed positions are
  still geometric.
- The sky view (`sim/sky.ts`) has its own pose: while `app.inSky`, `camera.pose` is the
  space camera's last one, stale. Read the pose a frame was drawn with from the frame
  listeners, or `app.sky.pose` in the sky. Its paths are kept in Earth's frame, so they
  turn with the ground; anything placed relative to the place must be too.
- From the ground the atmosphere and the lit ground fill the screen, and each costs about
  a whole space frame on the software GPU (0.35 frames/s at 1280 × 800, against 2.2 in
  space). e2e tests of the sky's geometry hide both (`geometryOnly` in
  `tests/e2e/sky.spec.ts`) and use an 800 × 500 window; one test draws everything.
- Earth occults with its ellipsoid plus 80 km of air (`ShadowPlan.occulterRadiiKm`, not
  `radiiKm`), and the light below that height is bent into its umbra (ADR-0020):
  `centreLight` is the direct light alone, and a twin of a body in Earth's shadow adds
  `refractedAt` (or `centreRefracted` for a point). Tables of bent light are built on
  demand, a twentieth of a second each: a test that loops over many eclipses and reads
  only the direct light does not build them.
- Comets' comae and tails (`render/comets.ts`, `render/splats.ts`, ADR-0013) are physical
  light, written through `expose()`, but kept out of the meter (`overlayBlending(m, 'keep')`
  and `overlayAlpha('keep')`): metered, a comet's few bright core pixels would set the
  exposure and the stars and tails would vanish. Light from many small sources that must
  not move the exposure follows the same pattern.
- On WebGPU a texture node keeps the sampler of the texture it was built with when its
  `.value` is replaced (three.js 0.187): a placeholder with three.js's default nearest
  filtering left every map that replaced it point-sampled. Placeholders for body maps come
  from `mapPlaceholder` (render/textures.ts), which shares the maps' sampler settings;
  `tests/e2e/sampling.spec.ts` magnifies a checkerboard on both back-ends.
- A three.js node material compiled on a geometry that lacks an attribute it reads logs
  "Vertex attribute … not found" and draws nothing, even once the attribute arrives. A layer
  whose data loads later starts with empty attributes (`render/skyLines.ts`).
- The address bar is rewritten from the view about once a second (`app/urlSync.ts`): the
  view's parameters first, in the link's order, then the others (`gl`, `debug`). A test
  that reads `location` after changing the view polls for it. The address bar holds a
  place only when one came with a link or a moment (`source: 'link'`), never the user's own;
  such places are never stored, and a view whose place is the user's own spot comes back as
  theirs (`placeForView`, `app/place.ts`). Keep it so: people share address bars.
- A curated moment's summary is a list of claims (`catalog/data/moments.json`): each is
  checked in `tests/unit/moments.test.ts` against a fixture or the engine, and its place
  label against the city list. Change a moment and its test together.
- From the ground the software GPU draws 0.2–0.5 frames/s, and Chromium delivers a click in
  step with the frames: there a click can take a minute. e2e tests that click on the
  ground use an 800 × 500 window and hide the atmosphere and ground first, or act through
  `page.evaluate`.
- The service worker (`VitePWA` in vite.config.ts; `app/pwa.ts`) keeps what its
  `globPatterns` match at install: a new file under `public/data/` is kept by `data/*`; a
  new texture only if it is 720 or 1024 px wide or a PNG (larger maps are cached on first
  use, in a cache named after the maps' contents); a new kind of file in the build (a font
  format, say) needs its own pattern, or it is missing offline. The e2e tests block the
  worker (`serviceWorkers: 'block'` in playwright.config.ts) except
  `tests/e2e/offline.spec.ts`. Workers only run from a build (`pnpm build && pnpm preview`),
  not from `pnpm dev`.
- The constellation figures, the alt-az grid, the constellations' names and the compass
  points are drawn only in the sky view. Names and compass points keep clear of the
  interface's panels (`[data-chrome]`, measured twice a second): a test that checks where
  they go takes the panels out of the layout (`tests/e2e/sky.spec.ts`).
- Write a prefixed CSS property before its standard form (`-webkit-backdrop-filter`, then
  `backdrop-filter`). Written the other way round, Lightning CSS (Vite's minifier) kept
  only the prefixed one in the build, which Chrome and Firefox ignore: the panels lost
  their blur and shade there, and nothing failed.
- A new dialog takes its ref from `useModalFocus()` (`ui/useModalFocus.ts`: Tab stays
  inside, the focus goes back on closing) and a `div.info-head` title bar. A `<header>`
  outside a landmark is a second banner to screen readers. axe checks the app's states in
  `tests/e2e/a11y.spec.ts` (CI). Text over the scene must keep 4.5:1, and axe cannot judge
  it over a canvas: `tests/e2e/contrast.spec.ts` (local, it reads pixels) measures it
  over the Moon and Earth's limb. Dim text drawn over the scene without a panel uses
  `--ink-2`; `--ink-3` is for panels.
- Positions come from DE440 (tier P) only where its chunk for that decade is held
  (`app/precision.ts`), the moons from JPL's only where theirs is (`app.moonPrecision`;
  the theories are up to 12,000 km off; Mars's moons from `app.marsMoonPrecision`, asked
  only while the focus is Mars, Phobos or Deimos), and the asteroids and comets from JPL
  Horizons only where theirs is (`app.smallBodyPrecision`; the two-body orbits are up to
  tens of AU off a century from their epoch). Before DE440's arrives, astronomy-engine's
  places differ by up to 2,900 km from the barycentre (Earth and the Moon together) and,
  seen from Earth, up to 21.5″ (Saturn). `openApp` waits for all four loaders to settle (a
  loader nothing has asked of is settled); a test that jumps in time and measures
  positions waits for them again. The orbit worker and the events worker have no chunks:
  orbit paths and the Today report stay on the B tier, except that a small body placed
  from a chunk is drawn on its osculating conic through that place (`OrbitJob.conicOnly`,
  sim/orbits.ts): its two-body elements can be AUs away, and the body's own place is
  inserted into its line. A test that compares where a planet appears with
  astronomy-engine to arcseconds moves astronomy-engine's place to DE440's first
  (`expectedFromDe440`, tests/e2e/sky.spec.ts): its Saturn is 10.5″ from DE440's on that
  test's evening.
- Generated text files carry the date they were generated, and keep it when a rebuild
  changes nothing else (`pipeline/src/orrery_pipeline/stable.py`). A new generator writes
  through `tsgen.write`, `write_fixture` or `stable.write_text`, or the monthly refresh
  (`.github/workflows/refresh-data.yml`) opens a pull request for a date alone.
- Playwright loads the test files in each worker as it starts: editing
  `tests/e2e/helpers.ts` while a suite runs changes what its later workers run (an
  M4 run failed this way). Run a long suite from a separate worktree, or leave the tests
  alone until it ends.
