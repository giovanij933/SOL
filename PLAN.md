# Orrery — Plan

> Working name. A scientifically accurate, beautiful 3D solar system and planetarium
> for phone and desktop, built to be maintained for years.

This document is the plan of record: architecture, milestones, risks and key decisions.
Day-to-day status lives in [PROGRESS.md](PROGRESS.md); decisions with full context live in
[docs/adr/](docs/adr/).

## 1. Assumptions (stated, not asked)

| #   | Assumption                                                                                                                                                                                                                                          | Why it is safe to proceed                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A1  | Code is MIT-licensed; bundled data keeps its own license (star data CC BY-SA 4.0, textures CC BY 4.0 / public domain).                                                                                                                              | Personal product; licenses tracked per file in CREDITS.md, easy to change. |
| A2  | Deployed to GitHub Pages under a sub-path (`/orrery/`); base path is one config value.                                                                                                                                                              | `VITE_BASE` env var; trivial to change.                                    |
| A3  | Supported date range for the full app is **1900-01-01 – 2100-12-31** (UTC). Outside it the app still runs but shows a "reduced accuracy" badge.                                                                                                     | Matches the brief; DE440 covers 1849–2150.                                 |
| A4  | The build environment here cannot reach JPL, USNO, NASA, MPC or CDS. Reference data is bootstrapped from **verifiable mirrors** (see §6) and the Python pipeline re-fetches from primary sources when run with network access (CI or your machine). | Every bootstrap file is checked against an independent source before use.  |
| A5  | No backend, no API keys, no runtime third-party calls.                                                                                                                                                                                              | Explicit requirement.                                                      |
| A6  | Target browsers: current Chrome/Edge/Safari/Firefox on desktop, Chrome Android, Safari iOS 17+. WebGPU where available, WebGL2 elsewhere.                                                                                                           | three r187 handles both backends.                                          |

## 2. Architecture

### 2.1 Layers (dependencies point downward only)

```
 app/            bootstrap: wires everything, mounts React, starts the loop
   │
 features/*      Today, Sky, Events, Search, Location, Favorites, Moments …
   │             (each registers through the small plugin API)
 ui/             React panels + HUD (subscribe to stores; never per-frame renders)
 render/         three.js WebGPURenderer: floating origin, bodies, stars, orbits,
   │             labels, post-processing, quality tiers
 sim/            clock (two-part TT), app state store, per-frame body-state cache
 catalog/        bodies as schema-validated data (+ typed loader)
 ephemeris/      provider interface; baseline (astronomy-engine), precision (DE440
   │             Chebyshev chunks), moon theories, Kepler small bodies; composite router
 core/           PURE: time scales, math, frames, orbits, units. No DOM, no three.js.
```

- `core/` and `ephemeris/` run identically in the main thread, Web Workers and Node
  (tests). They never import from layers above.
- `render/` never computes astronomy; it consumes float64 states from `sim/`.
- React never sits in the frame loop: the loop writes to the DOM directly for
  60 Hz readouts (clock, HUD numbers) and pushes coarse state to a store at ≤10 Hz.

### 2.2 Per-frame data flow

```
wall clock ─► sim/clock (TT two-part JD, rate, direction)
                │
                ▼
ephemeris/composite.state(body, tdb) ─► float64 ICRF positions (km), velocities
                │   (cached per frame; parents resolved via barycenter chains)
                ▼
sim/frameState  ─► camera controller (float64 camera position, orientation)
                │
                ▼
render/scene: rel = (body − camera) in float64 → rotate to render frame → float32
                │   uniforms: sun dir/intensity, occluders (eclipses), exposure
                ▼
WebGPU/WebGL2 draw ─► bloom ─► exposure ─► AgX tone map ─► sRGB
                │
                ▼
labels (DOM, pooled, collision-avoided) + HUD readouts (direct DOM writes)
```

### 2.3 Precision strategy (see ADR-0002)

- All positions are float64 on the CPU in ICRF, kilometres.
- **Camera-relative rendering**: the camera sits at the render origin; every object's
  position is `(object − camera)` computed in float64 then cast to float32.
- **Per-tile origins for surfaces**: planets are cube-sphere quadtrees; each tile
  carries its own float64 origin, so vertices are small numbers near the camera.
  This is what makes 1 m above a surface jitter-free (a single float32 sphere would
  wobble by ~0.4 m at Earth's radius).
- **Reversed-Z with a 32-bit float depth buffer** (`reversedDepthBuffer: true`
  → `Depth32Float`); logarithmic depth as fallback when WebGL2 lacks
  `EXT_clip_control`. Near plane follows altitude; far plane is infinite.
- Shaders that intersect rays with planets (atmosphere, shadows, rings) use
  numerically stable formulations relative to the body centre.

### 2.4 Ephemeris tiers (see ADR-0003)

| Tier              | Source                                                                                                                                                                   | Bodies                                                           | Expected error (documented in tests)                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| P (precision)     | JPL **DE440** Chebyshev chunks from the Python pipeline, lazy-loaded per decade                                                                                          | Sun, planets (system barycentres), Moon, Earth, Pluto barycentre | ≤ 1 m vs DE440; ≤ 50 m vs Horizons (DE441)                           |
| B (baseline)      | **astronomy-engine** 2.1.19 (VSOP87-truncated, ELP-based Moon, L1.2 Galilean moons)                                                                                      | Sun, planets, Moon, Pluto, Galilean moons                        | ~arcminute class; per-body km tolerances measured and fixed in tests |
| M (moon theories) | TASS 1.7 (Saturn), GUST86 (Uranus), Lainey's Mars satellites — ported from J. Gajdosik's MIT-licensed C compilations; Charon/Triton from IAU synchronous-rotation models | Saturn I–VIII, Uranus I–V, Phobos/Deimos, Charon, Triton         | theory-documented; port verified against the reference C code        |
| K (Kepler)        | Osculating elements (Lowell astorb / JPL SBDB / MPC) with a universal-variable propagator (elliptic, parabolic, hyperbolic)                                              | Ceres, Eris, Haumea, Makemake, comets, belts                     | grows with                                                           | t − epoch | ; quantified vs Horizons |

The **composite provider** picks the best available tier per body and time, and chains
parents (SSB → system barycentre → planet centre → moon), applying mass-weighted
barycentre corrections (e.g. Neptune centre = barycentre − Σ mᵢ/M · rᵢ; Triton alone
moves Neptune by 74 km, measured in the Horizons data).

### 2.5 Time (see ADR-0006)

- Two-part Julian dates everywhere precision matters; canonical simulation time is TT.
- UTC ↔ TAI via the IERS leap-second table (1972+) and the 1961–1971 drift formulas;
  before 1961, civil time is treated as UT1.
- TT − UT1 (ΔT): IERS EOP (1973 → last observed), historical table (1900–1973),
  smooth extrapolation beyond (with its uncertainty shown in the UI).
- TDB − TT: Fairhead–Bretagnon series (USNO Circular 179, ~10 µs).
- Everything verified against ERFA (the SOFA reference library) fixtures.

### 2.6 Frames

ICRF/J2000 base (`EQJ`). Ecliptic J2000; true equator & equinox of date via IAU 2006
precession + IAU 2000B nutation; Earth rotation via ERA/GAST; WGS84 geodetic;
topocentric alt-az with refraction; body-fixed frames from IAU WGCCRE rotation models.
Apparent places: light-time iteration, relativistic annual aberration, (optional) solar
light deflection.

### 2.7 Render frame

World axes for three.js: `X = ecliptic X (♈︎)`, `Y = ecliptic north`, `Z = −ecliptic Y`
(right-handed, Y-up). One fixed rotation from ICRF. Sky mode uses the local ENU frame.

### 2.8 Scale modes (see ADR-0008)

- **True scale**: real sizes and distances; tiny bodies become photometric points.
- **Readable scale**: each planetary _system_ is magnified about its barycentre by a
  factor that depends on camera distance, so systems stay legible from afar and
  converge smoothly to true scale as you approach. Barycentre positions are always true.
  The HUD shows the current magnification. The two modes animate between each other.

### 2.9 Plugin API (features)

```ts
interface Feature {
  id: string;
  setup(ctx: FeatureContext): void | (() => void);
}
// ctx: store, clock, ephemeris, catalog, bus,
//      registerPanel, registerCommand, registerMomentSource, registerLayer
```

Features never import each other; they talk through the store and event bus.

### 2.10 Workers

- `events.worker` — eclipse/conjunction/opposition/elongation/season/apsis/meteor
  searches (astronomy-engine + own solvers), results cached in IndexedDB.
- Belt particles: GPU (compute shader on WebGPU, vertex-shader Kepler on WebGL2).

## 3. Milestones (each ends in a working, committed app)

|                        | Scope                                                                                                                                                                                                                  | Exit criteria                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **M1 Foundation**      | Repo, CI, core time/frames, ephemeris interface + baseline + moon theories + Kepler, catalog, fixtures & accuracy tests, floating-origin renderer, camera, time controls                                               | `pnpm test` green with documented tolerances; app shows every v1 body at its correct position; no jitter at 1 m and at 100 AU |
| **M2 Visual fidelity** | HDR pipeline, auto-exposure, Sun, Earth (terminator, lights, clouds, ocean, scattering), atmospheres, giants, Saturn rings + shadows, eclipse shadows, stars + Milky Way, orbits, labels, KTX2 textures, belts, comets | Playwright screenshots reviewed for each hero view                                                                            |
| **M3 Daily use**       | Today panel, events engine (worker), Sky mode, location (geo/offline cities/manual), time zones, URL state, favorites, curated moments, Cmd/Ctrl+K search                                                              | USNO rise/set/phase tests ±1 min; 2024-04-08 eclipse path test                                                                |
| **M4 Ship quality**    | PWA/offline, quality tiers + dynamic resolution, perf budgets, accessibility, polish, full docs                                                                                                                        | Installable PWA works offline; Lighthouse PWA checks; a11y review                                                             |
| **M5 Precision tier**  | Python DE440 → Chebyshev chunk pipeline, browser evaluator, lazy loading, cache, tightened tolerances, scheduled data-refresh Action                                                                                   | P-tier tests ≤ 1 m vs DE440                                                                                                   |

If time forces cuts: cut **breadth** (fewer moons with textures, fewer events types),
never correctness or polish; the cut goes to ROADMAP.md with notes.

## 4. Risks

| Risk                                               | Impact                   | Mitigation                                                                                                                                                     |
| -------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| float32 jitter/z-fighting at extreme scales        | Core promise broken      | ADR-0002 design from day one; automated jitter test (render the same frame twice with sub-pixel camera moves; check stability) + screenshots at 1 m and 100 AU |
| WebGPU driver/feature variance, esp. mobile        | Crashes or black screens | WebGL2 fallback forced by URL flag and auto-detected; CI renders with WebGL2                                                                                   |
| Reference data unreachable here (JPL/USNO blocked) | Unverifiable accuracy    | Genuine Horizons/USNO/NASA outputs from verifiable mirrors; DE440 file validated against Horizons to 0 m; pipeline refetches from primaries in CI              |
| ΔT unpredictability (future)                       | Rise/set drift in 2100   | Model + uncertainty documented; tests use dates with observed ΔT                                                                                               |
| Bundle size → slow first frame on phones           | Misses 2 s target        | Code-split; tiny first-frame path (low-res textures inline); service-worker precache; budget checked in CI                                                     |
| Shader complexity on mobile (atmosphere, rings)    | < 60 fps                 | Quality tiers with sample counts; dynamic resolution                                                                                                           |
| Moon-theory port bugs                              | Wrong positions          | Port verified numerically against the original C code compiled in CI-equivalent step                                                                           |
| Licence contamination                              | Can't redistribute       | Only MIT/BSD/CC/public-domain sources; GPL code (Stellarium/Celestia) consulted for facts only, never copied                                                   |

## 5. Key decisions (alternatives considered)

| Decision         | Chosen                                                                     | Alternatives                                                               | ADR  |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---- |
| Renderer         | three.js **r187** `WebGPURenderer` + TSL (auto WebGL2)                     | Babylon.js; raw WebGPU; CesiumJS; PlayCanvas                               | 0001 |
| Precision        | float64 CPU + camera-relative + per-tile origins + reversed-Z float depth  | GPU double emulation (RTE high/low); multi-frustum; log depth only         | 0002 |
| Ephemerides      | Tiered provider (DE440 chunks / astronomy-engine / moon theories / Kepler) | SPICE in WASM; full VSOP87/ELP; reading `.bsp` directly in the browser     | 0003 |
| Language/tooling | TypeScript **6.0** strict, Vite 8, Vitest 5, ESLint 10, pnpm               | TypeScript 7 (native) — blocked by typescript-eslint (<6.1); Jest; Webpack | 0004 |
| State            | zustand **vanilla** stores; render loop outside React                      | Redux; signals; React state                                                | 0005 |
| Time scales      | Own core implementation, ERFA-verified                                     | Use astronomy-engine time only (UT/TT only, no TAI/UTC/TDB)                | 0006 |
| Reference data   | Verified mirrors now, primary sources via pipeline                         | Hard-coding values (rejected)                                              | 0007 |
| Readable scale   | Distance-adaptive system magnification                                     | Fixed size multipliers; log distance compression                           | 0008 |
| UI               | React 19 panels + DOM HUD writes; IBM Plex Sans/Mono                       | Pure Web Components; Svelte                                                | 0005 |

## 6. Reference data provenance (bootstrap)

| Data                                                                       | Bootstrap source                                                      | Verification                                               |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------- |
| JPL Horizons vectors, apparent RA/Dec/Az/El, magnitudes, pole orientations | Genuine Horizons outputs committed in the astronomy-engine repo (MIT) | Headers intact; DE440 reproduces them to 0.0000 km         |
| DE440 (`de440s.bsp`, 1849–2150)                                            | Mirror on GitHub; byte size equals NAIF's                             | Matches Horizons (DE441) to < 4 m for every DE-native body |
| USNO rise/set, Moon phases, seasons                                        | Outputs from USNO's data services, committed in astronomy-engine      | Cross-checked against our DE440 reductions                 |
| NASA eclipse catalogs (Espenak)                                            | Archived NASA pages in astronomy-engine                               | —                                                          |
| IERS leap seconds, EOP (UT1−UTC)                                           | `astropy-iers-data` (PyPI)                                            | Leap seconds cross-checked with ERFA's built-in table      |
| Stars                                                                      | HYG v4.1 (CC BY-SA 4.0), ATHYG (Tycho-2) for depth                    | Magnitude/count sanity tests                               |
| Constellation lines, Milky Way isophotes                                   | d3-celestial (BSD-3)                                                  | —                                                          |
| Asteroids & TNOs                                                           | Lowell astorb.dat (~1.4 M orbits)                                     | Element sanity; Ceres/Pallas/Vesta/Juno vs Horizons        |
| Textures                                                                   | Solar System Scope (CC BY 4.0), NASA 3D Resources (public domain)     | Visual review                                              |
| Cities                                                                     | GeoNames (CC BY 4.0) via npm packages                                 | —                                                          |

## 7. Out of scope for v1 (seeded in ROADMAP.md)

AR sky mode, spacecraft trajectories, ISS/satellite passes, notifications, tiled
high-res terrain, N-body sandbox, guided tours/mission replays, WebXR, Gaia-depth
star tiles (pipeline script provided).
