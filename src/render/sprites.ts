/**
 * Instanced screen-space sprites: one camera-facing quad per point source (stars, distant
 * bodies). Each instance carries its camera-relative position (render frame, km) and a style:
 * linear RGB already scaled by brightness, plus a core radius in CSS pixels; or, for
 * `magnitudes` batches (stars), a unit-luminance colour and a visual magnitude, styled on the
 * GPU by `pointStyle` (sim/exposure.ts) with the batch's magnitude shift, so the exposure
 * can dim them without touching the buffers. The profile is a Gaussian PSF, cut where it
 * falls below 0.3 % of its peak; blending is additive, and the meter's mask (hdr.ts) is
 * cleared under markers, kept under stars.
 *
 * The vertex shader divides by w itself and emits w = 1. A sprite's four corners share one
 * depth, so nothing needs perspective-correct interpolation, and the rasterizer never sees
 * w ~ 10¹² (stars sit at 10¹² km): software rasterizers (SwiftShader) visibly tear such quads,
 * and reduced-precision mobile GPUs are at risk too.
 *
 * `sky` sprites (stars) are pinned to the far plane: they pass the depth test only where
 * nothing else was drawn, whatever their nominal distance.
 */

import {
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Vector2,
} from 'three';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  attribute,
  cameraFar,
  clamp,
  cameraNear,
  cameraProjectionMatrix,
  cameraViewMatrix,
  exp,
  Discard,
  float,
  Fn,
  length,
  min,
  positionGeometry,
  pow,
  select,
  uniform,
  varying,
  vec4,
  viewZToLogarithmicDepth,
} from 'three/tsl';
import { POINT_REFERENCE_MAG, POINT_STYLE, PSF_SHARPNESS } from '@/sim/exposure';
import type { DepthMode } from './bodyMaterial';
import { overlayAlpha, overlayBlending } from './hdr';

/** Quad half-size in core radii: the Gaussian is < 1 % beyond this. */
const EXTENT = 3;
/** The profile is cut below this fraction of its peak (2.3 core radii). */
const PSF_CUT = 0.003;
/** Magnitude batches: sprites dimmer than this gain are not drawn. */
const MIN_GAIN = 0.004;

/** Per-sprite shading: where, what colour, how large. */
export interface SpriteShading {
  /** Camera-relative centre, render frame, km (vertex stage). */
  readonly centre: Node<'vec3'>;
  /** Linear RGB times brightness (fragment stage). */
  readonly color: Node<'vec3'>;
  /** Core radius in CSS px, 0 to hide the sprite (vertex stage). */
  readonly radiusPx: Node<'float'>;
}

/** One quad per instance, corners at (±1, ±1): the sprites' geometry, before instancing. */
export function spriteQuads(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute(
    'position',
    new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  return g;
}

/**
 * The sprites' material: a Gaussian PSF on a screen-aligned quad about `centre`, additive,
 * depth-tested and never written (see the module comment). `viewport` is in CSS pixels.
 */
export function spriteMaterial(
  shading: SpriteShading,
  viewport: { value: Vector2 } & Node<'vec2'>,
  depth: DepthMode,
  opts: { sky?: boolean; mask: 'clear' | 'keep' },
): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.depthTest = true;
  overlayBlending(m, opts.mask);
  const viewPos = cameraViewMatrix.mul(vec4(shading.centre, 1));
  const vViewZ = varying(viewPos.z);
  const sky = opts.sky === true;
  // Far plane in NDC: 0 with reversed-Z; with logarithmic depth the depthNode decides.
  const farZ = depth === 'reversed-z' ? 1e-20 : 0;
  m.vertexNode = Fn(() => {
    const clip = cameraProjectionMatrix.mul(viewPos);
    const w = clip.w;
    const ndc = clip.xyz.div(w);
    const halfPx = shading.radiusPx.mul(EXTENT);
    const offset = positionGeometry.xy.mul(halfPx).mul(2).div(viewport);
    // Behind the camera (w ≤ 0): push outside the clip volume rather than mirror.
    const z = select(w.greaterThan(0), sky ? float(farZ) : ndc.z, float(-2));
    return vec4(ndc.xy.add(offset), z, 1);
  })();
  m.colorNode = Fn(() => {
    const r = length(positionGeometry.xy).mul(EXTENT);
    const psf = exp(r.mul(r).mul(-0.5).mul(float(PSF_SHARPNESS)));
    // The quad's corners: nothing to add, and no square hole in the meter's mask.
    Discard(psf.lessThan(PSF_CUT));
    return vec4(shading.color.mul(psf), overlayAlpha(opts.mask));
  })();
  if (depth === 'logarithmic') {
    m.depthNode = sky ? float(1) : viewZToLogarithmicDepth(vViewZ, cameraNear, cameraFar);
  }
  return m;
}

export class SpriteBatch {
  readonly mesh: Mesh;
  readonly positions: Float32Array;
  readonly styles: Float32Array;
  private readonly posAttr: InstancedBufferAttribute;
  private readonly styleAttr: InstancedBufferAttribute;
  private readonly geometry: InstancedBufferGeometry;
  private readonly viewport = uniform(new Vector2(1, 1));
  /** Magnitude batches: how much fainter than their magnitudes the sources are drawn. */
  readonly magnitudeShift = uniform(0);

  constructor(
    readonly capacity: number,
    depth: DepthMode,
    opts: {
      dynamic: boolean;
      name: string;
      sky?: boolean;
      magnitudes?: boolean;
      /** What the sprites do to the meter's mask (hdr.ts). */
      mask: 'clear' | 'keep';
      /** Moves each centre on the GPU (the stars' apparent places in the sky view). */
      centre?: (c: Node<'vec3'>) => Node<'vec3'>;
    },
  ) {
    const g = spriteQuads();
    this.positions = new Float32Array(capacity * 3);
    this.styles = new Float32Array(capacity * 4);
    this.posAttr = new InstancedBufferAttribute(this.positions, 3);
    this.styleAttr = new InstancedBufferAttribute(this.styles, 4);
    if (opts.dynamic) {
      this.posAttr.setUsage(DynamicDrawUsage);
      this.styleAttr.setUsage(DynamicDrawUsage);
    }
    g.setAttribute('iPos', this.posAttr);
    g.setAttribute('iStyle', this.styleAttr);
    g.instanceCount = capacity;
    this.geometry = g;

    const iPos = attribute('iPos', 'vec3');
    const iStyle = attribute('iStyle', 'vec4');
    // Brightness (a multiplier on the colour) and core radius (CSS px) per instance: given,
    // or from the magnitude by the shader twin of pointStyle (sim/exposure.ts).
    let gain: Node<'float'> = float(1);
    let radiusPx: Node<'float'> = iStyle.w;
    if (opts.magnitudes === true) {
      const p = POINT_STYLE;
      const f = pow(10, iStyle.w.sub(POINT_REFERENCE_MAG).mul(-0.4));
      const dim = pow(10, this.magnitudeShift.mul(-0.4));
      const g = min(pow(f, p.gainExponent).mul(dim), p.maxGain);
      const r = clamp(
        pow(f.mul(dim), p.radiusExponent).mul(p.coreRadiusPx),
        p.minRadiusPx,
        p.maxRadiusPx,
      );
      const drawn = g.greaterThanEqual(MIN_GAIN);
      gain = select(drawn, g, float(0));
      radiusPx = select(drawn, r, float(0));
    }
    const m = spriteMaterial(
      {
        centre: opts.centre ? opts.centre(iPos) : iPos,
        color: iStyle.xyz.mul(varying(gain)),
        radiusPx,
      },
      this.viewport,
      depth,
      opts,
    );
    this.mesh = new Mesh(g, m);
    this.mesh.name = opts.name;
    this.mesh.frustumCulled = false;
  }

  /** Viewport size in CSS pixels (sizes are specified in CSS pixels). */
  setViewport(width: number, height: number): void {
    this.viewport.value.set(width, height);
  }

  /** Number of instances drawn (≤ capacity). */
  set count(n: number) {
    this.geometry.instanceCount = Math.min(n, this.capacity);
  }

  markDirty(): void {
    this.posAttr.needsUpdate = true;
    this.styleAttr.needsUpdate = true;
  }
}
