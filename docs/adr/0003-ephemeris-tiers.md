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

## Implementation notes (M5, 2026-12-13): the P tier

- **Chunks.** `orrery-pipeline de` (`pipeline/src/orrery_pipeline/de/chunks.py`) cuts
  de440s.bsp's own Chebyshev records, unchanged, into chunks of 3680 days: 115 of the outer
  planets' 32-day records, so every segment's records tile a chunk exactly (the Moon's are
  4 days, Mercury's 8, the Sun's, Venus's and the EMB's 16). Chunks 4–24 cover 1890-04-15 to
  2101-11-15: 21 files of 0.72 MiB, 15 MiB in all, with `manifest.json` (sizes, SHA-256,
  the source's SHA-256). The format (`ORDE` v1, little-endian): a 40-byte header (magic,
  version, segment count, chunk index, start JD, span, EMRAT), a 24-byte entry per segment
  (NAIF target and centre, coefficients per axis, records, record length), then float64
  coefficients by record, axis and order.
- **Segments.** The Sun, Mercury, Venus, the Earth–Moon barycentre and the Mars to Pluto
  system barycentres from the solar-system barycentre, and the Moon from the EMB. Earth and
  the geocentric Moon follow from the Moon by DE440's EMRAT (81.3005682214972154), as JPL
  does: Earth's own segment matches that to 1 × 10⁻¹² km, so it is not shipped.
- **Evaluator** (`src/ephemeris/providers/de440.ts`): the Chebyshev recurrence with its
  derivative, in float64. The time within a record is formed as jplephem forms it, the whole
  days first and the day fraction last; summed the other way, rounding over a 3680-day
  chunk cost Mercury 1.1 mm. Measured against jplephem, unrounded, at 160 instants
  (chunk and record edges included): 1.2 × 10⁻⁶ km (Pluto, float64's own limit at 6 × 10⁹
  km) and 2.8 × 10⁻¹⁴ km/s.
- **Loading** (`src/app/precision.ts`): the manifest at start, then the chunk the clock is
  in, and the next one when the clock is within 2 % of an edge or 30 s from it at its rate.
  Four chunks are held, the least recently needed dropped first. A chunk's arrival clears
  the composite's memoised states (`invalidate()`), so even a stopped clock moves onto DE440
  at once. Until it arrives, before 1890 and after 2101, the B tier stands in, and the
  information panel names the provider and tier of the body shown.
- **Offline.** The service worker keeps the manifest and the present decade's chunk at
  install (0.7 MiB) and other chunks as they are used, in a cache named after the manifest.
- **What stays on the B tier**: orbit paths (the orbit worker has no chunks; the renderer
  ends each path at the body's own position, so the line still meets the body) and the
  Today report's searches (astronomy-engine's own, minute-level by design).
