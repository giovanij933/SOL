/**
 * Constellation figures for the sky view (public/data/constellations.json, made by the
 * pipeline from d3-celestial: pipeline/src/orrery_pipeline/data/constellations.py). Each
 * figure's lines join stars of the naked-eye file (stars-0.bin) by index, so they meet the
 * drawn stars exactly, proper motion included.
 *
 * Pure: parsing, and the figures as short pieces of great circles (unit vectors, ICRF),
 * short enough for refraction near the horizon to bend them as it bends the stars.
 */

import type { Vec3 } from '@/core/math/vec3';

export interface ConstellationFigure {
  /** IAU abbreviation, e.g. "Ori". */
  readonly id: string;
  /** IAU name, e.g. "Orion". */
  readonly name: string;
  /** Prominence, 1 (the major figures) to 3 (d3-celestial's ranking). */
  readonly rank: number;
  /** Where the name goes: J2000 right ascension and declination, radians (Serpens has two). */
  readonly labels: readonly (readonly [number, number])[];
  /** Polylines of indices into the naked-eye star file. */
  readonly lines: readonly (readonly number[])[];
}

/** A star's direction: J2000 right ascension and declination at the drawn epoch, radians. */
export interface StarDirection {
  readonly ra: number;
  readonly dec: number;
}

const DEG = Math.PI / 180;

/** Longest piece a figure's segment is cut into (degrees). */
export const MAX_PIECE_DEG = 1;

/**
 * Check and convert the file. `starCount` is the number of stars in stars-0.bin: every
 * index must fall within it. Throws on anything unexpected rather than draw a wrong line.
 */
export function parseConstellations(json: unknown, starCount: number): ConstellationFigure[] {
  const doc = json as {
    version?: unknown;
    stars?: unknown;
    constellations?: unknown;
  };
  if (doc?.version !== 1 || doc.stars !== 'stars-0.bin' || !Array.isArray(doc.constellations)) {
    throw new Error('Not a version 1 constellation file for stars-0.bin');
  }
  return doc.constellations.map((raw: unknown) => {
    const f = raw as {
      id?: unknown;
      name?: unknown;
      rank?: unknown;
      labels?: unknown;
      lines?: unknown;
    };
    if (typeof f.id !== 'string' || typeof f.name !== 'string' || typeof f.rank !== 'number') {
      throw new Error('A constellation without id, name or rank');
    }
    const id = f.id;
    if (!Array.isArray(f.labels) || !Array.isArray(f.lines)) {
      throw new Error(`${id}: labels and lines must be arrays`);
    }
    const labels = f.labels.map((p: unknown): [number, number] => {
      const [ra, dec] = p as [unknown, unknown];
      if (typeof ra !== 'number' || typeof dec !== 'number') throw new Error(`${id}: label`);
      return [ra * DEG, dec * DEG];
    });
    const lines = f.lines.map((line: unknown): number[] => {
      if (!Array.isArray(line) || line.length < 2) throw new Error(`${id}: a line`);
      return line.map((i: unknown) => {
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= starCount) {
          throw new Error(`${id}: star index ${String(i)} outside the star file`);
        }
        return i;
      });
    });
    return { id, name: f.name, rank: f.rank, labels, lines };
  });
}

/** Unit vector (ICRF) of a right ascension and declination. */
export function direction(ra: number, dec: number): Vec3 {
  const cd = Math.cos(dec);
  return [cd * Math.cos(ra), cd * Math.sin(ra), Math.sin(dec)];
}

/**
 * Append the great-circle arc from `a` to `b` (unit vectors) to `out` as pieces of at most
 * `maxDeg`: pairs of unit vectors, each piece's start then its end. The arc's ends are `a`
 * and `b` exactly.
 */
export function pushArc(out: number[], a: Vec3, b: Vec3, maxDeg = MAX_PIECE_DEG): void {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const cross = Math.hypot(
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  );
  const theta = Math.atan2(cross, dot);
  const n = Math.max(1, Math.ceil(theta / (maxDeg * DEG)));
  const s = Math.sin(theta);
  const at = (t: number): Vec3 => {
    if (t === 0) return a;
    if (t === 1 || s < 1e-12) return b;
    const wa = Math.sin((1 - t) * theta) / s;
    const wb = Math.sin(t * theta) / s;
    return [wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]];
  };
  let prev = a;
  for (let i = 1; i <= n; i++) {
    const next = at(i / n);
    out.push(prev[0], prev[1], prev[2], next[0], next[1], next[2]);
    prev = next;
  }
}

/**
 * Every figure's segments as pieces of great circles (pairs of ICRF unit vectors, flat),
 * joining the stars' drawn directions.
 */
export function figurePieces(
  figures: readonly ConstellationFigure[],
  stars: ArrayLike<StarDirection>,
  maxDeg = MAX_PIECE_DEG,
): Float64Array {
  const out: number[] = [];
  for (const f of figures) {
    for (const line of f.lines) {
      for (let k = 1; k < line.length; k++) {
        const s0 = stars[line[k - 1]!]!;
        const s1 = stars[line[k]!]!;
        pushArc(out, direction(s0.ra, s0.dec), direction(s1.ra, s1.dec), maxDeg);
      }
    }
  }
  return Float64Array.from(out);
}
