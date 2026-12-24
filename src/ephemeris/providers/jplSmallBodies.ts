/**
 * Precision tier (P) for the asteroids, dwarf planets beyond Neptune and comets: Chebyshev
 * fits to JPL Horizons, from the pipeline's chunks
 * (pipeline/src/orrery_pipeline/de/smallbodies.py; ADR-0019).
 *
 * Horizons integrates each body's own orbit solution with the planets and large asteroids,
 * and a comet's non-gravitational forces with it; the two-body orbits of the K tier ignore
 * all of that. A chunk spans DE440's chunk of the same index (3680 days) and holds, for each
 * body, its position from the Sun's centre in one or more segments that tile the chunk, each
 * of uniform records (short near a small perihelion or a close approach), float64, within
 * 1 km of Horizons (tests/accuracy/smallBodies.test.ts). Velocities are the series'
 * derivatives.
 *
 * Pure: chunks come in as bytes (`parseSmallBodyChunk`, then `add`). The app fetches them
 * with DE440's (app/precision.ts); `covers` is false where none is held, and the two-body
 * orbits stand in there.
 */

import type { JulianDate } from '@/core/time';
import type { BodyId } from '../types';
import { evaluateBlock, type ChebyshevBlock } from './de440';
import type { ChunkedProvider } from './chunked';

const HEADER_BYTES = 40;
const BLOCK_BYTES = 32;

/** One segment of a body's records: from `offsetDays` after the chunk's start. */
export interface SmallBodySegment extends ChebyshevBlock {
  readonly offsetDays: number;
}

export interface SmallBodyChunk {
  readonly index: number;
  readonly startJd: number;
  readonly spanDays: number;
  /** The fit's tolerance, km. */
  readonly toleranceKm: number;
  /** By SPK-ID, each body's segments in time order, tiling the chunk. */
  readonly bodies: ReadonlyMap<number, readonly SmallBodySegment[]>;
}

/** Read an ORSB chunk, checking its layout (the pipeline's `decode` is the same). */
export function parseSmallBodyChunk(buffer: ArrayBuffer): SmallBodyChunk {
  const view = new DataView(buffer);
  if (buffer.byteLength < HEADER_BYTES) throw new Error('Small-body chunk is truncated');
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== 'ORSB') throw new Error('Not a small-body chunk');
  if (view.getUint16(4, true) !== 1) throw new Error('Unsupported small-body chunk version');
  const count = view.getUint16(6, true);
  const index = view.getUint32(8, true);
  const startJd = view.getFloat64(16, true);
  const spanDays = view.getFloat64(24, true);
  const toleranceKm = view.getFloat64(32, true);
  let at = HEADER_BYTES + count * BLOCK_BYTES;
  if (buffer.byteLength < at) throw new Error('Small-body chunk is truncated');
  const bodies = new Map<number, SmallBodySegment[]>();
  for (let i = 0; i < count; i++) {
    const h = HEADER_BYTES + i * BLOCK_BYTES;
    const target = view.getInt32(h, true);
    const centre = view.getInt32(h + 4, true);
    const n = view.getUint32(h + 8, true);
    const records = view.getUint32(h + 12, true);
    const intervalDays = view.getFloat64(h + 16, true);
    const offsetDays = view.getFloat64(h + 24, true);
    const length = records * 3 * n;
    if (at + 8 * length > buffer.byteLength) throw new Error('Small-body chunk is truncated');
    // Copied: the records start at multiples of 8 only by the layout's arithmetic.
    const data = new Float64Array(buffer.slice(at, at + 8 * length));
    at += 8 * length;
    const list = bodies.get(target) ?? [];
    list.push({ target, centre, n, records, intervalDays, offsetDays, data });
    bodies.set(target, list);
  }
  if (at !== buffer.byteLength) throw new Error('Small-body chunk longer than its layout');
  for (const [target, list] of bodies) {
    let end = 0;
    for (const s of list) {
      if (s.offsetDays !== end) throw new Error(`Small-body chunk: SPK-ID ${target} has a gap`);
      end = s.offsetDays + s.records * s.intervalDays;
    }
    if (end !== spanDays) throw new Error(`Small-body chunk: SPK-ID ${target} does not tile`);
  }
  return { index, startJd, spanDays, toleranceKm, bodies };
}

/** Catalogue ids by SPK-ID (JPL's small-body database), all reported from the Sun. */
const BODIES: ReadonlyMap<BodyId, number> = new Map([
  ['ceres', 20000001],
  ['pallas', 20000002],
  ['juno', 20000003],
  ['vesta', 20000004],
  ['bennu', 20101955],
  ['eris', 20136199],
  ['haumea', 20136108],
  ['makemake', 20136472],
  ['halley', 1000036],
  ['hale-bopp', 1000132],
  ['hyakutake', 1000131],
  ['neowise', 1003667],
  ['oumuamua', 50788063],
  ['borisov', 1003639],
  ['3i-atlas', 1004083],
]);

export function createJplSmallBodyProvider(): ChunkedProvider<SmallBodyChunk> {
  const chunks = new Map<number, SmallBodyChunk>();
  let origin = NaN;
  let span = NaN;

  const indexAt = (tdb: JulianDate): number | null =>
    Number.isNaN(origin) ? null : Math.floor((tdb.jd1 - origin + tdb.jd2) / span);
  const chunkAt = (tdb: JulianDate): SmallBodyChunk | undefined => {
    const i = indexAt(tdb);
    return i === null ? undefined : chunks.get(i);
  };

  return {
    id: 'jpl-small-bodies',
    tier: 'P',
    centres: new Map([...BODIES.keys()].map((id) => [id, 'sun'])),
    covers(body, tdb) {
      const spk = BODIES.get(body);
      return spk !== undefined && chunkAt(tdb)?.bodies.has(spk) === true;
    },
    state(body, tdb, out) {
      const chunk = chunkAt(tdb)!;
      const segments = chunk.bodies.get(BODIES.get(body)!)!;
      const day = tdb.jd1 - chunk.startJd + tdb.jd2;
      let s = segments[0]!;
      for (const seg of segments) if (seg.offsetDays <= day) s = seg;
      // Offsets are whole days: the segment's start stays exact, as the chunk's does.
      evaluateBlock(s, chunk.startJd + s.offsetDays, tdb, 1, out);
    },
    add(chunk) {
      const start = chunk.startJd - chunk.index * chunk.spanDays;
      if (Number.isNaN(origin)) {
        origin = start;
        span = chunk.spanDays;
      } else if (start !== origin || chunk.spanDays !== span) {
        throw new Error(`Small-body chunk ${chunk.index} does not fit the chunks held`);
      }
      const known = new Set(BODIES.values());
      for (const [spk, segments] of chunk.bodies) {
        if (!known.has(spk)) throw new Error(`Small-body chunk holds unknown SPK-ID ${spk}`);
        if (segments.some((s) => s.centre !== 10)) {
          throw new Error(`Small-body chunk: SPK-ID ${spk} is not from the Sun`);
        }
      }
      chunks.set(chunk.index, chunk);
    },
    drop(index) {
      chunks.delete(index);
    },
    held() {
      return [...chunks.keys()].sort((a, b) => a - b);
    },
    indexAt,
  };
}
