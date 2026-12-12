/**
 * The sky view's refraction and aberration as the shaders compute them, in float32
 * (rounding after every operation, as sinCos32 does): the twin of render/skyOptics.ts,
 * checked against the float64 originals in core/frames/apparent.ts.
 *
 * - `refract32` (stars, true → apparent): the lift R(h) by Saemundsson's formula, held below
 *   −1°; h from a polynomial arcsine and tan from polynomial sine and cosine (core/math), so
 *   the result depends on float32 arithmetic alone.
 * - `unrefract32` (the bodies' rays, apparent → true): two Newton steps from h = a − R(a).
 *   In exact arithmetic the first leaves 2 × 10⁻⁶ rad at the horizon and the second
 *   2 × 10⁻¹²: R is nearly linear there.
 * - `aberrate32` (stars): to first order, u + v/c normalised, 10⁻⁸ rad from SOFA's.
 *
 * A direction is turned in its vertical plane by a small angle δ (|δ| ≤ 0.0113 rad), with
 * cos δ ≈ 1 − δ²/2 and sin δ ≈ δ(1 − δ²/6): the dropped terms are under 10⁻¹¹.
 */

import { asin32 } from '../math/asin32';
import { sinCos32 } from '../math/sinCos32';
import type { Vec3 } from '../math/vec3';

/** Saemundsson's coefficient: 1.02′ in radians. */
export const SAEMUNDSSON_RAD = (1.02 / 60) * (Math.PI / 180);
/** Below a true altitude of −1° the lift is held, as Horizons holds it. */
export const HOLD_DEG = -1;
/** Below this distance from the zenith or nadir (radians) the vertical plane is not resolved. */
export const PLANE_EPS = 1e-6;

const f = Math.fround;
const DEG32 = f(Math.PI / 180);
const RAD32 = f(180 / Math.PI);

/** The lift R (radians) at true altitude `h` (radians) for air `k`, and its slope dR/dh. */
export function lift32(h: number, k: number): [number, number] {
  const hd0 = f(h * RAD32);
  const hd = Math.max(hd0, HOLD_DEG);
  const q = f(hd + f(5.11));
  const x = f(f(hd + f(f(10.3) / q)) * DEG32);
  const [s, c] = sinCos32(x);
  const kA = f(f(k) * f(SAEMUNDSSON_RAD));
  const r = f(f(kA * c) / s);
  const slope = hd0 < HOLD_DEG ? 0 : f(-f(f(kA * f(1 - f(f(10.3) / f(q * q)))) / f(s * s)));
  return [r, slope];
}

function dot32(a: Vec3, b: Vec3): number {
  return f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
}

/** `u` turned by `d` radians towards the zenith `z` in their vertical plane (s = u·z). */
function towardZenith32(u: Vec3, z: Vec3, s: number, d: number): Vec3 {
  const px = f(z[0] - f(s * u[0]));
  const py = f(z[1] - f(s * u[1]));
  const pz = f(z[2] - f(s * u[2]));
  const n = f(Math.sqrt(f(f(f(px * px) + f(py * py)) + f(pz * pz))));
  const inv = f(1 / Math.max(n, PLANE_EPS));
  const dd = f(d * d);
  const c = f(1 - f(dd * 0.5));
  const sn = f(f(d * f(1 - f(dd / 6))) * inv);
  return [f(f(u[0] * c) + f(px * sn)), f(f(u[1] * c) + f(py * sn)), f(f(u[2] * c) + f(pz * sn))];
}

/** A true direction → where it appears through air `k` (unit vectors, float32). */
export function refract32(u: Vec3, z: Vec3, k: number): Vec3 {
  const s = Math.min(1, Math.max(-1, dot32(u, z)));
  const [r] = lift32(asin32(s), k);
  return towardZenith32(u, z, s, r);
}

/** An apparent direction through air `k` → the true one (unit vectors, float32). */
export function unrefract32(u: Vec3, z: Vec3, k: number): Vec3 {
  const s = Math.min(1, Math.max(-1, dot32(u, z)));
  const a = asin32(s);
  let h = f(a - lift32(a, k)[0]);
  for (let i = 0; i < 2; i++) {
    const [r, slope] = lift32(h, k);
    h = f(h - f(f(f(h + r) - a) / f(1 + slope)));
  }
  return towardZenith32(u, z, s, f(h - a));
}

/** A direction seen by an observer moving at `beta` = v/c (first order, float32). */
export function aberrate32(u: Vec3, beta: Vec3): Vec3 {
  const x = f(u[0] + f(beta[0]));
  const y = f(u[1] + f(beta[1]));
  const z = f(u[2] + f(beta[2]));
  const n = f(Math.sqrt(f(f(f(x * x) + f(y * y)) + f(z * z))));
  return [f(x / n), f(y / n), f(z / n)];
}
