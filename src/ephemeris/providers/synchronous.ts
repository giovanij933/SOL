/**
 * Satellites on near-circular orbits whose position follows from an IAU rotation model.
 *
 * - Charon: the IAU defines Pluto's prime meridian as the mean sub-Charon meridian, and the
 *   Pluto–Charon pair is doubly synchronous with e < 5·10⁻⁵ (Brozović et al. 2015). So
 *   Charon − Pluto = a · (Pluto's prime-meridian unit vector).
 * - Triton: synchronous, e ≈ 1.6·10⁻⁵ (Jacobson 2009); its prime meridian is the mean
 *   sub-Neptune meridian, and the WGCCRE W(t) series (N7 terms) encodes its orbit's
 *   precession. So Triton − Neptune = −a · (Triton's prime-meridian unit vector).
 *
 * Accuracy is set by the series truncation (0.01° ≈ 60 km at Triton) and the neglected
 * eccentricity; it is checked against JPL through Neptune's reflex motion (satellites.test).
 */

import { evaluateRotation, primeMeridianIcrf, type RotationModel } from '@/core/frames/iauRotation';
import { daysSinceJ2000, jdValue } from '@/core/time';
import type { BodyId, EphemerisProvider, State6 } from '../types';

export interface SynchronousSatellite {
  readonly id: BodyId;
  /** The body it orbits (state is relative to this body's centre). */
  readonly centre: BodyId;
  /** Rotation model whose prime meridian defines the direction. */
  readonly model: RotationModel;
  /** +1: the model's prime meridian points at the satellite (Pluto → Charon);
   *  −1: it points from the satellite to the centre (Triton → Neptune). */
  readonly sign: 1 | -1;
  /** Orbit radius, km. */
  readonly distanceKm: number;
}

/** Central-difference half-step for velocities, days (60 s). */
const H_DAYS = 60 / 86400;

function position(sat: SynchronousSatellite, d: number, out: State6, offset: number): void {
  const u = primeMeridianIcrf(evaluateRotation(sat.model, d));
  const s = sat.sign * sat.distanceKm;
  out[offset] = s * u[0];
  out[offset + 1] = s * u[1];
  out[offset + 2] = s * u[2];
}

export function createSynchronousProvider(
  satellites: readonly SynchronousSatellite[],
): EphemerisProvider {
  const byId = new Map(satellites.map((s) => [s.id, s]));
  const centres = new Map<BodyId, BodyId>(satellites.map((s) => [s.id, s.centre]));
  const tmp = new Float64Array(6);
  return {
    id: 'synchronous-rotation',
    tier: 'M',
    centres,
    covers: (body, tdb) => byId.has(body) && Math.abs(jdValue(tdb) - 2451545) < 146100,
    state(body, tdb, out) {
      const sat = byId.get(body)!;
      const d = daysSinceJ2000(tdb);
      position(sat, d, out, 0);
      position(sat, d - H_DAYS, tmp, 0);
      position(sat, d + H_DAYS, tmp, 3);
      for (let i = 0; i < 3; i++) out[3 + i] = (tmp[3 + i]! - tmp[i]!) / (2 * H_DAYS * 86400);
    },
  };
}
