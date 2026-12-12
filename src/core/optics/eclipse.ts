/**
 * How much of the Sun is left when a body stands in front of it: the visible fraction of
 * its light. Used by the Sun's glare (render/glare.ts) and by eclipse shadows on bodies
 * (shadow.ts).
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
import type { Vec3 } from '@/core/math/vec3';
import { type Atmosphere, opticalDepthToSpace, ozoneAirMass } from './atmosphere';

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

/** The Sun and an occulter as two disks in angle (radians). */
export interface OcculterDisks {
  /** The Sun's angular radius, stretched across the occulter's limb. */
  a: number;
  /** The occulter's angular radius. */
  b: number;
  /** The separation of their centres. */
  d: number;
}

/**
 * The Sun and an ellipsoid with semi-axes `radii` as two disks, seen from `observer`
 * (relative to its centre, in the frame of its axes, any unit), the Sun in unit direction
 * `sunDir` with angular radius `a`; null for an observer inside.
 *
 * Scaled by 1/radii along its axes the ellipsoid is the unit sphere, and straight lines stay
 * straight: the occulter is a circle of angular radius asin(1/|o′|) about −o′, and whether
 * the Sun's centre is hidden is decided exactly. Angles about the Sun are stretched there by
 * up to the axis ratio (1 + f for flattening f), differently in each direction; the Sun's
 * radius is stretched by the factor across the limb, towards the occulter's centre, which
 * leaves an error of second order in the partial phases (against ray casting, below the
 * 6·10⁻⁴ of the test's own grid, for Saturn's polar limb as for Earth's; 0.027 for Saturn
 * without the stretch). The separation is 2·asin(|q̂ + ô′|/2), which keeps its precision
 * in float32 (the shaders use the same form) where an arccosine of a dot product near 1
 * would not.
 */
export function ellipsoidOcculter(
  observer: Vec3,
  sunDir: Vec3,
  a: number,
  radii: Vec3,
): OcculterDisks | null {
  const px = observer[0] / radii[0];
  const py = observer[1] / radii[1];
  const pz = observer[2] / radii[2];
  const qx = sunDir[0] / radii[0];
  const qy = sunDir[1] / radii[1];
  const qz = sunDir[2] / radii[2];
  const pr = Math.hypot(px, py, pz);
  if (!(pr > 1)) return null;
  const qr = Math.hypot(qx, qy, qz);
  // Angle between the Sun's direction and the direction to the centre (−o′).
  const half = Math.hypot(qx / qr + px / pr, qy / qr + py / pr, qz / qr + pz / pr) / 2;
  const separation = 2 * Math.asin(Math.min(half, 1));
  // The stretch across the limb: e, the direction from the Sun towards the occulter's
  // centre (true space), scaled, without its part along the Sun's scaled direction. Near
  // the shadow's axis −o is nearly parallel to the Sun and e is mostly rounding noise; its
  // part along the Sun is taken out twice, so that it is at least perpendicular to it (for
  // a sphere any perpendicular direction gives 1; without this an observer on the axis of an
  // annular eclipse saw the Sun shrunk at random, and no annulus).
  let ex = -observer[0];
  let ey = -observer[1];
  let ez = -observer[2];
  for (let pass = 0; pass < 2; pass++) {
    const along = ex * sunDir[0] + ey * sunDir[1] + ez * sunDir[2];
    ex -= along * sunDir[0];
    ey -= along * sunDir[1];
    ez -= along * sunDir[2];
  }
  const en = Math.hypot(ex, ey, ez);
  let stretch = 1;
  if (en > 0) {
    ex /= en * radii[0];
    ey /= en * radii[1];
    ez /= en * radii[2];
    const along = (ex * qx + ey * qy + ez * qz) / (qr * qr);
    stretch = Math.hypot(ex - along * qx, ey - along * qy, ez - along * qz) / qr;
  }
  return { a: a * stretch, b: Math.asin(1 / pr), d: separation };
}

/**
 * Fraction of the Sun's light seen past an ellipsoid with semi-axes `radii`, from `observer`
 * (relative to its centre, in the frame of its axes, any unit), the Sun in unit direction
 * `sunDir` with angular radius `a` (`ellipsoidOcculter`). An observer inside sees nothing.
 */
export function ellipsoidVisibleFraction(
  observer: Vec3,
  sunDir: Vec3,
  a: number,
  radii: Vec3,
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): number {
  const disks = ellipsoidOcculter(observer, sunDir, a, radii);
  return disks ? sunVisibleFraction(disks.a, disks.b, disks.d, ld) : 0;
}

/** Rings across the part of the Sun's disk that the air dims, in `sunPastAtmosphere`. */
export const AIR_RINGS = 32;

/** What reaches an observer of the Sun past a planet with an atmosphere. */
export interface SunPastAtmosphere {
  /** Fraction of the Sun's light seen past the planet (`sunVisibleFraction`). */
  visible: number;
  /**
   * Mean transmittance of the air over the part of the disk seen, per channel (R, G, B);
   * that of the lowest ray seen, at the limb, when none of it is.
   */
  transmittance: Vec3;
}

/**
 * The Sun seen past a planet with an atmosphere: a sphere of radius `R` (km) with the
 * spherically symmetric atmosphere `air`, from radius `r` (km, outside the planet), the
 * Sun's centre at angle `d` from the planet's centre, with angular radius `a`.
 *
 * Every ray at angle θ from the planet's centre meets the air alike (its cosine of zenith
 * angle at the observer is −cos θ), and the planet blocks it below θ = asin(R/r). So the disk
 * is cut into rings about the planet's centre: the light of a ring is a difference of
 * `sunVisibleFraction` at its two radii (exact, limb darkening included) and is dimmed by
 * the transmittance of the ring's middle ray (through the ozone too, once the air has its sky
 * table). A single ray to the Sun's centre would not do:
 * from orbit the disk spans many scale heights of the air, and the ray to the centre of a
 * Sun half set behind the limb crosses the whole atmosphere while the half above it is
 * clear. The rings run from the limb (or the disk's near edge) to the top of the air (or the
 * disk's far edge), evenly spaced in log(1 + Δh/H), Δh the height of a ray above that of the
 * lowest and H the smallest scale height: that resolves the steep rise of the transmittance
 * above the limb from any distance. (Heights h = r·sin θ − R grow through the observer's own
 * height at θ = 90° as 2r − R − r·sin θ.)
 */
export function sunPastAtmosphere(
  air: Atmosphere,
  r: number,
  R: number,
  a: number,
  d: number,
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): SunPastAtmosphere {
  const transmittance = (theta: number): Vec3 => {
    const mu = -Math.cos(theta);
    const tau = opticalDepthToSpace(air, r, mu, R, ozoneAirMass(air, r, mu, R));
    return [Math.exp(-tau[0]), Math.exp(-tau[1]), Math.exp(-tau[2])];
  };
  if (!(r > R) || !(a > 0)) return { visible: 0, transmittance: [0, 0, 0] };
  const b = Math.asin(R / r);
  const seen = (theta: number) => sunVisibleFraction(a, theta, d, ld);
  const visible = seen(b);
  const lo = Math.max(b, d - a);
  if (!(visible > 0)) return { visible: 0, transmittance: transmittance(lo) };
  const top = R + air.topKm;
  // Above the top of the air (seen from outside it) a ray is clear.
  const hi = Math.min(d + a, r > top ? Math.asin(top / r) : Math.PI);
  if (!(hi > lo)) return { visible, transmittance: [1, 1, 1] };

  const height = (theta: number) =>
    theta <= Math.PI / 2 ? r * Math.sin(theta) - R : 2 * r - R - r * Math.sin(theta);
  const angleAt = (h: number) =>
    h <= r - R
      ? Math.asin(Math.min((h + R) / r, 1))
      : Math.PI - Math.asin(Math.max(Math.min((2 * r - R - h) / r, 1), -1));
  const H = Math.min(air.rayleigh.scaleHeightKm, air.mie?.scaleHeightKm ?? Infinity);
  const h0 = height(lo);
  const sHi = Math.log1p((height(hi) - h0) / H);
  const angle = (s: number) => angleAt(h0 + H * Math.expm1(s));

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let inner = visible;
  for (let k = 0; k < AIR_RINGS; k++) {
    const outerTheta = k === AIR_RINGS - 1 ? hi : angle((sHi * (k + 1)) / AIR_RINGS);
    const outer = seen(outerTheta);
    const t = transmittance(angle((sHi * (k + 0.5)) / AIR_RINGS));
    const light = inner - outer;
    sumR += light * t[0];
    sumG += light * t[1];
    sumB += light * t[2];
    inner = outer;
  }
  // What lies beyond the last ring is above the air (or there is none of it).
  return {
    visible,
    transmittance: [(sumR + inner) / visible, (sumG + inner) / visible, (sumB + inner) / visible],
  };
}

const GAUSS = gaussLegendre(VISIBLE_FRACTION_NODES);
