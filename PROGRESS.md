# Progress

Living status file. Update it with every meaningful commit so work can resume cleanly.
Milestones and exit criteria are defined in [PLAN.md](PLAN.md); what comes next, known
issues and cuts are in [ROADMAP.md](ROADMAP.md).

## Status: M2 Visual fidelity in progress (Saturn's rings done) · next: Earth

### M1 exit criteria

| Criterion                                           | Evidence                                                                                                                                                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test` green with documented tolerances        | 147 unit and accuracy tests pass (`pnpm check`, which also runs typecheck, lint and format). Every tolerance has its measured maximum and reason in `tests/accuracy/tolerances.ts`.                             |
| The app shows every v1 body at its correct position | Ephemeris accuracy tests per tier; `tests/e2e/placement.spec.ts`: planets drawn within 0.1 px of their float64 projected positions.                                                                             |
| No jitter at 1 m and at 100 AU                      | `tests/e2e/precision.spec.ts`, both depth modes: horizon 1 m above Earth moves 0.0011 px over 4 frames with time running, 0.0000 px above Eris (96 AU); at 100 AU < 0.05 % of pixels change. WebGPU: 0.0009 px. |
| Repo and CI                                         | `.github/workflows/ci.yml` (checks, pipeline, e2e, Pages deploy). Checked locally; not yet run on GitHub (no remote).                                                                                           |

### Test counts (2026-12-05)

- Vitest: 167 tests in 14 files (unit + accuracy).
- Pipeline (pytest): 26 tests; ruff and mypy --strict clean.
- Playwright: 20 tests (17 on WebGL 2, 3 on WebGPU), 2.4 minutes on 2 workers.

## Done

- **Recon** — current stable versions checked (2026-12-05) and recorded in ADR-0001/0004.
  Data sources (61) fetched into `.cache/raw/` (gitignored) via pinned mirrors; manifest in
  `pipeline/src/orrery_pipeline/manifest.py`.
- **PLAN.md + ADRs 0001–0008**, with implementation notes on 0001, 0002 and 0008.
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

### Next

Order of work (see ROADMAP.md for the full list):

1. Earth: night lights across the terminator, clouds, specular ocean, atmosphere.
2. HDR pipeline: float targets, auto-exposure, bloom, the Sun's glare; atmospheres for
   the other bodies that have one.
3. Eclipse shadows (umbra and penumbra) with a core twin.
4. Belts, comet tails, label decluttering; Milky Way and constellation lines.
5. Screenshot review of every hero view (Earth, Moon, Saturn, Jupiter, Sun, overview,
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
