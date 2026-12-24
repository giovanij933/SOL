/** A provider fed with chunks of a time span (DE440's planets, JPL's moons): app/precision.ts. */

import type { JulianDate } from '@/core/time';
import type { EphemerisProvider } from '../types';

export interface ChunkedProvider<C extends { readonly index: number }> extends EphemerisProvider {
  /** Make a chunk's span available; it replaces a chunk with the same index. */
  add(chunk: C): void;
  /** Forget a chunk (the app keeps a few). */
  drop(index: number): void;
  /** Indices of the chunks held. */
  held(): number[];
  /**
   * The index of the chunk an instant falls in, counted as the chunks count, once one chunk
   * has given the layout; null before.
   */
  indexAt(tdb: JulianDate): number | null;
}
