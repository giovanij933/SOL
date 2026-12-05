# ADR-0003: Tiered ephemeris providers behind one interface

- Status: Accepted · Date: 2026-12-05

## Context

We need correct positions for ~35 named bodies plus thousands of small bodies,
1900–2100, offline, in the browser and in workers, with accuracy we can prove.

## Options

1. **Tiered providers behind one interface** (chosen):
   - P: JPL DE440 Chebyshev coefficients re-packed by the Python pipeline into compact,
     lazily loaded per-decade binary chunks.
   - B: astronomy-engine (MIT, ~arcminute, tiny, includes event searches).
   - M: analytic moon theories (TASS 1.7, GUST86, Lainey Mars sats; L1.2 via
     astronomy-engine) and IAU synchronous-rotation-derived orbits (Charon, Triton).
   - K: osculating-element Kepler propagation (universal variables; e ≥ 1 supported).
2. **CSPICE compiled to WASM** — authoritative but MBs of WASM, large kernels, licence
   review, harder to test in Node.
3. **Read `.bsp` files directly in the browser** — simple, but de440s.bsp is 32 MB and
   not chunked by time; we want per-decade lazy loading and smaller payloads.
4. **Full VSOP87/ELP** — bigger than astronomy-engine for modest gains; DE is better.

## Decision

Option 1. `EphemerisProvider.state(bodyId, tdb) → {r, v} (ICRF, km, km/s)` with
declared coverage and accuracy. A `CompositeEphemeris` routes each body to the best
tier available for that instant and resolves parent chains with mass-weighted
barycentre corrections. Providers are pure and run in workers and Node.

## Consequences

- Accuracy tests run per tier with explicit tolerances
  (`tests/accuracy/tolerances.ts`), each with a comment on where the number comes from.
- Loosening a tolerance requires a written justification next to it.
- Adding a body = data in `src/catalog/bodies/` naming its provider and parameters.
