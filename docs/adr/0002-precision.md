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

## Implementation notes (M1, 2026-12-05)

What was built differs from the decision above in two places, both simpler and more exact:

- **Ray-traced ellipsoids instead of cube-sphere tile quadtrees.** Each body is an exact
  ellipsoid intersected per pixel inside a 12-triangle proxy box (`render/bodyMaterial.ts`).
  The cancellation-prone constant term c = |o|² − 1 (unit-sphere space) is computed in
  float64 on the CPU; the shader uses the stable root t = c / (−b + √(b² − a·c)). Limb,
  terminator and depth are exact at any range with float32 relative precision, so tiles
  are not needed for smooth bodies. A tiled mesh returns only with displaced terrain
  (out of scope for v1).
- **No `RenderOrigin.toLocal`.** Placement goes through `render/frame.ts`: callers form
  `(position − camera)` in float64 and `icrfToRender` rounds it once.

Further measures the implementation needed:

- Proxy boxes farther than 10⁷ km are drawn scaled towards the camera along the line of
  sight (same projection; the shader writes the true depth), and sprites divide by w
  themselves and emit w = 1. Without this, triangles interpolated with w ≈ 10¹² (stars at
  10¹² km) tear on SwiftShader and are at risk on reduced-precision mobile GPUs.
- Stars are pinned to the far plane: they pass the depth test only where nothing else drew.
- Near plane: half the distance to the nearest displayed surface, between 1 mm and 10⁶ km.
  Far plane: 10¹⁵ km (three's reversed projection divides by far − near, so not infinite).

The automated checks (`tests/e2e/precision.spec.ts`, `webgpu.spec.ts`) run with time
moving instead of nudging the camera, which is the harder case: locked 1 m above Earth the
camera travels thousands of kilometres through the ICRF per frame. Measured: the horizon
moves 0.0011 px over four frames (reversed-Z and log depth alike), 0.0000 px 1 m above
Eris at 96 AU, 0.0009 px on WebGPU; at 100 AU under 0.05 % of pixels change between frames.
