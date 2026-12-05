/**
 * Apparent magnitudes for any observer position (pure).
 *
 * - Sun: m = −26.74 + 5 log₁₀(Δ / 1 au) (V-band apparent magnitude at 1 au, Willmer 2018).
 * - Asteroids and moons with H, G: IAU two-parameter system (Bowell et al. 1989).
 * - Comets: total magnitude m = M1 + 5 log₁₀ Δ + K1 log₁₀ r.
 * - Otherwise a Lambert sphere with the catalogue's geometric albedo p:
 *   F/F☉(1 au) = p · Φ(α) · (R/Δ)² · (1 au / r)², Φ the Lambert phase function normalised to
 *   1 at α = 0. This is the explore-mode estimate; the info panel uses the planet-specific
 *   formulas from astronomy-engine where they exist.
 */

import { AU_KM, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import type { BodyRuntime } from './world';

/** Lambert sphere phase function, Φ(0) = 1. */
export function lambertPhase(alpha: number): number {
  return (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
}

/** IAU H, G magnitude (Bowell et al. 1989). Distances in au. */
export function hgMagnitude(H: number, G: number, r: number, delta: number, alpha: number): number {
  const t = Math.tan(alpha / 2);
  const phi1 = Math.exp(-3.33 * Math.pow(t, 0.63));
  const phi2 = Math.exp(-1.87 * Math.pow(t, 1.22));
  return H + 5 * Math.log10(r * delta) - 2.5 * Math.log10((1 - G) * phi1 + G * phi2);
}

/**
 * Apparent V magnitude of `body` seen from `observer` (SSB ICRF km), using true positions.
 * Returns NaN when it cannot be estimated (no size, albedo or magnitude model).
 */
export function apparentMagnitude(
  body: BodyRuntime,
  sun: BodyRuntime,
  observer: ArrayLike<number>,
): number {
  const s = body.state;
  const dx = s[0]! - observer[0]!;
  const dy = s[1]! - observer[1]!;
  const dz = s[2]! - observer[2]!;
  const delta = Math.hypot(dx, dy, dz);
  if (body === sun) return SUN_APPARENT_MAG_V + 5 * Math.log10(delta / AU_KM);
  const ss = sun.state;
  const sx = s[0]! - ss[0]!;
  const sy = s[1]! - ss[1]!;
  const sz = s[2]! - ss[2]!;
  const r = Math.hypot(sx, sy, sz);
  // Phase angle: Sun–body–observer.
  const cosA = (sx * dx + sy * dy + sz * dz) / (r * delta);
  const alpha = Math.acos(Math.min(1, Math.max(-1, cosA)));
  const mag = body.body.magnitude;
  const rAu = r / AU_KM;
  const dAu = delta / AU_KM;
  if (mag?.model === 'HG') return hgMagnitude(mag.H, mag.G, rAu, dAu, alpha);
  if (mag?.model === 'comet') return mag.M1 + 5 * Math.log10(dAu) + mag.K1 * Math.log10(rAu);
  const R = body.meanRadiusKm;
  const p = body.body.render.albedo;
  if (!(R > 0) || p === undefined) return NaN;
  const flux = p * lambertPhase(alpha) * (R / delta) ** 2 * (1 / rAu) ** 2;
  return SUN_APPARENT_MAG_V - 2.5 * Math.log10(flux);
}
