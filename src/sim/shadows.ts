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
 * Occulters are the bodies' ellipsoids; Earth's with its air up to UMBRA_MODEL.topKm, and
 * the sunlight its air bends into its umbra is added per receiver (`refractedAt`,
 * core/optics/umbra.ts, ADR-0020): the Moon in Earth's umbra is copper, not black. Rings
 * cast no shadow on other bodies here, and other planets' air neither bends nor dims the
 * light that grazes it. Light bent through Earth's air is not dimmed again by a second
 * occulter in front of the Sun (none happens: the Moon is the only body Earth's umbra
 * reaches).
 */

import { IDENTITY, type Mat3 } from '@/core/math/mat3';
import type { MutableVec3, Vec3 } from '@/core/math/vec3';
import { TOP_SCALE_HEIGHTS } from '@/core/optics/atmosphere';
import { ellipsoidOcculter, ellipsoidVisibleFraction } from '@/core/optics/eclipse';
import { penumbraReaches } from '@/core/optics/shadow';
import {
  buildUmbraTable,
  earthLimbMedium,
  limbRays,
  umbraLightAt,
  UMBRA_MODEL,
  type LimbRays,
  type UmbraTable,
} from '@/core/optics/umbra';
import { C_KM_S, SUN_RADIUS_KM } from '@/core/units/constants';
import { atmosphereInputsOf } from './atmosphereSpec';
import type { BodyRuntime, World } from './world';

/** Occulters a receiver's shaders test, at most. */
export const MAX_OCCULTERS = 4;

/** The body whose air bends sunlight into its umbra (ADR-0020). */
export const REFRACTOR_ID = 'earth';

/**
 * When a receiver's table of bent light is rebuilt: its distance from the refractor or the
 * Sun's angular radius changed by more than these fractions since it was built. The light
 * at a given depth in the shadow goes as 1/D, so 10⁻³ in distance is 0.1 % (the Moon's
 * moves that much in 2.5 hours at most); the Sun's radius sets where the light falls
 * steepest, and 2·10⁻⁴ of it moves that by 0.003′, under 1 % in light (it changes that
 * much in a day at most).
 */
export const UMBRA_REBUILD = { distance: 1e-3, sunRadius: 2e-4 } as const;

/** Rec. 709 luminance weights, for one number from the bent light's three channels. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** What shadows one receiver: positions relative to its centre (ICRF, km), light-time corrected. */
export interface ReceiverShadows {
  /** The occulters' body indices, the largest-looking first (at most MAX_OCCULTERS). */
  readonly occulters: number[];
  /** Each occulter's centre where the light passed it. */
  readonly offsets: Vec3[];
  /** The Sun's centre where the light left it. */
  sun: Vec3;
  /** The refractor's place among the occulters (−1: it is not one this frame). */
  refractor: number;
}

export class ShadowPlan {
  /** Switched off, no body shadows another (tests compare frames with and without). */
  enabled = true;
  /** Per body index. */
  readonly receivers: ReceiverShadows[];
  /** Per body index: the fraction of the Sun's light reaching its centre (1 unshadowed). */
  readonly centreLight: Float64Array;
  /** The refractor's body index (−1 without one), and its radius over its air's top's. */
  readonly refractorIndex: number;
  readonly refractorK: number;
  /** Per body index: its table of bent light, kept from the last time it was asked for. */
  private readonly umbraTables: (UmbraTable | null)[];
  /** Per body index: the bent light at its centre, and the update it was computed in. */
  private readonly centreBent: number[][];
  private readonly centreBentAt: Int32Array;
  private updates = 0;
  /** Per body index, as an occulter: its ellipsoid's radii (km), the refractor's with its air. */
  private readonly occulterRadii: (Vec3 | null)[];
  private rays: LimbRays | null = null;
  private readonly refractorRadiusKm: number;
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
      refractor: -1,
    }));
    this.centreLight = new Float64Array(n).fill(1);
    this.umbraTables = new Array<UmbraTable | null>(n).fill(null);
    this.centreBent = Array.from({ length: n }, () => [0, 0, 0]);
    this.centreBentAt = new Int32Array(n).fill(-1);
    this.occulterRadii = new Array<Vec3 | null>(n).fill(null);
    this.bodyRadius = new Float64Array(n);
    this.reach = new Float64Array(n);
    const sun = world.has('sun') ? world.get('sun') : null;
    this.sunIndex = sun ? sun.index : -1;
    this.sunRadiusKm = sun && sun.meanRadiusKm > 0 ? sun.meanRadiusKm : SUN_RADIUS_KM;
    const refractor = world.has(REFRACTOR_ID) ? world.get(REFRACTOR_ID) : null;
    const refracts = !!(refractor?.radiiKm && refractor.body.render.atmosphere);
    this.refractorIndex = refracts ? refractor.index : -1;
    this.refractorRadiusKm = refracts ? refractor.meanRadiusKm : 0;
    this.refractorK = refracts
      ? this.refractorRadiusKm / (this.refractorRadiusKm + UMBRA_MODEL.topKm)
      : 1;
    for (const b of world.bodies) {
      if (!b.renderable || !b.radiiKm || b.body.kind === 'star') continue;
      const top0 = b.index === this.refractorIndex ? UMBRA_MODEL.topKm : 0;
      const radii: Vec3 = [b.radiiKm[0] + top0, b.radiiKm[1] + top0, b.radiiKm[2] + top0];
      const r = Math.max(...radii);
      const air = b.body.render.atmosphere;
      const top = air
        ? TOP_SCALE_HEIGHTS *
          Math.max(air.rayleigh.scaleHeightKm.value, air.mie?.scaleHeightKm.value ?? 0)
        : 0;
      this.occulterRadii[b.index] = radii;
      this.bodyRadius[b.index] = r;
      this.reach[b.index] = Math.max(...b.radiiKm) + top;
    }
  }

  /**
   * Body `k`'s ellipsoid as an occulter (km): its radii, the refractor's with its air up to
   * UMBRA_MODEL.topKm, below which the light that passes is bent (`refractedAt`).
   */
  occulterRadiiKm(k: number): Vec3 {
    return this.occulterRadii[k]!;
  }

  /** Recompute from the world's current state. */
  update(): void {
    const bodies = this.world.bodies;
    this.centreLight.fill(1);
    this.updates++;
    for (const r of this.receivers) {
      r.occulters.length = 0;
      r.offsets.length = 0;
      r.refractor = -1;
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
      out.refractor = out.occulters.indexOf(this.refractorIndex);
    }
  }

  /**
   * The Sun's light bent into receiver `i`'s centre through the refractor's air, per
   * channel (CHANNEL_WAVELENGTHS_NM), relative to the unobstructed Sun's: in addition to
   * `centreLight`; zero outside the refractor's shadow. Worked out when first asked for
   * after an update; the array is reused.
   */
  centreRefracted(i: number): readonly number[] {
    const c = this.centreBent[i]!;
    if (this.centreBentAt[i] !== this.updates) {
      this.refractedAt(i, [0, 0, 0], c);
      this.centreBentAt[i] = this.updates;
    }
    return c;
  }

  /** `centreRefracted` as one luminance (Rec. 709 weights). */
  centreRefractedLuminance(i: number): number {
    const c = this.centreRefracted(i);
    return LUMA[0] * c[0]! + LUMA[1] * c[1]! + LUMA[2] * c[2]!;
  }

  /**
   * Receiver `i`'s table of bent light (`buildUmbraTable`), while the refractor shadows it
   * (null otherwise): built when first asked for, and again once its distance from the
   * refractor or the Sun's size has changed by UMBRA_REBUILD. A table takes 0.05 s or so.
   */
  umbraTable(i: number): UmbraTable | null {
    const rec = this.receivers[i]!;
    if (rec.refractor < 0) return null;
    const D = Math.hypot(...rec.offsets[rec.refractor]!);
    const a = Math.asin(Math.min(this.sunRadiusKm / Math.hypot(...rec.sun), 1));
    const t = this.umbraTables[i];
    if (
      t &&
      Math.abs(t.distanceKm / D - 1) < UMBRA_REBUILD.distance &&
      Math.abs(t.sunRadius / a - 1) < UMBRA_REBUILD.sunRadius
    )
      return t;
    if (!this.rays) {
      const refractor = this.world.bodies[this.refractorIndex]!;
      const air = atmosphereInputsOf(refractor.body.render.atmosphere!);
      this.rays = limbRays(earthLimbMedium(air), this.refractorRadiusKm);
    }
    return (this.umbraTables[i] = buildUmbraTable(this.rays, D, a));
  }

  /**
   * The Sun's light bent through the refractor's air into `p` (relative to receiver `i`'s
   * centre, ICRF, km), per channel, relative to the unobstructed Sun's, into `out`: the
   * shaders' `bentLight` (render/eclipseOptics.ts). The depth in the shadow, x = d − b,
   * comes from the same reduction of the ellipsoid to disks as the direct light's
   * (`ellipsoidOcculter`, the refractor with its air), b being the solid planet's radius
   * there, asin(k·sin b_air) with k = refractorK.
   */
  refractedAt(i: number, p: Vec3, out: number[] = [0, 0, 0]): number[] {
    out[0] = out[1] = out[2] = 0;
    const rec = this.receivers[i]!;
    const table = this.umbraTable(i);
    if (!table) return out;
    const s = rec.sun;
    const toSun: Vec3 = [s[0] - p[0], s[1] - p[1], s[2] - p[2]];
    const dist = Math.hypot(...toSun);
    const dir: Vec3 = [toSun[0] / dist, toSun[1] / dist, toSun[2] / dist];
    const a = Math.asin(Math.min(this.sunRadiusKm / dist, 1));
    const k = rec.occulters[rec.refractor]!;
    const occ = this.world.bodies[k]!;
    const R: Mat3 = occ.icrfToBody ?? IDENTITY;
    const o = rec.offsets[rec.refractor]!;
    const rel: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const disks = ellipsoidOcculter(mul(R, rel), mul(R, dir), a, this.occulterRadii[k]!);
    if (!disks) return out;
    return umbraLightAt(table, disks.d - Math.asin(this.refractorK * Math.sin(disks.b)), out);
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
      f *= ellipsoidVisibleFraction(mul(R, rel), mul(R, dir), a, this.occulterRadii[occ.index]!);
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
