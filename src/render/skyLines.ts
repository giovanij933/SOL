/**
 * Lines on the sky, at infinity: the constellation figures and the alt-az grid. Each line
 * is cut into short pieces (sim/constellations.ts, sim/altAzGrid.ts) given as pairs of unit
 * vectors in the layer's own frame, turned to the render frame by `rotation` (fixed for
 * figures in ICRF, set each frame for the grid, which turns with the place).
 *
 * Like the stars (render/sprites.ts) the pieces are pinned to the far plane: they pass the
 * depth test only where nothing else was drawn, so the ground and the bodies hide them; and
 * the vertex stage divides by w itself, so the rasterizer never meets w ~ 10¹². Being lines,
 * not points, they are also clipped there by hand: a piece reaching behind a plane 87° from
 * the view direction (beyond any field shown) keeps only its part in front, and a piece
 * wholly behind it is dropped, instead of being mirrored across the screen.
 *
 * With `optics`, each end goes where a star there would appear (aberrated and refracted:
 * render/skyOptics.ts), so the figures meet the stars. An overlay: display values, kept out
 * of the exposure meter (ADR-0010).
 */

import { BufferGeometry, type Color, Float32BufferAttribute, LineSegments, Matrix3 } from 'three';
import { LineBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  float,
  Fn,
  max,
  mix,
  positionGeometry,
  select,
  uniform,
  vec4,
} from 'three/tsl';
import type { Mat3 } from '@/core/math/mat3';
import type { DepthMode } from './bodyMaterial';
import { overlayAlpha, overlayBlending } from './hdr';
import type { SkyOptics } from './skyOptics';

/** Pieces reaching behind this w (the cosine of the angle from the view direction) are cut. */
const NEAR_W = 0.05;

export interface SkyLineOptions {
  readonly name: string;
  readonly depth: DepthMode;
  /** Display colour at weight 1. */
  readonly color: Color;
  /** Move each end where a star there would appear (the figures; not the grid). */
  readonly optics?: SkyOptics;
}

export class SkyLineLayer {
  readonly lines: LineSegments;
  /** The pieces' frame → render frame. */
  readonly rotation = uniform(new Matrix3());
  /** Display colour at weight 1; scaled by `opacity`. */
  readonly color: { value: Color } & Node<'color'>;
  readonly opacity = uniform(1);
  private readonly geometry = new BufferGeometry();

  constructor(opts: SkyLineOptions) {
    this.color = uniform(opts.color.clone());
    const m = new LineBasicNodeMaterial();
    m.name = opts.name;
    m.transparent = true;
    m.depthWrite = false;
    m.depthTest = true;
    overlayBlending(m, 'clear');
    const optics = opts.optics;
    const place = (d: Node<'vec3'>): Node<'vec3'> => {
      const r = this.rotation.mul(d);
      return optics ? optics.apparentStar(r) : r;
    };
    // Far plane in NDC: 0 with reversed-Z; with logarithmic depth the depthNode decides.
    const farZ = opts.depth === 'reversed-z' ? 1e-20 : 0;
    m.vertexNode = Fn(() => {
      const clipOf = (d: Node<'vec3'>) =>
        cameraProjectionMatrix.mul(vec4(cameraViewMatrix.mul(vec4(d, 0)).xyz, 1));
      const a = clipOf(place(positionGeometry));
      const b = clipOf(place(attribute<'vec3'>('partner', 'vec3')));
      const wa = a.w;
      const wb = b.w;
      // This end behind the plane: slide it along the piece to the plane (clip coordinates
      // are linear along it). Both behind: outside the clip volume, dropped.
      const t = clamp(
        float(NEAR_W)
          .sub(wa)
          .div(max(wb.sub(wa), 1e-9)),
        0,
        1,
      );
      const c = select(wa.lessThan(NEAR_W), mix(a, b, t), a);
      const behind = wa.lessThan(NEAR_W).and(wb.lessThan(NEAR_W));
      return vec4(c.xy.div(c.w), select(behind, float(-2), float(farZ)), 1);
    })();
    if (opts.depth === 'logarithmic') m.depthNode = float(1);
    const weight = attribute<'float'>('weight', 'float');
    m.colorNode = vec4(this.color.mul(weight).mul(this.opacity), overlayAlpha('clear'));
    // Empty attributes until the pieces come (the figures wait for their file): a shader
    // compiled without them would read zeros and draw nothing, even once they are set.
    this.setPieces(new Float64Array(0));
    this.lines = new LineSegments(this.geometry, m);
    this.lines.name = opts.name;
    // The pieces are unit vectors about the camera: culling by their bounds is meaningless.
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 1;
  }

  /** Set the frame → render rotation (row-major, as core/math/mat3). */
  setRotation(m: Mat3): void {
    this.rotation.value.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
  }

  /**
   * The pieces: pairs of unit vectors (flat; each piece's start then its end) in the
   * layer's frame, and optionally a weight per vertex (default 1).
   */
  setPieces(pieces: Float64Array, weights?: Float32Array): void {
    const n = pieces.length / 3;
    const pos = Float32Array.from(pieces);
    const partner = new Float32Array(pos.length);
    for (let i = 0; i < n; i += 2) {
      partner.set(pos.subarray(3 * (i + 1), 3 * (i + 2)), 3 * i);
      partner.set(pos.subarray(3 * i, 3 * (i + 1)), 3 * (i + 1));
    }
    this.geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
    this.geometry.setAttribute('partner', new Float32BufferAttribute(partner, 3));
    this.geometry.setAttribute(
      'weight',
      new Float32BufferAttribute(weights ?? new Float32Array(n).fill(1), 1),
    );
  }

  get pieceCount(): number {
    const p = this.geometry.getAttribute('position');
    return p ? p.count / 2 : 0;
  }
}
