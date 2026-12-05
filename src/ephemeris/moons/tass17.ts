/**
 * TASS 1.7 — Théorie Analytique des Satellites de Saturne (Vienne & Duriez 1995, A&A 297,
 * 588), as implemented in C by J. Gajdosik (MIT). Saturn I–VIII.
 *
 * Evaluated directly at each epoch (the C code's 1-day element interpolation cache is a speed
 * trick that adds up to tens of km of error for Mimas; we do not reproduce it).
 * Output: saturnicentric state in the VSOP87 frame (ecliptic and equinox J2000), AU, AU/day.
 */

import { ellipticToRectangularN, rotate6 } from './ellipticToRectangular';
import { TASS17_BODIES, TASS17_TO_VSOP87, type Tass17Body } from './generated/tass17Data';

/** Body order of the theory (note: Iapetus is 6 and Hyperion 7). */
export const TASS17_MOONS = [
  'mimas',
  'enceladus',
  'tethys',
  'dione',
  'rhea',
  'titan',
  'iapetus',
  'hyperion',
] as const;

/** TASS time argument origin, JD (TT). */
const T0 = 2444240.0;

function seriesArg(k: readonly number[], lon: Float64Array): number {
  let arg = 0;
  for (let i = 0; i < 7; i++) arg += k[i]! * lon[i]!;
  return arg;
}

/** Mean longitudes λ₀…λ₆ (the first multi-term of each body's λ series). */
function calcLon(t: number, lon: Float64Array): void {
  for (let i = 0; i < 7; i++) {
    const terms = TASS17_BODIES[i]!.series[1]![0]!.terms;
    let sum = 0;
    for (let j = terms.length - 3; j >= 0; j -= 3) {
      sum += terms[j]! * Math.sin(terms[j + 1]! + terms[j + 2]! * t);
    }
    lon[i] = sum;
  }
}

function calcElements(t: number, lon: Float64Array, bodyIndex: number, elem: Float64Array): void {
  const body: Tass17Body = TASS17_BODIES[bodyIndex]!;
  for (let i = 0; i < 6; i++) elem[i] = body.s0[i]!;

  // n: cosine series, then n = aam·(1 + Σ).
  const s0 = body.series[0]!;
  for (let m = s0.length - 1; m >= 0; m--) {
    const mt = s0[m]!;
    const arg = seriesArg(mt.k, lon);
    for (let j = mt.terms.length - 3; j >= 0; j -= 3) {
      elem[0] = elem[0]! + mt.terms[j]! * Math.cos(mt.terms[j + 1]! + mt.terms[j + 2]! * t + arg);
    }
  }
  elem[0] = body.aam * (1 + elem[0]!);

  // λ: sine series; the first multi-term is λᵢ itself, already computed (except Hyperion).
  const s1 = body.series[1]!;
  let first = 0;
  if (bodyIndex !== 7) {
    first = 1;
    elem[1] = elem[1]! + lon[bodyIndex]!;
  }
  for (let m = s1.length - 1; m >= first; m--) {
    const mt = s1[m]!;
    const arg = seriesArg(mt.k, lon);
    for (let j = mt.terms.length - 3; j >= 0; j -= 3) {
      elem[1] = elem[1]! + mt.terms[j]! * Math.sin(mt.terms[j + 1]! + mt.terms[j + 2]! * t + arg);
    }
  }
  elem[1] = elem[1]! + body.aam * t;

  // (k, h) and (q, p): cos/sin pairs.
  for (let sIdx = 2; sIdx <= 3; sIdx++) {
    const series = body.series[sIdx]!;
    const o = sIdx === 2 ? 2 : 4;
    for (let m = series.length - 1; m >= 0; m--) {
      const mt = series[m]!;
      const arg = seriesArg(mt.k, lon);
      for (let j = mt.terms.length - 3; j >= 0; j -= 3) {
        const x = mt.terms[j + 1]! + mt.terms[j + 2]! * t + arg;
        elem[o] = elem[o]! + mt.terms[j]! * Math.cos(x);
        elem[o + 1] = elem[o + 1]! + mt.terms[j]! * Math.sin(x);
      }
    }
  }
}

/** Elements (n, λ, k, h, q, p) of all eight satellites at JD(TT), flattened 8×6. */
export function tass17Elements(jdTT: number, out = new Float64Array(48)): Float64Array {
  const t = jdTT - T0;
  const lon = new Float64Array(7);
  calcLon(t, lon);
  for (let b = 0; b < 8; b++) calcElements(t, lon, b, out.subarray(b * 6, b * 6 + 6));
  return out;
}

/** Saturnicentric state of satellite `index` from precomputed elements (VSOP87, AU, AU/d). */
export function tass17StateFromElements(
  elements: Float64Array,
  index: number,
  out: Float64Array,
): void {
  ellipticToRectangularN(TASS17_BODIES[index]!.mu, elements.subarray(index * 6), 0, out);
  rotate6(TASS17_TO_VSOP87, out);
}

/** Saturnicentric state of satellite `index` at JD(TT) (VSOP87 frame, AU, AU/day). */
export function tass17State(jdTT: number, index: number, out: Float64Array): void {
  tass17StateFromElements(tass17Elements(jdTT), index, out);
}
