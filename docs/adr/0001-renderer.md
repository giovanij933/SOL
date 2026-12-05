# ADR-0001: Renderer — three.js r187 `WebGPURenderer` + TSL

- Status: Accepted · Date: 2026-12-05

## Context

We need WebGPU where available (compute shaders for belts, better perf) and a WebGL2
fallback everywhere else (older iOS, some Android). We write many custom shaders
(atmospheric scattering, rings, eclipse shadows, Sun). Versions checked on the npm
registry on 2026-12-05: three **0.187.0** (2026-10-30).

## Options

1. **three.js `WebGPURenderer` + TSL** — one shader language (TSL) compiles to WGSL and
   GLSL; automatic WebGL2 backend; supports `reversedDepthBuffer` on both backends
   (WebGL2 via `EXT_clip_control`) with a `Depth32Float` buffer; `RenderPipeline` +
   `BloomNode` for post; AgX tone mapping; KTX2 loader works with WebGPU.
2. **Babylon.js** — mature WebGPU, but two shader paths (WGSL/GLSL) for custom
   materials, heavier bundle, less familiar ecosystem for the owner.
3. **Raw WebGPU** — maximum control, no fallback; months of engine work.
4. **CesiumJS** — excellent globe precision, but Earth-centric and heavy; poor fit for
   a solar-system scale scene and custom planet shaders.

## Decision

Option 1. Import from `three/webgpu` and `three/tsl` only. Renderer is created with
`reversedDepthBuffer: true`; if the backend reports it unavailable we recreate with
`logarithmicDepthBuffer: true`. A URL flag (`?renderer=webgl`) forces the WebGL2 backend
(used by CI visual tests for determinism).

## Consequences

- TSL APIs still evolve between releases: pin `three` exactly, upgrade deliberately
  (read the migration guide; run visual tests).
- `PostProcessing` was renamed `RenderPipeline` in r183 — use the new name.
- Custom shading is written as TSL node graphs in `src/render/materials/*`, each with a
  plain-math TypeScript twin in `core/` where testable (e.g. ring transmission,
  circle–circle overlap for eclipses).
