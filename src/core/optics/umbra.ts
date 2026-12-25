/**
 * Sunlight bent into Earth's umbra by its air: why the Moon in a total lunar eclipse is
 * copper, not black (ADR-0020). The plain-math twin of the shaders' `refractedLight`
 * (render/eclipseOptics.ts); sim/shadows.ts decides where it applies.
 *
 * Seen from a point in Earth's umbra the Sun is behind the planet, but its light still
 * reaches the point through a thin ring of air around the limb. A ray that grazes the limb
 * at height h is bent towards the planet by δ(h), 66′ at the ground and halving every 5 km
 * or so, and dimmed by the air along its path, e^(−τ(h)), the blue most. Radiance is
 * conserved along a ray, so the point receives
 *
 *   E/E☉ = (1/Φ) ∫∫ T(h) · I(source) dΩ
 *
 * over the ring as the point sees it. The element of the ring at angle β from the planet's
 * centre and azimuth φ shows the part of the Sun's disk at angle β − δ(h) from the centre
 * in the same azimuth, if the disk is there; I is the disk's limb-darkened intensity and
 * Φ = ∫ I dΩ over the disk. Seen from the Moon, the heights that bend the Sun's light onto
 * a point span only seconds of arc: that thinness, the spreading of light bent more at
 * lower heights, is most of the umbra's darkness, and the air's extinction the rest.
 *
 * The integral is taken over tangent heights (`limbRays`, each traced through the air
 * once) and, around the ring, in closed form for the arc that falls on the Sun's disk
 * (`ringOverDisk`). It depends on the point's separation d between the Sun's centre and the
 * planet's (the shadow plan's two disks, `ellipsoidOcculter`) and, through b = asin(R/D),
 * on its distance D: a table over x = d − b per receiver (`buildUmbraTable`) serves the
 * shaders.
 *
 * Direct sunlight is cut by the planet with its air up to UMBRA_MODEL.topKm (the shadow
 * plan's occulter for Earth): every ray through the air is counted here, with its bending
 * and dimming, and none twice. Above that height the air bends light by under 0.01″ and
 * dims it by under 10⁻⁴.
 *
 * The air (Earth's):
 * - density from the US Standard Atmosphere 1976 (NOAA/NASA/USAF), below 86 km, which
 *   puts the right curvature into the densest few kilometres where most of the bending is;
 * - refractivity of standard air from Edlén (1966), at each colour channel's wavelength
 *   (CHANNEL_WAVELENGTHS_NM), scaled with density (Gladstone–Dale), dry;
 * - extinction from the catalogue's atmosphere (the sky's, ADR-0009): molecules (their
 *   vertical optical depth spread over the standard density), aerosols near the ground,
 *   ozone; and the stratosphere's background aerosol (UMBRA_MODEL, provisional);
 * - clouds as a share of the limb clear of them, rising with height (UMBRA_MODEL,
 *   provisional): they block the lowest rays, which light the umbra's centre.
 *
 * Not modelled: volcanic aerosol (it darkens some eclipses a hundredfold), the actual
 * weather along the terminator, light scattered rather than refracted into the umbra,
 * the air's day–night and latitude differences, Earth's flattening in the bending (the
 * shadow plan's reduction to disks keeps it in the geometry), and the spectrum between the
 * three channels.
 */

import type { Vec3 } from '@/core/math/vec3';
import { type AtmosphereInputs, CHANNEL_WAVELENGTHS_NM } from './atmosphere';
import { SUN_LIMB_DARKENING } from './eclipse';
import { roundToHalf } from './shadow';

/** The model's assumptions and resolution. */
export const UMBRA_MODEL = {
  /**
   * The air's top for this purpose (km): above it rays are direct sunlight. A ray grazing
   * 80 km is bent 0.004″ and dimmed by 2·10⁻⁵ (molecules); the umbra's light does not
   * change with a higher top (unit tests), only the share counted as direct.
   */
  topKm: 80,
  /**
   * The share of the limb's rays that clear the clouds, `clearAtGround` at the ground rising
   * linearly to all of them at `clearAboveKm`. Provisional: an estimate from cloud cover
   * (about two-thirds of the globe; few clouds top 15 km), as no measured statistics of
   * clouds along the limb were at hand. It sets the umbra's centre, lit by rays below
   * 6 km; the outer umbra, lit from 10–30 km, hardly depends on it.
   */
  clearAtGround: 0.2,
  clearAboveKm: 15,
  /**
   * The stratosphere's background aerosol (no volcanic eruption): vertical optical depth
   * 0.005 at 525 nm with an Ångström exponent of 1.5, spread evenly from 15 to 30 km.
   * Provisional: SAGE II's non-volcanic levels, about 0.004–0.006, as recalled from
   * Thomason et al. (2008, Atmos. Chem. Phys. 8, 983) and not checked against the paper.
   * After a large eruption it is ten to a hundred times that.
   */
  stratosphericAerosol: { opticalDepth525: 0.005, angstrom: 1.5, bottomKm: 15, topKm: 30 },
  /**
   * Tangent heights traced, crowded towards the ground (h_i = top·(i/N)²), and Simpson
   * intervals along each ray: against four times as many of each, the light is within
   * 0.6 % in luminance (the blue, where it is 10⁻⁶ of sunlight, within 3 %).
   */
  rays: 200,
  steps: 200,
  /** Samples of x = d − b in a table (`buildUmbraTable`). */
  samples: 512,
} as const;

// --- The US Standard Atmosphere 1976, below 86 km ---

const US76_EARTH_RADIUS_KM = 6356.766;
/** g₀·M/R*, K per km of geopotential height. */
const US76_GMR = 34.163195;
/** Base geopotential height (km), lapse rate (K/km), base temperature (K), base pressure (Pa). */
const US76_LAYERS: readonly (readonly [number, number, number, number])[] = [
  [0, -6.5, 288.15, 101325],
  [11, 0, 216.65, 22632.06],
  [20, 1, 216.65, 5474.889],
  [32, 2.8, 228.65, 868.0187],
  [47, 0, 270.65, 110.9063],
  [51, -2.8, 270.65, 66.93887],
  [71, -2, 214.65, 3.95642],
];

/**
 * The US Standard Atmosphere 1976 at geometric height `zKm` (0–86 km; the top layer's law
 * is carried on above): density over sea level's, and d ln ρ/dz per km.
 */
export function standardAtmosphere(zKm: number): { density: number; dLnDensity: number } {
  const z = Math.max(zKm, 0);
  const H = (US76_EARTH_RADIUS_KM * z) / (US76_EARTH_RADIUS_KM + z);
  const dHdz = (US76_EARTH_RADIUS_KM / (US76_EARTH_RADIUS_KM + z)) ** 2;
  let k = US76_LAYERS.length - 1;
  while (k > 0 && H < US76_LAYERS[k]![0]) k--;
  const [Hb, L, Tb, Pb] = US76_LAYERS[k]!;
  const T = Tb + L * (H - Hb);
  const P = L === 0 ? Pb * Math.exp((-US76_GMR * (H - Hb)) / Tb) : Pb * (Tb / T) ** (US76_GMR / L);
  return {
    density: (P / T) * (288.15 / 101325),
    dLnDensity: (-(US76_GMR + L) / T) * dHdz,
  };
}

/**
 * Refractivity n − 1 of standard air (15 °C, 101 325 Pa, dry, 0.03 % CO₂) at `lambdaNm`:
 * Edlén (1966), Metrologia 2, 71. The US Standard Atmosphere's sea level is that air.
 */
export function standardAirRefractivity(lambdaNm: number): number {
  const s2 = (1000 / lambdaNm) ** 2;
  return (8342.13 + 2406030 / (130 - s2) + 15997 / (38.9 - s2)) * 1e-8;
}

/** What a ray grazing the limb meets: the air's optics as functions of height. */
export interface LimbMedium {
  /** Refractivity n − 1 at the ground, per channel (density 1). */
  readonly refractivity: Vec3;
  /** Density over the ground's, and d ln ρ/dz (per km). */
  density(zKm: number): { density: number; dLnDensity: number };
  /** Extinction coefficient (per km) at height `zKm`, per channel, into `out`. */
  extinction(zKm: number, out: number[]): void;
  /** The share of rays grazing at `hKm` that clear the clouds. */
  clearShare(hKm: number): number;
}

let us76Column: number | null = null;

/** ∫ ρ dz of the standard atmosphere up to 120 km, in km of sea-level air (8.454 km). */
function standardColumnKm(): number {
  if (us76Column !== null) return us76Column;
  const n = 24000;
  const dz = 120 / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const w = i === 0 || i === n ? 0.5 : 1;
    s += w * standardAtmosphere(i * dz).density;
  }
  us76Column = s * dz;
  return us76Column;
}

/**
 * Earth's air for limb rays: the catalogue's optical depths (`air`) on the standard
 * atmosphere's density, Edlén's refractivity, and the model's clouds and stratospheric
 * aerosol (UMBRA_MODEL).
 */
export function earthLimbMedium(air: AtmosphereInputs): LimbMedium {
  const column = standardColumnKm();
  const tauR = air.rayleighOpticalDepth;
  const mie = air.mie;
  const oz = air.ozone;
  const sa = UMBRA_MODEL.stratosphericAerosol;
  const saPerKm = CHANNEL_WAVELENGTHS_NM.map(
    (l) => (sa.opticalDepth525 * (l / 525) ** -sa.angstrom) / (sa.topKm - sa.bottomKm),
  );
  return {
    refractivity: CHANNEL_WAVELENGTHS_NM.map(standardAirRefractivity) as unknown as Vec3,
    density: standardAtmosphere,
    extinction(zKm, out) {
      const rho = standardAtmosphere(zKm).density;
      const inSlab = zKm >= sa.bottomKm && zKm <= sa.topKm;
      const tent = oz ? Math.max(0, 1 - Math.abs(zKm - oz.centreKm) / oz.halfWidthKm) : 0;
      for (let c = 0; c < 3; c++) {
        let s = (tauR[c]! * rho) / column;
        if (mie)
          s += (mie.opticalDepth[c]! / mie.scaleHeightKm) * Math.exp(-zKm / mie.scaleHeightKm);
        if (oz) s += (oz.opticalDepth[c]! / oz.halfWidthKm) * tent;
        if (inSlab) s += saPerKm[c]!;
        out[c] = s;
      }
    },
    clearShare(hKm) {
      const f0 = UMBRA_MODEL.clearAtGround;
      return Math.min(1, f0 + ((1 - f0) * Math.max(hKm, 0)) / UMBRA_MODEL.clearAboveKm);
    },
  };
}

/** No air at all: rays pass straight and undimmed (tests: the planet's plain shadow). */
export const AIRLESS: LimbMedium = {
  refractivity: [0, 0, 0],
  density: () => ({ density: 0, dLnDensity: 0 }),
  extinction: (_z, out) => {
    out[0] = out[1] = out[2] = 0;
  },
  clearShare: () => 1,
};

/** Rays grazing the limb, per channel, at tangent heights from the ground to the top. */
export interface LimbRays {
  /** The planet's radius (km) and the air's top above it (km). */
  readonly radiusKm: number;
  readonly topKm: number;
  /** Tangent heights (km), increasing, from 0 to `topKm`. */
  readonly heightsKm: Float64Array;
  /** Per channel and height: impact parameter p = n·r at the tangent point (km). */
  readonly impactKm: readonly [Float64Array, Float64Array, Float64Array];
  /** Per channel and height: dp/dh. */
  readonly dImpact: readonly [Float64Array, Float64Array, Float64Array];
  /** Per channel and height: the total bending towards the planet (rad). */
  readonly deviation: readonly [Float64Array, Float64Array, Float64Array];
  /** Per channel and height: transmittance, the clouds' clear share included. */
  readonly transmittance: readonly [Float64Array, Float64Array, Float64Array];
}

/**
 * Trace rays grazing a planet of radius `radiusKm` at tangent heights 0 … `topKm` through
 * `medium`, spherically symmetric. With p = n(r₀)·r₀ the ray's invariant (Bouguer), the
 * bending is δ = −2p ∫ (dn/dr)/(n·√(n²r² − p²)) dr and the optical depth
 * τ = 2 ∫ σ·n·r/√(n²r² − p²) dr, from the tangent point r₀ out; r = r₀ + u² removes the
 * square-root singularity at r₀, and Simpson's rule takes the rest.
 */
export function limbRays(
  medium: LimbMedium,
  radiusKm: number,
  topKm: number = UMBRA_MODEL.topKm,
  rays: number = UMBRA_MODEL.rays,
  steps: number = UMBRA_MODEL.steps,
): LimbRays {
  const heights = new Float64Array(rays + 1);
  for (let i = 0; i <= rays; i++) heights[i] = topKm * (i / rays) ** 2;
  const per = () =>
    [new Float64Array(rays + 1), new Float64Array(rays + 1), new Float64Array(rays + 1)] as const;
  const impact = per();
  const dImpact = per();
  const deviation = per();
  const transmittance = per();
  const sigma = [0, 0, 0];
  const n2 = steps + (steps % 2);
  const N = medium.refractivity;
  const p = [0, 0, 0];
  const bend = [0, 0, 0];
  const tau = [0, 0, 0];
  for (let i = 0; i <= rays; i++) {
    const h0 = heights[i]!;
    const r0 = radiusKm + h0;
    const at0 = medium.density(h0);
    for (let c = 0; c < 3; c++) {
      const n0 = 1 + N[c]! * at0.density;
      p[c] = n0 * r0;
      impact[c]![i] = p[c]!;
      dImpact[c]![i] = n0 + r0 * N[c]! * at0.density * at0.dLnDensity;
      bend[c] = tau[c] = 0;
    }
    const U = Math.sqrt(Math.max(topKm - h0, 0));
    const du = U / n2;
    for (let k = 0; k <= n2 && U > 0; k++) {
      const u = k * du;
      const r = r0 + u * u;
      const z = r - radiusKm;
      const at = medium.density(z);
      medium.extinction(z, sigma);
      const simpson = k === 0 || k === n2 ? 1 : k % 2 === 1 ? 4 : 2;
      for (let c = 0; c < 3; c++) {
        const n = 1 + N[c]! * at.density;
        const dndr = N[c]! * at.density * at.dLnDensity;
        // 2u/√(n²r² − p²), and its limit 2/√(d(n²r²)/dr) at the tangent point.
        const w =
          k === 0
            ? 2 / Math.sqrt(2 * n * r * (n + r * dndr))
            : (2 * u) / Math.sqrt(n * n * r * r - p[c]! * p[c]!);
        bend[c] = bend[c]! + simpson * ((-2 * p[c]! * dndr) / n) * w;
        tau[c] = tau[c]! + simpson * 2 * sigma[c]! * n * r * w;
      }
    }
    for (let c = 0; c < 3; c++) {
      deviation[c]![i] = (bend[c]! * du) / 3;
      transmittance[c]![i] = Math.exp((-tau[c]! * du) / 3) * medium.clearShare(h0);
    }
  }
  return {
    radiusKm,
    topKm,
    heightsKm: heights,
    impactKm: impact,
    dImpact,
    deviation,
    transmittance,
  };
}

// --- The ring over the Sun's disk ---

const GL_NODES = 8;
const GL = gaussLegendre(GL_NODES);

/** Gauss–Legendre nodes and weights on [−1, 1]. */
function gaussLegendre(n: number): { x: Float64Array; w: Float64Array } {
  const x = new Float64Array(n);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let t = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 1;
    for (let it = 0; it < 100; it++) {
      let p0 = 1;
      let p1 = t;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * t * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (t * p1 - p0)) / (t * t - 1);
      const dt = p1 / dp;
      t -= dt;
      if (Math.abs(dt) < 1e-15) break;
    }
    x[i] = t;
    w[i] = 2 / ((1 - t * t) * dp * dp);
  }
  return { x, w };
}

/** The Sun's intensity at `rho` (fraction of its radius) over its centre's: limb darkening `ld`. */
function limbIntensity(rho: number, ld: readonly [number, number]): number {
  const mu = Math.sqrt(Math.max(1 - rho * rho, 0));
  const m = 1 - mu;
  return 1 - ld[0] * m - ld[1] * m * m;
}

/**
 * ∫ I dφ around the circle of radius |g| (rad) about the planet's centre, over the arc that
 * falls on the Sun's disk (angular radius `a`, centre `d` from the planet's): the light a
 * ring of air at that apparent radius passes per unit of its width. In the plane of the
 * sky (angles of a degree or so; the error is of their square).
 */
export function ringOverDisk(
  g: number,
  d: number,
  a: number,
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): number {
  const r = Math.abs(g);
  let half: number;
  if (r + d <= a) half = Math.PI;
  else if (Math.abs(r - d) >= a) return 0;
  else half = Math.acos(Math.min(1, Math.max(-1, (r * r + d * d - a * a) / (2 * r * d))));
  // φ = half·sin θ: where the arc leaves the disk the intensity has a square-root cusp in
  // φ (the limb's μ), which is smooth in θ.
  let s = 0;
  for (let k = 0; k < GL_NODES; k++) {
    const theta = (Math.PI / 4) * (GL.x[k]! + 1);
    const phi = half * Math.sin(theta);
    const rho = Math.sqrt(Math.max(r * r + d * d - 2 * r * d * Math.cos(phi), 0)) / a;
    s += GL.w[k]! * Math.cos(theta) * limbIntensity(Math.min(rho, 1), ld);
  }
  // Both halves of the arc (±φ): 2 · half · (π/4) · Σ.
  return half * (Math.PI / 2) * s;
}

/** Which part of the circle of radius |g| lies on the disk: 0 none, 1 an arc, 2 all of it. */
function ringRegime(g: number, d: number, a: number): number {
  const r = Math.abs(g);
  return r + d <= a ? 2 : Math.abs(r - d) >= a ? 0 : 1;
}

/** Light of the limb-darkened disk, ∫ I dΩ, over its centre's intensity (small angles). */
function diskLight(a: number, ld: readonly [number, number]): number {
  return Math.PI * a * a * (1 - ld[0] / 3 - ld[1] / 6);
}

/**
 * Light reaching a point through the air, per channel, relative to the unobstructed Sun's,
 * for separations `d` (rad) between the Sun's centre and the planet's as the point sees
 * them, the point `distanceKm` from the planet's centre and the Sun `sunRadius` (rad) in
 * angular radius. Exact up to the quadrature; written into `out` (3 values per d).
 */
export function refractedLight(
  rays: LimbRays,
  distanceKm: number,
  sunRadius: number,
  d: ArrayLike<number>,
  out: Float64Array = new Float64Array(3 * d.length),
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): Float64Array {
  const D = distanceKm;
  const a = sunRadius;
  const h = rays.heightsKm;
  const n = h.length;
  const phi = diskLight(a, ld);
  const gam = new Float64Array(n);
  const wt = new Float64Array(n);
  const k = new Float64Array(n);
  const regime = new Int8Array(n);
  for (let c = 0; c < 3; c++) {
    const p = rays.impactKm[c]!;
    // Per height: the source's angle from the planet's centre, and the weight of the
    // element of the ring per unit height, sin β · dβ/dh · T / Φ.
    for (let i = 0; i < n; i++) {
      const s = p[i]! / D;
      gam[i] = Math.asin(Math.min(s, 1)) - rays.deviation[c]![i]!;
      const dBeta = rays.dImpact[c]![i]! / Math.sqrt(Math.max(D * D - p[i]! * p[i]!, 1e-30));
      wt[i] = (s * dBeta * rays.transmittance[c]![i]!) / phi;
    }
    for (let j = 0; j < d.length; j++) {
      const dj = d[j]!;
      for (let i = 0; i < n; i++) {
        regime[i] = ringRegime(gam[i]!, dj, a);
        k[i] = regime[i] === 0 || wt[i] === 0 ? 0 : wt[i]! * ringOverDisk(gam[i]!, dj, a, ld);
      }
      // Trapezoids between traced rays; where the ring meets the disk's edge, or the source
      // crosses the centre, within an interval, the integrand has a step or a kink there, and
      // the interval is cut finer, with γ and the weight interpolated between its rays.
      let sum = 0;
      for (let i = 0; i < n - 1; i++) {
        const r0 = regime[i]!;
        const r1 = regime[i + 1]!;
        const dh = h[i + 1]! - h[i]!;
        const g0 = gam[i]!;
        const g1 = gam[i + 1]!;
        if (r0 === r1 && (r0 !== 0 || (g0 - dj) * (g1 - dj) > 0) && g0 * g1 > 0) {
          if (r0 !== 0) sum += 0.5 * dh * (k[i]! + k[i + 1]!);
          continue;
        }
        const m = 16;
        let prev = k[i]!;
        for (let q = 1; q <= m; q++) {
          const f = q / m;
          const next =
            q === m
              ? k[i + 1]!
              : (wt[i]! + f * (wt[i + 1]! - wt[i]!)) * ringOverDisk(g0 + f * (g1 - g0), dj, a, ld);
          sum += 0.5 * (dh / m) * (prev + next);
          prev = next;
        }
      }
      out[3 * j + c] = sum;
    }
  }
  return out;
}

// --- The table the shaders read ---

/**
 * The refracted light for one receiver, over x = d − b (rad), b = asin(R/D) the solid
 * planet's angular radius: from the shadow's axis (x = −b, or a little below) to the first
 * contact of the Sun with the planet and its air (`xMax`), past which none comes through.
 * The light has kinks where the top of the air meets the Sun's limb, at the first contact
 * and 2a before it; samples fall on both. Per sample, RGBA, the light per channel relative
 * to the unobstructed Sun's to the power ⅔ (alpha unused): it falls to zero at the first
 * contact as (xMax − x)^1.5, which the power makes linear, and a half float holds it to
 * 0.1 % down to 5·10⁻⁷ of the Sun's light (2 % at 10⁻⁸, the blue at the umbra's centre).
 * Values are rounded to half floats as the GPU stores them, so that the twin reads what the
 * shader does; linear in between.
 */
export interface UmbraTable {
  readonly samples: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly powLight: Float32Array;
  /** The geometry it was built for. */
  readonly distanceKm: number;
  readonly sunRadius: number;
}

/** The table for a receiver `distanceKm` from the planet's centre, the Sun `sunRadius` (rad). */
export function buildUmbraTable(
  rays: LimbRays,
  distanceKm: number,
  sunRadius: number,
  samples: number = UMBRA_MODEL.samples,
): UmbraTable {
  const R = rays.radiusKm;
  const b = Math.asin(R / distanceKm);
  const bTop = Math.asin((R + rays.topKm) / distanceKm);
  const xMax = bTop - b + sunRadius;
  // A whole number of steps across the 2a between the kinks, as many as fit with the axis
  // still inside the table.
  const across = Math.floor((2 * sunRadius * (samples - 1)) / (xMax + b));
  const step = (2 * sunRadius) / across;
  const xMin = xMax - (samples - 1) * step;
  const d = new Float64Array(samples);
  for (let i = 0; i < samples; i++) d[i] = Math.max(b + xMin + i * step, 0);
  const light = refractedLight(rays, distanceKm, sunRadius, d);
  const powLight = new Float32Array(4 * samples);
  for (let i = 0; i < samples; i++) {
    for (let c = 0; c < 3; c++)
      powLight[4 * i + c] = roundToHalf(Math.cbrt(light[3 * i + c]!) ** 2);
  }
  return { samples, xMin, xMax, powLight, distanceKm, sunRadius };
}

/**
 * The table's light at x = d − b (rad), per channel, into `out`: what the shader reads
 * (linear between samples in the light to the power ⅔; none past the last sample).
 */
export function umbraLightAt(table: UmbraTable, x: number, out: number[] = [0, 0, 0]): number[] {
  if (!(x < table.xMax)) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  const n = table.samples;
  const u = Math.max((x - table.xMin) / (table.xMax - table.xMin), 0) * (n - 1);
  const i0 = Math.min(Math.floor(u), n - 2);
  const f = u - i0;
  const t = table.powLight;
  for (let c = 0; c < 3; c++) {
    const q = t[4 * i0 + c]! + f * (t[4 * (i0 + 1) + c]! - t[4 * i0 + c]!);
    out[c] = q * Math.sqrt(q);
  }
  return out;
}
