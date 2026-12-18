/**
 * Aspects (pure): angles between two points of a chart along the ecliptic, near one of the
 * five classical (Ptolemaic) angles. How near counts (the orb) is a convention that differs
 * between astrologers; these are common values, the same for every pair.
 */

import { wrapTwoPi } from '../math/angles';

export const ASPECTS = [
  { id: 'conjunction', name: 'Conjunction', glyph: '☌', angleDeg: 0, orbDeg: 8 },
  { id: 'sextile', name: 'Sextile', glyph: '⚹', angleDeg: 60, orbDeg: 6 },
  { id: 'square', name: 'Square', glyph: '□', angleDeg: 90, orbDeg: 7 },
  { id: 'trine', name: 'Trine', glyph: '△', angleDeg: 120, orbDeg: 8 },
  { id: 'opposition', name: 'Opposition', glyph: '☍', angleDeg: 180, orbDeg: 8 },
] as const;

export type AspectId = (typeof ASPECTS)[number]['id'];

export interface Aspect {
  /** Indices into the points given. */
  readonly a: number;
  readonly b: number;
  readonly kind: AspectId;
  /** |separation − the aspect's angle|, degrees. */
  readonly orbDeg: number;
}

/** The angle between two longitudes along the ecliptic, degrees in [0, 180]. */
export function separationDeg(a: number, b: number): number {
  const d = (wrapTwoPi(a - b) * 180) / Math.PI;
  return d > 180 ? 360 - d : d;
}

/** Every pair of points in aspect, the tightest first. Each pair has at most one aspect. */
export function findAspects(lons: readonly number[]): Aspect[] {
  const out: Aspect[] = [];
  for (let i = 0; i < lons.length; i++) {
    for (let j = i + 1; j < lons.length; j++) {
      const sep = separationDeg(lons[i]!, lons[j]!);
      let best: Aspect | null = null;
      for (const asp of ASPECTS) {
        const orb = Math.abs(sep - asp.angleDeg);
        if (orb <= asp.orbDeg && (!best || orb < best.orbDeg)) {
          best = { a: i, b: j, kind: asp.id, orbDeg: orb };
        }
      }
      if (best) out.push(best);
    }
  }
  return out.sort((x, y) => x.orbDeg - y.orbDeg);
}
