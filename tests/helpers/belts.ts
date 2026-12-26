/** The belt reference fixture (tests/fixtures/belts/reference.json) as the app decodes it. */
import { readFileSync } from 'node:fs';
import { decodeBelt, type BeltOrbits } from '@/core/belts';
import { loadFixture } from './fixtures';

export interface BeltReference {
  epochJdTt: number;
  ids: string[];
  numbers: number[];
  classes: string[];
  /** The MPC's unquantised elements (au, degrees). */
  elements: {
    aAu: number;
    e: number;
    iDeg: number;
    nodeDeg: number;
    periDeg: number;
    mDeg: number;
    h: number;
  }[];
  /** An ORBL file, base64. */
  data: string;
}

export function referenceOrbits(): { ref: BeltReference; orbits: BeltOrbits } {
  const ref = loadFixture<BeltReference>('belts/reference.json');
  const bytes = Buffer.from(ref.data, 'base64');
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { ref, orbits: decodeBelt(buf) };
}

/** A shipped tier, `public/data/belts-<k>.bin`. */
export function shippedTier(k: number): BeltOrbits {
  const b = readFileSync(new URL(`../../public/data/belts-${k}.bin`, import.meta.url));
  return decodeBelt(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
