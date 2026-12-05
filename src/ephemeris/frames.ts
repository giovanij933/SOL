/**
 * Frame and unit helpers shared by ephemeris providers.
 */

import { DEG } from '@/core/math/angles';
import { chain, rotX, rotZ, type Mat3 } from '@/core/math/mat3';
import { AU_KM } from '@/core/units/constants';
import type { State6 } from './types';

/**
 * VSOP87 (dynamical ecliptic and equinox J2000) → FK5/J2000 equatorial, from vsop87.doc:
 * X_FK5 = Rz(ψ)·Rx(ε)·X_VSOP87 in the vector-rotation sense, with ψ = −0.0000275° and
 * ε = 23.4392803055556°. FK5 and ICRF differ by ~20 mas, far below satellite-theory errors.
 *
 * In SOFA's frame-rotation convention (mat3.rotX rotates the frame), the vector rotation by
 * +ε is rotX(−ε).
 */
export const VSOP87_TO_ICRF: Mat3 = chain(rotZ(0.0000275 * DEG), rotX(-23.4392803055556 * DEG));

const AU_PER_DAY_TO_KM_S = AU_KM / 86400;

/** Convert an AU, AU/day state to km, km/s in place. */
export function auDayToKm(s: State6): void {
  for (let i = 0; i < 3; i++) s[i] = s[i]! * AU_KM;
  for (let i = 3; i < 6; i++) s[i] = s[i]! * AU_PER_DAY_TO_KM_S;
}

/** Apply a row-major 3×3 matrix to position and velocity of a state, in place. */
export function rotateState(m: ArrayLike<number>, s: State6): void {
  for (let off = 0; off < 6; off += 3) {
    const x = s[off]!;
    const y = s[off + 1]!;
    const z = s[off + 2]!;
    s[off] = m[0]! * x + m[1]! * y + m[2]! * z;
    s[off + 1] = m[3]! * x + m[4]! * y + m[5]! * z;
    s[off + 2] = m[6]! * x + m[7]! * y + m[8]! * z;
  }
}
