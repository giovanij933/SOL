/**
 * The belt files (`public/data/belts-*.bin`, written by
 * pipeline/src/orrery_pipeline/data/belts.py, format in ARCHITECTURE.md): one epoch of
 * osculation, then per orbit a float32 semi-major axis and six 16-bit fields, laid out as the
 * vertex attributes the renderer uploads (render/belts.ts). Decoding makes views into the
 * buffer, no copies.
 */

import { makeJD, type JulianDate } from '@/core/time';

/** Orbit classes, in the order of their codes (see the pipeline's docstring). */
export const BELT_CLASSES = [
  'main-belt',
  'near-earth',
  'hilda',
  'trojan',
  'centaur',
  'trans-neptunian',
  'other',
] as const;
export type BeltClass = (typeof BELT_CLASSES)[number];

const MAGIC = 'ORBL';
const HEADER_BYTES = 24;
const RECORD_BYTES = 16;
/** Ω, ω and M are stored in steps of 2π/65536 (20″). */
export const ANGLE_STEP = (2 * Math.PI) / 65536;

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export interface BeltOrbits {
  readonly count: number;
  /** Epoch of osculation of every orbit (TT). */
  readonly epoch: JulianDate;
  /** Semi-major axis, au, per orbit. */
  readonly a: Float32Array;
  /** Four per orbit: e·65535, i/π·65535, then Ω and ω in steps of 2π/65536. */
  readonly elements: Uint16Array;
  /** Two per orbit: M at the epoch in steps of 2π/65536, then (H + 2)·8 << 8 | class. */
  readonly anomalyStyle: Uint16Array;
}

export function decodeBelt(buf: ArrayBuffer): BeltOrbits {
  if (buf.byteLength < HEADER_BYTES) throw new Error('Not a belt file');
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== MAGIC) throw new Error('Not a belt file');
  const dv = new DataView(buf);
  const version = dv.getUint16(4, true);
  if (version !== 1) throw new Error(`Unsupported belt file version ${version}`);
  const n = dv.getUint32(8, true);
  if (buf.byteLength !== HEADER_BYTES + RECORD_BYTES * n) {
    throw new Error('Belt file size does not match its count');
  }
  // Typed-array views read in the platform's byte order; every platform a browser runs on
  // is little-endian, as the file is.
  if (!LITTLE_ENDIAN) throw new Error('Belt files need a little-endian platform');
  return {
    count: n,
    epoch: makeJD(dv.getFloat64(16, true)),
    a: new Float32Array(buf, HEADER_BYTES, n),
    elements: new Uint16Array(buf, HEADER_BYTES + 4 * n, 4 * n),
    anomalyStyle: new Uint16Array(buf, HEADER_BYTES + 12 * n, 2 * n),
  };
}

/** One orbit's elements as the GPU decodes them. Angles in radians, ecliptic J2000. */
export interface BeltElements {
  /** Semi-major axis, au. */
  readonly aAu: number;
  readonly e: number;
  /** Inclination, longitude of the ascending node, argument of perihelion. */
  readonly i: number;
  readonly node: number;
  readonly peri: number;
  /** Mean anomaly at the epoch. */
  readonly m0: number;
  /** Absolute magnitude, to ⅛ mag. */
  readonly h: number;
  /** Index into BELT_CLASSES. */
  readonly cls: number;
}

export function beltElements(b: BeltOrbits, k: number): BeltElements {
  const el = b.elements;
  const packed = b.anomalyStyle[2 * k + 1]!;
  return {
    aAu: b.a[k]!,
    e: el[4 * k]! / 65535,
    i: (el[4 * k + 1]! / 65535) * Math.PI,
    node: el[4 * k + 2]! * ANGLE_STEP,
    peri: el[4 * k + 3]! * ANGLE_STEP,
    m0: b.anomalyStyle[2 * k]! * ANGLE_STEP,
    h: (packed >> 8) / 8 - 2,
    cls: packed & 0xff,
  };
}
