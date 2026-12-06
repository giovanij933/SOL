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

## Implementation notes (M1, 2026-12-05)

- The URL flag is `?gl=1` (not `?renderer=webgl`); `?depth=log` forces the logarithmic
  depth fallback. CI runs the WebGL 2 backend for every test and the WebGPU backend for
  tagged smoke tests, both on SwiftShader.
- Materials live next to their layers in `src/render/` (`bodyMaterial.ts`, `sprites.ts`)
  rather than a `materials/` folder; split them out when M2 adds atmospheres and rings.
- **Device loss.** three.js ignores a WebGPU `device.lost` whose reason is `destroyed`, and
  some drivers (and headless Chrome on a GL compositor) destroy the device without any
  call to `destroy()`. The engine therefore watches `device.lost` itself, and the WebGL
  backend's `webglcontextlost`. On loss the app disposes the scene and rebuilds the engine
  on a new canvas: WebGPU again if it had run for more than 10 s, otherwise WebGL 2. More
  than three losses within a minute is treated as fatal, with a message; while the tab is
  hidden it waits. Tested by forcing a context loss in `tests/e2e/app.spec.ts`.

## Implementation notes (M2, 2026-12-05)

- Materials still live next to their layers rather than in a `materials/` folder: the
  rings added `rings.ts` (layer), `ringMaterial.ts` (node graph) and `ringOptics.ts` (TSL
  functions shared with `bodyMaterial.ts` for the ring shadow), with the twin in
  `core/optics/rings.ts`. A `*Optics.ts` file holds TSL functions that mirror a `core/`
  twin line for line; a `*Material.ts` file builds a material from them.
- A 2048 × 1 radial strip must be sampled with anisotropy 1: anisotropic filtering picks
  the mip level from the strip's zero-length axis and produces moiré.
- Premultiplied blending (One, OneMinusSrcAlpha) lets a translucent layer attenuate what
  is behind it and add its own scattered light in one pass, in the HDR target.

## Implementation notes (M2, 2026-12-06: Earth)

- **The WebGL 2 backend always creates its canvas with `alpha: true`**, whatever the
  renderer options say, so the page composites the canvas using the frame's alpha. Any
  pixel whose alpha ends below 1 is darkened against the page: alpha-to-coverage on a
  body's antialiased limb left a dashed dark line along Earth's horizon. A last
  full-screen pass (`render/alphaFill.ts`, render order 10⁶) writes alpha = 1 everywhere
  and leaves colour untouched. WebGPU honours `alpha: false`, which is also set.
- **TSL shares one binding between texture nodes made from the same `Texture`.** Two empty
  map slots that both start as the same 1 × 1 placeholder become one sampler, and filling
  one fills both (the night side showed the cloud map). Each slot gets its own placeholder.
- Atmospheres (ADR-0009) are drawn as two transparent passes over a ray-traced shell:
  render order −2 multiplies by the transmittance, −1 adds the scattered light. Order:
  stars (−10), atmosphere (−2, −1), rings (0), orbits (1), points (5), alpha fill (10⁶).

## Implementation notes (M2, 2026-12-06: HDR)

- Frames go through a three.js `RenderPipeline`: a half-float, 4× multisampled scene pass,
  then one output pass (tone mapping, sRGB, dither), as described in ADR-0010. The
  canvas itself is not antialiased.
- `render/alphaFill.ts` is gone: the output pass writes alpha 1 itself.
- **`renderOutput()` un-premultiplies colour by alpha by default.** In this pipeline the
  scene pass's alpha is the meter's mask, not coverage, so the output pass hands it
  `vec4(rgb, 1)`. Otherwise every overlay drawn over empty sky (alpha 0) comes out black.
- Sample a pass's texture (`texture(pass.renderTarget.texture)`), not the pass node, in a
  second pass: using the node there renders the scene again.
- Render order: stars (−10), atmosphere (−2, −1), rings (0), orbits (1), points (5).
