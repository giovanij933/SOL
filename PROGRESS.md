# Progress

Living status file. Update it with every meaningful commit so work can resume cleanly.
Milestones and exit criteria are defined in [PLAN.md](PLAN.md).

## Done

- **Recon** — current stable versions checked (2026-12-05) and recorded in ADR-0001/0004.
  All 62 data sources fetched into `.cache/raw/` (gitignored) via pinned mirrors; manifest
  in `pipeline/src/orrery_pipeline/manifest.py`.
- **PLAN.md + ADRs 0001–0008.**
- **Toolchain** — pnpm, Vite 8, TypeScript 6 (strict), ESLint 10 with layer rules, Prettier,
  Vitest 5. `pnpm typecheck`, `pnpm lint`, `pnpm test` are clean.
- **Python pipeline skeleton** (`pipeline/`, uv): `fetch`, `tables`, `fixtures erfa`.
- **core/time** — two-part Julian dates, calendar, UTC↔TAI↔TT↔TDB (POSIX leap-second
  convention, 1960s rubber seconds), ΔT (IERS C04 + finals2000A table, Espenak–Meeus
  outside), `Instant`.
- **core/math** — vec3, mat3 (SOFA rotation conventions), angles, Brent root/minimum,
  Chebyshev (Clenshaw, value + derivative).
- **core/frames** — IAU 2006 precession (Fukushima–Williams), IAU 2000B nutation, ERA,
  GMST06, GAST, ICRF↔ecliptic, WGS84 geodetic, topocentric ENU/alt-az, Saemundsson
  refraction, aberration (iauAb), light deflection (iauLd), IAU WGCCRE rotation evaluator.
- **Accuracy tests vs ERFA** — 18 tests, all passing; measured maxima recorded next to each
  tolerance in `tests/accuracy/tolerances.ts`.

- **Reference fixtures** — DE440 barycentric vectors (124 epochs 1900–2100), Horizons
  (planet centres, planet reflex, Jupiter moons, small bodies, topocentric, poles,
  magnitudes), USNO (rise/set, twilight, Moon phases, seasons, apsides, oppositions), NASA
  eclipse catalogues, C reference runs of the moon theories.
- **ephemeris/** — provider interface, composite router (chains to the SSB, derives planet
  centres from barycentre − Σμρ), astronomy-engine baseline (B), TASS 1.7 / GUST86 /
  MarsSat ports (M, bit-close to the C), synchronous Charon/Triton (Triton phase calibrated
  against JPL on 1900–2000, validated on 2000–2100), universal-variable Kepler (K, any e).
- **catalog/** — zod schema, 57 bodies across 9 files, every number sourced; pipeline-made
  two-body elements (`data/generated/elements.json`, Horizons + MPC via Stellarium); SSB
  form for TNOs. `createEphemeris(catalog)` assembles everything.
- **Accuracy tests** — 98 tests (ERFA frames/time, moon-theory ports, B tier vs DE440, Moon
  and Galilean moons vs Horizons, reflex for every giant planet, K tier vs Horizons by time
  from epoch, TNO proxy, Kepler unit tests, catalogue schema). Measured maxima and reasons
  next to every tolerance.

## In progress — M1 Foundation

- [x] Reference fixtures
- [x] `ephemeris/` provider interface, baseline, composite router
- [x] Moon theories with C reference checks; Charon/Triton
- [x] Kepler universal-variable propagator (e ≥ 1)
- [x] `catalog/` schema + body data with sources
- [ ] `sim/` clock + store; floating-origin renderer; camera modes; time controls
- [ ] CI workflow; `scripts/fetch-assets`

## Next

M2 visual fidelity (see PLAN.md).

## Known issues

- **K tier drifts fast**: two-body elements are within ~1′ for a year around their epoch
  but reach degrees after 5–20 years (planetary perturbations; see tolerances.ts). The
  scheduled pipeline refresh keeps epochs current; M5 adds n-body-integrated chunks for
  named small bodies.
- **3I/ATLAS elements are recalled, not read from SBDB** (provisional). A sanity test
  checks them against the reported Mars/Earth/Jupiter approaches.
- **Saturn reflex reference**: Horizons' Saturn centre sits on sat427/DE438; ~5 km of
  residual is reference noise (bounded via velocity residuals, see tolerances.ts).
- **Charon** is positioned by the IAU rotation model (no Horizons Pluto-centre vectors
  offline to calibrate it like Triton).

## Environment notes

- Primary hosts (ssd.jpl.nasa.gov, hpiers.obspm.fr, maia.usno.navy.mil, …) are blocked in
  the build sandbox; data came from mirrors pinned by commit and checked by size and, where
  possible, against each other (DE440s reproduces Horizons DE441 to < 4 m for the Moon,
  0 km for planets). `scripts/fetch-assets` and the scheduled pipeline Action refetch from
  primaries.
