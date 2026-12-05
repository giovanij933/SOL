/**
 * Kepler tier (K): two-body propagation of osculating elements with universal variables.
 *
 * Used for asteroids, dwarf planets beyond Pluto and comets (including hyperbolic ones).
 * Error grows with |t − epoch| because planetary perturbations are ignored; the catalogue
 * records each element set's epoch, and the accuracy tests document the growth.
 */

import { daysBetween } from '@/core/time';
import { perihelionState, type CometaryElements } from '../kepler/elements';
import { propagateUniversal } from '../kepler/universal';
import type { BodyId, EphemerisProvider } from '../types';

export interface KeplerBody {
  readonly id: BodyId;
  /** Central body the elements refer to (usually `sun`). */
  readonly centre: BodyId;
  readonly elements: CometaryElements;
  /** Optional validity window (TDB JD); outside it the provider declines. */
  readonly validJd?: readonly [number, number];
}

export function createKeplerProvider(bodies: readonly KeplerBody[]): EphemerisProvider {
  const byId = new Map<BodyId, { body: KeplerBody; peri: Float64Array }>(
    bodies.map((b) => [b.id, { body: b, peri: perihelionState(b.elements) }]),
  );
  const centres = new Map<BodyId, BodyId>(bodies.map((b) => [b.id, b.centre]));
  return {
    id: 'kepler',
    tier: 'K',
    centres,
    covers(body, tdb) {
      const entry = byId.get(body);
      if (!entry) return false;
      const w = entry.body.validJd;
      if (!w) return true;
      const jd = tdb.jd1 + tdb.jd2;
      return jd >= w[0] && jd <= w[1];
    },
    state(body, tdb, out) {
      const { body: b, peri } = byId.get(body)!;
      const dt = daysBetween(tdb, b.elements.tp) * 86400;
      propagateUniversal(peri, dt, b.elements.mu, out);
    },
  };
}
