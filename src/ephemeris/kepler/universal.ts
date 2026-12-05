/**
 * Two-body propagation with universal variables (Battin 1987; Vallado 2013, alg. 8).
 *
 * Works for every conic — ellipse, parabola and hyperbola (e ≥ 1, e.g. 3I/ATLAS) — with one
 * formulation, so near-parabolic comets need no special case. Units are the caller's, as long
 * as they are consistent (we use km, s and km³/s²).
 */

import type { State6 } from '../types';

/**
 * Stumpff functions C(z) = (1 − cos√z)/z and S(z) = (√z − sin√z)/√z³.
 * Power series for |z| < 1 (the closed forms cancel catastrophically near 0); the closed
 * forms use 1 − cos x = 2 sin²(x/2) to avoid cancellation further out.
 */
export function stumpff(z: number): { c: number; s: number } {
  if (z >= 1) {
    const sz = Math.sqrt(z);
    const h = Math.sin(sz / 2);
    return { c: (2 * h * h) / z, s: (sz - Math.sin(sz)) / (sz * sz * sz) };
  }
  if (z <= -1) {
    const sz = Math.sqrt(-z);
    const h = Math.sinh(sz / 2);
    return { c: (2 * h * h) / -z, s: (Math.sinh(sz) - sz) / (sz * sz * sz) };
  }
  // C = Σ (−z)^k/(2k+2)!, S = Σ (−z)^k/(2k+3)!; 16 terms reach double precision for |z| < 1.
  let c = 0;
  let s = 0;
  let termC = 1 / 2; // (−z)^0 / 2!
  let termS = 1 / 6; // (−z)^0 / 3!
  for (let k = 0; k < 16; k++) {
    c += termC;
    s += termS;
    termC *= -z / ((2 * k + 3) * (2 * k + 4));
    termS *= -z / ((2 * k + 4) * (2 * k + 5));
  }
  return { c, s };
}

/**
 * Propagate `s0` (x, y, z, vx, vy, vz) by `dt` under gravitational parameter `mu`.
 * Writes the new state into `out` (may alias `s0`). Returns the number of iterations used.
 *
 * The universal Kepler equation F(χ) = 0 is solved by Newton's method, safeguarded by a
 * bracket so it cannot diverge for hyperbolic or long arcs.
 */
export function propagateUniversal(s0: State6, dt: number, mu: number, out: State6): number {
  const x0 = s0[0]!;
  const y0 = s0[1]!;
  const z0 = s0[2]!;
  const vx0 = s0[3]!;
  const vy0 = s0[4]!;
  const vz0 = s0[5]!;
  if (dt === 0) {
    out.set(s0);
    return 0;
  }
  const r0 = Math.hypot(x0, y0, z0);
  const v0sq = vx0 * vx0 + vy0 * vy0 + vz0 * vz0;
  const sqrtMu = Math.sqrt(mu);
  const rdotv = x0 * vx0 + y0 * vy0 + z0 * vz0;
  const sigma0 = rdotv / sqrtMu;
  /** α = 1/a: > 0 ellipse, 0 parabola, < 0 hyperbola. */
  const alpha = 2 / r0 - v0sq / mu;

  const F = (chi: number): { f: number; df: number; c: number; s: number } => {
    const chi2 = chi * chi;
    const { c, s } = stumpff(alpha * chi2);
    const f = sigma0 * chi2 * c + (1 - alpha * r0) * chi2 * chi * s + r0 * chi - sqrtMu * dt;
    // dF/dχ equals the radius at χ.
    const df = sigma0 * chi * (1 - alpha * chi2 * s) + (1 - alpha * r0) * chi2 * c + r0;
    return { f, df, c, s };
  };

  // Initial guess (Vallado): elliptic → √μ·dt·α; otherwise a hyperbolic/parabolic estimate.
  let chi: number;
  if (alpha > 1e-12) {
    chi = sqrtMu * dt * alpha;
  } else if (alpha < -1e-12) {
    const a = 1 / alpha;
    const sgn = Math.sign(dt);
    const arg = (-2 * mu * alpha * dt) / (rdotv + sgn * Math.sqrt(-mu * a) * (1 - r0 * alpha));
    chi = arg > 0 ? sgn * Math.sqrt(-a) * Math.log(arg) : (sqrtMu * dt) / r0;
  } else {
    chi = (sqrtMu * dt) / r0;
  }
  if (!Number.isFinite(chi) || chi === 0) chi = (sqrtMu * dt) / r0;

  // Bracket: F is monotonic increasing in χ (dF/dχ = r > 0).
  let lo = -Infinity;
  let hi = Infinity;
  let it = 0;
  let res = F(chi);
  for (; it < 100; it++) {
    if (res.f > 0) hi = Math.min(hi, chi);
    else lo = Math.max(lo, chi);
    let next = chi - res.f / res.df;
    if (!(next > lo && next < hi) || !Number.isFinite(next)) {
      // Newton left the bracket: bisect, or expand outward if unbounded on one side.
      if (Number.isFinite(lo) && Number.isFinite(hi)) next = 0.5 * (lo + hi);
      else if (Number.isFinite(lo)) next = lo === 0 ? 1 : lo + Math.abs(lo) * 2 + 1;
      else next = hi === 0 ? -1 : hi - Math.abs(hi) * 2 - 1;
    }
    const step = next - chi;
    chi = next;
    res = F(chi);
    if (Math.abs(step) <= 1e-15 * Math.max(1, Math.abs(chi))) break;
  }

  const chi2 = chi * chi;
  const { c, s } = res;
  const f = 1 - (chi2 / r0) * c;
  const g = dt - (chi2 * chi * s) / sqrtMu;
  const x = f * x0 + g * vx0;
  const y = f * y0 + g * vy0;
  const z = f * z0 + g * vz0;
  const r = Math.hypot(x, y, z);
  const fdot = (sqrtMu / (r * r0)) * (alpha * chi2 * chi * s - chi);
  const gdot = 1 - (chi2 / r) * c;
  out[0] = x;
  out[1] = y;
  out[2] = z;
  out[3] = fdot * x0 + gdot * vx0;
  out[4] = fdot * y0 + gdot * vy0;
  out[5] = fdot * z0 + gdot * vz0;
  return it + 1;
}
