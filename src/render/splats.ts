/**
 * Physical Gaussian splats: blobs of light of a given size in kilometres, such as the packets
 * of a comet's coma and tails (sim/comets.ts). A splat is a 3D Gaussian of emission, seen as
 * a 2D Gaussian of angular width σ/d. Each instance carries its camera-relative centre
 * (render frame, km, float64 on the CPU rounded once), its width σ (km) and its intensity:
 * linear RGB times J, the illuminance it gives at 1 km relative to the Sun's at 1 au.
 *
 * Its luminance (relative to E☉/π, hdr.ts) peaks at J/(2σ²) whatever the distance, as
 * surface brightness does; ∫L dΩ = π·J/d², its flux. Where the blob is smaller than
 * MIN_SIGMA_PX it is drawn that wide and dimmer, flux kept. Where it is wider than
 * MAX_SIGMA_RAD, the camera close to or inside it, it is drawn that wide at its peak
 * luminance, its column's brightness seen from within. A blob whose centre is behind the
 * camera is not drawn.
 *
 * Light, so exposed (hdr.ts), but left out of the meter, as starlight is: the meter's mask
 * (alpha) is kept. A comet's bright core is a few pixels across and its halo and tails are
 * faint and wide; metered as one object they would set the exposure for the core, and the
 * stars and the tails would vanish. The eye keeps its dark adaptation instead. Close to a
 * nucleus the meter keys on the nucleus, about a thousand times brighter than the coma
 * around it. Additive, depth-tested against bodies, never written. Screen-aligned quads,
 * the vertex shader dividing by w itself, as render/sprites.ts does and for the same
 * reasons.
 */

import { DynamicDrawUsage, InstancedBufferAttribute, Mesh, Vector2 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  attribute,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  Discard,
  exp,
  float,
  Fn,
  length,
  min,
  positionGeometry,
  select,
  uniform,
  varying,
  vec4,
  viewZToLogarithmicDepth,
} from 'three/tsl';
import type { DepthMode } from './bodyMaterial';
import { expose, overlayAlpha, overlayBlending } from './hdr';
import { spriteQuads } from './sprites';

/** Quad half-size in σ: the Gaussian beyond holds 0.2 % of the light. */
export const SPLAT_EXTENT = 3.5;
/**
 * The profile drawn: the Gaussian less its value at SPLAT_EXTENT, so it meets zero there
 * without a step (a blob tens of degrees wide would otherwise show its edge, 0.2 % of its
 * peak, as an arc), scaled to keep the Gaussian's total, 2πσ²: `splatProfile(r)`, r in σ.
 */
export const SPLAT_EDGE = Math.exp(-0.5 * SPLAT_EXTENT * SPLAT_EXTENT);
export const SPLAT_NORM = 1 / (1 - SPLAT_EDGE - 0.5 * SPLAT_EXTENT * SPLAT_EXTENT * SPLAT_EDGE);

/** The drawn profile at r σ from the centre, relative to the Gaussian's peak. */
export function splatProfile(r: number): number {
  return r < SPLAT_EXTENT ? SPLAT_NORM * (Math.exp(-0.5 * r * r) - SPLAT_EDGE) : 0;
}
/** Narrowest drawn width, CSS px: a blob is never thinner than the pixels showing it. */
export const MIN_SIGMA_PX = 0.7;
/** Widest drawn width (radians), for a blob that surrounds the camera. */
export const MAX_SIGMA_RAD = 0.5;

export class SplatBatch {
  readonly mesh: Mesh;
  /** Camera-relative centres, render frame, km (3 per splat). */
  readonly centres: Float32Array;
  /** RGB intensity (J times colour) and σ in km (4 per splat). */
  readonly lights: Float32Array;
  private readonly centreAttr: InstancedBufferAttribute;
  private readonly lightAttr: InstancedBufferAttribute;
  private readonly geometry;
  private readonly viewport = uniform(new Vector2(1, 1));
  /** Radians per CSS px at the centre of the view: 2·tan(fovY/2)/height. */
  readonly pxAngle = uniform(1e-3);

  constructor(
    readonly capacity: number,
    depth: DepthMode,
    name: string,
  ) {
    const g = spriteQuads();
    this.centres = new Float32Array(capacity * 3);
    this.lights = new Float32Array(capacity * 4);
    this.centreAttr = new InstancedBufferAttribute(this.centres, 3).setUsage(DynamicDrawUsage);
    this.lightAttr = new InstancedBufferAttribute(this.lights, 4).setUsage(DynamicDrawUsage);
    g.setAttribute('iCentre', this.centreAttr);
    g.setAttribute('iLight', this.lightAttr);
    g.instanceCount = 0;
    this.geometry = g;

    const centre = attribute('iCentre', 'vec3');
    const light = attribute('iLight', 'vec4');
    const m = new MeshBasicNodeMaterial();
    m.transparent = true;
    m.depthWrite = false;
    m.depthTest = true;
    overlayBlending(m, 'keep');

    const viewPos = cameraViewMatrix.mul(vec4(centre, 1));
    const vViewZ = varying(viewPos.z);
    const dist = length(centre);
    const sigmaRad = light.w.div(dist);
    const sigmaEff = clamp(sigmaRad, this.pxAngle.mul(MIN_SIGMA_PX), float(MAX_SIGMA_RAD));
    // Peak luminance J/(2σ²), times (σ/σ_eff)² where the blob is drawn wider than it is.
    const shrink = min(sigmaRad.div(sigmaEff), 1);
    const peak = varying(light.xyz.div(light.w.mul(light.w).mul(2)).mul(shrink.mul(shrink)));
    m.vertexNode = Fn(() => {
      const clip = cameraProjectionMatrix.mul(viewPos);
      const w = clip.w;
      const ndc = clip.xyz.div(w);
      const halfPx = sigmaEff.div(this.pxAngle).mul(SPLAT_EXTENT);
      const offset = positionGeometry.xy.mul(halfPx).mul(2).div(this.viewport);
      // Behind the camera (w ≤ 0): outside the clip volume rather than mirrored.
      const z = select(w.greaterThan(0), ndc.z, float(-2));
      return vec4(ndc.xy.add(offset), z, 1);
    })();
    m.colorNode = Fn(() => {
      const r = length(positionGeometry.xy).mul(SPLAT_EXTENT);
      Discard(r.greaterThan(SPLAT_EXTENT));
      const profile = exp(r.mul(r).mul(-0.5)).sub(SPLAT_EDGE).mul(SPLAT_NORM);
      return vec4(expose(peak.mul(profile)), overlayAlpha('keep'));
    })();
    if (depth === 'logarithmic') {
      m.depthNode = viewZToLogarithmicDepth(vViewZ, cameraNear, cameraFar);
    }
    this.mesh = new Mesh(g, m);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
  }

  /** Viewport in CSS px and the vertical field of view (radians). */
  setView(width: number, height: number, fovY: number): void {
    this.viewport.value.set(width, height);
    this.pxAngle.value = (2 * Math.tan(fovY / 2)) / height;
  }

  /** Number of splats drawn (≤ capacity). */
  set count(n: number) {
    this.geometry.instanceCount = Math.min(n, this.capacity);
  }

  get count(): number {
    return this.geometry.instanceCount;
  }

  markDirty(): void {
    this.centreAttr.needsUpdate = true;
    this.lightAttr.needsUpdate = true;
  }
}
