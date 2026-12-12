/**
 * The sky view's refraction and aberration on the GPU: the twin of core/optics/skyOptics.ts,
 * operation for operation (the method and its accuracy are described there).
 *
 * `SkyOptics` holds the uniforms the layers share, set once a frame by the scene: the
 * zenith in view space (the bodies' and rings' rays) and in the render frame (the stars),
 * the refraction scale k, and the eye's velocity over c (the stars' aberration). In space
 * `on` is 0 and every shader skips all of it.
 *
 * - The stars are drawn where they appear: aberrated, then refracted (`apparentStar`).
 * - A body's proxy box is placed where the body appears (sim/apparent.ts), and each ray
 *   through it is un-refracted before it meets the body where it is (`unrefractedRay`), so
 *   a low Sun or Moon is flattened as the air flattens it. Not the ground's: the air is not
 *   modelled bending the view of the ground.
 */

import { Vector3 } from 'three';
import { clamp, dot, float, Fn, If, length, max, normalize, select, uniform } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { Vec3 } from '@/core/math/vec3';
import { HOLD_DEG, PLANE_EPS, SAEMUNDSSON_RAD } from '@/core/optics/skyOptics';
import { toRender } from './frame';
import { asinPoly, sinCos } from './tslMath';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/** The lift R (radians) at true altitude `h` (radians) for air `k`, and its slope (lift32). */
function lift(h: F, k: F): { r: F; slope: F } {
  const hd0 = h.mul(180 / Math.PI).toVar();
  const hd = max(hd0, HOLD_DEG);
  const q = hd.add(5.11).toVar();
  const sc = sinCos(hd.add(float(10.3).div(q)).mul(Math.PI / 180)).toVar();
  const kA = k.mul(SAEMUNDSSON_RAD).toVar();
  const r = kA.mul(sc.y).div(sc.x);
  const slope = select(
    hd0.lessThan(HOLD_DEG),
    float(0),
    kA
      .mul(float(1).sub(float(10.3).div(q.mul(q))))
      .div(sc.x.mul(sc.x))
      .negate(),
  );
  return { r, slope };
}

/** `u` turned by `d` radians towards the zenith `z` in their vertical plane (s = u·z). */
function towardZenith(u: V3, z: V3, s: F, d: F): V3 {
  const p = z.sub(u.mul(s)).toVar();
  const inv = float(1).div(max(length(p), PLANE_EPS));
  const dd = d.mul(d).toVar();
  const c = float(1).sub(dd.mul(0.5));
  const sn = d.mul(float(1).sub(dd.div(6))).mul(inv);
  return u.mul(c).add(p.mul(sn));
}

/** A true direction → where it appears through air `k` (refract32). */
export function refractDir(u: V3, z: V3, k: F): V3 {
  const s = clamp(dot(u, z), -1, 1).toVar();
  return towardZenith(u, z, s, lift(asinPoly(s), k).r);
}

/** An apparent direction through air `k` → the true one (unrefract32). */
export function unrefractDir(u: V3, z: V3, k: F): V3 {
  const s = clamp(dot(u, z), -1, 1).toVar();
  const a = asinPoly(s).toVar();
  let h: F = a.sub(lift(a, k).r).toVar();
  for (let i = 0; i < 2; i++) {
    const l = lift(h, k);
    h = h.sub(h.add(l.r).sub(a).div(l.slope.add(1))).toVar();
  }
  return towardZenith(u, z, s, h.sub(a));
}

export class SkyOptics {
  /** 1 in the sky view, 0 in space. */
  readonly on = uniform(0);
  /** The air at the eye relative to the ground's (refraction's scale). */
  readonly k = uniform(0);
  /** The zenith in view space (x right, y up, z back). */
  readonly zenithView = uniform(new Vector3(0, 1, 0));
  /** The zenith in the render frame. */
  readonly zenithRender = uniform(new Vector3(0, 1, 0));
  /** The eye's barycentric velocity over c, render frame. */
  readonly beta = uniform(new Vector3());

  /**
   * Set for a frame. `sky` null: space. `zenith` and `beta` are ICRF; `forward` and `up`
   * the camera's (ICRF).
   */
  update(
    sky: { readonly zenith: Vec3; readonly k: number; readonly beta: Vec3 } | null,
    forward: Vec3,
    up: Vec3,
  ): void {
    if (!sky) {
      this.on.value = 0;
      this.k.value = 0;
      return;
    }
    const z = sky.zenith;
    const right: Vec3 = [
      forward[1] * up[2] - forward[2] * up[1],
      forward[2] * up[0] - forward[0] * up[2],
      forward[0] * up[1] - forward[1] * up[0],
    ];
    const dz = (v: Vec3) => v[0] * z[0] + v[1] * z[1] + v[2] * z[2];
    this.zenithView.value.set(dz(right), dz(up), -dz(forward));
    this.zenithRender.value.set(...toRender(z));
    this.beta.value.set(...toRender(sky.beta));
    this.on.value = 1;
    this.k.value = sky.k;
  }

  /**
   * A view ray (view space, unit) un-refracted, when `refracts` (a material's 0 or 1) and
   * the air allow: the true direction the body is met along.
   */
  unrefractedRay(d: V3, refracts: F): V3 {
    const k = this.k.mul(refracts);
    return Fn(() => {
      const out = d.toVar();
      If(k.greaterThan(0), () => {
        out.assign(unrefractDir(d, this.zenithView, k));
      });
      return out;
    })();
  }

  /** A star's centre (render frame, camera-relative) where it appears: aberrated, refracted. */
  apparentStar(centre: V3): V3 {
    return Fn(() => {
      const out = centre.toVar();
      If(this.on.greaterThan(0), () => {
        const len = length(centre);
        const u = normalize(centre.div(len).add(this.beta));
        out.assign(refractDir(u, this.zenithRender, this.k).mul(len));
      });
      return out;
    })();
  }
}
