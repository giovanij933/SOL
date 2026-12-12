/**
 * Unit quaternions for interpolating orientations: a camera's frame (forward, up) to and
 * from a quaternion, and spherical linear interpolation between two.
 *
 * Convention: [x, y, z, w], rotating the reference frame (forward −z, up +y, right +x, as a
 * camera looks) onto the camera's.
 */

import { cross, normalize, type Vec3 } from './vec3';

export type Quat = readonly [number, number, number, number];

/** The rotation taking the reference camera frame to one looking along `forward` with `up`. */
export function quatFromFrame(forward: Vec3, up: Vec3): Quat {
  const f = normalize(forward);
  const r = normalize(cross(f, up));
  const u = cross(r, f);
  // Columns of the rotation matrix: right, up, back (−forward).
  const m00 = r[0];
  const m01 = u[0];
  const m02 = -f[0];
  const m10 = r[1];
  const m11 = u[1];
  const m12 = -f[1];
  const m20 = r[2];
  const m21 = u[2];
  const m22 = -f[2];
  const tr = m00 + m11 + m22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (tr > 0) {
    const s = 2 * Math.sqrt(tr + 1);
    w = s / 4;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = s / 4;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = s / 4;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = s / 4;
  }
  const n = Math.hypot(x, y, z, w);
  return [x / n, y / n, z / n, w / n];
}

/** The camera frame a quaternion describes. */
export function frameFromQuat(q: Quat): { forward: Vec3; up: Vec3 } {
  const [x, y, z, w] = q;
  // Second column (up) and minus the third (forward) of the rotation matrix.
  const up: Vec3 = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  const forward: Vec3 = [-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
  return { forward, up };
}

/** Spherical linear interpolation along the shorter arc. */
export function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let [bx, by, bz, bw] = b;
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    d = -d;
  }
  let ka: number;
  let kb: number;
  if (d > 0.9995) {
    ka = 1 - t;
    kb = t;
  } else {
    const th = Math.acos(d);
    const s = Math.sin(th);
    ka = Math.sin((1 - t) * th) / s;
    kb = Math.sin(t * th) / s;
  }
  const x = ka * a[0] + kb * bx;
  const y = ka * a[1] + kb * by;
  const z = ka * a[2] + kb * bz;
  const w = ka * a[3] + kb * bw;
  const n = Math.hypot(x, y, z, w);
  return [x / n, y / n, z / n, w / n];
}
