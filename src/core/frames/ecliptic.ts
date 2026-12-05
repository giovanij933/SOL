/**
 * ICRF (≈ J2000 mean equator) ↔ ecliptic J2000, as used by JPL Horizons and SPICE
 * `ECLIPJ2000` (obliquity 84381.448″).
 */

import { ARCSEC } from '../math/angles';
import { apply, applyTranspose, rotX, type Mat3 } from '../math/mat3';
import type { Vec3 } from '../math/vec3';
import { OBLIQUITY_J2000_ARCSEC } from '../units/constants';

/** ICRF → ecliptic J2000 rotation. */
export const ICRF_TO_ECLIPTIC: Mat3 = rotX(OBLIQUITY_J2000_ARCSEC * ARCSEC);

export function icrfToEcliptic(v: Vec3): Vec3 {
  return apply(ICRF_TO_ECLIPTIC, v);
}

export function eclipticToIcrf(v: Vec3): Vec3 {
  return applyTranspose(ICRF_TO_ECLIPTIC, v);
}
