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

## In progress — M1 Foundation

- [ ] Reference fixtures: DE440 barycentric vectors, Horizons (astronomy-engine `generate/`
      files), USNO rise/set + Moon phases + seasons, NASA eclipse catalog
- [ ] `ephemeris/` provider interface, astronomy-engine baseline, composite router
- [ ] Moon theories (TASS 1.7, GUST86, MarsSat) with C reference checks; Charon/Triton
- [ ] Kepler universal-variable propagator (e ≥ 1)
- [ ] `catalog/` schema + body data with sources
- [ ] `sim/` clock + store; floating-origin renderer; camera modes; time controls
- [ ] CI workflow; `scripts/fetch-assets`

## Next

M2 visual fidelity (see PLAN.md).

## Known issues

- None open in committed code.

## Environment notes

- Primary hosts (ssd.jpl.nasa.gov, hpiers.obspm.fr, maia.usno.navy.mil, …) are blocked in
  the build sandbox; data came from mirrors pinned by commit and checked by size and, where
  possible, against each other (DE440s reproduces Horizons DE441 to < 4 m for the Moon,
  0 km for planets). `scripts/fetch-assets` and the scheduled pipeline Action refetch from
  primaries.
