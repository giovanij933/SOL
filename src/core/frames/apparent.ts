/**
 * Apparent-place corrections: stellar aberration and gravitational light deflection.
 * Algorithms: IAU SOFA `iauAb` and `iauLd`.
 */

import { add, cross, dot, normalize, scale, type Vec3 } from '../math/vec3';
import { C_KM_S, AU_KM } from '../units/constants';

/** Schwarzschild radius of the Sun in AU (SOFA ERFA_SRS). */
const SRS_AU = 1.97412574336e-8;

/**
 * Relativistic aberration (SOFA iauAb).
 * @param p natural direction to the source (unit vector, BCRS axes)
 * @param vObsKmS observer barycentric velocity, km/s
 * @param sunDistAu observer–Sun distance in AU (for the tiny gravitational term)
 */
export function aberration(p: Vec3, vObsKmS: Vec3, sunDistAu = 1): Vec3 {
  const v = scale(vObsKmS, 1 / C_KM_S);
  const v2 = dot(v, v);
  const bm1 = Math.sqrt(1 - v2);
  const pdv = dot(p, v);
  const w1 = 1 + pdv / (1 + bm1);
  const w2 = SRS_AU / sunDistAu;
  const q: Vec3 = [
    p[0] * bm1 + w1 * v[0] + w2 * (v[0] - pdv * p[0]),
    p[1] * bm1 + w1 * v[1] + w2 * (v[1] - pdv * p[1]),
    p[2] * bm1 + w1 * v[2] + w2 * (v[2] - pdv * p[2]),
  ];
  return normalize(q);
}

/**
 * Light deflection by one body (SOFA iauLd).
 * @param bm mass in solar masses (1 for the Sun)
 * @param p direction observer → source (unit)
 * @param q direction body → source (unit)
 * @param e direction body → observer (unit)
 * @param emKm distance body → observer, km
 */
export function lightDeflection(
  bm: number,
  p: Vec3,
  q: Vec3,
  e: Vec3,
  emKm: number,
  dlim = 1e-9,
): Vec3 {
  const qpe = add(q, e);
  const qdqpe = dot(q, qpe);
  const w = (bm * SRS_AU) / (emKm / AU_KM) / Math.max(qdqpe, dlim);
  const eq = cross(e, q);
  const peq = cross(p, eq);
  return normalize([p[0] + w * peq[0], p[1] + w * peq[1], p[2] + w * peq[2]]);
}
