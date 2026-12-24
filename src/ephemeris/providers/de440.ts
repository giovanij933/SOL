/**
 * Precision tier (P): JPL DE440, from the pipeline's chunks (ADR-0003;
 * pipeline/src/orrery_pipeline/de/chunks.py).
 *
 * A chunk holds 3680 days of DE440's own Chebyshev records, exact float64 copies, for the Sun,
 * Mercury, Venus, the Earth–Moon barycentre (EMB), the Moon from the EMB and the Mars to Pluto
 * system barycentres. Earth and the geocentric Moon follow from the Moon by DE440's Earth–Moon
 * mass ratio (DE440's own Earth segment is that product to 1e-12 km). Evaluation is
 * jplephem's: the record that holds the instant (the later one on an edge), its Chebyshev
 * series for x, y and z and their derivatives. It matches jplephem to 1 mm
 * (tests/accuracy/precision.test.ts).
 *
 * Pure: chunks come in as bytes (`parseDe440Chunk`, then `add`). The app fetches them as the
 * clock needs them (app/precision.ts); `covers` is false where none is loaded, and the
 * composite falls back to the B tier there.
 */

import type { JulianDate } from '@/core/time';
import type { BodyId, State6 } from '../types';
import type { ChunkedProvider } from './chunked';

const DAY_S = 86400;
const HEADER_BYTES = 40;
const BODY_BYTES = 24;

/** One body's records: data[record][x, y, z][k], km. */
export interface ChebyshevBlock {
  readonly target: number;
  readonly centre: number;
  /** Coefficients per axis. */
  readonly n: number;
  readonly records: number;
  readonly intervalDays: number;
  readonly data: Float64Array | Float32Array;
}

export type De440Block = ChebyshevBlock;

/** A chunk's header and blocks, in either layout (DE440's float64 "ORDE", the moons' float32 "ORMN"). */
export interface ChebyshevChunk {
  /** Chunks count from DE440's start, every `spanDays`. */
  readonly index: number;
  /** TDB Julian date of the first record. */
  readonly startJd: number;
  readonly spanDays: number;
  /** The header's last number: DE440's Earth–Moon mass ratio, or the moons' fit tolerance (km). */
  readonly extra: number;
  /** By NAIF target. */
  readonly blocks: ReadonlyMap<number, ChebyshevBlock>;
}

export interface De440Chunk extends ChebyshevChunk {
  /** DE440's Earth–Moon mass ratio. */
  readonly emrat: number;
}

export interface ChunkFormat {
  readonly magic: string;
  readonly version: number;
  /** For messages: "DE440", "Moon". */
  readonly name: string;
  readonly bytesPerCoefficient: 4 | 8;
}

const DE440_FORMAT: ChunkFormat = {
  magic: 'ORDE',
  version: 1,
  name: 'DE440',
  bytesPerCoefficient: 8,
};

/** Read a chunk of either layout, checking it (the pipeline's `decode`s are the same). */
export function parseChebyshevChunk(buffer: ArrayBuffer, format: ChunkFormat): ChebyshevChunk {
  const { name, bytesPerCoefficient: size } = format;
  const view = new DataView(buffer);
  if (buffer.byteLength < HEADER_BYTES) throw new Error(`Not a ${name} chunk`);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== format.magic) throw new Error(`Not a ${name} chunk`);
  const version = view.getUint16(4, true);
  if (version !== format.version) throw new Error(`Unsupported ${name} chunk version ${version}`);
  const count = view.getUint16(6, true);
  const index = view.getUint32(8, true);
  const startJd = view.getFloat64(16, true);
  const spanDays = view.getFloat64(24, true);
  const extra = view.getFloat64(32, true);
  const blocks = new Map<number, ChebyshevBlock>();
  let offset = HEADER_BYTES + count * BODY_BYTES;
  for (let i = 0; i < count; i++) {
    const at = HEADER_BYTES + i * BODY_BYTES;
    const target = view.getInt32(at, true);
    const centre = view.getInt32(at + 4, true);
    const n = view.getUint32(at + 8, true);
    const records = view.getUint32(at + 12, true);
    const intervalDays = view.getFloat64(at + 16, true);
    const length = records * 3 * n;
    if (offset + size * length > buffer.byteLength) throw new Error(`${name} chunk is truncated`);
    if (records * intervalDays !== spanDays) throw new Error(`${name} chunk records do not tile`);
    // Copied through the DataView: little-endian whatever the platform, and aligned.
    const data = size === 8 ? new Float64Array(length) : new Float32Array(length);
    if (size === 8)
      for (let k = 0; k < length; k++) data[k] = view.getFloat64(offset + 8 * k, true);
    else for (let k = 0; k < length; k++) data[k] = view.getFloat32(offset + 4 * k, true);
    blocks.set(target, { target, centre, n, records, intervalDays, data });
    offset += size * length;
  }
  if (offset !== buffer.byteLength) throw new Error(`${name} chunk is longer than its layout`);
  return { index, startJd, spanDays, extra, blocks };
}

/** Read an ORDE chunk, checking its layout (the pipeline's `decode` is the same). */
export function parseDe440Chunk(buffer: ArrayBuffer): De440Chunk {
  const chunk = parseChebyshevChunk(buffer, DE440_FORMAT);
  return { ...chunk, emrat: chunk.extra };
}

/**
 * Write the state (km, km/s) of a block from its centre into `out`, times `scale`.
 * The fraction of the day is added last, to a number smaller than a record, as jplephem does:
 * added to thousands of days it would be rounded to 35 ns, 2 mm of Mercury's motion.
 */
export function evaluateBlock(
  b: ChebyshevBlock,
  startJd: number,
  tdb: JulianDate,
  scale: number,
  out: State6,
): void {
  const whole = tdb.jd1 - startJd; // exact (Sterbenz)
  const record = Math.min(
    Math.max(Math.floor((whole + tdb.jd2) / b.intervalDays), 0),
    b.records - 1,
  );
  const s = (2 * (whole - record * b.intervalDays + tdb.jd2)) / b.intervalDays - 1;
  const { n, data } = b;
  const base = record * 3 * n;
  // T_k(s) and dT_k/ds by their recurrences, summed per axis in order of k.
  let x = data[base]!;
  let y = data[base + n]!;
  let z = data[base + 2 * n]!;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  if (n > 1) {
    x += data[base + 1]! * s;
    y += data[base + n + 1]! * s;
    z += data[base + 2 * n + 1]! * s;
    vx = data[base + 1]!;
    vy = data[base + n + 1]!;
    vz = data[base + 2 * n + 1]!;
  }
  let t0 = 1;
  let t1 = s;
  let d0 = 0;
  let d1 = 1;
  for (let k = 2; k < n; k++) {
    const t2 = 2 * s * t1 - t0;
    const d2 = 2 * t1 + 2 * s * d1 - d0;
    const cx = data[base + k]!;
    const cy = data[base + n + k]!;
    const cz = data[base + 2 * n + k]!;
    x += cx * t2;
    y += cy * t2;
    z += cz * t2;
    vx += cx * d2;
    vy += cy * d2;
    vz += cz * d2;
    t0 = t1;
    t1 = t2;
    d0 = d1;
    d1 = d2;
  }
  const perSecond = (2 / b.intervalDays / DAY_S) * scale;
  out[0] = x * scale;
  out[1] = y * scale;
  out[2] = z * scale;
  out[3] = vx * perSecond;
  out[4] = vy * perSecond;
  out[5] = vz * perSecond;
}

interface Source {
  readonly centre: BodyId;
  /** NAIF target of the stored segment. */
  readonly target: number;
  /** The segment's multiple, from DE440's Earth–Moon mass ratio: 1 but for Earth and the Moon. */
  readonly scale: (emrat: number) => number;
}

const ONE = (): number => 1;

/** Catalogue ids, each from a stored segment (chunks.py SEGMENTS). */
const SOURCES = new Map<BodyId, Source>([
  ['sun', { centre: 'ssb', target: 10, scale: ONE }],
  ['mercury', { centre: 'ssb', target: 1, scale: ONE }],
  ['venus', { centre: 'ssb', target: 2, scale: ONE }],
  ['emb', { centre: 'ssb', target: 3, scale: ONE }],
  // Earth from the EMB is −1/EMRAT of the Moon from the EMB; the Moon from Earth, 1 + 1/EMRAT.
  ['earth', { centre: 'emb', target: 301, scale: (emrat) => -1 / emrat }],
  ['moon', { centre: 'earth', target: 301, scale: (emrat) => 1 + 1 / emrat }],
  ['mars-barycentre', { centre: 'ssb', target: 4, scale: ONE }],
  ['jupiter-barycentre', { centre: 'ssb', target: 5, scale: ONE }],
  ['saturn-barycentre', { centre: 'ssb', target: 6, scale: ONE }],
  ['uranus-barycentre', { centre: 'ssb', target: 7, scale: ONE }],
  ['neptune-barycentre', { centre: 'ssb', target: 8, scale: ONE }],
  ['pluto-barycentre', { centre: 'ssb', target: 9, scale: ONE }],
]);

export type De440Provider = ChunkedProvider<De440Chunk>;

export function createDe440Provider(): De440Provider {
  const chunks = new Map<number, De440Chunk>();
  /** DE440's start and the span, from the first chunk added. */
  let origin = NaN;
  let span = NaN;

  const indexAt = (tdb: JulianDate): number | null =>
    Number.isNaN(origin) ? null : Math.floor((tdb.jd1 - origin + tdb.jd2) / span);
  const chunkAt = (tdb: JulianDate): De440Chunk | undefined => {
    const i = indexAt(tdb);
    return i === null ? undefined : chunks.get(i);
  };

  return {
    id: 'de440',
    tier: 'P',
    centres: new Map([...SOURCES].map(([id, s]) => [id, s.centre])),
    covers(body, tdb) {
      return SOURCES.has(body) && chunkAt(tdb) !== undefined;
    },
    state(body, tdb, out) {
      const source = SOURCES.get(body)!;
      const chunk = chunkAt(tdb)!;
      evaluateBlock(
        chunk.blocks.get(source.target)!,
        chunk.startJd,
        tdb,
        source.scale(chunk.emrat),
        out,
      );
    },
    add(chunk) {
      const start = chunk.startJd - chunk.index * chunk.spanDays;
      if (Number.isNaN(origin)) {
        origin = start;
        span = chunk.spanDays;
      } else if (start !== origin || chunk.spanDays !== span) {
        throw new Error(`DE440 chunk ${chunk.index} does not fit the chunks held`);
      }
      for (const { target } of SOURCES.values()) {
        if (!chunk.blocks.has(target)) throw new Error(`DE440 chunk lacks NAIF ${target}`);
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
