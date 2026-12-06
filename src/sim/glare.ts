/**
 * The Sun's glare (ADR-0010): the light a camera's optics scatter around an overexposed
 * source, added about the Sun's disk in the output pass, after metering (render/glare.ts).
 * Pure logic; display values and CSS pixels, so it looks alike on every screen.
 *
 * Strength x: the Sun's light at the frame's exposure in units of the reference star's
 * sprite (a magnitude-3.5 star at the dark-sky exposure, sim/exposure.ts), times the
 * fraction of its disk in view and the transmittance of the air in the way. A point that
 * bright would need a sprite x times the reference's. The night style grows a sprite's
 * radius up to POINT_STYLE.maxRadiusPx; the glare starts where it stops, so a Sun seen from
 * far away swells continuously from a star into a glare.
 *
 * Energy: Q = Q₀·((x/x_on)^γ − 1), compressed like the stars' night style: the Sun from
 * 1 au at the dark-sky exposure is 10⁸ times past the onset, and a linear glare would fill
 * the screen. Q₀ is chosen by eye: with the exposure set for a sunlit planet at 1 au
 * (x ≈ 10⁶) the glow reaches about 100 px.
 *
 * Profile: (1 + (ρ/ρc)²)^(−3/2) of the distance ρ from the disk's edge, a Moffat function
 * (the wings of a lens's point-spread function fall about as ρ⁻³), normalised so that its
 * integral over the plane is Q.
 */

import { POINT_REFERENCE_MAG, POINT_STYLE } from './exposure';

export const GLARE = {
  /** Strength at which the glare starts: where the night style's sprite stops growing. */
  onset: (POINT_STYLE.maxRadiusPx / POINT_STYLE.coreRadiusPx) ** (1 / POINT_STYLE.radiusExponent),
  /** The energy grows as this power of the strength. */
  exponent: 0.3,
  /** Energy per unit of (x/x_on)^γ − 1: display value × CSS px². */
  energyPx2: 1274,
  /** Core radius of the profile (CSS px). */
  coreRadiusPx: 1.5,
  /** The glare is drawn out to where it falls below this display value. */
  cutoff: 1 / 1024,
} as const;

/**
 * Strength of the glare for a Sun of apparent magnitude `sunMag`, with the frame's point
 * shift `shift` (sim/exposure.ts) and the fraction `through` of its light that reaches the
 * camera (visible fraction × transmittance).
 */
export function glareStrength(sunMag: number, shift: number, through: number): number {
  if (!(through > 0)) return 0;
  return Math.pow(10, -0.4 * (sunMag + shift - POINT_REFERENCE_MAG)) * through;
}

/** Energy of the glare (display value × CSS px²) at strength `x`: 0 up to the onset. */
export function glareEnergy(x: number): number {
  if (!(x > GLARE.onset)) return 0;
  return GLARE.energyPx2 * (Math.pow(x / GLARE.onset, GLARE.exponent) - 1);
}

/** Display value of a glare of energy `q`, `rhoPx` CSS px outside the Sun's disk. */
export function glareProfile(rhoPx: number, q: number): number {
  const rc = GLARE.coreRadiusPx;
  const u = Math.max(rhoPx, 0) / rc;
  return (q / (2 * Math.PI * rc * rc)) * Math.pow(1 + u * u, -1.5);
}

/** How far outside the disk a glare of energy `q` reaches (CSS px): to the cutoff. */
export function glareExtentPx(q: number): number {
  const rc = GLARE.coreRadiusPx;
  const peak = q / (2 * Math.PI * rc * rc);
  if (!(peak > GLARE.cutoff)) return 0;
  return rc * Math.sqrt(Math.pow(peak / GLARE.cutoff, 2 / 3) - 1);
}
