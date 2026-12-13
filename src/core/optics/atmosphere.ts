/**
 * Atmospheric scattering: the plain-math twin of the atmosphere shaders
 * (`render/atmosphereOptics.ts`, used by the atmosphere, cloud and body materials). The
 * shaders mirror these functions line for line; the tests check them against brute-force
 * integration and published optical depths.
 *
 * Model
 * - Two scattering species, each with an exponential density profile over the planet's
 *   ellipsoid, ρ(h) = e^(−h/H): molecules (Rayleigh: pure scattering, phase
 *   3/16π·(1 + cos²θ)) and aerosols or haze (Mie: extinction, single-scattering albedo ϖ,
 *   Cornette–Shanks phase with asymmetry g). The catalogue gives each as a vertical optical
 *   depth per colour channel (at CHANNEL_WAVELENGTHS_NM) and a scale height.
 * - Ozone, if the atmosphere has it: absorption only, in a layer whose density rises
 *   linearly from zero to a peak and falls back (a tent, `ozoneDensity`), given as a vertical
 *   optical depth, the peak's height and the half-width. Faint overhead, it is what keeps
 *   the twilight sky blue: sunlight reaching the sky after sunset crosses the layer
 *   edgewise and loses its orange and red (Hulburt 1953).
 * - Sunlight reaching a point is attenuated along the slant path to the Sun, whose column
 *   is closed-form for the exponential species (`slantColumn`, a Chapman-function
 *   approximation) rather than a second loop; ozone's comes from the sky table (below).
 *   Below the horizon the planet hides the Sun, with a smooth step across its disk.
 * - Multiple scattering (Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere
 *   Rendering Technique"): light scattered more than once is taken as isotropic at each
 *   point, so its source depends only on the point's height and the Sun's zenith angle
 *   there, Ψ_ms(h, μ), precomputed per atmosphere by the pipeline (`SkyTable`,
 *   orrery_pipeline/data/sky.py) with the ozone air mass. Each step adds σ_s·Ψ_ms to the
 *   sunlight it scatters once. Ψ_ms holds the light that reaches a point after one
 *   scattering anywhere around it (the true phase functions; the ground's albedo), and the
 *   higher orders as the geometric series 1/(1 − f_ms) of the share an isotropic field
 *   scatters back to the point; where the Sun has set it is what lights the sky.
 * - The view ray is integrated in `STEPS` segments, spaced quadratically about the ray's
 *   lowest point (where the air is densest: the camera's end of a ray looking up, the
 *   ground's end of one looking down, the tangent point of one through the limb). Within a
 *   segment the density is taken as exponential in distance (logarithmic mean of the end
 *   densities), and light scattered inside it is attenuated by (1 − e^(−Δτ))/Δτ, which keeps
 *   the sum energy-conserving at any step size (Hillaire 2015, "Physically based and
 *   unified volumetric rendering in Frostbite").
 *
 * - A second light, the Moon, scatters the same way at its own direction and angular size,
 *   weighted by its irradiance per channel relative to the Sun's (`SecondLight`): the same
 *   phase functions, path to the light, ozone air mass and Ψ_ms, which are ratios to the
 *   light's own irradiance. The Sun's shadows (shaders' `shadow`) do not dim it.
 *
 * Units: radiances are I/F, π·L/E☉, the surfaces' unit (a white Lambertian surface lit
 * face-on is 1).
 *
 * Not modelled: refraction, a full spectrum instead of three wavelengths, polarisation
 * (multiple scattering is scalar), the light of the sky on the ground.
 */

import type { Vec3 } from '@/core/math/vec3';

/** RGBA. */
export type Vec4 = [number, number, number, number];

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

/** An absorbing layer whose density rises linearly to a peak and falls back to zero. */
export interface OzoneLayer {
  /** Absorption coefficient at the peak, per km, per channel. */
  readonly absorptionPerKm: Vec3;
  /** Height of the peak above the surface (km). */
  readonly centreKm: number;
  /** The density is zero below centre − halfWidth and above centre + halfWidth (km). */
  readonly halfWidthKm: number;
}

/**
 * The precomputed sky table of an atmosphere (pipeline: orrery_pipeline/data/sky.py), on a
 * grid of the height h ∈ [0, top] and the Sun's cosine zenith angle μ ∈ [−1, 1] there:
 * per sample, RGBA, the multiple-scattering source Ψ_ms per channel (radiance per unit
 * solar irradiance, sr⁻¹) and the ozone air mass (the ozone column towards the Sun over the
 * vertical column; below the horizon, the grazing value). Both are ratios, so the table
 * serves the atmosphere at any display scale. Axes (`skyTableUv`): u = (1 + sign(μ)·√|μ|)/2,
 * fine near the horizon, and v = √(h/top), fine near the ground; sample (i, j) lies at
 * u = i/(width − 1), v = j/(height − 1).
 */
export interface SkyTable {
  readonly width: number;
  readonly height: number;
  /** width × height RGBA samples, row by row from v = 0. */
  readonly data: Float32Array;
}

export interface Atmosphere {
  readonly rayleigh: ScatteringSpecies;
  /** Aerosols or haze, with the Cornette–Shanks asymmetry parameter g. */
  readonly mie: (ScatteringSpecies & { readonly g: number }) | null;
  /** Ozone, absorption only. */
  readonly ozone: OzoneLayer | null;
  /** Height of the modelled top above the surface (km). */
  readonly topKm: number;
  /** Ozone air mass and multiple scattering, once the table is loaded (`withSkyTable`). */
  readonly table: SkyTable | null;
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
  readonly ozone?: {
    /** Vertical absorption optical depth, per channel. */
    readonly opticalDepth: Vec3;
    readonly centreKm: number;
    readonly halfWidthKm: number;
  };
}

const div3 = (v: Vec3, s: number): Vec3 => [v[0] / s, v[1] / s, v[2] / s];
const mul3 = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];

/**
 * Coefficients from vertical optical depths: β = τ/H (the column of e^(−h/H) is H), and for
 * ozone β = τ/w at the peak (the column of the tent is its half-width w). The top lies
 * TOP_SCALE_HEIGHTS scale heights up, or at the top of the ozone layer if that is higher;
 * the pipeline's sky table is built with the same rule.
 */
export function makeAtmosphere(i: AtmosphereInputs): Atmosphere {
  const hR = i.rayleighScaleHeightKm;
  const rBeta = div3(i.rayleighOpticalDepth, hR);
  const m = i.mie;
  const mBeta = m ? div3(m.opticalDepth, m.scaleHeightKm) : null;
  const o = i.ozone;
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
    ozone: o
      ? {
          absorptionPerKm: div3(o.opticalDepth, o.halfWidthKm),
          centreKm: o.centreKm,
          halfWidthKm: o.halfWidthKm,
        }
      : null,
    topKm: Math.max(
      TOP_SCALE_HEIGHTS * Math.max(hR, m?.scaleHeightKm ?? 0),
      o ? o.centreKm + o.halfWidthKm : 0,
    ),
    table: null,
  };
}

/** The atmosphere with its sky table. */
export function withSkyTable(a: Atmosphere, table: SkyTable | null): Atmosphere {
  return { ...a, table };
}

/**
 * The same atmosphere drawn S times larger (readable scale): lengths × S, coefficients ÷ S,
 * so every optical depth, and so every colour, is unchanged. The sky table holds ratios on
 * axes relative to the top, and serves any scale.
 */
export function scaleAtmosphere(a: Atmosphere, s: number): Atmosphere {
  const sp = <T extends ScatteringSpecies>(x: T): T => ({
    ...x,
    extinctionPerKm: div3(x.extinctionPerKm, s),
    scatteringPerKm: div3(x.scatteringPerKm, s),
    scaleHeightKm: x.scaleHeightKm * s,
  });
  const o = a.ozone;
  return {
    rayleigh: sp(a.rayleigh),
    mie: a.mie ? sp(a.mie) : null,
    ozone: o
      ? {
          absorptionPerKm: div3(o.absorptionPerKm, s),
          centreKm: o.centreKm * s,
          halfWidthKm: o.halfWidthKm * s,
        }
      : null,
    topKm: a.topKm * s,
    table: a.table,
  };
}

/** Vertical optical depth of the ozone layer, per channel (zero without ozone). */
export function ozoneVerticalDepth(a: Atmosphere): Vec3 {
  const o = a.ozone;
  return o ? mul3(o.absorptionPerKm, o.halfWidthKm) : [0, 0, 0];
}

/** Ozone density relative to its peak at height h: a tent of half-width w about c. */
export function ozoneDensity(h: number, c: number, w: number): number {
  return Math.max(0, 1 - Math.abs(h - c) / w);
}

/** ∫ ozoneDensity from below the layer up to height h (km): 0 below it, w above it. */
export function ozoneCumulative(h: number, c: number, w: number): number {
  const x = Math.min(Math.max((h - c) / w, -1), 1);
  return x <= 0 ? (w * (x + 1) * (x + 1)) / 2 : w * (1 - ((1 - x) * (1 - x)) / 2);
}

/**
 * Column (km at peak density) of the ozone tent over a segment of length ds whose ends are
 * at heights ha and hb: the mean density between the two heights times ds, exact when the
 * height changes linearly along the segment (as `segmentColumn` assumes); the density at
 * the middle when the ends are within 10⁻³ w of each other, where float32 would lose the
 * difference.
 */
export function ozoneSegmentColumn(
  ha: number,
  hb: number,
  c: number,
  w: number,
  ds: number,
): number {
  const dh = hb - ha;
  if (Math.abs(dh) > 1e-3 * w) {
    return (ds * (ozoneCumulative(hb, c, w) - ozoneCumulative(ha, c, w))) / dh;
  }
  return ds * ozoneDensity((ha + hb) / 2, c, w);
}

/** Table coordinates of a height (as a fraction of the top) and a cosine zenith angle. */
export function skyTableUv(hOverTop: number, mu: number): [number, number] {
  const m = Math.min(Math.max(mu, -1), 1);
  const u = 0.5 + 0.5 * Math.sign(m) * Math.sqrt(Math.abs(m));
  const v = Math.sqrt(Math.min(Math.max(hOverTop, 0), 1));
  return [u, v];
}

/**
 * Bilinear interpolation of the table at (u, v) ∈ [0, 1]², written out (the shaders fetch
 * the four samples and blend them the same way, rather than trust a GPU's filtering
 * precision): RGBA.
 */
export function sampleSkyTable(t: SkyTable, u: number, v: number): Vec4 {
  const x = Math.min(Math.max(u, 0), 1) * (t.width - 1);
  const y = Math.min(Math.max(v, 0), 1) * (t.height - 1);
  const i = Math.min(Math.floor(x), t.width - 2);
  const j = Math.min(Math.floor(y), t.height - 2);
  const fx = x - i;
  const fy = y - j;
  const d = t.data;
  const at = (ii: number, jj: number, k: number) => d[4 * (jj * t.width + ii) + k]!;
  const out: Vec4 = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const a = at(i, j, k) + (at(i + 1, j, k) - at(i, j, k)) * fx;
    const b = at(i, j + 1, k) + (at(i + 1, j + 1, k) - at(i, j + 1, k)) * fx;
    out[k] = a + (b - a) * fy;
  }
  return out;
}

/** The table at a point of height h above the ground with the Sun at cosine zenith μ. */
export function skyTableAt(a: Atmosphere, h: number, mu: number): Vec4 | null {
  if (!a.table) return null;
  const [u, v] = skyTableUv(h / a.topKm, mu);
  return sampleSkyTable(a.table, u, v);
}

/**
 * Ozone air mass along the ray from radius r towards cos zenith μ, out of the atmosphere (the
 * table's fourth channel; 0 without the table): from a point above the top, that of the point
 * where the ray enters the atmosphere, or 0 if the ray misses it.
 */
export function ozoneAirMass(a: Atmosphere, r: number, mu: number, R: number): number {
  if (!a.table || !a.ozone) return 0;
  const top = R + a.topKm;
  if (r <= top) return skyTableAt(a, r - R, mu)![3];
  const p2 = r * r * (1 - mu * mu);
  if (mu >= 0 || p2 >= top * top) return 0;
  return skyTableAt(a, a.topKm, -Math.sqrt(1 - p2 / (top * top)))![3];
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

/**
 * Optical depth (per channel) from radius r towards cos zenith μ, out of the atmosphere:
 * the scattering species', plus the ozone's for an ozone air mass (from the sky table; 0
 * leaves ozone out).
 */
export function opticalDepthToSpace(
  a: Atmosphere,
  r: number,
  mu: number,
  R: number,
  ozoneAirMass = 0,
): Vec3 {
  const cR = slantColumn(r, mu, R, a.rayleigh.scaleHeightKm);
  const cM = a.mie ? slantColumn(r, mu, R, a.mie.scaleHeightKm) : 0;
  const bR = a.rayleigh.extinctionPerKm;
  const bM = a.mie?.extinctionPerKm ?? [0, 0, 0];
  const tO = ozoneVerticalDepth(a);
  return [
    bR[0] * cR + bM[0] * cM + tO[0] * ozoneAirMass,
    bR[1] * cR + bM[1] * cM + tO[1] * ozoneAirMass,
    bR[2] * cR + bM[2] * cM + tO[2] * ozoneAirMass,
  ];
}

/**
 * Sunlight reaching radius r within the atmosphere (per channel, fraction of the
 * top-of-atmosphere value), through the ozone too once the table is loaded.
 */
export function sunTransmittance(
  a: Atmosphere,
  r: number,
  mu: number,
  R: number,
  sunAngularRadius: number,
): Vec3 {
  return sunThrough(a, r, mu, R, sunAngularRadius, skyTableAt(a, r - R, mu)?.[3] ?? 0);
}

/**
 * Light from a source of angular radius `angularRadius` at cos zenith μ reaching radius r
 * within the atmosphere (the Moon's, for instance), through the ozone once the table is
 * loaded: `sunTransmittance` for any source.
 */
export function lightTransmittance(
  a: Atmosphere,
  r: number,
  mu: number,
  R: number,
  angularRadius: number,
): Vec3 {
  return sunThrough(a, r, mu, R, angularRadius, skyTableAt(a, r - R, mu)?.[3] ?? 0);
}

/** `sunTransmittance` for a given ozone air mass. */
function sunThrough(
  a: Atmosphere,
  r: number,
  mu: number,
  R: number,
  sunAngularRadius: number,
  ozoneAirMass: number,
): Vec3 {
  const t = opticalDepthToSpace(a, r, mu, R, ozoneAirMass);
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

/**
 * A light other than the Sun (the Moon, seen from Earth): its unit direction (body frame),
 * angular radius, and irradiance per channel relative to the Sun's on the same body.
 */
export interface SecondLight {
  readonly dir: Vec3;
  /**
   * For a near light, its position relative to the planet's centre (body frame, the same km
   * as the ray): each point then sees it in its own direction, and `dir` is not used. The
   * Moon's direction changes by up to 1° across the Earth.
   */
  readonly position?: Vec3;
  readonly angularRadius: number;
  readonly weight: Vec3;
}

/** Unit direction from p towards a second light. */
export function secondLightDir(light: SecondLight, p: Vec3): Vec3 {
  const q = light.position;
  if (!q) return light.dir;
  const x = q[0] - p[0];
  const y = q[1] - p[1];
  const z = q[2] - p[2];
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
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
 * Scattering along o + t·d, t ∈ [t0, t1] (body frame, km; d a unit vector), for a planet
 * with semi-axes `radii` lit by the Sun in direction `sunDir`: single scattering, and
 * multiple scattering once the atmosphere has its sky table. Each step's midpoint reads the
 * table once, for both its ozone air mass and Ψ_ms.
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
 *
 * `moon`, if given, adds a second light's scattering, single and multiple, in the same
 * steps (the result stays relative to the Sun's irradiance).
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
  moon: SecondLight | null = null,
): SplitScatterResult {
  const inv: Vec3 = [1 / radii[0], 1 / radii[1], 1 / radii[2]];
  const hR = a.rayleigh.scaleHeightKm;
  const hM = a.mie?.scaleHeightKm ?? 1;
  const bRe = a.rayleigh.extinctionPerKm;
  const bRs = a.rayleigh.scatteringPerKm;
  const bMe = a.mie?.extinctionPerKm ?? [0, 0, 0];
  const bMs = a.mie?.scatteringPerKm ?? [0, 0, 0];
  const oz = a.ozone;
  const bO = oz?.absorptionPerKm ?? [0, 0, 0];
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
    const colO = oz ? ozoneSegmentColumn(ha, hb, oz.centreKm, oz.halfWidthKm, ds) : 0;
    // Sunlight and the multiply scattered light at the step's midpoint.
    const pm = at((ta + tb) / 2);
    const m = height(pm);
    const mu = (pm[0] * sunDir[0] + pm[1] * sunDir[1] + pm[2] * sunDir[2]) / m.r;
    const tab = skyTableAt(a, m.h, mu);
    const sun = sunThrough(a, Math.max(m.r, m.R), mu, m.R, sunAngularRadius, tab?.[3] ?? 0);
    // The second light, likewise, from its direction at the midpoint.
    const md = moon ? secondLightDir(moon, pm) : sunDir;
    const cosMoon = d[0] * md[0] + d[1] * md[1] + d[2] * md[2];
    const pR2 = rayleighPhase(cosMoon);
    const pM2 = a.mie ? miePhase(a.mie.g, cosMoon) : 0;
    const mu2 = (pm[0] * md[0] + pm[1] * md[1] + pm[2] * md[2]) / m.r;
    const tab2 = moon ? skyTableAt(a, m.h, mu2) : null;
    const lit2 = moon
      ? sunThrough(a, Math.max(m.r, m.R), mu2, m.R, moon.angularRadius, tab2?.[3] ?? 0)
      : null;
    for (let k = 0; k < 3; k++) {
      const tau = bRe[k]! * colR + bMe[k]! * colM + bO[k]! * colO;
      const scatter = bRs[k]! * colR * pR + bMs[k]! * colM * pM;
      const multiple = tab ? (bRs[k]! * colR + bMs[k]! * colM) * tab[k]! : 0;
      let light = scatter * sun[k]! + multiple;
      if (moon && lit2) {
        const scatter2 = bRs[k]! * colR * pR2 + bMs[k]! * colM * pM2;
        const multiple2 = tab2 ? (bRs[k]! * colR + bMs[k]! * colM) * tab2[k]! : 0;
        light += moon.weight[k]! * (scatter2 * lit2[k]! + multiple2);
      }
      // (1 − e^(−τ))/τ; τ is held ≥ 10⁻⁴, where float32 still resolves 1 − e^(−τ).
      const tc = Math.max(tau, 1e-4);
      const within = (1 - Math.exp(-tc)) / tc;
      L[k]! += T[k]! * light * within;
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
