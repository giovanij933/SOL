/**
 * ICRF ↔ galactic coordinates (the Hipparcos definition, as ERFA's `icrs2g` applies it; the
 * matrix is generated from ERFA: pipeline/src/orrery_pipeline/tables/galactic.py). The ICRS
 * and the ICRF axes are the same to well below what any map of the sky resolves.
 */

import { apply, applyTranspose } from '../math/mat3';
import type { Vec3 } from '../math/vec3';
import { ICRS_TO_GALACTIC } from './generated/galactic';

export { ICRS_TO_GALACTIC };

export function icrfToGalactic(v: Vec3): Vec3 {
  return apply(ICRS_TO_GALACTIC, v);
}

export function galacticToIcrf(v: Vec3): Vec3 {
  return applyTranspose(ICRS_TO_GALACTIC, v);
}
