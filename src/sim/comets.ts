/**
 * Comets' heads and tails (pure): where a comet's light is and how much of it, from its
 * heliocentric state and its total-magnitude law m = M1 + 5 log Δ + K1 log r (ADR-0013).
 *
 * The light comes as packets: a position (heliocentric, ICRF km), a flux (the illuminance a
 * packet gives at 1 au, relative to the Sun's at 1 au) and a size (km), drawn as Gaussian
 * blobs (render/splats.ts). Three parts.
 *
 * - **Head.** The magnitude law gives the head's light, H(r) = M1 + K1 log r at Δ = 1 au.
 *   A coma's column density falls as 1/ρ, so its light within ρ grows as ρ, out to a radius
 *   R_c. Five Gaussians whose widths step by 3 and whose fluxes are proportional to their
 *   widths follow that profile. R_c grows with the head's light (`headRadiusKm`).
 * - **Dust tail.** The model of Finson and Probstein (1968), with ejection speeds for the
 *   blobs' sizes. Grains leave the nucleus with its velocity and move under the Sun's
 *   gravity, weakened by radiation pressure to μ(1 − β). β is about 0.57/(ρ s) for grains of
 *   density ρ (g/cm³) and radius s (µm). Each packet is dust released at one time with one β,
 *   moved on its own two-body orbit. Release times sit on a fixed grid of dates, so a packet
 *   keeps its identity while time runs and the tail evolves instead of flickering.
 * - **Ion tail.** Straight along the solar wind as the comet meets it: the radial wind at
 *   400 km/s less the comet's velocity, which bends the tail a few degrees away from the
 *   anti-solar direction, against the comet's motion. Its light fades along it
 *   exponentially.
 *
 * Brightness, the assumptions (ADR-0013 justifies each):
 * - the head's light is dust's, so the dust's cross-section in the head is the head's light
 *   times r²;
 * - dust is made at a steady rate for the head's current light, and stays in the head for
 *   `headResidenceS`. So the rate is the head's cross-section over that time, and the head
 *   in the model holds the head's light;
 * - grain sizes follow dN/ds ∝ s^−3.5, so the cross-section per interval of ln β grows as
 *   β^0.5;
 * - grains reflect sunlight with no phase dependence, as the magnitude law assumes;
 * - the ion tail carries a fixed share of the head's light.
 * The geometry is physics; the brightness is an estimate tied to the measured magnitude law.
 */

import { AU_KM, GM_SUN, SEC_PER_DAY, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { propagateUniversal } from '@/ephemeris/kepler/universal';
import type { State6 } from '@/ephemeris/types';

/** The model's parameters (ADR-0013). */
export const COMET_MODEL = {
  /** The oldest dust drawn (days). */
  maxAgeDays: 150,
  /** Dust packets are released this often (days), on dates that are multiples of it. */
  stepDays: 2.5,
  /** β of the largest and the smallest grains drawn (radii 0.3 mm to 0.6 µm at 1 g/cm³). */
  betaRange: [0.002, 0.9] as const,
  /** Packets per release, log-spaced in β. */
  betaCount: 24,
  /** dN/ds ∝ s^−q. */
  sizeIndex: 3.5,
  /** Ejection speed of β = 1 grains at 1 au (km/s); ∝ √β and r^−½. */
  ejectionKmS: 0.6,
  /** Head radius for a head of magnitude 5 at Δ = 1 au (km); ∝ the square root of its light. */
  headRadiusKm: 1e5,
  headRadiusRangeKm: [2e4, 3e6] as const,
  /** Solar wind speed (km/s). */
  solarWindKmS: 400,
  /** E-folding length of the ion tail's light (km). */
  ionScaleKm: 2e7,
  /** Its length, in e-foldings. */
  ionLengthScales: 4,
  /** Its packets. */
  ionCount: 96,
  /** Its half-width, as a share of the distance from the nucleus (about 2.3°). */
  ionOpening: 0.04,
  /**
   * Its light, as a share of the head's. CO⁺ emits in the blue, where luminance is low: to
   * the eye a great comet's dust tail outshines its ion tail, which photographs show blue.
   */
  ionShare: 0.1,
  /** Heads fainter than this at Δ = 1 au get no tails: theirs would be far below the sky's. */
  faintestTailMag: 13,
} as const;

/** A comet's magnitude law: m = M1 + 5 log₁₀ Δ + K1 log₁₀ r (Δ, r in au). */
export interface CometMagnitude {
  readonly M1: number;
  readonly K1: number;
}

/** The head's magnitude at Δ = 1 au, `rKm` from the Sun. */
export function headMagnitude(mag: CometMagnitude, rKm: number): number {
  return mag.M1 + mag.K1 * Math.log10(rKm / AU_KM);
}

/** Illuminance at 1 au from a source of magnitude `m`, relative to the Sun's at 1 au. */
export function fluxOfMagnitude(m: number): number {
  return Math.pow(10, -0.4 * (m - SUN_APPARENT_MAG_V));
}

/**
 * The head's radius (km) for a head of magnitude `H` at Δ = 1 au. A 1/ρ coma's edge, where
 * it meets a fixed threshold of surface brightness, lies at a radius proportional to the
 * square root of its light.
 */
export function headRadiusKm(H: number): number {
  const [lo, hi] = COMET_MODEL.headRadiusRangeKm;
  const r = COMET_MODEL.headRadiusKm * Math.pow(10, -0.2 * (H - 5));
  return Math.min(Math.max(r, lo), hi);
}

/**
 * The head's radius (km) `rKm` from the Sun if the comet is active, bright enough to have
 * tails (`faintestTailMag`); else null. A fainter head is the fitted law's faint residual.
 */
export function activeHeadKm(mag: CometMagnitude, rKm: number): number | null {
  const H = headMagnitude(mag, rKm);
  return H <= COMET_MODEL.faintestTailMag ? headRadiusKm(H) : null;
}

/** The β of each packet of a release, log-spaced, and the share of the dust each carries. */
export interface BetaGrid {
  readonly beta: Float64Array;
  readonly weight: Float64Array;
}

export function betaGrid(): BetaGrid {
  const n = COMET_MODEL.betaCount;
  const [b0, b1] = COMET_MODEL.betaRange;
  const beta = new Float64Array(n);
  const weight = new Float64Array(n);
  let sum = 0;
  for (let j = 0; j < n; j++) {
    beta[j] = b0 * Math.pow(b1 / b0, j / (n - 1));
    // Cross-section per ln β ∝ β^(q − 3); the grid is uniform in ln β.
    weight[j] = Math.pow(beta[j]!, COMET_MODEL.sizeIndex - 3);
    sum += weight[j]!;
  }
  for (let j = 0; j < n; j++) weight[j]! /= sum;
  return { beta, weight };
}

/** Ejection speed (km/s) of grains of `beta` released `rKm` from the Sun. */
export function ejectionSpeed(beta: number, rKm: number): number {
  return COMET_MODEL.ejectionKmS * Math.sqrt(beta / (rKm / AU_KM));
}

/**
 * Time (s) grains of `beta` take to leave a head of radius `headKm`, `rKm` from the Sun:
 * moving out at their ejection speed v and pushed by radiation pressure βg,
 * v·t + βg·t²/2 = R_c.
 */
export function escapeTime(beta: number, rKm: number, headKm: number): number {
  const v = ejectionSpeed(beta, rKm);
  const a = (beta * GM_SUN) / (rKm * rKm);
  return (Math.sqrt(v * v + 2 * a * headKm) - v) / a;
}

/**
 * How long the dust stays in the head (s), averaged over the grid's grains by their share
 * of the cross-section, at most the oldest dust's age.
 */
export function headResidenceS(grid: BetaGrid, rKm: number, headKm: number): number {
  const cap = COMET_MODEL.maxAgeDays * SEC_PER_DAY;
  let t = 0;
  for (let j = 0; j < grid.beta.length; j++) {
    t += grid.weight[j]! * Math.min(escapeTime(grid.beta[j]!, rKm, headKm), cap);
  }
  return t;
}

/** Light packets: SoA, heliocentric positions relative to the nucleus. */
export interface Packets {
  /** Number of packets written. */
  count: number;
  /** Position relative to the nucleus, ICRF km (3 per packet). */
  readonly offset: Float64Array;
  /** Illuminance at 1 au from the packet, relative to the Sun's at 1 au. */
  readonly flux: Float64Array;
  /** Gaussian width (km). */
  readonly sigma: Float64Array;
}

export function newPackets(capacity: number): Packets {
  return {
    count: 0,
    offset: new Float64Array(3 * capacity),
    flux: new Float64Array(capacity),
    sigma: new Float64Array(capacity),
  };
}

function push(p: Packets, x: number, y: number, z: number, flux: number, sigma: number): void {
  const k = p.count++;
  p.offset[3 * k] = x;
  p.offset[3 * k + 1] = y;
  p.offset[3 * k + 2] = z;
  p.flux[k] = flux;
  p.sigma[k] = sigma;
}

/** The coma's Gaussians: width = R_c·COMA_WIDTHS[k], flux ∝ width. */
export const COMA_WIDTHS = [0.5, 0.5 / 3, 0.5 / 9, 0.5 / 27, 0.5 / 81] as const;

/** Packets per comet, at most. */
export const COMA_PACKETS = COMA_WIDTHS.length;
export const DUST_PACKETS =
  Math.ceil(COMET_MODEL.maxAgeDays / COMET_MODEL.stepDays + 1) * COMET_MODEL.betaCount;
export const ION_PACKETS = COMET_MODEL.ionCount;

/**
 * The head: a 1/ρ coma of radius `headKm` carrying `flux` in all, as Gaussians centred on the
 * nucleus whose fluxes are proportional to their widths (each step of 3 in radius adds light
 * in proportion to the radius, as a 1/ρ profile's does).
 */
export function comaPackets(flux: number, headKm: number, out: Packets): void {
  let sum = 0;
  for (const w of COMA_WIDTHS) sum += w;
  for (const w of COMA_WIDTHS) push(out, 0, 0, 0, (flux * w) / sum, headKm * w);
}

/** What the dust tail needs to know about the comet now. */
export interface CometNow {
  /** Heliocentric state (ICRF km, km/s). */
  readonly helio: State6;
  /** TT, days since J2000 (the release grid's clock; float64 days are good to 10 µs). */
  readonly tDays: number;
  readonly magnitude: CometMagnitude;
}

/** Fade in [0, 1]: 0 below `a`, 1 above `b`, smooth between. */
function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

const scratchRelease = new Float64Array(6);
const scratchPacket = new Float64Array(6);

/**
 * The dust tail now: one packet per release date and β, positioned by two-body motion
 * under μ(1 − β) since its release from the comet's state then (found by moving the
 * comet's two-body orbit back). Writes into `out` after what is there.
 *
 * A packet's flux: the dust made over one release step, at the rate the head's light then
 * calls for, its share for its β, lit at its current distance from the Sun. It fades in as it
 * leaves the head (whose light the coma carries) and out at the oldest ages, so packets
 * neither pop in at the nucleus nor vanish at the tail's end as the grid moves on. Its width
 * is the spread its ejection speed gives it since release, and at least the spacing of its
 * neighbours on the grid, so the tail reads as a continuous sheet.
 */
export function dustPackets(c: CometNow, grid: BetaGrid, out: Packets): void {
  const { maxAgeDays, stepDays } = COMET_MODEL;
  const nb = grid.beta.length;
  const first = out.count;
  const [x0, y0, z0] = [c.helio[0]!, c.helio[1]!, c.helio[2]!];
  // Release dates: multiples of the step, newest first.
  const newest = Math.floor(c.tDays / stepDays) * stepDays;
  const releases = Math.floor(maxAgeDays / stepDays) + 1;
  const ages: number[] = [];
  for (let k = 0; k < releases; k++) {
    const ageDays = c.tDays - (newest - k * stepDays);
    if (ageDays > maxAgeDays) break;
    ages.push(ageDays);
    const ageS = ageDays * SEC_PER_DAY;
    propagateUniversal(c.helio, -ageS, GM_SUN, scratchRelease);
    const rRel = Math.hypot(scratchRelease[0]!, scratchRelease[1]!, scratchRelease[2]!);
    const H = headMagnitude(c.magnitude, rRel);
    const headKm = headRadiusKm(H);
    const rate = (fluxOfMagnitude(H) * rRel * rRel) / headResidenceS(grid, rRel, headKm);
    const made = rate * stepDays * SEC_PER_DAY;
    const ageFade = 1 - smoothstep(0.75 * maxAgeDays, maxAgeDays, ageDays);
    for (let j = 0; j < nb; j++) {
      const beta = grid.beta[j]!;
      propagateUniversal(scratchRelease, ageS, GM_SUN * (1 - beta), scratchPacket);
      const px = scratchPacket[0]!;
      const py = scratchPacket[1]!;
      const pz = scratchPacket[2]!;
      const dx = px - x0;
      const dy = py - y0;
      const dz = pz - z0;
      const fromHead = Math.hypot(dx, dy, dz) / headKm;
      const r2 = px * px + py * py + pz * pz;
      const flux = ((made * grid.weight[j]!) / r2) * ageFade * smoothstep(0.5, 1.5, fromHead);
      push(out, dx, dy, dz, flux, ejectionSpeed(beta, rRel) * ageS);
    }
  }
  // Widths: at least the distance to the next packet along either grid direction.
  const n = ages.length;
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < nb; j++) {
      const i = first + k * nb + j;
      let gap = 0;
      if (k + 1 < n) gap = Math.max(gap, distance(out.offset, i, i + nb));
      else if (k > 0) gap = Math.max(gap, distance(out.offset, i, i - nb));
      if (j + 1 < nb) gap = Math.max(gap, distance(out.offset, i, i + 1));
      else if (j > 0) gap = Math.max(gap, distance(out.offset, i, i - 1));
      out.sigma[i] = Math.max(out.sigma[i]!, 0.6 * gap);
    }
  }
}

function distance(o: Float64Array, a: number, b: number): number {
  return Math.hypot(
    o[3 * a]! - o[3 * b]!,
    o[3 * a + 1]! - o[3 * b + 1]!,
    o[3 * a + 2]! - o[3 * b + 2]!,
  );
}

/**
 * The ion tail's direction (unit vector): along the solar wind as the comet meets it, the
 * radial wind less the comet's velocity.
 */
export function ionTailDirection(helio: State6): [number, number, number] {
  const r = Math.hypot(helio[0]!, helio[1]!, helio[2]!);
  const w = COMET_MODEL.solarWindKmS / r;
  const ux = helio[0]! * w - helio[3]!;
  const uy = helio[1]! * w - helio[4]!;
  const uz = helio[2]! * w - helio[5]!;
  const u = Math.hypot(ux, uy, uz);
  return [ux / u, uy / u, uz / u];
}

/**
 * The ion tail: packets along its direction from the head's edge to `ionLengthScales`
 * e-folding lengths, the light per unit length falling as exp(−s/ℓ), `flux` in all. Spaced
 * closer near the head, where the tail is narrow; widths grow with distance from the
 * nucleus and cover the spacing.
 */
export function ionPackets(helio: State6, flux: number, headKm: number, out: Packets): void {
  const { ionScaleKm: l, ionLengthScales, ionCount: n, ionOpening } = COMET_MODEL;
  const [ux, uy, uz] = ionTailDirection(helio);
  const sEnd = ionLengthScales * l;
  // s_i = headKm + (sEnd − headKm)·(i/n)²: spacing grows with s.
  const at = (i: number) => headKm + (sEnd - headKm) * (i / n) ** 2;
  // Light on [s_a, s_b] of exp(−s/ℓ)/ℓ, normalised over [headKm, sEnd].
  const total = Math.exp(-headKm / l) - Math.exp(-sEnd / l);
  for (let i = 0; i < n; i++) {
    const sa = at(i);
    const sb = at(i + 1);
    const s = 0.5 * (sa + sb);
    const share = (Math.exp(-sa / l) - Math.exp(-sb / l)) / total;
    const sigma = Math.max(ionOpening * s, 0.7 * (sb - sa), 0.3 * headKm);
    push(out, ux * s, uy * s, uz * s, flux * share, sigma);
  }
}

/** The whole comet's light now: coma, then dust, then ions; `out` is reset first. */
export function cometPackets(
  c: CometNow,
  grid: BetaGrid,
  out: { coma: Packets; dust: Packets; ion: Packets },
): void {
  out.coma.count = 0;
  out.dust.count = 0;
  out.ion.count = 0;
  const r = Math.hypot(c.helio[0]!, c.helio[1]!, c.helio[2]!);
  const H = headMagnitude(c.magnitude, r);
  const headKm = headRadiusKm(H);
  const head = fluxOfMagnitude(H);
  comaPackets(head, headKm, out.coma);
  if (H > COMET_MODEL.faintestTailMag) return;
  dustPackets(c, grid, out.dust);
  ionPackets(c.helio, head * COMET_MODEL.ionShare, headKm, out.ion);
}
