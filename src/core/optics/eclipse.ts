/**
 * How much of the Sun is left when a body stands in front of it: the visible fraction of
 * its light. Used by the Sun's glare (render/glare.ts); eclipse shadows on bodies (M2d)
 * need the same quantity.
 *
 * Both disks are flat circles in angle: a (the Sun), b (the occulter), d (the separation of
 * their centres), in radians. That is exact for small disks; for a small Sun at the edge of
 * a large disk (a planet's limb seen from low orbit, the horizon from the ground) the error
 * is of order a³.
 *
 * The Sun is limb-darkened: I(μ)/I(1) = 1 − u₁(1 − μ) − u₂(1 − μ)², μ = √(1 − (r/a)²).
 * The visible light is the integral of I over the uncovered part of each ring of the disk,
 * taken in μ (where the brightness is a polynomial) by Gauss–Legendre quadrature on the
 * intervals between the radii at which the occulter's edge starts or stops crossing the
 * rings (|d − b| and d + b): the covered fraction is smooth inside them.
 */

import { gaussLegendre, integrate } from '@/core/math/quadrature';

/**
 * The Sun's limb darkening, quadratic law with V-band coefficients (after Neckel & Labs
 * 1994). sim/exposure.ts gives them to the renderer as LIMB_DARKENING.
 */
export const SUN_LIMB_DARKENING: readonly [number, number] = [0.47, 0.23];

/**
 * Quadrature nodes per interval for `sunVisibleFraction`. Measured error: up to 4·10⁻⁴ where
 * the occulter's edge runs nearly along a ring (the covered fraction has √ kinks there),
 * 10⁻⁴ elsewhere.
 */
export const VISIBLE_FRACTION_NODES = 16;

/** Area of the overlap of two circles of radii `a` and `b` whose centres are `d` apart. */
export function circleOverlap(a: number, b: number, d: number): number {
  if (!(a > 0) || !(b > 0)) return 0;
  if (d >= a + b) return 0;
  if (d <= Math.abs(a - b)) return Math.PI * Math.min(a, b) ** 2;
  const ca = Math.min(Math.max((d * d + a * a - b * b) / (2 * d * a), -1), 1);
  const cb = Math.min(Math.max((d * d + b * b - a * a) / (2 * d * b), -1), 1);
  const k = (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b);
  return a * a * Math.acos(ca) + b * b * Math.acos(cb) - 0.5 * Math.sqrt(Math.max(k, 0));
}

/** Fraction of a uniformly bright disk (radius `a`) left visible by an occulter. */
export function uniformVisibleFraction(a: number, b: number, d: number): number {
  if (!(a > 0)) return 0;
  return Math.max(0, 1 - circleOverlap(a, b, d) / (Math.PI * a * a));
}

/**
 * Half the angle of the arc of a circle of radius `r` about the Sun's centre that lies
 * inside the occulter (radius `b`, centre `d` away): 0 if none of it, π if all of it.
 */
export function coveredHalfAngle(r: number, b: number, d: number): number {
  if (r + d <= b) return Math.PI;
  if (d >= r + b || r >= d + b) return 0;
  const c = (r * r + d * d - b * b) / (2 * r * d);
  return Math.acos(Math.min(Math.max(c, -1), 1));
}

/**
 * Fraction of the Sun's light left visible past an occulter of angular radius `b` whose
 * centre is `d` from the Sun's (angular radius `a`), with limb darkening `ld`.
 */
export function sunVisibleFraction(
  a: number,
  b: number,
  d: number,
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): number {
  if (!(a > 0)) return 0;
  if (!(b > 0) || d >= a + b) return 1;
  if (b >= a + d) return 0;
  const [u1, u2] = ld;
  const brightness = (mu: number) => mu * (1 - u1 * (1 - mu) - u2 * (1 - mu) ** 2);
  // μ at the radii where the covered fraction has a kink, in increasing μ (decreasing r).
  const muAt = (r: number) => Math.sqrt(Math.max(1 - (Math.min(r, a) / a) ** 2, 0));
  const cuts = [0, muAt(d + b), muAt(Math.abs(d - b)), 1];
  const seen = integrate(
    (mu) => brightness(mu) * (1 - coveredHalfAngle(a * Math.sqrt(1 - mu * mu), b, d) / Math.PI),
    cuts,
    GAUSS,
  );
  // ∫₀¹ μ·I(μ) dμ = 1/2 − u₁/6 − u₂/12.
  return Math.min(Math.max(seen / (0.5 - u1 / 6 - u2 / 12), 0), 1);
}

const GAUSS = gaussLegendre(VISIBLE_FRACTION_NODES);
