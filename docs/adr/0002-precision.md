# ADR-0002: Precision — float64 CPU, camera-relative rendering, per-tile origins, reversed-Z

- Status: Accepted · Date: 2026-12-05

## Context

Requirement: no jitter or z-fighting from 1 m above a surface to 100 AU out.
Scales span 1 m … 1.5×10¹³ m (14 orders of magnitude). GPUs use float32
(~7 significant digits): Earth's centre 6.4×10⁶ m from the camera is representable
only to ~0.4 m; 100 AU only to ~1 km.

## Options

1. **Camera-relative (floating origin) + per-tile origins + reversed-Z float depth.**
   Subtract in float64 on the CPU, upload small float32 offsets.
2. **GPU double emulation ("RTE" high/low pairs)** as in Cesium — works per vertex but
   doubles attribute bandwidth and is fragile under aggressive shader compilers.
3. **Multi-frustum depth partitioning** — robust depth, but multiple passes per frame.
4. **Logarithmic depth only** — simple, but writes `frag_depth` (disables early-Z) and
   still does nothing for vertex jitter.

## Decision

Option 1, with log depth only as fallback where reversed-Z is unavailable:

- Simulation and camera state are float64 (ICRF, km). Render origin = camera.
- Each frame, `rel = body − camera` (float64) → rotate ICRF→render frame → float32.
- Planet surfaces are cube-sphere quadtrees whose tiles each carry a float64 origin;
  vertices are tile-local. Near the camera tiles are small, so offsets are small.
- Depth: `reversedDepthBuffer: true` gives a `Depth32Float` buffer with near-uniform
  relative precision (~10⁻⁷); far plane is infinite, near plane follows altitude.
- Ray–sphere code in shaders is written relative to the body centre, using stable
  quadratic forms (no `b² − c` cancellation at grazing angles).

## Consequences

- Every render object must be positioned via `RenderOrigin.toLocal(...)` — direct
  assignment of world coordinates is a bug (documented invariant in CLAUDE.md).
- Automated checks: a "jitter test" renders the same view with tiny camera moves at
  1 m altitude and at 100 AU and asserts frame-to-frame stability.
