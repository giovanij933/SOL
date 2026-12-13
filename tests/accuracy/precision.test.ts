/**
 * P tier: JPL DE440 from the pipeline's chunks (public/data/de440/), evaluated by
 * ephemeris/providers/de440.ts (ADR-0003).
 *
 *  - Against jplephem, unrounded, at chunk and record edges and random instants
 *    (de440/exact.json): the coefficients are DE440's own, so only rounding may differ.
 *  - Against the DE440 vectors every tier is measured with (de440/barycentric.json, given to
 *    0.1 m): M5's exit criterion, 1 m.
 *  - Against Horizons (DE441): Mercury, Venus and Earth 1980–2019, the geocentric Moon
 *    1970–2040.
 *  - Where no chunk is held, the composite falls back to the B tier.
 *
 * Errors are printed with ACCURACY_REPORT=1; tolerances and their reasons are in
 * tolerances.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { makeJD } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { createDe440Provider, parseDe440Chunk } from '@/ephemeris/providers/de440';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { dist3 } from '../helpers/geometry';
import { TOL } from './tolerances';

const DIR = new URL('../../public/data/de440/', import.meta.url);

function bytes(name: string): ArrayBuffer {
  const b = readFileSync(new URL(name, DIR));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

interface Manifest {
  startJd: number;
  spanDays: number;
  chunks: { index: number; file: string; startJd: number; endJd: number }[];
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as Manifest;

const catalog = getCatalog();
const de = createDe440Provider();
for (const c of manifest.chunks) de.add(parseDe440Chunk(bytes(c.file)));
const eph = createEphemeris(catalog, { precision: [de] });

interface DeFixture {
  bodies: string[];
  epochs: { tdb: [number, number]; label?: string; states: Record<string, number[]> }[];
}
type VRow = [[number, number], number[], number[]];
interface VSet {
  file?: string;
  target: string;
  rows: VRow[];
}

const speedError = (s: ArrayLike<number>, ref: ArrayLike<number>): number =>
  Math.hypot(s[3]! - ref[3]!, s[4]! - ref[4]!, s[5]! - ref[5]!);

describe('P tier vs jplephem, unrounded, at chunk and record edges', () => {
  const fx = loadFixture<DeFixture>('de440/exact.json');

  it.each(fx.bodies)('%s', (body) => {
    const pos = new ErrorStats();
    const vel = new ErrorStats();
    for (const ep of fx.epochs) {
      const t = makeJD(ep.tdb[0], ep.tdb[1]);
      expect(eph.sourceOf(body, t).tier).toBe('P');
      const s = eph.baryState(body, t);
      const ref = ep.states[body]!;
      pos.add(dist3(s, ref), ep.label ?? ep.tdb);
      vel.add(speedError(s, ref), ep.label ?? ep.tdb);
    }
    pos.report(`P vs jplephem ${body} position km`);
    vel.report(`P vs jplephem ${body} velocity km/s`);
    expect(pos.max).toBeLessThan(TOL.ephemeris.precision.exactKm);
    expect(vel.max).toBeLessThan(TOL.ephemeris.precision.exactKmS);
  });
});

describe('P tier vs JPL DE440, 1900–2100', () => {
  const fx = loadFixture<DeFixture>('de440/barycentric.json');

  it.each(fx.bodies)('%s within 1 m', (body) => {
    const pos = new ErrorStats();
    for (const ep of fx.epochs) {
      const t = makeJD(ep.tdb[0], ep.tdb[1]);
      pos.add(dist3(eph.baryState(body, t), ep.states[body]!), ep.tdb);
    }
    pos.report(`P vs DE440 ${body} position km`);
    expect(pos.max).toBeLessThan(TOL.ephemeris.precision.de440Km);
  });
});

describe('P tier vs Horizons (DE441)', () => {
  const fx = loadFixture<{ sets: VSet[] }>('horizons/planetCentres.json');

  it.each([
    ['Mercury.txt', 'mercury'],
    ['Venus.txt', 'venus'],
    ['Earth.txt', 'earth'],
  ] as const)('%s, 1980–2019', (file, body) => {
    const set = fx.sets.find((s) => s.file === file)!;
    const pos = new ErrorStats();
    for (const [tdb, p] of set.rows) pos.add(dist3(eph.baryState(body, makeJD(...tdb)), p), tdb);
    pos.report(`P vs Horizons ${body} km`);
    expect(pos.max).toBeLessThan(TOL.ephemeris.precision.horizonsKm);
  });

  it('geocentric Moon, 1970–2040', () => {
    const set = fx.sets.find((s) => s.file === 'GeoMoon.txt')!;
    const pos = new ErrorStats();
    for (const [tdb, p] of set.rows) {
      pos.add(dist3(eph.relativeState('moon', 'earth', makeJD(...tdb)), p), tdb);
    }
    pos.report('P vs Horizons geocentric Moon km');
    expect(pos.max).toBeLessThan(TOL.ephemeris.precision.horizonsMoonKm);
  });
});

describe('coverage', () => {
  const chunk = manifest.chunks.find((c) => c.index === 14)!;

  it('the chunks cover 1900–2100', () => {
    expect(manifest.chunks[0]!.startJd).toBeLessThan(makeJD(2415020.5).jd1);
    expect(manifest.chunks.at(-1)!.endJd).toBeGreaterThan(2488069.5);
    expect(de.held()).toEqual(manifest.chunks.map((c) => c.index));
    expect(de.indexAt(makeJD(chunk.startJd))).toBe(14);
    expect(de.indexAt(makeJD(chunk.startJd, -1e-6))).toBe(13);
  });

  it('outside the chunks held, the composite falls back to the B tier', () => {
    const one = createDe440Provider();
    expect(one.indexAt(makeJD(chunk.startJd))).toBeNull();
    one.add(parseDe440Chunk(bytes(chunk.file)));
    const e = createEphemeris(catalog, { precision: [one] });
    const inside = makeJD(chunk.startJd + 100, 0.25);
    expect(e.sourceOf('mars-barycentre', inside).tier).toBe('P');
    expect(e.sourceOf('moon', inside)).toEqual({ provider: 'de440', tier: 'P' });
    // A planet's centre takes its barycentre's tier; a moon keeps its own theory.
    expect(e.sourceOf('jupiter', inside).tier).toBe('P');
    expect(e.sourceOf('io', inside).tier).toBe('B');
    expect(e.sourceOf('mars-barycentre', makeJD(chunk.startJd, -1e-6)).tier).toBe('B');
    expect(e.sourceOf('mars-barycentre', makeJD(chunk.endJd)).tier).toBe('B');
    one.drop(14);
    e.invalidate();
    expect(e.sourceOf('mars-barycentre', inside).tier).toBe('B');
  });

  it('a chunk from elsewhere, or not a chunk, is refused', () => {
    const good = bytes(chunk.file);
    expect(() => parseDe440Chunk(new ArrayBuffer(8))).toThrow('Not a DE440 chunk');
    expect(() => parseDe440Chunk(good.slice(0, good.byteLength - 8))).toThrow('truncated');
    const longer = new Uint8Array(good.byteLength + 8);
    longer.set(new Uint8Array(good));
    expect(() => parseDe440Chunk(longer.buffer)).toThrow('longer');
    const v2 = good.slice(0);
    new DataView(v2).setUint16(4, 2, true);
    expect(() => parseDe440Chunk(v2)).toThrow('version 2');
    // A chunk whose start does not follow from the others' does not fit.
    const moved = good.slice(0);
    new DataView(moved).setFloat64(16, chunk.startJd + 1, true);
    expect(() => de.add(parseDe440Chunk(moved))).toThrow('does not fit');
  });
});
