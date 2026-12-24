/**
 * P tier for the asteroids, dwarf planets beyond Neptune and comets: JPL Horizons from the
 * pipeline's chunks (public/data/smallbodies/, pipeline/src/orrery_pipeline/de/smallbodies.py;
 * ADR-0019), evaluated by ephemeris/providers/jplSmallBodies.ts.
 *
 *  - Against positions Horizons gave at instants the fit never saw (smallbodies/horizons.json:
 *    every chunk's edges, seeded instants, and seeded instants where samples were hourly):
 *    1 km.
 *  - Both chunks agree where they meet, and so do a body's segments within a chunk;
 *    velocities are the positions' derivatives.
 *  - The two-body orbits that stand in without a chunk (tier K), measured against the same
 *    positions: what the chunks are for.
 *
 * Errors are printed with ACCURACY_REPORT=1; tolerances and their reasons are in
 * tolerances.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import type { JulianDate } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { evaluateBlock } from '@/ephemeris/providers/de440';
import {
  createJplSmallBodyProvider,
  parseSmallBodyChunk,
} from '@/ephemeris/providers/jplSmallBodies';
import { newState } from '@/ephemeris/types';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

const DIR = new URL('../../public/data/smallbodies/', import.meta.url);

function bytes(name: string): ArrayBuffer {
  const b = readFileSync(new URL(name, DIR));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

interface Manifest {
  toleranceKm: number;
  sources: { id: string; spkid: number; notInChunks?: number[] }[];
  chunks: { index: number; file: string }[];
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as Manifest;
const chunks = manifest.chunks.map((c) => parseSmallBodyChunk(bytes(c.file)));
const bodies = createJplSmallBodyProvider();
for (const c of chunks) bodies.add(c);

interface Fixture {
  samples: Record<string, [number, number, number, number, number][]>;
}
const fx = loadFixture<Fixture>('smallbodies/horizons.json');
const IDS = Object.keys(fx.samples);

const report = (label: string, s: ErrorStats): void => void s.report(label);

describe('P tier small bodies vs JPL Horizons', () => {
  it('covers the catalogue’s fifteen small bodies', () => {
    expect(IDS.sort()).toEqual(manifest.sources.map((s) => s.id).sort());
    expect(IDS).toHaveLength(15);
  });

  it('every body within the fit tolerance, at instants the fit never saw', () => {
    const out = newState();
    let n = 0;
    for (const id of IDS) {
      const s = new ErrorStats();
      for (const [jd1, jd2, x, y, z] of fx.samples[id]!) {
        const tdb: JulianDate = { jd1, jd2 };
        expect(bodies.covers(id, tdb), `${id} at ${jd1 + jd2}`).toBe(true);
        bodies.state(id, tdb, out);
        s.add(Math.max(Math.abs(out[0]! - x), Math.abs(out[1]! - y), Math.abs(out[2]! - z)));
        n++;
      }
      report(`${id} (fit, per axis)`, s);
      expect(s.n, id).toBeGreaterThan(100);
      expect(s.max, id).toBeLessThan(TOL.jplSmallBodies.fitKm);
    }
    expect(n).toBeGreaterThan(2_000);
  });

  it('segments and chunks meet, within the tolerance', () => {
    const a = newState();
    const b = newState();
    const s = new ErrorStats();
    for (const c of chunks) {
      for (const segments of c.bodies.values()) {
        for (let i = 0; i + 1 < segments.length; i++) {
          const [p, q] = [segments[i]!, segments[i + 1]!];
          const tdb = { jd1: c.startJd + q.offsetDays, jd2: 0 };
          evaluateBlock(p, c.startJd + p.offsetDays, tdb, 1, a);
          evaluateBlock(q, c.startJd + q.offsetDays, tdb, 1, b);
          s.add(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!));
        }
      }
    }
    for (let i = 0; i + 1 < chunks.length; i++) {
      const [c, d] = [chunks[i]!, chunks[i + 1]!];
      for (const [spk, segments] of c.bodies) {
        const next = d.bodies.get(spk);
        if (!next) continue;
        const last = segments[segments.length - 1]!;
        const tdb = { jd1: d.startJd, jd2: 0 };
        evaluateBlock(last, c.startJd + last.offsetDays, tdb, 1, a);
        evaluateBlock(next[0]!, d.startJd, tdb, 1, b);
        s.add(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!));
      }
    }
    report('segment and chunk joins', s);
    expect(s.n).toBeGreaterThan(300);
    expect(s.max).toBeLessThan(2 * Math.sqrt(3) * TOL.jplSmallBodies.fitKm);
  });

  it('velocities are the derivative of the positions', () => {
    const at = newState();
    const before = newState();
    const after = newState();
    const s = new ErrorStats();
    const h = 30 / 86400; // 30 s
    for (const id of IDS) {
      for (const [jd1, jd2] of fx.samples[id]!.filter((_, i) => i % 7 === 3)) {
        if (jd2 < h || jd2 > 1 - h) continue;
        bodies.state(id, { jd1, jd2 }, at);
        bodies.state(id, { jd1, jd2: jd2 - h }, before);
        bodies.state(id, { jd1, jd2: jd2 + h }, after);
        const v = [0, 1, 2].map((k) => (after[k]! - before[k]!) / 60);
        s.add(Math.hypot(at[3]! - v[0]!, at[4]! - v[1]!, at[5]! - v[2]!));
      }
    }
    report('velocity vs central difference (km/s)', s);
    expect(s.max).toBeLessThan(TOL.jplSmallBodies.velocityKmS);
  });

  it('a chunk is refused when its layout is wrong', () => {
    const good = bytes(manifest.chunks[0]!.file);
    expect(() => parseSmallBodyChunk(new ArrayBuffer(8))).toThrow('truncated');
    expect(() => parseSmallBodyChunk(good.slice(0, good.byteLength - 8))).toThrow();
    const moon = readFileSync(new URL('../../public/data/moons/moons-04.bin', import.meta.url));
    expect(() =>
      parseSmallBodyChunk(moon.buffer.slice(moon.byteOffset, moon.byteOffset + moon.byteLength)),
    ).toThrow('Not a small-body chunk');
    expect(manifest.toleranceKm).toBe(TOL.jplSmallBodies.fitKm);
  });

  it('a body is left to its two-body orbit where Horizons does not serve it', () => {
    const eph = createEphemeris(getCatalog(), { precision: [bodies] });
    for (const { id, notInChunks } of manifest.sources) {
      for (const index of notInChunks ?? []) {
        const c = chunks.find((k) => k.index === index)!;
        const tdb = { jd1: c.startJd + 100, jd2: 0 };
        expect(bodies.covers(id, tdb), id).toBe(false);
        expect(eph.sourceOf(id, tdb).provider).toBe('kepler');
        expect(eph.relativeState(id, 'sun', tdb).every(Number.isFinite)).toBe(true);
      }
    }
  });
});

describe('the two-body orbits that stand in, vs JPL Horizons (what the chunks replace)', () => {
  const eph = createEphemeris(getCatalog());
  for (const id of IDS) {
    it(id, () => {
      const s = new ErrorStats();
      for (const [jd1, jd2, x, y, z] of fx.samples[id]!) {
        const r = eph.relativeState(id, 'sun', { jd1, jd2 });
        s.add(Math.hypot(r[0]! - x, r[1]! - y, r[2]! - z));
      }
      report(`${id} (two-body)`, s);
      const tol = TOL.jplSmallBodies.twoBodyKm[id as keyof typeof TOL.jplSmallBodies.twoBodyKm];
      expect(s.max).toBeLessThan(tol);
    });
  }
});
