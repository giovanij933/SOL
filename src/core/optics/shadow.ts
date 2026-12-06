/**
 * Eclipse shadows on bodies: what the shaders need, and their twin.
 *
 * A point on a body sees the Sun partly hidden by another body (an occulter, an ellipsoid).
 * `ellipsoidOcculter` (eclipse.ts) reduces that to two disks: the Sun's angular radius a
 * (stretched across the occulter's limb), the occulter's b and their separation d. The
 * visible fraction of the limb-darkened Sun then depends on two ratios only, and the
 * shaders read it from a table of them built here from the exact `sunVisibleFraction`:
 *
 *   q = a / (a + b)   from 0 (a straight limb: an occulter far larger than the Sun) to 1
 *                     (no occulter); ½ for disks of equal size;
 *   w                 where d lies between the contacts: from 0 at second contact
 *                     (d = |a − b|, where totality or the annular phase begins) to 1 at first
 *                     contact (d = a + b), w = (d − |a − b|)/(2·min(a, b)); below 0, inside
 *                     the second contact, w = d/|a − b| − 1, down to −1 with the centres
 *                     aligned (all hidden when b ≥ a; a transit or an annular phase when not).
 *
 * The fraction has kinks at the contacts and, across q, where the disks are equal (an
 * annular phase starts to exist there). Those lie on samples (w = 0, w = 1, q = ½), so
 * bilinear interpolation never cuts across one: with s = (d − b)/a in place of w the
 * contacts move across the table with q, and the error was 1.7 % for disks of nearly equal
 * size, which is every solar eclipse. Past the second contact of nearly equal disks the
 * light grows as δ^1.5/√(a − b) (δ = d − |a − b|), steeply over a narrow range of d that
 * shrinks with a − b. So the table samples t = sign(w)·√|w| evenly, which turns δ^1.5 into a
 * smooth t³, and x = sign(q − ½)·√(2|q − ½|), which crowds the samples of q towards equal
 * disks (q = ½ ± 1.2·10⁻⁴ next to it, ±0.016 at the ends). Samples run over t and x in
 * [−1, 1], the first and last on the ends of each range, read with bilinear filtering; the
 * values are rounded to half floats, as the GPU stores them, so the twin reads exactly what
 * the shader does.
 *
 * Which occulters to test for each receiver is decided once per frame on the CPU
 * (`penumbraReaches`): the cone of the occulter's penumbra must reach the receiver.
 */

import type { Vec3 } from '@/core/math/vec3';
import { ellipsoidOcculter, SUN_LIMB_DARKENING, sunVisibleFraction } from './eclipse';

/**
 * Samples of t = sign(w)·√|w| and of x = sign(q − ½)·√(2|q − ½|), both in [−1, 1], in the
 * visible-fraction table. Both odd, so that w = 0 and q = ½ fall on samples.
 */
export const SHADOW_TABLE = { wSamples: 257, qSamples: 129 } as const;

interface TableSize {
  readonly wSamples: number;
  readonly qSamples: number;
}

/** The table: `qSamples` rows of `wSamples` values (row j: `tableRatios`). */
export interface VisibleFractionTable extends TableSize {
  /** Row-major values, rounded to half floats. */
  readonly values: Float32Array;
}

/** `x` (≥ 0) rounded to the nearest IEEE half float. */
export function roundToHalf(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 65520) return Infinity;
  // Below 2⁻¹⁴ half floats are subnormal, evenly spaced by 2⁻²⁴.
  const e = Math.max(Math.floor(Math.log2(x)), -14);
  const step = 2 ** (e - 10);
  return Math.round(x / step) * step;
}

/** The table's ratios (q, w) for sample (i, j). */
export function tableRatios(i: number, j: number, t: TableSize = SHADOW_TABLE) {
  const tw = -1 + (2 * i) / (t.wSamples - 1);
  const x = -1 + (2 * j) / (t.qSamples - 1);
  return { q: 0.5 + 0.5 * Math.sign(x) * x * x, w: Math.sign(tw) * tw * tw };
}

/** The ratio w of the separation d between the contacts of disks a and b (see above). */
export function contactRatio(a: number, b: number, d: number): number {
  const diff = Math.abs(a - b);
  return d >= diff ? (d - diff) / (2 * Math.min(a, b)) : d / diff - 1;
}

/** Visible fraction for the ratios q and w, exact (limb darkening `ld`). */
export function visibleFractionAt(
  q: number,
  w: number,
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
): number {
  if (!(q < 1)) return 1;
  // a = 1. A straight limb (q = 0) is an occulter a million Sun radii across.
  const b = q > 0 ? (1 - q) / q : 1e6;
  const diff = Math.abs(1 - b);
  const d = w >= 0 ? diff + 2 * Math.min(1, b) * w : diff * Math.max(w + 1, 0);
  return sunVisibleFraction(1, b, d, ld);
}

export function buildVisibleFractionTable(
  ld: readonly [number, number] = SUN_LIMB_DARKENING,
  t: TableSize = SHADOW_TABLE,
): VisibleFractionTable {
  const values = new Float32Array(t.wSamples * t.qSamples);
  for (let j = 0; j < t.qSamples; j++) {
    for (let i = 0; i < t.wSamples; i++) {
      const { q, w } = tableRatios(i, j, t);
      values[j * t.wSamples + i] = roundToHalf(visibleFractionAt(q, w, ld));
    }
  }
  return { wSamples: t.wSamples, qSamples: t.qSamples, values };
}

/**
 * Texture coordinates (u along w, v along q, each in [0, 1] with texel centres at
 * (k + ½)/n) of the disks a, b, d: the shader computes the same.
 */
export function tableCoords(
  a: number,
  b: number,
  d: number,
  t: TableSize = SHADOW_TABLE,
): { u: number; v: number } {
  const q = a / (a + b);
  const w = contactRatio(a, b, d);
  const tw = Math.sign(w) * Math.sqrt(Math.abs(w));
  const x = Math.sign(q - 0.5) * Math.sqrt(2 * Math.abs(q - 0.5));
  return {
    u: (((tw + 1) / 2) * (t.wSamples - 1) + 0.5) / t.wSamples,
    v: (((x + 1) / 2) * (t.qSamples - 1) + 0.5) / t.qSamples,
  };
}

/** Bilinear sample of the table at (u, v), clamped to its edges, as a GPU samples it. */
export function sampleTable(table: VisibleFractionTable, u: number, v: number): number {
  const { wSamples: ns, qSamples: nq, values } = table;
  const x = Math.min(Math.max(u * ns - 0.5, 0), ns - 1);
  const y = Math.min(Math.max(v * nq - 0.5, 0), nq - 1);
  const i0 = Math.min(Math.floor(x), ns - 2);
  const j0 = Math.min(Math.floor(y), nq - 2);
  const fx = x - i0;
  const fy = y - j0;
  const at = (i: number, j: number) => values[j * ns + i]!;
  const lo = at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx;
  const hi = at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx;
  return lo * (1 - fy) + hi * fy;
}

/** Visible fraction of the Sun (a) behind a disk (b) at separation d, from the table. */
export function tabulatedVisibleFraction(
  table: VisibleFractionTable,
  a: number,
  b: number,
  d: number,
): number {
  if (!(a > 0)) return 0;
  if (!(b > 0)) return 1;
  const { u, v } = tableCoords(a, b, d, table);
  return sampleTable(table, u, v);
}

/**
 * The twin of the shaders' shadow: the Sun's light left at `observer` (relative to the
 * occulter's centre, in the frame of its axes) past an ellipsoid with semi-axes `radii`, the
 * Sun in unit direction `sunDir` with angular radius `a`, read from the table.
 */
export function tabulatedEllipsoidFraction(
  table: VisibleFractionTable,
  observer: Vec3,
  sunDir: Vec3,
  a: number,
  radii: Vec3,
): number {
  const disks = ellipsoidOcculter(observer, sunDir, a, radii);
  return disks ? tabulatedVisibleFraction(table, disks.a, disks.b, disks.d) : 0;
}

/**
 * Whether an occulter's shadow can fall anywhere on a receiver: the cone of its penumbra
 * (the lines tangent to the Sun and to the occulter's bounding sphere that cross between
 * them) reaches the receiver's bounding sphere, and the receiver is not wholly on the Sun's
 * side of the occulter. Positions in one frame (km): the Sun's centre `sun` (radius
 * `sunRadius`), the occulter's centre `occ` (bounding radius `occRadius`), the receiver's
 * centre `rec` (bounding radius `recRadius`). Conservative: a receiver it accepts may still
 * be clear of the shadow; one it rejects is.
 */
export function penumbraReaches(
  sun: Vec3,
  sunRadius: number,
  occ: Vec3,
  occRadius: number,
  rec: Vec3,
  recRadius: number,
): boolean {
  const ux = occ[0] - sun[0];
  const uy = occ[1] - sun[1];
  const uz = occ[2] - sun[2];
  const L = Math.sqrt(ux * ux + uy * uy + uz * uz);
  const sinBeta = (sunRadius + occRadius) / L;
  if (!(sinBeta < 1)) return true;
  const vx = rec[0] - occ[0];
  const vy = rec[1] - occ[1];
  const vz = rec[2] - occ[2];
  // Along the axis, behind the occulter's centre.
  const t = (vx * ux + vy * uy + vz * uz) / L;
  if (t + recRadius <= -occRadius) return false;
  const perp = Math.sqrt(Math.max(vx * vx + vy * vy + vz * vz - t * t, 0));
  // The cone's apex lies between the Sun and the occulter, x before the occulter's centre.
  const x = (L * occRadius) / (sunRadius + occRadius);
  const cosBeta = Math.sqrt(1 - sinBeta * sinBeta);
  const coneRadius = Math.max(x + t, 0) * (sinBeta / cosBeta);
  return perp < coneRadius + recRadius / cosBeta;
}
