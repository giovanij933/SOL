/**
 * Planetary ring optics: the plain-math twin of the ring shaders (`render/ringMaterial.ts`,
 * and the ring shadow in `render/bodyMaterial.ts`). The shaders mirror these functions line
 * for line; the tests pin down their limits and geometry.
 *
 * Geometry is exact: the rings are a flat annulus in the planet's equatorial plane (z = 0
 * of the body frame), and shadows are cast along the true Sun direction. Brightness is a
 * physically shaped model, not fitted photometry:
 *
 * - **Optical depth** τ from the texture's opacity α: τ = 0.32·(−ln(1−α))². The texture's
 *   opacity is artistic, not measured; this map reproduces typical published mean normal
 *   optical depths within a factor of two (C ring 0.11 vs ≈0.1, Cassini Division 0.20 vs
 *   ≈0.1, A ring 0.62 vs ≈0.5, B ring 2.0 vs ≈2–3).
 * - **Opacity** along a line of sight at |cos e| = μ: 1 − exp(−τ/μ), so the rings are
 *   translucent face-on and opaque near edge-on.
 * - **Scattering**: single scattering in a classical many-particle layer (Chandrasekhar
 *   1960): the lit face reflects, the unlit face glows by diffuse transmission (thin rings
 *   bright, the dense B ring dark). Particle phase function: mostly backscattering, with a
 *   forward-scattering dust part.
 */

import type { Vec3 } from '@/core/math/vec3';

/** τ = TAU_SCALE·(−ln(1 − α))², see above. */
export const TAU_SCALE = 0.32;
/** Opacity is clamped below 1 so that τ stays finite (≤ 15). */
export const ALPHA_MAX = 0.999;
/**
 * Single-scattering albedo from the texture colour (linear rgb, luminance L): the colour's
 * hue with its luminance compressed to √L × ALBEDO_SCALE, so the brightest B-ring texels
 * have ϖ ≈ 0.6 and the C ring's darker particles about a third of that, as observed.
 */
export const ALBEDO_SCALE = 1.15;
/** Rec. 709 luminance weights (linear sRGB). */
export const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];
/** Smallest |cos| used for the Sun or view direction, against division by zero. */
export const MU_MIN = 1e-4;

/** Particle albedo (rgb) from the strip's linear colour: rgb·ALBEDO_SCALE/√L. */
export function ringAlbedo(rgb: Vec3): Vec3 {
  const l = Math.max(LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2], 1e-6);
  const k = ALBEDO_SCALE / Math.sqrt(l);
  return [rgb[0] * k, rgb[1] * k, rgb[2] * k];
}

/** Normal optical depth from texture opacity. */
export function opticalDepth(alpha: number): number {
  const l = -Math.log(1 - Math.min(Math.max(alpha, 0), ALPHA_MAX));
  return TAU_SCALE * l * l;
}

/** Henyey–Greenstein phase function, mean 1 over the sphere; cosθ of the scattering angle. */
export function henyeyGreenstein(g: number, cosTheta: number): number {
  const d = 1 + g * g - 2 * g * cosTheta;
  return (1 - g * g) / (d * Math.sqrt(d));
}

/** Two-lobe ring-particle phase function: weight of the backscattering lobe, and both g. */
export const PHASE_BACK_WEIGHT = 0.85;
export const PHASE_BACK_G = -0.5;
export const PHASE_FORWARD_G = 0.7;

/**
 * Ring-particle phase function at phase angle α (between the directions to the Sun and to
 * the viewer, seen from the ring): 85 % strongly backscattering (g = −0.5), 15 % forward
 * scattering dust (g = 0.7).
 */
export function ringPhase(cosPhase: number): number {
  const cosTheta = -cosPhase; // scattering angle θ = π − α
  return (
    PHASE_BACK_WEIGHT * henyeyGreenstein(PHASE_BACK_G, cosTheta) +
    (1 - PHASE_BACK_WEIGHT) * henyeyGreenstein(PHASE_FORWARD_G, cosTheta)
  );
}

/**
 * Lit face (Sun and viewer on the same side): single-scattering reflection geometry,
 * μ₀/(μ₀ + μ)·(1 − e^{−τ(1/μ₀ + 1/μ)}). Multiply by ϖ·P/4 for I/F.
 */
export function reflectedFactor(tau: number, mu0: number, mu: number): number {
  const m0 = Math.max(mu0, MU_MIN);
  const m = Math.max(mu, MU_MIN);
  return (m0 / (m0 + m)) * (1 - Math.exp(-tau * (1 / m0 + 1 / m)));
}

/**
 * Unlit face (Sun and viewer on opposite sides): diffuse transmission,
 * μ₀·(e^{−τ/μ₀} − e^{−τ/μ})/(μ₀ − μ), whose limit at μ = μ₀ is (τ/μ₀)·e^{−τ/μ₀}.
 * Multiply by ϖ·P/4 for I/F.
 */
export function transmittedFactor(tau: number, mu0: number, mu: number): number {
  const m0 = Math.max(mu0, MU_MIN);
  const m = Math.max(mu, MU_MIN);
  const dm = m0 - m;
  if (Math.abs(dm) > 1e-3) return (m0 * (Math.exp(-tau / m0) - Math.exp(-tau / m))) / dm;
  return (tau / m0) * Math.exp(-tau / m0);
}

/** Opacity along a line of sight with |cos e| = μ. */
export function viewOpacity(tau: number, mu: number): number {
  return 1 - Math.exp(-tau / Math.max(mu, MU_MIN));
}

/**
 * I/F of a ring point, before shadows (multiply by the planet-shadow factor).
 *
 * @param sunDir unit vector to the Sun, body frame (z = ring-plane normal)
 * @param viewDir unit vector from the camera to the point, body frame
 * @param cameraZ camera height above the ring plane (sign gives the side)
 */
export function ringIoverF(
  alpha: number,
  albedo: number,
  sunDir: Vec3,
  viewDir: Vec3,
  cameraZ: number,
): number {
  const tau = opticalDepth(alpha);
  const mu0 = Math.abs(sunDir[2]);
  const mu = Math.abs(viewDir[2]);
  const lit = sunDir[2] * cameraZ > 0;
  const cosPhase = -(sunDir[0] * viewDir[0] + sunDir[1] * viewDir[1] + sunDir[2] * viewDir[2]);
  const geom = lit ? reflectedFactor(tau, mu0, mu) : transmittedFactor(tau, mu0, mu);
  return albedo * ringPhase(cosPhase) * 0.25 * geom;
}

/**
 * Fraction of the Sun's disk seen from `p` past an ellipsoid centred at the origin
 * (semi-axes `radii`, body frame): 0 in the umbra, 1 in full sunlight, a smooth step across
 * the penumbra (width from the Sun's angular radius at the distance of closest approach).
 */
export function ellipsoidShadow(
  p: Vec3,
  sunDir: Vec3,
  radii: Vec3,
  sunAngularRadius: number,
): number {
  // Unit-sphere space: the ray p + t·sunDir becomes P + t·S (t in km).
  const P = [p[0] / radii[0], p[1] / radii[1], p[2] / radii[2]];
  const S = [sunDir[0] / radii[0], sunDir[1] / radii[1], sunDir[2] / radii[2]];
  const a = S[0]! * S[0]! + S[1]! * S[1]! + S[2]! * S[2]!;
  const b = P[0]! * S[0]! + P[1]! * S[1]! + P[2]! * S[2]!;
  const c = P[0]! * P[0]! + P[1]! * P[1]! + P[2]! * P[2]!;
  const tClosest = -b / a;
  if (tClosest <= 0) return 1; // the planet is on the far side from the Sun
  const dMin = Math.sqrt(Math.max(c - (b * b) / a, 0));
  const w = Math.max((sunAngularRadius * tClosest) / radii[0], 1e-9);
  return smoothstep(1 - w, 1 + w, dMin);
}

/**
 * Transmittance of sunlight reaching `p` (body frame) through the ring plane: 1 if the ray
 * towards the Sun misses the annulus [inner, outer], else e^{−τ/μ₀}.
 *
 * @param alphaAt texture opacity at u ∈ [0, 1] across the annulus
 */
export function ringShadowTransmittance(
  p: Vec3,
  sunDir: Vec3,
  inner: number,
  outer: number,
  alphaAt: (u: number) => number,
): number {
  const sz = sunDir[2];
  if (Math.abs(sz) < MU_MIN) return 1;
  const t = -p[2] / sz;
  if (t <= 0) return 1;
  const r = Math.hypot(p[0] + t * sunDir[0], p[1] + t * sunDir[1]);
  if (r < inner || r > outer) return 1;
  const tau = opticalDepth(alphaAt((r - inner) / (outer - inner)));
  return Math.exp(-tau / Math.abs(sz));
}

/** Shortest distance from `p` to the annulus inner ≤ ρ ≤ outer in the plane z = 0. */
export function distanceToAnnulus(p: Vec3, inner: number, outer: number): number {
  const rho = Math.hypot(p[0], p[1]);
  const z = Math.abs(p[2]);
  if (rho < inner) return Math.hypot(inner - rho, z);
  if (rho > outer) return Math.hypot(rho - outer, z);
  return z;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}
