/**
 * IAU WGCCRE rotation models (Archinal et al. 2018, "Report of the IAU Working Group on
 * Cartographic Coordinates and Rotational Elements: 2015").
 *
 * The north pole direction (α₀, δ₀) and prime meridian angle W are evaluated as
 * polynomials plus periodic terms. Each periodic term carries its own argument
 * θ = phase + rate·(T or d), so shared angles (J3, S4, E1…) are expanded in the data.
 *
 * T = TDB Julian centuries from J2000; d = TDB days from J2000.
 */

import { DEG } from '../math/angles';
import { applyTranspose, chain, rotX, rotZ, type Mat3 } from '../math/mat3';
import type { Vec3 } from '../math/vec3';

/** [amplitude (deg), phase (deg), rate (deg per unit), unit 'T' | 'd', 's' (sin) | 'c' (cos)] */
export type PeriodicTerm = readonly [number, number, number, 'T' | 'd', 's' | 'c'];

export interface RotationModel {
  /** α₀ polynomial in T (deg). */
  ra: readonly number[];
  /** δ₀ polynomial in T (deg). */
  dec: readonly number[];
  /** W polynomial in d (deg). */
  w: readonly number[];
  /** Extra W polynomial in T (deg), for secular terms like Phobos' T². */
  wT?: readonly number[];
  raTerms?: readonly PeriodicTerm[];
  decTerms?: readonly PeriodicTerm[];
  wTerms?: readonly PeriodicTerm[];
}

export interface Orientation {
  /** α₀, δ₀, W in degrees. */
  raDeg: number;
  decDeg: number;
  wDeg: number;
  /** ICRF → body-fixed rotation: R = Rz(W)·Rx(90°−δ₀)·Rz(90°+α₀). */
  icrfToBody: Mat3;
  /** Unit north pole in ICRF. */
  pole: Vec3;
}

function poly(c: readonly number[], x: number): number {
  let s = 0;
  for (let i = c.length - 1; i >= 0; i--) s = s * x + c[i]!;
  return s;
}

function periodic(terms: readonly PeriodicTerm[] | undefined, T: number, d: number): number {
  if (!terms) return 0;
  let s = 0;
  for (const [amp, phase, rate, unit, fn] of terms) {
    const arg = (phase + rate * (unit === 'T' ? T : d)) * DEG;
    s += amp * (fn === 's' ? Math.sin(arg) : Math.cos(arg));
  }
  return s;
}

/** Evaluate a rotation model at `dTdb` days (TDB) since J2000. */
export function evaluateRotation(model: RotationModel, dTdb: number): Orientation {
  const T = dTdb / 36525;
  const ra = poly(model.ra, T) + periodic(model.raTerms, T, dTdb);
  const dec = poly(model.dec, T) + periodic(model.decTerms, T, dTdb);
  const w =
    poly(model.w, dTdb) + (model.wT ? poly(model.wT, T) : 0) + periodic(model.wTerms, T, dTdb);
  const icrfToBody = chain(rotZ(w * DEG), rotX((90 - dec) * DEG), rotZ((90 + ra) * DEG));
  const cd = Math.cos(dec * DEG);
  return {
    raDeg: ra,
    decDeg: dec,
    wDeg: w,
    icrfToBody,
    pole: [cd * Math.cos(ra * DEG), cd * Math.sin(ra * DEG), Math.sin(dec * DEG)],
  };
}

/** Body-fixed vector → ICRF. */
export function bodyToIcrf(o: Orientation, v: Vec3): Vec3 {
  return applyTranspose(o.icrfToBody, v);
}

/** Direction of the prime meridian on the equator (body x-axis) in ICRF. */
export function primeMeridianIcrf(o: Orientation): Vec3 {
  return bodyToIcrf(o, [1, 0, 0]);
}
