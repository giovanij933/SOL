/**
 * Exposure: how the frame's physical light becomes display values, as a camera with automatic
 * exposure (or an adapting eye) would show it. Pure functions; the GPU side is
 * render/postprocess.ts.
 *
 * Units. Every physical shader writes luminance relative to a white Lambertian surface lit
 * face-on by the Sun at 1 au (E☉/π ≈ 40 700 cd/m²), multiplied by the exposure E: display
 * value = E · L, before tone mapping. A sunlit surface at distance r from the Sun has
 * L = I/F · (1 au / r)² (`sunlightAt`).
 *
 * Metering (`meter`). The frame is averaged into blocks on the GPU and read back, with the
 * Sun's disk and everything non-physical (orbit lines, markers) left out. The exposure keys
 * on the largest object in view (a connected patch of lit blocks: a planet with its night
 * side and rings), on its bright part: the blocks within 6 stops of its brightest. It does
 * so fully once the object covers a disk some 40 px across, not at all below about 20 px:
 * a scatter of small disks (planets drawn magnified in the readable scale) leaves it at the
 * dark-sky value E_dark (`darkExposure`), the stars showing. The Sun counts on its own:
 * ignored while small (a photographer exposes for the scene and lets it burn out), the
 * subject once it fills a good part of the frame. From the ground so do the other bodies'
 * disks (`DiskBlocks`): the sky joins everything in view into one object, whose bright
 * part a small Moon would be, and the night would be exposed for the Moon's few pixels,
 * hiding the stars. Metered apart, a disk counts as an object in space does: not at all
 * below some 20 px across, fully from 40 px (a telescope's view of the Moon).
 *
 * Point sources (stars, distant bodies) are drawn by `pointStyle`, a display mapping tuned
 * for a dark sky as the eye sees it: brightness compressed (gain ∝ flux^0.55, capped) and the
 * halo widening with flux. E_dark is the exposure at which that mapping is physical: a
 * magnitude-3.5 star's sprite then carries the star's flux. At a lower exposure E a sprite
 * dims in proportion, as on a camera's sensor: by 2.5·log₁₀(E_dark/E) magnitudes
 * (`pointMagnitudeShift`), its halo shrinking with it. A sunlit planet or a daylight sky in
 * view leaves no star visible, as in a photograph; twilight leaves the brightest.
 */

import { AU_KM, SUN_APPARENT_MAG_V, SUN_RADIUS_KM } from '@/core/units/constants';
import { SUN_LIMB_DARKENING } from '@/core/optics/eclipse';

/** Sunlight at `distanceKm` from the Sun, relative to 1 au. */
export function sunlightAt(distanceKm: number): number {
  const k = AU_KM / distanceKm;
  return k * k;
}

/**
 * Mean luminance of the Sun's disk in the same unit: E☉ = L☉·Ω☉ with Ω☉ = π(R☉/1 au)², so
 * L☉ / (E☉/π) = (1 au / R☉)². (The disk's centre is brighter by the limb darkening.)
 */
export const SUN_DISK_LUMINANCE = (AU_KM / SUN_RADIUS_KM) ** 2;

/**
 * The Sun's limb darkening, I(μ)/I(1) = 1 − a(1 − μ) − b(1 − μ)², μ the cosine of the angle
 * from disk centre: core/optics/eclipse.ts's coefficients, which eclipses and the glare's
 * visible fraction share.
 */
export const LIMB_DARKENING = SUN_LIMB_DARKENING;
/** Its mean over the disk, ∫ I(μ) 2μ dμ: the disk's mean luminance over its centre's. */
export const LIMB_DARKENING_MEAN = 1 - LIMB_DARKENING[0] / 3 - LIMB_DARKENING[1] / 6;
/** Luminance at the centre of the Sun's disk, in the same unit. */
export const SUN_CENTRE_LUMINANCE = SUN_DISK_LUMINANCE / LIMB_DARKENING_MEAN;

/** Point-source display mapping: flux relative to a star of this magnitude sets the look. */
export const POINT_REFERENCE_MAG = 3.5;
/** Sprite profile exp(−½·k·r²), r in core radii (render/sprites.ts). */
export const PSF_SHARPNESS = 2.2;

/** The point-source mapping's parameters (also used by the star shader, render/sprites.ts). */
export const POINT_STYLE = {
  gainExponent: 0.55,
  maxGain: 1.6,
  radiusExponent: 0.18,
  /** Core radius of a magnitude-3.5 source (CSS px). */
  coreRadiusPx: 1.05,
  minRadiusPx: 0.75,
  maxRadiusPx: 5,
} as const;

/**
 * Display mapping for point sources: brightness (gain, a multiplier on the colour) and PSF
 * size (core radius, CSS px) of a source of magnitude `vmag`, drawn `shift` magnitudes
 * fainter than at the dark-sky exposure (`pointMagnitudeShift`). Flux relative to a
 * magnitude-3.5 star sets both, compressed for the eye; the shift then scales the gain
 * linearly, as a shorter exposure does (the cap applies after it, so the brightest stars
 * outlast the rest into twilight), and the halo shrinks with the drawn flux. Shared by
 * stars and body points so the two always agree; the star shader mirrors it
 * (render/sprites.ts).
 */
export function pointStyle(vmag: number, shift = 0): { gain: number; radiusPx: number } {
  const p = POINT_STYLE;
  const f = Math.pow(10, -0.4 * (vmag - POINT_REFERENCE_MAG));
  const dim = Math.pow(10, -0.4 * shift);
  return {
    gain: Math.min(Math.pow(f, p.gainExponent) * dim, p.maxGain),
    radiusPx: Math.min(
      Math.max(p.coreRadiusPx * Math.pow(f * dim, p.radiusExponent), p.minRadiusPx),
      p.maxRadiusPx,
    ),
  };
}

/**
 * The exposure at which `pointStyle` is physical: a magnitude-3.5 star's sprite (gain 1,
 * core radius 1.05 px, integral 2π/k · 1.05² display·px²) carries the star's flux. With
 * pixels of solid angle (fovY/H)², a source of illuminance e (relative to E☉) adds up to
 * π·e/Ω_px in luminance over the pixels it covers.
 */
export function darkExposure(fovY: number, heightCssPx: number): number {
  const psfIntegral = ((2 * Math.PI) / PSF_SHARPNESS) * POINT_STYLE.coreRadiusPx ** 2;
  const pixel = fovY / heightCssPx;
  const e = Math.pow(10, -0.4 * (POINT_REFERENCE_MAG - SUN_APPARENT_MAG_V));
  return (psfIntegral * pixel * pixel) / (Math.PI * e);
}

/** How much fainter point sources are drawn at exposure `e` (magnitudes, ≥ 0). */
export function pointMagnitudeShift(e: number, eDark: number): number {
  return Math.max(0, 2.5 * Math.log10(eDark / e));
}

/** Display value the metered region is brought to (before tone mapping). */
export const KEY_VALUE = 0.15;
/**
 * Display value of the Sun's disk (its mean) when it is the subject: bright, as a photograph
 * exposed for the photosphere shows it, the centre near white and the limb darker.
 */
export const SUN_KEY_VALUE = 1;
/** Lowest exposure: the Sun's surface filling the view. */
export const MIN_EXPOSURE = 1e-6;
/** Objects covering less of the frame than this (four blocks of 128 × 64) are ignored… */
export const COVERAGE_MIN = 4.5e-4;
/** …and from this much on the largest sets the exposure fully (a disk ~40 px across in 900). */
export const COVERAGE_FULL = 2e-3;
/** The Sun's disk does not move the exposure below this coverage of the frame… */
export const SUN_COVERAGE_MIN = 3e-3;
/** …and sets it, for its surface, from this much on (a disk a quarter of the view high). */
export const SUN_COVERAGE_FULL = 3e-2;
/** The region keyed on: within this factor (6 stops) of the brightest block. */
const REGION_RANGE = 64;
/** Below this luminance nothing counts as bright (a fully dark frame). */
const DARK_FLOOR = 1e-12;

export interface Metering {
  /** Log-mean luminance of the region keyed on (0 if none). */
  readonly key: number;
  /** Share of the frame covered by the object keyed on (0 if none). */
  readonly coverage: number;
  /** The same for the disks metered apart (0 if none). */
  readonly diskKey: number;
  readonly diskCoverage: number;
  /** The exposure the frame calls for. */
  readonly target: number;
}

/**
 * Bodies' disks metered apart, block by block like the frame: the mean luminance of each
 * block's taps on a disk (relative units), and their share of the block (0 where none).
 */
export interface DiskBlocks {
  readonly luminance: ArrayLike<number>;
  readonly share: ArrayLike<number>;
}

/**
 * Meter a frame. `blocks` are block-average luminances of everything but the Sun's disk
 * and the disks metered apart (relative units, exposure divided out), row by row, `width`
 * blocks to a row; `sunCoverage` is the share of the frame on the Sun's disk; `eDark` is the
 * resting exposure for a dark frame (`darkExposure`); `disks` are the disks metered apart.
 */
export function meter(
  blocks: ArrayLike<number>,
  width: number,
  sunCoverage: number,
  eDark: number,
  disks?: DiskBlocks,
): Metering {
  const n = blocks.length;
  const object = largestObject(blocks, width);
  let key = 0;
  let coverage = 0;
  let lnTarget = Math.log(eDark);
  if (object.length > 0 && object.length >= COVERAGE_MIN * n) {
    let hi = 0;
    for (const i of object) hi = Math.max(hi, blocks[i]!);
    const lo = hi / REGION_RANGE;
    let sum = 0;
    let count = 0;
    for (const i of object) {
      const v = blocks[i]!;
      if (v >= lo) {
        sum += Math.log(v);
        count++;
      }
    }
    key = Math.exp(sum / count);
    coverage = object.length / n;
    const w = smoothstep(COVERAGE_MIN, COVERAGE_FULL, coverage);
    lnTarget = (1 - w) * lnTarget + w * Math.log(KEY_VALUE / key);
  }
  const d = disks ? diskKey(disks) : { key: 0, coverage: 0 };
  if (d.key > 0) {
    const wd = smoothstep(COVERAGE_MIN, COVERAGE_FULL, d.coverage);
    lnTarget = (1 - wd) * lnTarget + wd * Math.log(KEY_VALUE / d.key);
  }
  const ws = smoothstep(SUN_COVERAGE_MIN, SUN_COVERAGE_FULL, sunCoverage);
  lnTarget = (1 - ws) * lnTarget + ws * Math.log(SUN_KEY_VALUE / SUN_DISK_LUMINANCE);
  const target = Math.min(Math.max(Math.exp(lnTarget), MIN_EXPOSURE), eDark);
  return { key, coverage, diskKey: d.key, diskCoverage: d.coverage, target };
}

/**
 * The disks' key and coverage: as an object's, the log-mean over their bright part (the
 * blocks within 6 stops of the brightest: a crescent, not its night side), each block
 * weighed by its taps on a disk. Key 0 if none is lit.
 */
function diskKey(disks: DiskBlocks): { key: number; coverage: number } {
  const { luminance, share } = disks;
  const n = share.length;
  let hi = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const c = share[i]!;
    if (!(c > 0)) continue;
    total += c;
    hi = Math.max(hi, luminance[i]!);
  }
  const coverage = n > 0 ? total / n : 0;
  if (!(hi > DARK_FLOOR)) return { key: 0, coverage };
  const lo = Math.max(hi / REGION_RANGE, DARK_FLOOR);
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < n; i++) {
    const c = share[i]!;
    const v = luminance[i]!;
    if (c > 0 && v >= lo) {
      sum += c * Math.log(v);
      weight += c;
    }
  }
  return { key: Math.exp(sum / weight), coverage };
}

/**
 * Indices of the largest 4-connected set of lit blocks (luminance above DARK_FLOOR) in a
 * grid `width` blocks wide; empty if none is lit.
 */
export function largestObject(blocks: ArrayLike<number>, width: number): number[] {
  const n = blocks.length;
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  let best: number[] = [];
  for (let start = 0; start < n; start++) {
    if (seen[start] || !(blocks[start]! > DARK_FLOOR)) continue;
    const members: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop()!;
      members.push(i);
      const x = i % width;
      const neighbours = [
        x > 0 ? i - 1 : -1,
        x < width - 1 ? i + 1 : -1,
        i - width,
        i + width < n ? i + width : -1,
      ];
      for (const j of neighbours) {
        if (j >= 0 && !seen[j] && blocks[j]! > DARK_FLOOR) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (members.length > best.length) best = members;
  }
  return best;
}

/** Time constants of adaptation (s): to brighter scenes quickly, to darker ones slowly. */
export const ADAPT_BRIGHTER_S = 0.25;
export const ADAPT_DARKER_S = 0.6;

/** Move exposure `current` towards `target` over `dt` seconds (exponentially, in log space). */
export function adapt(current: number, target: number, dt: number): number {
  if (!(current > 0)) return target;
  const tau = target < current ? ADAPT_BRIGHTER_S : ADAPT_DARKER_S;
  const k = 1 - Math.exp(-Math.max(dt, 0) / tau);
  return Math.exp(Math.log(current) + (Math.log(target) - Math.log(current)) * k);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}
