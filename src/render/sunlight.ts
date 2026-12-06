/**
 * The Sun as seen from a body: its direction in the body's frame and its angular radius,
 * from true (unscaled) positions, so phase angles, shadows and colours are physical whatever
 * the display scale. Shared by the layers that light a body (bodies, rings, atmospheres,
 * clouds).
 */

import type { Vector3 } from 'three';
import type { Mat3 } from '@/core/math/mat3';
import { SUN_RADIUS_KM } from '@/core/units/constants';
import { sunlightAt } from '@/sim/exposure';
import type { BodyRuntime } from '@/sim/world';

/**
 * Write the unit vector from `rt` towards `sun`, in the frame `R` rotates ICRF into, to
 * `out`; return the Sun's angular radius seen from `rt` (radians), or NaN (and leave `out`
 * unchanged) when there is no usable Sun.
 */
export function sunFromBody(
  rt: BodyRuntime,
  sun: BodyRuntime | null,
  R: Mat3,
  out: Vector3,
): number {
  if (!sun || sun === rt || !sun.available) return NaN;
  const s = rt.state;
  const ss = sun.state;
  const lx = ss[0]! - s[0]!;
  const ly = ss[1]! - s[1]!;
  const lz = ss[2]! - s[2]!;
  const n = Math.hypot(lx, ly, lz);
  out.set(
    (R[0] * lx + R[1] * ly + R[2] * lz) / n,
    (R[3] * lx + R[4] * ly + R[5] * lz) / n,
    (R[6] * lx + R[7] * ly + R[8] * lz) / n,
  );
  const radius = sun.meanRadiusKm > 0 ? sun.meanRadiusKm : SUN_RADIUS_KM;
  return Math.asin(Math.min(radius / n, 1));
}

/**
 * Sunlight at `rt` relative to 1 au (true distance), or 1 when there is no usable Sun (the
 * Sun itself; a catalogue without one).
 */
export function sunlightOn(rt: BodyRuntime, sun: BodyRuntime | null): number {
  if (!sun || sun === rt || !sun.available) return 1;
  const s = rt.state;
  const ss = sun.state;
  return sunlightAt(Math.hypot(ss[0]! - s[0]!, ss[1]! - s[1]!, ss[2]! - s[2]!));
}
