/**
 * Atmospheric scattering: the plain-math twin of the atmosphere shaders
 * (`render/atmosphereOptics.ts`, used by the atmosphere, cloud and body materials). The
 * shaders mirror these functions line for line; the tests check them against brute-force
 * integration and published optical depths.
 *
 * Model
 * - Two species, each with an exponential density profile over the planet's ellipsoid,
 *   ρ(h) = e^(−h/H): molecules (Rayleigh: pure scattering, phase 3/16π·(1 + cos²θ)) and
 *   aerosols or haze (Mie: extinction, single-scattering albedo ϖ, Cornette–Shanks phase
 *   with asymmetry g). The catalogue gives each as a vertical optical depth per colour
 *   channel (at CHANNEL_WAVELENGTHS_NM) and a scale height.
 * - Single scattering. Sunlight reaching a point is attenuated along the slant path to the
 *   Sun, whose column is closed-form (`slantColumn`, a Chapman-function approximation)
 *   rather than a second loop; below the horizon the planet hides the Sun, with a smooth
 *   step across its disk.
 * - The view ray is integrated in `STEPS` segments, spaced quadratically about the ray's
 *   lowest point (where the air is densest: the camera's end of a ray looking up, the
 *   ground's end of one looking down, the tangent point of one through the limb). Within a
 *   segment the density is taken as exponential in distance (logarithmic mean of the end
 *   densities), and light scattered inside it is attenuated by (1 − e^(−Δτ))/Δτ, which keeps
 *   the sum energy-conserving at any step size (Hillaire 2015, "Physically based and
 *   unified volumetric rendering in Frostbite").
 *
 * Units: radiances are I/F, π·L/E☉, the surfaces' unit (a white Lambertian surface lit
 * face-on is 1).
 *
 * Not modelled: multiple scattering (twilight and the night side of the terminator are too
 * dark), ozone absorption, refraction, a full spectrum instead of three wavelengths.
 */

import type { Vec3 } from '@/core/math/vec3';

/** Wavelengths (nm) of the red, green and blue channels the coefficients refer to. */
export const CHANNEL_WAVELENGTHS_NM: Vec3 = [680, 550, 440];

/** The atmosphere is cut off where the densest-reaching species has fallen to e^(−10). */
export const TOP_SCALE_HEIGHTS = 10;

/** Segments along each view ray (shaders use the same number). */
export const STEPS = 20;

/** Largest exponent passed to exp() (keeps float32 finite; e^60 ≈ 10²⁶). */
export const EXP_MAX = 60;

export interface ScatteringSpecies {
  /** Extinction coefficient at altitude 0, per km, per channel. */
  readonly extinctionPerKm: Vec3;
  /** Scattering coefficient at altitude 0, per km, per channel. */
  readonly scatteringPerKm: Vec3;
  /** Density scale height (km). */
  readonly scaleHeightKm: number;
}

export interface Atmosphere {
  readonly rayleigh: ScatteringSpecies;
  /** Aerosols or haze, with the Cornette–Shanks asymmetry parameter g. */
  readonly mie: (ScatteringSpecies & { readonly g: number }) | null;
  /** Height of the modelled top above the surface (km). */
  readonly topKm: number;
}

/** The catalogue's description of an atmosphere (values only). */
export interface AtmosphereInputs {
  /** Vertical optical depth of the molecular atmosphere, per channel. */
  readonly rayleighOpticalDepth: Vec3;
  readonly rayleighScaleHeightKm: number;
  readonly mie?: {
    /** Vertical extinction optical depth, per channel. */
    readonly opticalDepth: Vec3;
    readonly singleScatteringAlbedo: number;
    readonly asymmetry: number;
    readonly scaleHeightKm: number;
  };
}

const div3 = (v: Vec3, s: number): Vec3 => [v[0] / s, v[1] / s, v[2] / s];
const mul3 = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];

/** Coefficients from vertical optical depths: β = τ/H (the column of e^(−h/H) is H). */
export function makeAtmosphere(i: AtmosphereInputs): Atmosphere {
  const hR = i.rayleighScaleHeightKm;
  const rBeta = div3(i.rayleighOpticalDepth, hR);
  const m = i.mie;
  const mBeta = m ? div3(m.opticalDepth, m.scaleHeightKm) : null;
  return {
    rayleigh: { extinctionPerKm: rBeta, scatteringPerKm: rBeta, scaleHeightKm: hR },
    mie:
      m && mBeta
        ? {
            extinctionPerKm: mBeta,
            scatteringPerKm: mul3(mBeta, m.singleScatteringAlbedo),
            scaleHeightKm: m.scaleHeightKm,
            g: m.asymmetry,
          }
        : null,
    topKm: TOP_SCALE_HEIGHTS * Math.max(hR, m?.scaleHeightKm ?? 0),
  };
}

/**
 * The same atmosphere drawn S times larger (readable scale): lengths × S, coefficients ÷ S,
 * so every optical depth, and so every colour, is unchanged.
 */
export function scaleAtmosphere(a: Atmosphere, s: number): Atmosphere {
  const sp = <T extends ScatteringSpecies>(x: T): T => ({
    ...x,
    extinctionPerKm: div3(x.extinctionPerKm, s),
    scatteringPerKm: div3(x.scatteringPerKm, s),
    scaleHeightKm: x.scaleHeightKm * s,
  });
  return { rayleigh: sp(a.rayleigh), mie: a.mie ? sp(a.mie) : null, topKm: a.topKm * s };
}

/**
 * Scaled complementary error function erfcx(y) = e^(y²)·erfc(y), y ≥ 0:
 * 1/(√π·((1 − 1/π)·y + √(y² + π)/π)). Exact at 0 and in its first two terms at ∞; within
 * 1.3 % between.
 */
export function erfcxApprox(y: number): number {
  return 1 / (Math.sqrt(Math.PI) * ((1 - 1 / Math.PI) * y + Math.sqrt(y * y + Math.PI) / Math.PI));
}

/**
 * Column of the density e^(−(r′ − R)/H), in km, along a ray from radius r with cosine of
 * zenith angle μ out to infinity (1 at altitude 0 per km).
 *
 * Above the horizontal: H·e^(−(r − R)/H)·Ch(x, μ) with x = r/H and the large-x asymptotic
 * Chapman function Ch(x, μ) = √(πx/2)·erfcx(√(x/2)·μ), which is 1/μ for a flat atmosphere
 * and √(πx/2) grazing. Below it the ray passes a tangent point at r_t = r·√(1 − μ²): the
 * column is twice the horizontal column from there minus the column back up the other way,
 * with the exponent combined as (R − r_t)/H so that it stays finite.
 */
export function slantColumn(r: number, mu: number, R: number, H: number): number {
  const x = r / H;
  const up = Math.sqrt(x / 2) * erfcxApprox(Math.sqrt(x / 2) * Math.abs(mu)) * Math.sqrt(Math.PI);
  const here = Math.exp(Math.min((R - r) / H, EXP_MAX));
  if (mu >= 0) return H * here * up;
  const rt = r * Math.sqrt(Math.max(1 - mu * mu, 0));
  const tangent = Math.sqrt((Math.PI * rt) / (2 * H)) * Math.exp(Math.min((R - rt) / H, EXP_MAX));
  return H * (2 * tangent - here * up);
}

/**
 * Fraction of the Sun's disk above the planet's horizon, seen from radius r ≥ R with the
 * Sun at cos zenith μ: a smooth step over the Sun's angular radius θ around the horizon's
 * zenith angle (μ_h = −√(1 − (R/r)²), and dχ ≈ (μ − μ_h)·r/R there).
 */
export function sunVisibility(r: number, mu: number, R: number, theta: number): number {
  const q = Math.min(R / r, 1);
  const muH = -Math.sqrt(1 - q * q);
  const x = (mu - muH) / Math.max(q, 1e-6);
  const w = Math.max(theta, 1e-6);
  const s = Math.min(Math.max((x + w) / (2 * w), 0), 1);
  return s * s * (3 - 2 * s);
}

/** Optical depth (per channel) from radius r towards cos zenith μ, out of the atmosphere. */
export function opticalDepthToSpace(a: Atmosphere, r: number, mu: number, R: number): Vec3 {
  const cR = slantColumn(r, mu, R, a.rayleigh.scaleHeightKm);
  const cM = a.mie ? slantColumn(r, mu, R, a.mie.scaleHeightKm) : 0;
  const bR = a.rayleigh.extinctionPerKm;
  const bM = a.mie?.extinctionPerKm ?? [0, 0, 0];
  return [bR[0] * cR + bM[0] * cM, bR[1] * cR + bM[1] * cM, bR[2] * cR + bM[2] * cM];
}

/** Sunlight reaching radius r (per channel, fraction of the top-of-atmosphere value). */
export function sunTransmittance(
  a: Atmosphere,
  r: number,
  mu: number,
  R: number,
  sunAngularRadius: number,
): Vec3 {
  const t = opticalDepthToSpace(a, r, mu, R);
  const v = sunVisibility(r, mu, R, sunAngularRadius);
  return [Math.exp(-t[0]) * v, Math.exp(-t[1]) * v, Math.exp(-t[2]) * v];
}

/** Rayleigh phase function (per steradian). */
export function rayleighPhase(cosTheta: number): number {
  return (3 / (16 * Math.PI)) * (1 + cosTheta * cosTheta);
}

/** Cornette–Shanks phase function (per steradian), asymmetry g. */
export function miePhase(g: number, cosTheta: number): number {
  const g2 = g * g;
  const d = 1 + g2 - 2 * g * cosTheta;
  return (
    ((3 / (8 * Math.PI)) * (1 - g2) * (1 + cosTheta * cosTheta)) / ((2 + g2) * d * Math.sqrt(d))
  );
}

/** Radius of the ellipsoid along the direction of p (its "local radius"). */
export function localRadius(p: Vec3, invRadii: Vec3): number {
  const r = Math.hypot(p[0], p[1], p[2]);
  const s = Math.hypot(p[0] * invRadii[0], p[1] * invRadii[1], p[2] * invRadii[2]);
  return r / s;
}

/**
 * Where a ray (origin o, unit direction d, body frame, km) is inside the atmosphere and in
 * front of the planet: [t0, t1] in km, or null if it misses the atmosphere.
 */
export function atmosphereSegment(
  o: Vec3,
  d: Vec3,
  radii: Vec3,
  topKm: number,
): { t0: number; t1: number; ground: boolean } | null {
  const top = rayEllipsoid(o, d, [radii[0] + topKm, radii[1] + topKm, radii[2] + topKm]);
  if (!top || top[1] <= 0) return null;
  const t0 = Math.max(top[0], 0);
  let t1 = top[1];
  let ground = false;
  const g = rayEllipsoid(o, d, radii);
  if (g && g[0] > 0 && g[0] < t1) {
    t1 = g[0];
    ground = true;
  }
  return { t0, t1, ground };
}

/** Both roots of a ray against an ellipsoid (unit-sphere space, stable form), or null. */
export function rayEllipsoid(o: Vec3, d: Vec3, radii: Vec3): [number, number] | null {
  const ou = [o[0] / radii[0], o[1] / radii[1], o[2] / radii[2]];
  const du = [d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]];
  const a = du[0]! * du[0]! + du[1]! * du[1]! + du[2]! * du[2]!;
  const b = ou[0]! * du[0]! + ou[1]! * du[1]! + ou[2]! * du[2]!;
  const c = ou[0]! * ou[0]! + ou[1]! * ou[1]! + ou[2]! * ou[2]! - 1;
  const disc = b * b - a * c;
  if (disc < 0) return null;
  const q = -b - (b >= 0 ? 1 : -1) * Math.sqrt(disc);
  const x = q / a;
  const y = q === 0 ? 0 : c / q;
  return x < y ? [x, y] : [y, x];
}

export interface ScatterResult {
  /** Light scattered towards the camera along the segment (I/F, per channel). */
  readonly inScatter: Vec3;
  /** Transmittance of the segment (per channel). */
  readonly transmittance: Vec3;
}

export interface SplitScatterResult extends ScatterResult {
  /** The same from t0 to each split point, in the order given. */
  readonly splits: readonly ScatterResult[];
}

/**
 * Single scattering along o + t·d, t ∈ [t0, t1] (body frame, km; d a unit vector), for a
 * planet with semi-axes `radii` lit by the Sun in direction `sunDir`.
 *
 * `splits` are distances along the ray (clamped to [t0, t1]) at which the cumulative
 * in-scatter and transmittance are also wanted, as if the integration had stopped there: at a
 * cloud deck, or at the ground for a ray that grazes the limb. They come from the same steps,
 * plus one partial step from the last node before each split to the split, so they cost
 * little and agree with the full integration up to the split.
 *
 * Heights are held ≥ 0, and the Sun is seen from no lower than the ground: a ray that grazes
 * through the edge of the planet (the far part of a limb pixel) sees air at ground density
 * along that chord instead of an exponential blow-up.
 */
export function integrateSegment(
  a: Atmosphere,
  radii: Vec3,
  sunDir: Vec3,
  sunAngularRadius: number,
  o: Vec3,
  d: Vec3,
  t0: number,
  t1: number,
  steps = STEPS,
  splits: readonly number[] = [],
): SplitScatterResult {
  const inv: Vec3 = [1 / radii[0], 1 / radii[1], 1 / radii[2]];
  const hR = a.rayleigh.scaleHeightKm;
  const hM = a.mie?.scaleHeightKm ?? 1;
  const bRe = a.rayleigh.extinctionPerKm;
  const bRs = a.rayleigh.scatteringPerKm;
  const bMe = a.mie?.extinctionPerKm ?? [0, 0, 0];
  const bMs = a.mie?.scatteringPerKm ?? [0, 0, 0];
  const cosTheta = d[0] * sunDir[0] + d[1] * sunDir[1] + d[2] * sunDir[2];
  const pR = rayleighPhase(cosTheta);
  const pM = a.mie ? miePhase(a.mie.g, cosTheta) : 0;
  const node = segmentNodes(o, d, t0, t1);
  const at = (t: number): Vec3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  const height = (p: Vec3) => {
    const r = Math.hypot(p[0], p[1], p[2]);
    const R = localRadius(p, inv);
    return { r, R, h: Math.max(r - R, 0) };
  };

  /** One step from ta to tb (end heights ha, hb) added to L and T. */
  const step = (L: number[], T: number[], ta: number, tb: number, ha: number, hb: number) => {
    const ds = tb - ta;
    const colR = segmentColumn(ha, hb, hR, ds);
    const colM = a.mie ? segmentColumn(ha, hb, hM, ds) : 0;
    // Sunlight at the step's midpoint.
    const pm = at((ta + tb) / 2);
    const m = height(pm);
    const mu = (pm[0] * sunDir[0] + pm[1] * sunDir[1] + pm[2] * sunDir[2]) / m.r;
    const sun = sunTransmittance(a, Math.max(m.r, m.R), mu, m.R, sunAngularRadius);
    for (let k = 0; k < 3; k++) {
      const tau = bRe[k]! * colR + bMe[k]! * colM;
      const scatter = bRs[k]! * colR * pR + bMs[k]! * colM * pM;
      // (1 − e^(−τ))/τ; τ is held ≥ 10⁻⁴, where float32 still resolves 1 − e^(−τ).
      const tc = Math.max(tau, 1e-4);
      const within = (1 - Math.exp(-tc)) / tc;
      L[k]! += T[k]! * scatter * sun[k]! * within;
      T[k]! *= Math.exp(-tau);
    }
  };

  // Each split: its distance, the step it falls in, and the state at that step's start.
  const cuts = splits.map((t) => {
    const ts = Math.min(Math.max(t, t0), t1);
    const u = segmentNodeU(o, d, t0, t1, ts);
    return {
      ts,
      k: Math.min(Math.max(Math.floor(u * steps), 0), steps - 1),
      L: [0, 0, 0],
      T: [1, 1, 1],
    };
  });

  const L = [0, 0, 0];
  const T = [1, 1, 1];
  let ta = t0;
  let ha = height(at(t0)).h;
  for (let i = 0; i < steps; i++) {
    for (const c of cuts) {
      if (c.k === i) {
        c.L = [...L];
        c.T = [...T];
      }
    }
    const tb = node((i + 1) / steps);
    const hb = height(at(tb)).h;
    step(L, T, ta, tb, ha, hb);
    ta = tb;
    ha = hb;
  }
  const pi = (v: number[]): Vec3 => [v[0]! * Math.PI, v[1]! * Math.PI, v[2]! * Math.PI];
  return {
    inScatter: pi(L),
    transmittance: [T[0]!, T[1]!, T[2]!],
    splits: cuts.map((c) => {
      // The partial step from the last node before the split to the split.
      const tk = Math.min(node(c.k / steps), c.ts);
      step(c.L, c.T, tk, c.ts, height(at(tk)).h, height(at(c.ts)).h);
      return { inScatter: pi(c.L), transmittance: [c.T[0]!, c.T[1]!, c.T[2]!] };
    }),
  };
}

/**
 * Node positions along [t0, t1] for u ∈ [0, 1]: quadratic in u on each side of the point
 * closest to the planet's centre, t_min, which takes the fraction f = (t_min − t0)/(t1 − t0)
 * of the nodes. Steps are short where the air is dense and long where it is thin.
 */
export function segmentNodes(o: Vec3, d: Vec3, t0: number, t1: number): (u: number) => number {
  const tMin = Math.min(Math.max(-(o[0] * d[0] + o[1] * d[1] + o[2] * d[2]), t0), t1);
  const before = tMin - t0;
  const after = t1 - tMin;
  const f = before / Math.max(before + after, 1e-30);
  return (u) => {
    if (u <= f) {
      const q = (f - u) / Math.max(f, 1e-9);
      return tMin - before * q * q;
    }
    const q = (u - f) / Math.max(1 - f, 1e-9);
    return tMin + after * q * q;
  };
}

/** The inverse of `segmentNodes`: the u ∈ [0, 1] whose node is at t (clamped to [t0, t1]). */
export function segmentNodeU(o: Vec3, d: Vec3, t0: number, t1: number, t: number): number {
  const tMin = Math.min(Math.max(-(o[0] * d[0] + o[1] * d[1] + o[2] * d[2]), t0), t1);
  const before = tMin - t0;
  const after = t1 - tMin;
  const f = before / Math.max(before + after, 1e-30);
  const tc = Math.min(Math.max(t, t0), t1);
  if (tc <= tMin) return f - f * Math.sqrt((tMin - tc) / Math.max(before, 1e-30));
  return f + (1 - f) * Math.sqrt((tc - tMin) / Math.max(after, 1e-30));
}

/**
 * Column (km at altitude-0 density) of e^(−h/H) over a segment of length ds whose ends are
 * at heights ha and hb: the logarithmic mean of the end densities times ds, which is exact
 * when the height changes linearly along the segment.
 */
export function segmentColumn(ha: number, hb: number, H: number, ds: number): number {
  const ra = Math.exp(Math.min(-ha / H, EXP_MAX));
  const rb = Math.exp(Math.min(-hb / H, EXP_MAX));
  const dh = (hb - ha) / H;
  return ds * (Math.abs(dh) > 1e-3 ? (ra - rb) / dh : ra * (1 - dh / 2));
}
