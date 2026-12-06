/**
 * How crowded each orbit class is, for the renderer's brightness law (render/belts.ts): a
 * class's dots per square au as seen face-on. The bulk of a class, the middle 80 % of its
 * heliocentric distances at the epoch, is spread over the annulus those distances span.
 * Distances, not semi-major axes: the Hildas share one a but range from 3 to 4.6 au. A
 * distance is a(1 − e cos M), first order in e, exact at perihelion and aphelion: a
 * brightness estimate needs no more, and it reads 150 000 orbits in a few milliseconds.
 */

import { ANGLE_STEP, BELT_CLASSES, type BeltOrbits } from './format';

/** The share of a class counted, between these quantiles of its distances. */
const LOW = 0.1;
const HIGH = 0.9;

/** Dots per au² of each class (BELT_CLASSES order) over all the given tiers; 0 if under 2. */
export function classDensities(tiers: readonly BeltOrbits[]): Float64Array {
  const n = BELT_CLASSES.length;
  const counts = new Uint32Array(n);
  for (const { count, anomalyStyle } of tiers) {
    for (let k = 0; k < count; k++) counts[anomalyStyle[2 * k + 1]! & 0xff]!++;
  }
  const radii = Array.from(counts, (c) => new Float32Array(c));
  const filled = new Uint32Array(n);
  for (const { count, a, elements, anomalyStyle } of tiers) {
    for (let k = 0; k < count; k++) {
      const cls = anomalyStyle[2 * k + 1]! & 0xff;
      const e = elements[4 * k]! / 65535;
      const m = anomalyStyle[2 * k]! * ANGLE_STEP;
      const list = radii[cls];
      if (list) list[filled[cls]!++] = a[k]! * (1 - e * Math.cos(m));
    }
  }
  return Float64Array.from(radii, (r) => {
    if (r.length < 2) return 0;
    const lo = nthSmallest(r, Math.floor(LOW * (r.length - 1)));
    const hi = nthSmallest(r, Math.ceil(HIGH * (r.length - 1)));
    const area = Math.PI * Math.max(hi * hi - lo * lo, 1e-6);
    return ((HIGH - LOW) * r.length) / area;
  });
}

/** The k-th smallest value of `a` (0-based), by Hoare's selection; reorders `a`. */
function nthSmallest(a: Float32Array, k: number): number {
  let lo = 0;
  let hi = a.length - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i]! < pivot) i++;
      while (a[j]! > pivot) j--;
      if (i <= j) {
        const t = a[i]!;
        a[i++] = a[j]!;
        a[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k]!;
}
