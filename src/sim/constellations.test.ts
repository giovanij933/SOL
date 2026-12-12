import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import {
  direction,
  figurePieces,
  MAX_PIECE_DEG,
  parseConstellations,
  pushArc,
} from './constellations';

const DEG = Math.PI / 180;

function angle(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const c = [
    a[1]! * b[2]! - a[2]! * b[1]!,
    a[2]! * b[0]! - a[0]! * b[2]!,
    a[0]! * b[1]! - a[1]! * b[0]!,
  ];
  return Math.atan2(Math.hypot(c[0]!, c[1]!, c[2]!), a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!);
}

const doc = (constellations: unknown[], version = 1) => ({
  version,
  stars: 'stars-0.bin',
  constellations,
});
const orion = { id: 'Ori', name: 'Orion', rank: 1, labels: [[84, 13]], lines: [[9, 27, 1]] };

describe('parseConstellations', () => {
  it('reads a version 1 file, label points in radians', () => {
    const [f] = parseConstellations(doc([orion]), 30);
    expect(f).toEqual({
      id: 'Ori',
      name: 'Orion',
      rank: 1,
      labels: [[84 * DEG, 13 * DEG]],
      lines: [[9, 27, 1]],
    });
  });

  it('refuses another version or star file, and indices outside the star file', () => {
    expect(() => parseConstellations(doc([orion], 2), 30)).toThrow(/version 1/);
    expect(() => parseConstellations({ ...doc([orion]), stars: 'stars-1.bin' }, 30)).toThrow();
    expect(() => parseConstellations(doc([orion]), 27)).toThrow(/outside the star file/);
    expect(() => parseConstellations(doc([{ ...orion, lines: [[9]] }]), 30)).toThrow(/a line/);
    expect(() => parseConstellations(doc([{ ...orion, lines: [[9, 2.5]] }]), 30)).toThrow();
    expect(() => parseConstellations(doc([{ ...orion, name: 3 }]), 30)).toThrow();
  });
});

describe('pushArc', () => {
  it('cuts a great-circle arc into pieces of at most 1°, joined end to end, on the circle', () => {
    const a = direction(0.3, 0.2);
    const b = direction(1.1, -0.4);
    const out: number[] = [];
    pushArc(out, a, b);
    const pieces = out.length / 6;
    const total = angle(a, b);
    expect(pieces).toBe(Math.ceil(total / (MAX_PIECE_DEG * DEG)));
    // The plane of the great circle.
    const n: Vec3 = [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const nl = Math.hypot(...n);
    let sum = 0;
    for (let i = 0; i < pieces; i++) {
      const p = out.slice(6 * i, 6 * i + 3);
      const q = out.slice(6 * i + 3, 6 * i + 6);
      const step = angle(p, q);
      expect(step).toBeLessThanOrEqual(MAX_PIECE_DEG * DEG + 1e-15);
      sum += step;
      for (const v of [p, q]) {
        expect(Math.abs(Math.hypot(v[0]!, v[1]!, v[2]!) - 1)).toBeLessThan(1e-15);
        expect(Math.abs((v[0]! * n[0] + v[1]! * n[1] + v[2]! * n[2]) / nl)).toBeLessThan(1e-15);
      }
      // Each piece starts exactly where the last one ended.
      if (i > 0) expect(p).toEqual(out.slice(6 * i - 3, 6 * i));
    }
    expect(sum).toBeCloseTo(total, 14);
    // The ends are the stars' directions exactly.
    expect(out.slice(0, 3)).toEqual(a);
    expect(out.slice(-3)).toEqual(b);
  });

  it('keeps a short arc whole', () => {
    const out: number[] = [];
    const a = direction(1, 0.5);
    const b = direction(1.01, 0.5);
    pushArc(out, a, b);
    expect(out).toEqual([...a, ...b]);
  });
});

describe('figurePieces', () => {
  it('joins the stars of every line, segment after segment', () => {
    const stars = [
      { ra: 0, dec: 0 },
      { ra: 0.5 * DEG, dec: 0 },
      { ra: 3 * DEG, dec: 0 },
    ];
    const figures = parseConstellations(
      doc([{ id: 'Tst', name: 'Test', rank: 2, labels: [[1, 0]], lines: [[0, 1, 2]] }]),
      3,
    );
    const p = figurePieces(figures, stars);
    // 0.5° in one piece, then 2.5° in three.
    expect(p.length / 6).toBe(4);
    expect(Array.from(p.slice(0, 3))).toEqual(direction(0, 0));
    expect(Array.from(p.slice(3, 6))).toEqual(direction(0.5 * DEG, 0));
    expect(Array.from(p.slice(-3))).toEqual(direction(3 * DEG, 0));
  });
});
