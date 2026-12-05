/**
 * Ephemerides of the Martian satellites v1.0 (Lainey, Dehant & Pätzold 2007, A&A 465, 1075;
 * fitted to observations 1877–2005), as implemented in C by J. Gajdosik (MIT).
 * Output: areocentric state in the VSOP87 frame (ecliptic and equinox J2000), AU, AU/day.
 */

import { ellipticToRectangularA, rotate6 } from './ellipticToRectangular';
import { MARSSAT_BODIES, MARSSAT_J2000_TO_VSOP87 } from './generated/marssatData';

export const MARSSAT_MOONS = ['phobos', 'deimos'] as const;

/** Elements (a, λ, k, h, q, p) of satellite `index`; t = JD(TT) − 2451545 + 6491.5. */
function elements(t: number, index: number, elem: Float64Array): void {
  const body = MARSSAT_BODIES[index]!;
  for (let i = 0; i < 6; i++) elem[i] = body.constants[i]!;
  for (let j = 0; j < 2; j++) {
    const list = body.lists[j]!;
    for (let m = list.length - 3; m >= 0; m -= 3) {
      elem[j] = elem[j]! + list[m + 2]! * Math.cos(list[m]! + t * list[m + 1]!);
    }
  }
  for (let j = 2; j < 4; j++) {
    const list = body.lists[j]!;
    for (let m = list.length - 3; m >= 0; m -= 3) {
      const d = list[m]! + t * list[m + 1]!;
      elem[2 * j - 2] = elem[2 * j - 2]! + list[m + 2]! * Math.cos(d);
      elem[2 * j - 1] = elem[2 * j - 1]! + list[m + 2]! * Math.sin(d);
    }
  }
  elem[1] = elem[1]! + (body.l + body.acc * t) * t;
}

/** Rotation from the theory's Mars-equatorial frame to VSOP87 (precessing Mars pole). */
function toVsop87(t: number): number[] {
  const tt = t - 6491.5;
  const ome = (47.68143 + (-0.1061 * tt) / 36525) * (Math.PI / 180);
  const inc = (37.1135 + (0.0609 * tt) / 36525) * (Math.PI / 180);
  const co = Math.cos(ome);
  const so = Math.sin(ome);
  const ci = Math.cos(inc);
  const si = Math.sin(inc);
  const m = [co, -ci * so, si * so, so, ci * co, -si * co, 0, si, ci];
  const a = MARSSAT_J2000_TO_VSOP87;
  const c: number[] = new Array<number>(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      c[i * 3 + j] = a[i * 3]! * m[j]! + a[i * 3 + 1]! * m[3 + j]! + a[i * 3 + 2]! * m[6 + j]!;
    }
  }
  return c;
}

/** Elements (a, λ, k, h, q, p) of satellite `index` at JD(TT). */
export function marssatElements(jdTT: number, index: number): Float64Array {
  const el = new Float64Array(6);
  elements(jdTT - 2451545.0 + 6491.5, index, el);
  return el;
}

/** Areocentric state of satellite `index` at JD(TT) (VSOP87 frame, AU, AU/day). */
export function marssatState(jdTT: number, index: number, out: Float64Array): void {
  const t = jdTT - 2451545.0 + 6491.5;
  const el = new Float64Array(6);
  elements(t, index, el);
  ellipticToRectangularA(MARSSAT_BODIES[index]!.mu, el, 0, out);
  rotate6(toVsop87(t), out);
}
