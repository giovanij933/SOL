/**
 * P tier for the moons: JPL's satellite ephemerides from the pipeline's chunks
 * (public/data/moons/, pipeline/src/orrery_pipeline/de/moons.py; ADR-0018), evaluated by
 * ephemeris/providers/jplMoons.ts.
 *
 *  - Against JPL's own positions (moons/jpl.json: jup365, sat441, ura111 at seeded epochs and
 *    every chunk's edges): the fit and its float32 rounding, 1 km.
 *  - Both chunks agree where they meet; velocities are the positions' derivatives.
 *  - The theories that stand in without a chunk (L1.2, TASS 1.7, GUST86), measured against
 *    the same positions: what the chunks are for; and Mars's, which stays (mar097 samples).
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
import { createJplMoonProvider, parseMoonChunk } from '@/ephemeris/providers/jplMoons';
import { newState } from '@/ephemeris/types';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

const DIR = new URL('../../public/data/moons/', import.meta.url);

function bytes(name: string): ArrayBuffer {
  const b = readFileSync(new URL(name, DIR));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

interface Manifest {
  startJd: number;
  spanDays: number;
  toleranceKm: number;
  chunks: { index: number; file: string; startJd: number; endJd: number }[];
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as Manifest;
const chunks = manifest.chunks.map((c) => parseMoonChunk(bytes(c.file)));
const moons = createJplMoonProvider();
for (const c of chunks) moons.add(c);

interface Fixture {
  samples: Record<string, [number, number, number, number, number][]>;
}
const fx = loadFixture<Fixture>('moons/jpl.json');

const NAMES: Record<string, string> = {
  501: 'io',
  502: 'europa',
  503: 'ganymede',
  504: 'callisto',
  601: 'mimas',
  602: 'enceladus',
  603: 'tethys',
  604: 'dione',
  605: 'rhea',
  606: 'titan',
  607: 'hyperion',
  608: 'iapetus',
  701: 'ariel',
  702: 'umbriel',
  703: 'titania',
  704: 'oberon',
  705: 'miranda',
};
/** Sampled only to measure the theory that stays (mar097). */
const MARS: Record<string, string> = { 401: 'phobos', 402: 'deimos' };

const report = (label: string, s: ErrorStats): void => void s.report(label);

describe('P tier moons vs JPL', () => {
  it('every moon within the fit tolerance, at seeded epochs and chunk edges', () => {
    const out = newState();
    let n = 0;
    for (const [naif, id] of Object.entries(NAMES)) {
      const rows = fx.samples[naif]!;
      const s = new ErrorStats();
      for (const [jd1, jd2, x, y, z] of rows) {
        const tdb: JulianDate = { jd1, jd2 };
        // The end of the last chunk is past what the chunks cover.
        if (!moons.covers(id, tdb)) continue;
        moons.state(id, tdb, out);
        s.add(Math.max(Math.abs(out[0]! - x), Math.abs(out[1]! - y), Math.abs(out[2]! - z)));
        n++;
      }
      report(`${id} (fit, per axis)`, s);
      expect(s.n, id).toBeGreaterThan(80);
      expect(s.max, id).toBeLessThan(TOL.jplMoons.fitKm);
    }
    expect(n).toBeGreaterThan(2_500);
  });

  it('chunks meet: the end of one is the start of the next, within the tolerance', () => {
    const a = newState();
    const b = newState();
    const s = new ErrorStats();
    for (let i = 0; i + 1 < chunks.length; i++) {
      const [c, d] = [chunks[i]!, chunks[i + 1]!];
      for (const [naif, block] of c.blocks) {
        const next = d.blocks.get(naif);
        if (!next) continue;
        const tdb = { jd1: d.startJd, jd2: 0 };
        evaluateBlock(block, c.startJd, tdb, 1, a);
        evaluateBlock(next, d.startJd, tdb, 1, b);
        s.add(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!));
      }
    }
    report('chunk joins', s);
    expect(s.max).toBeLessThan(2 * Math.sqrt(3) * TOL.jplMoons.fitKm);
  });

  it('velocities are the derivative of the positions', () => {
    const at = newState();
    const before = newState();
    const after = newState();
    const s = new ErrorStats();
    const h = 30 / 86400; // 30 s
    for (const [naif, id] of Object.entries(NAMES)) {
      for (const [jd1, jd2] of fx.samples[naif]!.slice(2, 8)) {
        const t = { jd1, jd2 };
        moons.state(id, t, at);
        moons.state(id, { jd1, jd2: jd2 - h }, before);
        moons.state(id, { jd1, jd2: jd2 + h }, after);
        const v = [0, 1, 2].map((k) => (after[k]! - before[k]!) / 60);
        s.add(Math.hypot(at[3]! - v[0]!, at[4]! - v[1]!, at[5]! - v[2]!));
      }
    }
    report('velocity vs central difference (km/s)', s);
    expect(s.max).toBeLessThan(TOL.jplMoons.velocityKmS);
  });

  it('a chunk is refused when its layout is wrong', () => {
    const good = bytes(manifest.chunks[0]!.file);
    expect(() => parseMoonChunk(new ArrayBuffer(8))).toThrow('Not a Moon chunk');
    expect(() => parseMoonChunk(good.slice(0, good.byteLength - 4))).toThrow('truncated');
    const de = readFileSync(new URL('../../public/data/de440/de440-04.bin', import.meta.url));
    expect(() => parseMoonChunk(de.buffer.slice(de.byteOffset, de.byteOffset + 64))).toThrow(
      'Not a Moon chunk',
    );
    expect(manifest.toleranceKm).toBe(TOL.jplMoons.fitKm);
  });

  it('Uranus’s moons are left to GUST86 where ura111 does not reach (before 1900, after 2100)', () => {
    const first = chunks[0]!;
    const last = chunks[chunks.length - 1]!;
    for (const c of [first, last]) {
      expect(c.blocks.has(701)).toBe(false);
      expect(c.blocks.has(501)).toBe(true);
    }
    const tdb = { jd1: first.startJd + 10, jd2: 0 };
    expect(moons.covers('ariel', tdb)).toBe(false);
    expect(moons.covers('io', tdb)).toBe(true);
    const eph = createEphemeris(getCatalog(), { precision: [moons] });
    expect(eph.relativeState('ariel', 'uranus', tdb).every(Number.isFinite)).toBe(true);
  });
});

describe('the theories that stand in, vs JPL (what the chunks replace)', () => {
  const eph = createEphemeris(getCatalog());
  const CENTRES: Record<string, string> = { 4: 'mars', 5: 'jupiter', 6: 'saturn', 7: 'uranus' };
  for (const [naif, id] of Object.entries({ ...NAMES, ...MARS })) {
    it(`${id}`, () => {
      const centre = CENTRES[naif[0]!]!;
      const s = new ErrorStats();
      for (const [jd1, jd2, x, y, z] of fx.samples[naif]!) {
        const r = eph.relativeState(id, centre, { jd1, jd2 });
        s.add(Math.hypot(r[0]! - x, r[1]! - y, r[2]! - z));
      }
      report(`${id} (theory)`, s);
      expect(s.max).toBeLessThan(TOL.jplMoons.theoryKm[id as keyof typeof TOL.jplMoons.theoryKm]);
    });
  }
});
