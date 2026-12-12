/**
 * The shipped constellation file on the shipped star file: every index is a naked-eye star,
 * the figures join the stars as drawn, and each name sits by its own figure.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeStars } from '@/render/stars';
import { direction, figurePieces, parseConstellations } from '@/sim/constellations';

const DEG = Math.PI / 180;
const read = (name: string) => readFileSync(new URL(`../../public/data/${name}`, import.meta.url));
const bin = read('stars-0.bin');
const stars = decodeStars(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), 2000);
const figures = parseConstellations(
  JSON.parse(read('constellations.json').toString()),
  stars.length,
);
const names = (
  JSON.parse(read('star-names.json').toString()) as {
    names: { name: string; tier: number; index: number }[];
  }
).names;
const tier0 = (name: string) => names.find((n) => n.tier === 0 && n.name === name)!.index;

function angle(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const d = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  return Math.acos(Math.min(1, Math.max(-1, d)));
}

describe('the shipped constellations', () => {
  it('are the 88 IAU figures, 743 segments on naked-eye stars', () => {
    expect(figures.length).toBe(88);
    expect(new Set(figures.map((f) => f.id)).size).toBe(88);
    const segments = figures.reduce((n, f) => n + f.lines.reduce((m, l) => m + l.length - 1, 0), 0);
    expect(segments).toBe(743);
    for (const f of figures)
      for (const l of f.lines)
        for (const i of l) expect(stars[i]!.vmag).toBeLessThanOrEqual(6.5 + 0.025);
  });

  it('join the stars as drawn: every segment starts and ends on its stars', () => {
    const pieces = figurePieces(figures, stars);
    let at = 0;
    for (const f of figures) {
      for (const line of f.lines) {
        for (let k = 1; k < line.length; k++) {
          const a = stars[line[k - 1]!]!;
          const b = stars[line[k]!]!;
          const da = direction(a.ra, a.dec);
          const db = direction(b.ra, b.dec);
          expect(Array.from(pieces.slice(6 * at, 6 * at + 3))).toEqual(da);
          const n = Math.max(1, Math.ceil(angle(da, db) / DEG));
          at += n;
          expect(Array.from(pieces.slice(6 * at - 3, 6 * at))).toEqual(db);
        }
      }
    }
    expect(at).toBe(pieces.length / 6);
  });

  it("include Orion's shoulders, Betelgeuse to Bellatrix", () => {
    const ori = figures.find((f) => f.id === 'Ori')!;
    const [b, l] = [tier0('Betelgeuse'), tier0('Bellatrix')];
    const joined = ori.lines.some((line) =>
      line.some(
        (i, k) => k > 0 && ((line[k - 1] === b && i === l) || (line[k - 1] === l && i === b)),
      ),
    );
    expect(joined).toBe(true);
  });

  it('put each name by its own figure', () => {
    // The farthest a label point lies from its figure's nearest star: 7.9°, in Puppis
    // (measured); names go in a figure's open middle, not on a star.
    let worst = 0;
    for (const f of figures) {
      for (const [ra, dec] of f.labels) {
        const p = direction(ra, dec);
        let near = Infinity;
        for (const line of f.lines) {
          for (const i of line)
            near = Math.min(near, angle(p, direction(stars[i]!.ra, stars[i]!.dec)));
        }
        worst = Math.max(worst, near);
      }
    }
    expect(worst / DEG).toBeLessThan(10);
  });
});
