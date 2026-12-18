/**
 * Apparent magnitudes for any observer position (pure).
 *
 * - Sun: m = −26.74 + 5 log₁₀(Δ / 1 au) (V-band apparent magnitude at 1 au, Willmer 2018).
 * - Asteroids and moons with H, G: IAU two-parameter system (Bowell et al. 1989).
 * - Comets: total magnitude m = M1 + 5 log₁₀ Δ + K1 log₁₀ r.
 * - The Moon and Earth: polynomials in the phase angle (`phasePolynomialMagnitude`): Allen's,
 *   and Mallama & Hilton (2018)'s.
 * - Otherwise a Lambert sphere with the catalogue's geometric albedo p:
 *   F/F☉(1 au) = p · Φ(α) · (R/Δ)² · (1 au / r)², Φ the Lambert phase function normalised to
 *   1 at α = 0. This is the explore-mode estimate; the info panel uses the planet-specific
 *   formulas from astronomy-engine where they exist.
 */

import { gaussLegendre, integrate } from '@/core/math/quadrature';
import { AU_KM, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { COMET_MODEL, headMagnitude } from './comets';
import type { BodyRuntime } from './world';

/**
 * Lambert albedo of a sphere whose geometric albedo is `p`. Seen at zero phase, a Lambert
 * sphere's mean I/F over its disk is 2/3 of its albedo, so A = 3p/2: a renderer that shades
 * with A shows the brightness the magnitudes below give, at every phase. Above p = 2/3 this
 * exceeds 1: those bodies (Enceladus, Eris) backscatter strongly, and matching their
 * brightness at small phase angles is what matters most.
 */
export function lambertAlbedo(p: number): number {
  return 1.5 * p;
}

/** Lambert sphere phase function, Φ(0) = 1. */
export function lambertPhase(alpha: number): number {
  return (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
}

const NEAR_FIELD_RULE = gaussLegendre(24);

/**
 * How much brighter a Lambert sphere looks from close by than the far-field formula
 * (p·Φ(α)·(R/Δ)²) says: the light it sends to an observer whose distance from its centre is
 * R/x, lit by a distant Sun at phase angle α, over that formula's. 1 as x → 0; NaN at α = π.
 *
 * Close up the observer sees less than a hemisphere, but nearer, and each point of the disk
 * lit more steeply than the same point of a distant sphere's: 5.5 radii away (x = 0.18) a
 * full sphere is 14 % brighter. At zero phase the factor is
 * [2 + x³ − (2 + x²)·√(1 − x²)] / x³ = 1 + 3x/4 + O(x²). In general it is integrated over the
 * visible cap (μ = cos θ > x, θ from the observer's direction) in μ, by Gauss–Legendre
 * quadrature, with the lit part of each ring in closed form; rings start to cross the
 * terminator at μ = sin α, where the integral is split.
 */
export function nearFieldFactor(x: number, alpha: number): number {
  if (x === 0) return 1;
  if (!(x > 0 && x < 1) || !(alpha >= 0 && alpha < Math.PI)) return NaN;
  const d = 1 / x;
  const sa = Math.sin(alpha);
  const ca = Math.cos(alpha);
  // ∫ max(n·s, 0) dφ around the ring at μ: n·s = a cos φ + b.
  const ring = (mu: number) => {
    const a = Math.sqrt(Math.max(1 - mu * mu, 0)) * sa;
    const b = mu * ca;
    if (b >= a) return 2 * Math.PI * b;
    if (b <= -a) return 0;
    const phi0 = Math.acos(-b / a);
    return 2 * (a * Math.sin(phi0) + b * phi0);
  };
  // On a unit sphere, a ring's light reaches the observer as (n·(o − p)) / |o − p|³.
  const f = (mu: number) => (ring(mu) * (d * mu - 1)) / (d * d + 1 - 2 * d * mu) ** 1.5;
  const near = integrate(f, [x, Math.min(Math.max(sa, x), 1), 1], NEAR_FIELD_RULE);
  return near / (((2 * Math.PI) / 3) * lambertPhase(alpha) * x * x);
}

/** IAU H, G magnitude (Bowell et al. 1989). Distances in au. */
export function hgMagnitude(H: number, G: number, r: number, delta: number, alpha: number): number {
  const t = Math.tan(alpha / 2);
  const phi1 = Math.exp(-3.33 * Math.pow(t, 0.63));
  const phi2 = Math.exp(-1.87 * Math.pow(t, 1.22));
  return H + 5 * Math.log10(r * delta) - 2.5 * Math.log10((1 - G) * phi1 + G * phi2);
}

/**
 * A polynomial phase law (the Moon's, Earth's): m = V0 + 5·log₁₀(r·Δ/Δ₀) + b·α + c2·α² + c·α⁴,
 * with r in au, Δ/Δ₀ the distance over the law's reference distance, and α the phase angle in
 * degrees.
 */
export function phasePolynomialMagnitude(
  law: { V0: number; distanceKm: number; b: number; c: number; c2?: number | undefined },
  rAu: number,
  deltaKm: number,
  alpha: number,
): number {
  const a = (Math.abs(alpha) * 180) / Math.PI;
  return (
    law.V0 +
    5 * Math.log10((rAu * deltaKm) / law.distanceKm) +
    law.b * a +
    (law.c2 ?? 0) * a * a +
    law.c * a ** 4
  );
}

/**
 * Apparent V magnitude of `body` seen from `observer` (SSB ICRF km), using true positions.
 * Returns NaN when it cannot be estimated (no size, albedo or magnitude model).
 *
 * A comet's magnitude law describes its head while it is active (the threshold the tails
 * use, COMET_MODEL.faintestTailMag). Beyond that the law extrapolates a coma that is not
 * there: Halley near aphelion would read +25.6 where its bare nucleus is +29.5 (observed
 * at about 28 from 28 au in 2003). An inactive comet is its nucleus, a Lambert sphere.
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
  if (mag?.model === 'phase-polynomial') return phasePolynomialMagnitude(mag, rAu, delta, alpha);
  if (mag?.model === 'comet' && headMagnitude(mag, r) <= COMET_MODEL.faintestTailMag)
    return mag.M1 + 5 * Math.log10(dAu) + mag.K1 * Math.log10(rAu);
  const R = body.meanRadiusKm;
  const p = body.body.render.albedo;
  if (!(R > 0) || p === undefined) return NaN;
  const flux = p * lambertPhase(alpha) * (R / delta) ** 2 * (1 / rAu) ** 2;
  return SUN_APPARENT_MAG_V - 2.5 * Math.log10(flux);
}
