/**
 * Apparent places: where an observer sees a body or a star, rather than where it is.
 *
 * - Light time (`retarded`): the body as it was when the light now arriving left it, to
 *   first order in the light time τ = |B − O|/c, B − τ·v_B. The second-order term stays
 *   under 1″ for every body here; the largest, Io's acceleration about Jupiter over a
 *   40-minute light time, is ½·a·τ² ≈ 2,000 km at 630 million km, 0.7″.
 * - Aberration (`aberration`, SOFA iauAb): the direction tilted by the observer's
 *   barycentric velocity. Earth's orbital speed tilts it by up to 20.5″, its turning by up
 *   to 0.3″.
 * - Light deflection by a mass (`lightDeflection`, SOFA iauLd): 1.75″ at the Sun's limb,
 *   4 mas 90° away. The sky view leaves it out.
 * - Refraction by the air (`refract`, `unrefract`): the direction raised towards the
 *   zenith by Saemundsson's formula (`refractionDeg`: the model JPL Horizons uses, held at
 *   its −1° value below −1°), times `k`, the air's density at the eye relative to the
 *   formula's 1010 hPa and 10 °C.
 *
 * Not modelled: stars' annual parallax (under 0.8″) and refraction's change with colour
 * (the green flash).
 *
 * Twins on the GPU: render/skyOptics.ts (core/optics/skyOptics.ts, step for step).
 */

import { DEG, RAD } from '../math/angles';
import { add, cross, dot, normalize, scale, type Vec3 } from '../math/vec3';
import { C_KM_S, AU_KM } from '../units/constants';
import { refractionDeg } from './topocentric';

/** Schwarzschild radius of the Sun in AU (SOFA ERFA_SRS). */
const SRS_AU = 1.97412574336e-8;

/**
 * Relativistic aberration (SOFA iauAb).
 * @param p natural direction to the source (unit vector, BCRS axes)
 * @param vObsKmS observer barycentric velocity, km/s
 * @param sunDistAu observer–Sun distance in AU (for the tiny gravitational term)
 */
export function aberration(p: Vec3, vObsKmS: Vec3, sunDistAu = 1): Vec3 {
  const v = scale(vObsKmS, 1 / C_KM_S);
  const v2 = dot(v, v);
  const bm1 = Math.sqrt(1 - v2);
  const pdv = dot(p, v);
  const w1 = 1 + pdv / (1 + bm1);
  const w2 = SRS_AU / sunDistAu;
  const q: Vec3 = [
    p[0] * bm1 + w1 * v[0] + w2 * (v[0] - pdv * p[0]),
    p[1] * bm1 + w1 * v[1] + w2 * (v[1] - pdv * p[1]),
    p[2] * bm1 + w1 * v[2] + w2 * (v[2] - pdv * p[2]),
  ];
  return normalize(q);
}

/**
 * Light deflection by one body (SOFA iauLd).
 * @param bm mass in solar masses (1 for the Sun)
 * @param p direction observer → source (unit)
 * @param q direction body → source (unit)
 * @param e direction body → observer (unit)
 * @param emKm distance body → observer, km
 */
export function lightDeflection(
  bm: number,
  p: Vec3,
  q: Vec3,
  e: Vec3,
  emKm: number,
  dlim = 1e-9,
): Vec3 {
  const qpe = add(q, e);
  const qdqpe = dot(q, qpe);
  const w = (bm * SRS_AU) / (emKm / AU_KM) / Math.max(qdqpe, dlim);
  const eq = cross(e, q);
  const peq = cross(p, eq);
  return normalize([p[0] + w * peq[0], p[1] + w * peq[1], p[2] + w * peq[2]]);
}

/**
 * Where a body was, relative to the observer, when the light reaching the observer now left
 * it: `rel` (body − observer, km) moved back along the body's barycentric velocity (km/s).
 */
export function retarded(rel: Vec3, bodyVelKmS: Vec3): Vec3 {
  const tau = Math.hypot(rel[0], rel[1], rel[2]) / C_KM_S;
  return [rel[0] - bodyVelKmS[0] * tau, rel[1] - bodyVelKmS[1] * tau, rel[2] - bodyVelKmS[2] * tau];
}

/** Below this true altitude Saemundsson's formula is held at its value here, as Horizons does. */
export const REFRACTION_HOLD_RAD = -1 * DEG;

/** Refraction (radians) at a true altitude (radians), for air `k` times the standard. */
export function refractionRad(trueAltRad: number, k: number): number {
  return k === 0 ? 0 : k * refractionDeg(trueAltRad * RAD) * DEG;
}

/** The slope of `refractionRad` with altitude (radians per radian; negative, 0 where held). */
export function refractionSlope(trueAltRad: number, k: number): number {
  const hd = trueAltRad * RAD;
  if (k === 0 || hd < -1 || hd > 90) return 0;
  const s = Math.sin((hd + 10.3 / (hd + 5.11)) * DEG);
  return (-k * (1.02 / 60) * DEG * (1 - 10.3 / (hd + 5.11) ** 2)) / (s * s);
}

/**
 * The true altitude (radians) that refraction raises to the apparent altitude `aRad`:
 * Saemundsson's formula inverted by Newton's method, to 10⁻¹⁵ rad. Apparent altitudes with
 * no true one (within 0.65° of the nadir, where the held formula leaves a gap, or 0.1″ of
 * the zenith, where it turns negative) give the nearest end, −90° or 90°.
 */
export function trueAltitude(aRad: number, k: number): number {
  if (k === 0) return aRad;
  const held = refractionRad(REFRACTION_HOLD_RAD, k);
  if (aRad <= REFRACTION_HOLD_RAD + held) return Math.max(-Math.PI / 2, aRad - held);
  let h = Math.min(Math.PI / 2, aRad - refractionRad(aRad, k));
  for (let i = 0; i < 10; i++) {
    const f = h + refractionRad(h, k) - aRad;
    if (Math.abs(f) < 1e-15) break;
    h = Math.min(Math.PI / 2, h - f / (1 + refractionSlope(h, k)));
  }
  return h;
}

/**
 * Turn the unit vector `u` by `angle` (radians) towards the zenith, in their vertical
 * plane; `s` is u·zenith. At the zenith and the nadir there is no vertical plane, and
 * refraction there is nothing (or, at the nadir, below any horizon worth drawing).
 */
function towardZenith(u: Vec3, zenith: Vec3, s: number, angle: number): Vec3 {
  const px = zenith[0] - s * u[0];
  const py = zenith[1] - s * u[1];
  const pz = zenith[2] - s * u[2];
  const n = Math.hypot(px, py, pz);
  if (n < 1e-12 || angle === 0) return u;
  const c = Math.cos(angle);
  const sn = Math.sin(angle) / n;
  return [c * u[0] + sn * px, c * u[1] + sn * py, c * u[2] + sn * pz];
}

function sinAltitude(u: Vec3, zenith: Vec3): number {
  return Math.min(1, Math.max(-1, u[0] * zenith[0] + u[1] * zenith[1] + u[2] * zenith[2]));
}

/** A true (airless) direction → where it appears through the air (unit vectors). */
export function refract(u: Vec3, zenith: Vec3, k: number): Vec3 {
  if (k === 0) return u;
  const s = sinAltitude(u, zenith);
  return towardZenith(u, zenith, s, refractionRad(Math.asin(s), k));
}

/** An apparent direction through the air → the true (airless) one (unit vectors). */
export function unrefract(u: Vec3, zenith: Vec3, k: number): Vec3 {
  if (k === 0) return u;
  const s = sinAltitude(u, zenith);
  const a = Math.asin(s);
  return towardZenith(u, zenith, s, trueAltitude(a, k) - a);
}

export interface ApparentPlace {
  /** Direction with light time and aberration, before the air (unit vector). */
  readonly airless: Vec3;
  /** …and through the air (unit vector): where the body appears. */
  readonly apparent: Vec3;
  /** Distance when the light left (km). */
  readonly distKm: number;
}

/**
 * Where an observer sees a body.
 * @param rel body − observer now (km, BCRS axes)
 * @param bodyVelKmS the body's barycentric velocity
 * @param obsVelKmS the observer's barycentric velocity
 * @param zenith the observer's zenith (unit vector)
 * @param k the air at the eye relative to the standard (0: none)
 * @param sunDistAu observer–Sun distance (aberration's gravitational term)
 */
export function apparentPlace(
  rel: Vec3,
  bodyVelKmS: Vec3,
  obsVelKmS: Vec3,
  zenith: Vec3,
  k: number,
  sunDistAu = 1,
): ApparentPlace {
  const r = retarded(rel, bodyVelKmS);
  const distKm = Math.hypot(r[0], r[1], r[2]);
  const airless = aberration([r[0] / distKm, r[1] / distKm, r[2] / distKm], obsVelKmS, sunDistAu);
  return { airless, apparent: refract(airless, zenith, k), distKm };
}

/** Height of the air's density scale at 10 °C (km): RT/Mg with T = 283 K. */
export const AIR_SCALE_HEIGHT_KM = 8.3;

/**
 * The air at an eye `altitudeKm` above the ground, relative to the ground's (the
 * refraction scale `k`): falls off with the scale height, so refraction fades smoothly
 * as the view climbs into space. 1 at and below `groundKm`.
 */
export function airDensityRatio(altitudeKm: number, groundKm = 0): number {
  return Math.exp(-Math.max(0, altitudeKm - groundKm) / AIR_SCALE_HEIGHT_KM);
}
