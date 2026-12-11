/**
 * Readable scale (ADR-0008): distance-adaptive magnification of bodies and of satellite
 * systems, so that from any viewpoint every body spans at least a few pixels while
 * close-ups stay true to scale.
 *
 * For each body B with radius R at camera distance d:
 *   S_B = clamp(d·θmin / R, 1, S_max)                         (radius magnification)
 * For each primary P with satellites (innermost at distance r_in):
 *   S_off(P) = max(1, max(k·R_P, k_r·R_ring)·S_P / r_in)       (satellite offsets about P)
 * so the innermost moon stays k times outside the magnified primary, and k_r times outside
 * its magnified rings (R_ring = 0 without rings). A moon's own magnification is capped so
 * its disk fills at most a quarter of the gap between the magnified primary (or rings) and
 * the innermost (scaled) orbit. A comet's nucleus is capped at a small share of its head's
 * radius (sim/comets.ts): the coma is what shows, and a nucleus drawn larger would hide it.
 *
 * Positions of planets and of the Sun are never moved; only satellite offsets scale, about
 * their primary's centre. A blend β ∈ [0, 1] animates between true (0) and readable (1):
 * every factor F becomes F^β (interpolation in log space).
 *
 * Pure: arrays are indexed like `World.bodies`.
 */

import { activeHeadKm } from './comets';
import type { BodyRuntime, World } from './world';

export interface ScaleParams {
  /** Target minimum angular radius (rad) of every body in readable mode. */
  thetaMin: number;
  /** Cap on the Sun's magnification, so its disk never approaches Mercury's perihelion. */
  sunMax: number;
  /** Cap for every other body. */
  bodyMax: number;
  /** Innermost satellite stays this many magnified primary radii from the centre. */
  moonClearance: number;
  /** …and this many magnified ring radii (Mimas orbits at 1.36 A-ring radii). */
  ringClearance: number;
  /** A comet's magnified nucleus stays within this share of its head's radius. */
  nucleusInHead: number;
}

export const DEFAULT_SCALE_PARAMS: ScaleParams = {
  thetaMin: 0.004,
  sunMax: 15,
  bodyMax: 1e6,
  moonClearance: 1.8,
  ringClearance: 1.25,
  nucleusInHead: 0.05,
};

export class ScaleModel {
  /** Blend between true (0) and readable (1). */
  beta = 1;
  /** Per-body radius magnification (effective, after β). */
  readonly radiusScale: Float64Array;
  /** Per-body displayed position, SSB-relative ICRF km. */
  readonly displayPos: Float64Array;
  /** Per-primary satellite offset scale (effective, after β); 1 for bodies without moons. */
  readonly offsetScale: Float64Array;
  private readonly rawScale: Float64Array;
  /** Indices of satellites per primary index. */
  private readonly satellites: readonly (readonly number[])[];
  /** Topological order: parents before children. */
  private readonly order: readonly number[];

  constructor(
    private readonly world: World,
    public params: ScaleParams = DEFAULT_SCALE_PARAMS,
  ) {
    const n = world.bodies.length;
    this.radiusScale = new Float64Array(n).fill(1);
    this.offsetScale = new Float64Array(n).fill(1);
    this.rawScale = new Float64Array(n).fill(1);
    this.displayPos = new Float64Array(3 * n);
    const sats: number[][] = world.bodies.map(() => []);
    for (const b of world.bodies) {
      const p = b.parent;
      if (p && p.body.kind !== 'star' && b.renderable) sats[p.index]!.push(b.index);
    }
    this.satellites = sats;
    const order: number[] = [];
    const seen = new Set<number>();
    const visit = (i: number): void => {
      if (seen.has(i)) return;
      const p = world.bodies[i]!.parent;
      if (p) visit(p.index);
      seen.add(i);
      order.push(i);
    };
    for (let i = 0; i < n; i++) visit(i);
    this.order = order;
  }

  /** Recompute for the current world state and camera position (SSB ICRF km). */
  update(camera: ArrayLike<number>): void {
    const { world, params } = this;
    const beta = Math.min(Math.max(this.beta, 0), 1);
    const bodies = world.bodies;
    const sun = world.has('sun') ? world.get('sun') : null;
    // 1. Raw magnification from the camera distance.
    for (const b of bodies) {
      const s = b.state;
      const d = Math.hypot(s[0]! - camera[0]!, s[1]! - camera[1]!, s[2]! - camera[2]!);
      this.rawScale[b.index] = this.rawMagnification(b, d, sun);
    }
    // 2. Satellite systems: offsets and moon caps.
    this.offsetScale.fill(1);
    for (const b of bodies) {
      const moons = this.satellites[b.index]!;
      if (!moons.length || !b.available) continue;
      const ps = b.state;
      let rIn = Infinity;
      for (const m of moons) {
        const ms = bodies[m]!.state;
        if (!bodies[m]!.available) continue;
        rIn = Math.min(rIn, Math.hypot(ms[0]! - ps[0]!, ms[1]! - ps[1]!, ms[2]! - ps[2]!));
      }
      if (!Number.isFinite(rIn) || rIn <= 0) continue;
      const sP = this.rawScale[b.index]!;
      const rP = b.meanRadiusKm * sP;
      const rRing = b.ringOuterKm * sP;
      const sOff = Math.max(
        1,
        Math.max(params.moonClearance * rP, params.ringClearance * rRing) / rIn,
      );
      this.offsetScale[b.index] = sOff;
      const gap = rIn * sOff - Math.max(rP, rRing);
      for (const m of moons) {
        const R = bodies[m]!.meanRadiusKm;
        if (R <= 0) continue;
        const cap = Math.max(1, (0.25 * gap) / R);
        this.rawScale[m] = Math.min(this.rawScale[m]!, cap);
      }
    }
    // 3. Apply β and place bodies, parents first.
    for (const i of this.order) {
      const b = bodies[i]!;
      this.radiusScale[i] = Math.pow(this.rawScale[i]!, beta);
      const s = b.state;
      const p = b.parent;
      const o = 3 * i;
      if (p && this.offsetScale[p.index]! !== 1 && p.body.kind !== 'star') {
        const k = Math.pow(this.offsetScale[p.index]!, beta);
        const ps = p.state;
        const po = 3 * p.index;
        for (let j = 0; j < 3; j++) {
          this.displayPos[o + j] = this.displayPos[po + j]! + k * (s[j]! - ps[j]!);
        }
      } else {
        this.displayPos[o] = s[0]!;
        this.displayPos[o + 1] = s[1]!;
        this.displayPos[o + 2] = s[2]!;
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      this.offsetScale[i] = Math.pow(this.offsetScale[i]!, beta);
    }
  }

  /**
   * The magnification body `index` gets once the camera is `distanceKm` from it, β applied:
   * step 1's rule (with a comet nucleus's cap). The moon caps of step 2 are left out: they
   * only lower a magnification above 1, and never below 1.
   */
  magnificationAt(index: number, distanceKm: number): number {
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    const beta = Math.min(Math.max(this.beta, 0), 1);
    return Math.pow(this.rawMagnification(this.world.bodies[index]!, distanceKm, sun), beta);
  }

  /** Step 1: magnification of `b` seen from `d` km, before moon caps and β. */
  private rawMagnification(b: BodyRuntime, d: number, sun: BodyRuntime | null): number {
    const { params } = this;
    const R = b.meanRadiusKm;
    if (!(R > 0) || !b.available) return 1;
    let cap = b.body.kind === 'star' ? params.sunMax : params.bodyMax;
    const law = b.body.magnitude;
    if (law?.model === 'comet' && sun?.available) {
      const s = b.state;
      const u = sun.state;
      const r = Math.hypot(s[0]! - u[0]!, s[1]! - u[1]!, s[2]! - u[2]!);
      const head = activeHeadKm(law, r);
      if (head !== null) cap = Math.min(cap, Math.max(1, (params.nucleusInHead * head) / R));
    }
    return Math.min(Math.max((d * params.thetaMin) / R, 1), cap);
  }

  /** Displayed radius (km) of body `index` along its mean radius. */
  displayRadius(index: number): number {
    return this.world.bodies[index]!.meanRadiusKm * this.radiusScale[index]!;
  }
}
