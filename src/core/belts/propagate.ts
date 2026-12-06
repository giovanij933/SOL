/**
 * Two-body motion of the belt orbits: the twin of the vertex shader in render/belts.ts, in
 * float64 and in the same steps. Heliocentric, about the Sun's GM alone (the elements are
 * heliocentric osculating elements; the asteroids' own masses are neglected).
 *
 * The GPU works in float32, so it gets the time since the epoch in two parts: a multiple of
 * TIME_SPLIT_DAYS (exact in float32) and the rest. The whole-part phase n·t_hi is wrapped to a
 * turn before the rest is added: the rest then keeps 1/4096-day steps at any date, and the
 * points move smoothly instead of in float32 steps of minutes near 1900 and 2100.
 *
 * Kepler's equation is solved with a fixed number of steps, as a shader must: Mikkola's cubic
 * starter (Celest. Mech. 40, 329, 1987; within 2.6·10⁻³ of E for e < 0.995), then two Newton
 * steps, which reach 3·10⁻¹² rad in float64 and float32's floor (2·10⁻⁷ of a) on the GPU.
 * Newton from Danby's simpler E₀ = M + 0.85·e·sgn(sin M) needs eight steps near the perihelion
 * of a very eccentric orbit, where it closes in on the root by only a third per step.
 */

import type { MutableVec3 } from '@/core/math/vec3';
import { AU_KM, GM_SUN } from '@/core/units/constants';
import type { BeltElements } from './format';

const TAU = 2 * Math.PI;

/** Mean motion n = BELT_K·a^(−3/2) in rad/day, a in au. */
export const BELT_K = Math.sqrt(GM_SUN / AU_KM ** 3) * 86400;
/** Newton steps after the starter (tested for e < 0.995). */
export const KEPLER_STEPS = 2;
/** The whole part of the time is a multiple of this many days. */
export const TIME_SPLIT_DAYS = 4096;

/** Days since the epoch → [whole part, rest], as the shader's uniforms carry them. */
export function splitDays(days: number): [number, number] {
  const hi = Math.round(days / TIME_SPLIT_DAYS) * TIME_SPLIT_DAYS;
  return [hi, days - hi];
}

/**
 * Mean anomaly `days` (TT) after the epoch, in [−π, π]. Every term is carried in [−π, π],
 * not [0, 2π): float32 holds an angle near 0 far more finely than one near 2π, and near
 * perihelion, where M is near 0, an eccentric orbit magnifies an error in M by up to
 * 1/(1 − e) (seven times for Sedna, 206 000 km before this, 1900–2100).
 */
export function beltMeanAnomaly(el: BeltElements, days: number): number {
  const n = BELT_K / (el.aAu * Math.sqrt(el.aAu));
  const [hi, lo] = splitDays(days);
  const whole = n * hi;
  const m0 = el.m0 >= Math.PI ? el.m0 - TAU : el.m0;
  const M = m0 + (whole - TAU * Math.round(whole / TAU)) + n * lo;
  return M - TAU * Math.round(M / TAU);
}

/** Mikkola's starting value for the eccentric anomaly, M ∈ [−π, π], 0 ≤ e < 1. */
export function mikkolaStart(M: number, e: number): number {
  const den = 4 * e + 0.5;
  const alpha = (1 - e) / den;
  const beta = M / 2 / den;
  // β + sgn(β)·√(β² + α³) is never 0 for e < 1 (sgn(0) = +1 here).
  const z3 = beta + (beta >= 0 ? 1 : -1) * Math.sqrt(beta * beta + alpha * alpha * alpha);
  const z = Math.sign(z3) * Math.pow(Math.abs(z3), 1 / 3);
  let s = z - alpha / z;
  s -= (0.078 * s ** 5) / (1 + e);
  return M + e * (3 * s - 4 * s * s * s);
}

/** Eccentric anomaly for a mean anomaly in [−π, π] (e < 0.995). */
export function eccentricAnomaly(M: number, e: number, steps = KEPLER_STEPS): number {
  let E = mikkolaStart(M, e);
  for (let k = 0; k < steps; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  return E;
}

/** Heliocentric position, ecliptic J2000, au, `days` (TT) after the epoch. */
export function beltPosition(
  el: BeltElements,
  days: number,
  out: MutableVec3 = [0, 0, 0],
): MutableVec3 {
  const E = eccentricAnomaly(beltMeanAnomaly(el, days), el.e);
  const x = el.aAu * (Math.cos(E) - el.e);
  const y = el.aAu * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  const cO = Math.cos(el.node);
  const sO = Math.sin(el.node);
  const cw = Math.cos(el.peri);
  const sw = Math.sin(el.peri);
  const ci = Math.cos(el.i);
  const si = Math.sin(el.i);
  // Columns P (to perihelion) and Q of the orbit → ecliptic rotation.
  out[0] = x * (cO * cw - sO * sw * ci) + y * (-cO * sw - sO * cw * ci);
  out[1] = x * (sO * cw + cO * sw * ci) + y * (-sO * sw + cO * cw * ci);
  out[2] = x * (sw * si) + y * (cw * si);
  return out;
}
