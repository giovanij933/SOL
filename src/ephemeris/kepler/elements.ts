/**
 * Osculating orbital elements ↔ state vectors.
 *
 * Small-body elements (JPL SBDB, MPC) are heliocentric, referred to the ecliptic and equinox
 * of J2000 (ε = 84381.448″, ECLIPJ2000) and use the Sun's GM. We store them in *cometary*
 * form (q, e, i, Ω, ω, Tp), which is valid for every eccentricity, including e ≥ 1.
 */

import { eclipticToIcrf, icrfToEcliptic } from '@/core/frames/ecliptic';
import { TAU, wrapPi } from '@/core/math/angles';
import { cross, dot, norm, type Vec3 } from '@/core/math/vec3';
import { addDays, type JulianDate } from '@/core/time';
import type { State6 } from '../types';

export interface CometaryElements {
  /** Perihelion (pericentre) distance, km. */
  readonly qKm: number;
  /** Eccentricity (0 ≤ e; e ≥ 1 for parabolic/hyperbolic orbits). */
  readonly e: number;
  /** Inclination, longitude of ascending node, argument of perihelion (rad), ecliptic J2000. */
  readonly i: number;
  readonly node: number;
  readonly peri: number;
  /** Time of perihelion passage (TDB). */
  readonly tp: JulianDate;
  /** GM of the central body, km³/s². */
  readonly mu: number;
}

/**
 * State at perihelion in ICRF (km, km/s): position q along the perihelion direction,
 * velocity √(μ(1+e)/q) perpendicular to it in the orbit plane.
 */
export function perihelionState(el: CometaryElements): State6 {
  const cO = Math.cos(el.node);
  const sO = Math.sin(el.node);
  const cw = Math.cos(el.peri);
  const sw = Math.sin(el.peri);
  const ci = Math.cos(el.i);
  const si = Math.sin(el.i);
  // Columns of the perifocal → ecliptic rotation.
  const P: Vec3 = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si];
  const Q: Vec3 = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si];
  const vp = Math.sqrt((el.mu * (1 + el.e)) / el.qKm);
  const r = eclipticToIcrf([P[0] * el.qKm, P[1] * el.qKm, P[2] * el.qKm]);
  const v = eclipticToIcrf([Q[0] * vp, Q[1] * vp, Q[2] * vp]);
  return Float64Array.of(r[0], r[1], r[2], v[0], v[1], v[2]);
}

/** Elliptic elements with a mean anomaly at an epoch → cometary form (nearest perihelion). */
export function fromMeanAnomaly(args: {
  aKm: number;
  e: number;
  i: number;
  node: number;
  peri: number;
  meanAnomaly: number;
  epoch: JulianDate;
  mu: number;
}): CometaryElements {
  const { aKm, e, mu } = args;
  if (e >= 1) throw new Error('fromMeanAnomaly: elliptic elements required (e < 1)');
  const nRadPerS = Math.sqrt(mu / (aKm * aKm * aKm));
  const m = wrapPi(args.meanAnomaly);
  return {
    qKm: aKm * (1 - e),
    e,
    i: args.i,
    node: args.node,
    peri: args.peri,
    tp: addDays(args.epoch, -m / nRadPerS / 86400),
    mu,
  };
}

export interface ClassicalElements {
  /** Semi-major axis, km (negative for hyperbolic orbits, Infinity for parabolic). */
  aKm: number;
  e: number;
  qKm: number;
  i: number;
  node: number;
  peri: number;
  /** True anomaly (rad). */
  nu: number;
  /** Mean anomaly (rad) for e < 1, else NaN. */
  meanAnomaly: number;
  /** Orbital period (s) for e < 1, else Infinity. */
  periodS: number;
  /** Seconds since pericentre passage (negative before). */
  sincePeriS: number;
}

/**
 * Osculating elements of a relative state (km, km/s) about a body with GM `mu`, referred to
 * the plane whose ICRF→reference rotation is `toRef` (default: ecliptic J2000).
 */
export function stateToElements(
  s: ArrayLike<number>,
  mu: number,
  toRef: (v: Vec3) => Vec3 = icrfToEcliptic,
): ClassicalElements {
  const r = toRef([s[0]!, s[1]!, s[2]!]);
  const v = toRef([s[3]!, s[4]!, s[5]!]);
  const rn = norm(r);
  const v2 = dot(v, v);
  const h = cross(r, v);
  const hn = norm(h);
  const nVec: Vec3 = [-h[1], h[0], 0];
  const nn = norm(nVec);
  const rv = dot(r, v);
  const eVec: Vec3 = [
    ((v2 - mu / rn) * r[0] - rv * v[0]) / mu,
    ((v2 - mu / rn) * r[1] - rv * v[1]) / mu,
    ((v2 - mu / rn) * r[2] - rv * v[2]) / mu,
  ];
  const e = norm(eVec);
  const energy = v2 / 2 - mu / rn;
  const aKm = Math.abs(e - 1) < 1e-12 ? Infinity : -mu / (2 * energy);
  const qKm = (hn * hn) / mu / (1 + e);
  const i = Math.acos(Math.max(-1, Math.min(1, h[2] / hn)));
  let node = nn > 1e-12 * hn ? Math.atan2(nVec[1], nVec[0]) : 0;
  if (node < 0) node += TAU;
  // Argument of pericentre and true anomaly; for (near-)equatorial or circular orbits fall
  // back to longitudes measured from the x axis.
  let peri: number;
  let nu: number;
  if (e > 1e-12) {
    const eHat: Vec3 = [eVec[0] / e, eVec[1] / e, eVec[2] / e];
    if (nn > 1e-12 * hn) {
      peri = Math.atan2(
        dot(cross([nVec[0] / nn, nVec[1] / nn, 0], eHat), h) / hn,
        (eHat[0] * nVec[0] + eHat[1] * nVec[1]) / nn,
      );
    } else {
      peri = Math.atan2(eHat[1], eHat[0]) * Math.sign(h[2] || 1);
    }
    nu = Math.atan2(dot(cross(eHat, r), h) / hn, dot(eHat, r));
  } else {
    peri = 0;
    const ref: Vec3 = nn > 1e-12 * hn ? [nVec[0] / nn, nVec[1] / nn, 0] : [1, 0, 0];
    nu = Math.atan2(dot(cross(ref, r), h) / hn, dot(ref, r));
  }
  if (peri < 0) peri += TAU;
  let meanAnomaly = NaN;
  let periodS = Infinity;
  let sincePeriS: number;
  const parabolic = Math.abs(e - 1) < 1e-12;
  if (!parabolic && e < 1) {
    const E =
      2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    meanAnomaly = E - e * Math.sin(E);
    const n = Math.sqrt(mu / (aKm * aKm * aKm));
    periodS = TAU / n;
    sincePeriS = meanAnomaly / n;
  } else if (!parabolic) {
    const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    const n = Math.sqrt(mu / -(aKm * aKm * aKm));
    sincePeriS = (e * Math.sinh(F) - F) / n;
  } else {
    // Barker's equation: t − Tp = √(2q³/μ)·(D + D³/3), D = tan(ν/2).
    const D = Math.tan(nu / 2);
    sincePeriS = Math.sqrt((2 * qKm * qKm * qKm) / mu) * (D + (D * D * D) / 3);
  }
  return { aKm, e, qKm, i, node, peri, nu, meanAnomaly, periodS, sincePeriS };
}
