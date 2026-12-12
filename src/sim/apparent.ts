/**
 * The sky view's apparent places (core/frames/apparent.ts). Each frame on the ground (or
 * flying to and from it), every body but the ground is moved from where it is to where the
 * eye sees it: back along its motion by the light time, tilted by the eye's own motion
 * (Earth's orbit and turning: aberration), and lifted by the air at the eye. The result is
 * written over the scale model's displayed positions, so labels, points, picking, the
 * glare, the look-at and the readouts all follow; the stars get the same on the GPU
 * (render/skyOptics.ts).
 *
 * `airless` keeps each place before refraction: a body's shader un-refracts every ray and
 * meets the body there, so the air flattens a low Sun (render/skyOptics.ts).
 *
 * Pure: arrays are indexed like `World.bodies`.
 */

import { apparentPlace } from '@/core/frames/apparent';
import type { Vec3 } from '@/core/math/vec3';
import { AU_KM, C_KM_S, EARTH_OMEGA_RAD_S } from '@/core/units/constants';
import type { ScaleModel } from './scale';
import type { BodyRuntime, World } from './world';

export class ApparentPlaces {
  /** Whether the displayed positions hold apparent places this frame. */
  active = false;
  /** The air at the eye relative to the ground's (refraction's scale). */
  k = 0;
  /** The eye's barycentric velocity over c (ICRF). */
  readonly beta: [number, number, number] = [0, 0, 0];
  /** Per body: the displayed place with light time and aberration, not refraction. */
  readonly airless: Float64Array;

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
  ) {
    this.airless = new Float64Array(3 * world.bodies.length);
  }

  /**
   * Overwrite the scale model's displayed positions (just updated for this frame) with
   * apparent places seen from `eye` (SSB-relative ICRF km), standing on `groundId`, which
   * turns with it, under air `k` about `zenith` (ICRF unit vector).
   */
  apply(eye: Vec3, groundId: string, zenith: Vec3, k: number): void {
    const { world } = this;
    const disp = this.scale.displayPos;
    const ground = world.get(groundId);
    const { v, sunDistAu } = this.observer(eye, ground);
    for (const b of world.bodies) {
      const i = 3 * b.index;
      if (b === ground || !b.available) {
        this.airless[i] = disp[i]!;
        this.airless[i + 1] = disp[i + 1]!;
        this.airless[i + 2] = disp[i + 2]!;
        continue;
      }
      const s = b.state;
      const p = apparentPlace(
        [disp[i]! - eye[0], disp[i + 1]! - eye[1], disp[i + 2]! - eye[2]],
        [s[3]!, s[4]!, s[5]!],
        v,
        zenith,
        k,
        sunDistAu,
      );
      for (let j = 0; j < 3; j++) {
        this.airless[i + j] = eye[j]! + p.airless[j]! * p.distKm;
        disp[i + j] = eye[j]! + p.apparent[j]! * p.distKm;
      }
    }
    this.beta[0] = v[0] / C_KM_S;
    this.beta[1] = v[1] / C_KM_S;
    this.beta[2] = v[2] / C_KM_S;
    this.k = k;
    this.active = true;
  }

  /**
   * Where body `b` appears from `eye` (SSB-relative ICRF km), computed from its geometric
   * displayed place without writing anything: for a look chosen between frames, before the
   * displayed positions hold apparent places. (Once they do, they are the answer.)
   */
  seen(b: BodyRuntime, eye: Vec3, groundId: string, zenith: Vec3, k: number): Vec3 {
    const ground = this.world.get(groundId);
    const i = 3 * b.index;
    const d = this.scale.displayPos;
    if (b === ground || !b.available) return [d[i]!, d[i + 1]!, d[i + 2]!];
    const { v, sunDistAu } = this.observer(eye, ground);
    const s = b.state;
    const p = apparentPlace(
      [d[i]! - eye[0], d[i + 1]! - eye[1], d[i + 2]! - eye[2]],
      [s[3]!, s[4]!, s[5]!],
      v,
      zenith,
      k,
      sunDistAu,
    );
    return [
      eye[0] + p.apparent[0] * p.distKm,
      eye[1] + p.apparent[1] * p.distKm,
      eye[2] + p.apparent[2] * p.distKm,
    ];
  }

  /** The eye's barycentric velocity, turning with the ground, and its distance from the Sun. */
  private observer(eye: Vec3, ground: BodyRuntime): { v: Vec3; sunDistAu: number } {
    const { world } = this;
    const disp = this.scale.displayPos;
    const g = ground.state;
    // v = v_ground + Ω × (eye − centre), Ω along the ground's pole (row 3 of ICRF → body).
    const R = ground.icrfToBody;
    const w: Vec3 = R
      ? [R[6] * EARTH_OMEGA_RAD_S, R[7] * EARTH_OMEGA_RAD_S, R[8] * EARTH_OMEGA_RAD_S]
      : [0, 0, 0];
    const o = 3 * ground.index;
    const r: Vec3 = [eye[0] - disp[o]!, eye[1] - disp[o + 1]!, eye[2] - disp[o + 2]!];
    const v: Vec3 = [
      g[3]! + w[1] * r[2] - w[2] * r[1],
      g[4]! + w[2] * r[0] - w[0] * r[2],
      g[5]! + w[0] * r[1] - w[1] * r[0],
    ];
    const sun = world.has('sun') ? world.get('sun') : null;
    const sunDistAu = sun?.available
      ? Math.hypot(sun.state[0]! - eye[0], sun.state[1]! - eye[1], sun.state[2]! - eye[2]) / AU_KM
      : 1;
    return { v, sunDistAu };
  }

  /** Back in space: displayed positions stay geometric. */
  clear(): void {
    this.active = false;
    this.k = 0;
    this.beta.fill(0);
  }
}
