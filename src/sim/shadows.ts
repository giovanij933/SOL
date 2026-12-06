/**
 * Eclipse shadows, decided once per frame: which bodies' shadows can fall on which
 * (`penumbraReaches`, core/optics/shadow.ts), for the shaders (render/eclipseOptics.ts), and
 * how much of the Sun's light reaches each body's centre past them
 * (`ellipsoidVisibleFraction`, core/optics/eclipse.ts), for bodies drawn as points.
 *
 * True positions and sizes: a shadow falls where it really does whatever the display scale,
 * as the lighting does (render/sunlight.ts). In readable scale a magnified moon's shadow on
 * its planet is therefore smaller than the moon looks, and not behind it as drawn.
 *
 * Light time. Light reaching a receiver at time t passed an occulter a time τ = r/c earlier
 * (r their distance), when the occulter stood v·τ back along its path: for the Moon's
 * shadow on Earth 1.3 s, 38 km at the Moon's orbital speed about the Sun. Each occulter is
 * therefore placed where it was then (to first order in τ), and the Sun likewise, which
 * moves the Moon's shadow on the ground by those 38 km against a geometric calculation: a
 * fifth of a total eclipse's width.
 *
 * Occulters are the bodies' ellipsoids. Rings cast no shadow on other bodies here, and an
 * atmosphere does not bend or dim the light that grazes it: the Moon in Earth's umbra is
 * dark, not the copper of a real total lunar eclipse.
 */

import { IDENTITY, type Mat3 } from '@/core/math/mat3';
import type { MutableVec3, Vec3 } from '@/core/math/vec3';
import { TOP_SCALE_HEIGHTS } from '@/core/optics/atmosphere';
import { ellipsoidVisibleFraction } from '@/core/optics/eclipse';
import { penumbraReaches } from '@/core/optics/shadow';
import { C_KM_S, SUN_RADIUS_KM } from '@/core/units/constants';
import type { BodyRuntime, World } from './world';

/** Occulters a receiver's shaders test, at most. */
export const MAX_OCCULTERS = 4;

/** What shadows one receiver: positions relative to its centre (ICRF, km), light-time corrected. */
export interface ReceiverShadows {
  /** The occulters' body indices, the largest-looking first (at most MAX_OCCULTERS). */
  readonly occulters: number[];
  /** Each occulter's centre where the light passed it. */
  readonly offsets: Vec3[];
  /** The Sun's centre where the light left it. */
  sun: Vec3;
}

export class ShadowPlan {
  /** Switched off, no body shadows another (tests compare frames with and without). */
  enabled = true;
  /** Per body index. */
  readonly receivers: ReceiverShadows[];
  /** Per body index: the fraction of the Sun's light reaching its centre (1 unshadowed). */
  readonly centreLight: Float64Array;
  /** The Sun's radius (km), and its index (-1 without one). */
  readonly sunRadiusKm: number;
  readonly sunIndex: number;
  /** Bounding radius (km) of each body that casts or receives shadows, and with its air. */
  private readonly bodyRadius: Float64Array;
  private readonly reach: Float64Array;
  /** Scratch, so the pair loop (n² per frame) allocates only for the pairs it keeps. */
  private readonly casts: BodyRuntime[] = [];
  private readonly found: { k: number; b: number; offset: Vec3 }[] = [];
  private readonly offset: MutableVec3 = [0, 0, 0];
  private readonly occAt: MutableVec3 = [0, 0, 0];

  constructor(private readonly world: World) {
    const n = world.bodies.length;
    this.receivers = Array.from({ length: n }, () => ({
      occulters: [],
      offsets: [],
      sun: [0, 0, 0],
    }));
    this.centreLight = new Float64Array(n).fill(1);
    this.bodyRadius = new Float64Array(n);
    this.reach = new Float64Array(n);
    const sun = world.has('sun') ? world.get('sun') : null;
    this.sunIndex = sun ? sun.index : -1;
    this.sunRadiusKm = sun && sun.meanRadiusKm > 0 ? sun.meanRadiusKm : SUN_RADIUS_KM;
    for (const b of world.bodies) {
      if (!b.renderable || !b.radiiKm || b.body.kind === 'star') continue;
      const r = Math.max(...b.radiiKm);
      const air = b.body.render.atmosphere;
      const top = air
        ? TOP_SCALE_HEIGHTS *
          Math.max(air.rayleigh.scaleHeightKm.value, air.mie?.scaleHeightKm.value ?? 0)
        : 0;
      this.bodyRadius[b.index] = r;
      this.reach[b.index] = r + top;
    }
  }

  /** Recompute from the world's current state. */
  update(): void {
    const bodies = this.world.bodies;
    this.centreLight.fill(1);
    for (const r of this.receivers) {
      r.occulters.length = 0;
      r.offsets.length = 0;
    }
    const sun = this.sunIndex >= 0 ? bodies[this.sunIndex]! : null;
    if (!this.enabled || !sun || !sun.available) return;
    const casts = this.casts;
    casts.length = 0;
    for (const b of bodies) if (b.available && this.bodyRadius[b.index]! > 0) casts.push(b);
    const found = this.found;
    const offset = this.offset;
    const o = this.occAt;
    for (const rec of casts) {
      const i = rec.index;
      const r = position(rec);
      const s = retarded(sun, r, [0, 0, 0]);
      const sunAbs: Vec3 = [r[0] + s[0], r[1] + s[1], r[2] + s[2]];
      found.length = 0;
      for (const occ of casts) {
        if (occ === rec) continue;
        const k = occ.index;
        retarded(occ, r, offset);
        o[0] = r[0] + offset[0];
        o[1] = r[1] + offset[1];
        o[2] = r[2] + offset[2];
        const rho = this.bodyRadius[k]!;
        if (!penumbraReaches(sunAbs, this.sunRadiusKm, o, rho, r, this.reach[i]!)) continue;
        found.push({
          k,
          b: rho / Math.hypot(...offset),
          offset: [offset[0], offset[1], offset[2]],
        });
      }
      if (found.length === 0) continue;
      found.sort((p, q) => q.b - p.b);
      const out = this.receivers[i]!;
      out.sun = s;
      for (const f of found.slice(0, MAX_OCCULTERS)) {
        out.occulters.push(f.k);
        out.offsets.push(f.offset);
      }
      this.centreLight[i] = this.lightAt(i, [0, 0, 0]);
    }
  }

  /**
   * The fraction of the Sun's light reaching `p` (relative to receiver `i`'s centre, ICRF,
   * km) past the occulters found for it.
   */
  lightAt(i: number, p: Vec3): number {
    const rec = this.receivers[i]!;
    const s = rec.sun;
    const toSun: Vec3 = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
    const dist = Math.hypot(...toSun);
    const dir: Vec3 = [toSun[0] / dist, toSun[1] / dist, toSun[2] / dist];
    const a = Math.asin(Math.min(this.sunRadiusKm / dist, 1));
    let f = 1;
    for (let m = 0; m < rec.occulters.length && f > 0; m++) {
      const occ = this.world.bodies[rec.occulters[m]!]!;
      const R: Mat3 = occ.icrfToBody ?? IDENTITY;
      const o = rec.offsets[m]!;
      const rel: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
      f *= ellipsoidVisibleFraction(mul(R, rel), mul(R, dir), a, occ.radiiKm!);
    }
    return f;
  }
}

function position(b: BodyRuntime): Vec3 {
  return [b.state[0]!, b.state[1]!, b.state[2]!];
}

/**
 * Where `b` was, relative to `r` (ICRF km), when light that reaches `r` now passed it: its
 * position a light time earlier, to first order (v·τ). Written into `out`.
 */
function retarded(b: BodyRuntime, r: Vec3, out: MutableVec3): MutableVec3 {
  const s = b.state;
  const x = s[0]! - r[0];
  const y = s[1]! - r[1];
  const z = s[2]! - r[2];
  const tau = Math.sqrt(x * x + y * y + z * z) / C_KM_S;
  out[0] = x - s[3]! * tau;
  out[1] = y - s[4]! * tau;
  out[2] = z - s[5]! * tau;
  return out;
}

function mul(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
