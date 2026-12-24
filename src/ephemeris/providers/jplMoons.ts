/**
 * Precision tier (P) for the moons: JPL's satellite ephemerides (jup365, sat441, ura111), from
 * the pipeline's chunks (pipeline/src/orrery_pipeline/de/moons.py; ADR-0018).
 *
 * A chunk spans DE440's chunk of the same index (3680 days) and holds, for each of the
 * Galilean moons, Saturn's eight major moons and Uranus's five, its position from its
 * planet's centre: Chebyshev series fitted to JPL's ephemeris, float32, within 1 km of it
 * (tests/accuracy/moons.test.ts). Velocities are the series' derivatives. Uranus's moons are
 * missing from the first and last chunks (ura111 covers 1900–2100).
 *
 * Pure: chunks come in as bytes (`parseMoonChunk`, then `add`). The app fetches them with
 * DE440's (app/precision.ts); `covers` is false where none is held, and the satellite
 * theories stand in there.
 */

import type { JulianDate } from '@/core/time';
import type { BodyId } from '../types';
import { evaluateBlock, parseChebyshevChunk, type ChebyshevChunk, type ChunkFormat } from './de440';
import type { ChunkedProvider } from './chunked';

const MOON_FORMAT: ChunkFormat = {
  magic: 'ORMN',
  version: 1,
  name: 'Moon',
  bytesPerCoefficient: 4,
};

/** Read an ORMN chunk, checking its layout (the pipeline's `decode` is the same). */
export function parseMoonChunk(buffer: ArrayBuffer): ChebyshevChunk {
  return parseChebyshevChunk(buffer, MOON_FORMAT);
}

/** Catalogue ids by NAIF id, with the planet each is reported from. */
const MOONS: ReadonlyMap<BodyId, { naif: number; centre: BodyId }> = new Map([
  ['io', { naif: 501, centre: 'jupiter' }],
  ['europa', { naif: 502, centre: 'jupiter' }],
  ['ganymede', { naif: 503, centre: 'jupiter' }],
  ['callisto', { naif: 504, centre: 'jupiter' }],
  ['mimas', { naif: 601, centre: 'saturn' }],
  ['enceladus', { naif: 602, centre: 'saturn' }],
  ['tethys', { naif: 603, centre: 'saturn' }],
  ['dione', { naif: 604, centre: 'saturn' }],
  ['rhea', { naif: 605, centre: 'saturn' }],
  ['titan', { naif: 606, centre: 'saturn' }],
  ['hyperion', { naif: 607, centre: 'saturn' }],
  ['iapetus', { naif: 608, centre: 'saturn' }],
  ['ariel', { naif: 701, centre: 'uranus' }],
  ['umbriel', { naif: 702, centre: 'uranus' }],
  ['titania', { naif: 703, centre: 'uranus' }],
  ['oberon', { naif: 704, centre: 'uranus' }],
  ['miranda', { naif: 705, centre: 'uranus' }],
]);

export function createJplMoonProvider(): ChunkedProvider<ChebyshevChunk> {
  const chunks = new Map<number, ChebyshevChunk>();
  let origin = NaN;
  let span = NaN;

  const indexAt = (tdb: JulianDate): number | null =>
    Number.isNaN(origin) ? null : Math.floor((tdb.jd1 - origin + tdb.jd2) / span);
  const chunkAt = (tdb: JulianDate): ChebyshevChunk | undefined => {
    const i = indexAt(tdb);
    return i === null ? undefined : chunks.get(i);
  };

  return {
    id: 'jpl-moons',
    tier: 'P',
    centres: new Map([...MOONS].map(([id, m]) => [id, m.centre])),
    covers(body, tdb) {
      const moon = MOONS.get(body);
      return moon !== undefined && chunkAt(tdb)?.blocks.has(moon.naif) === true;
    },
    state(body, tdb, out) {
      const chunk = chunkAt(tdb)!;
      evaluateBlock(chunk.blocks.get(MOONS.get(body)!.naif)!, chunk.startJd, tdb, 1, out);
    },
    add(chunk) {
      const start = chunk.startJd - chunk.index * chunk.spanDays;
      if (Number.isNaN(origin)) {
        origin = start;
        span = chunk.spanDays;
      } else if (start !== origin || chunk.spanDays !== span) {
        throw new Error(`Moon chunk ${chunk.index} does not fit the chunks held`);
      }
      // A chunk may lack a moon its ephemeris does not cover throughout (ura111 runs
      // 1900–2100); nothing else may be in it.
      const known = new Set([...MOONS.values()].map((m) => m.naif));
      for (const naif of chunk.blocks.keys()) {
        if (!known.has(naif)) throw new Error(`Moon chunk holds unknown NAIF ${naif}`);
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
