/**
 * GUST86 — General Uranus Satellite Theory (Laskar & Jacobson 1987, A&A 188, 212), as
 * implemented in C by J. Gajdosik (MIT). Miranda, Ariel, Umbriel, Titania, Oberon.
 * Output: uranocentric state in the VSOP87 frame (ecliptic and equinox J2000), AU, AU/day.
 */

import { ellipticToRectangularN, rotate6 } from './ellipticToRectangular';
import { GUST86_RMU, GUST86_TO_VSOP87, gust86Elements } from './generated/gust86Data';

export const GUST86_MOONS = ['miranda', 'ariel', 'umbriel', 'titania', 'oberon'] as const;

/** GUST86 time argument origin, JD (TT). */
const T0 = 2444239.5;

/** Elements (n, λ, k, h, q, p) of all five satellites at JD(TT), flattened 5×6. */
export function gust86ElementsAt(jdTT: number, out = new Float64Array(30)): Float64Array {
  const tmp: number[] = new Array<number>(30).fill(0);
  gust86Elements(jdTT - T0, tmp);
  out.set(tmp);
  return out;
}

export function gust86StateFromElements(
  elements: Float64Array,
  index: number,
  out: Float64Array,
): void {
  ellipticToRectangularN(GUST86_RMU[index]!, elements.subarray(index * 6), 0, out);
  rotate6(GUST86_TO_VSOP87, out);
}

/** Uranocentric state of satellite `index` at JD(TT) (VSOP87 frame, AU, AU/day). */
export function gust86State(jdTT: number, index: number, out: Float64Array): void {
  gust86StateFromElements(gust86ElementsAt(jdTT), index, out);
}
