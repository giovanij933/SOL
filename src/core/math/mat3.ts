/**
 * 3×3 matrices, row-major `[m00, m01, m02, m10, …, m22]`.
 *
 * Rotation helpers follow the IAU SOFA convention: `rotX(θ)` rotates the *reference
 * frame* by +θ about x (a passive rotation), so `apply(rotX(θ), v)` expresses `v` in the
 * rotated frame. `R = A·B` applies B first.
 */

import type { Vec3 } from './vec3';

// prettier-ignore
export type Mat3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** m · v */
export function apply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** mᵀ · v (inverse rotation) without building the transpose. */
export function applyTranspose(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

/** Frame rotation about x by θ (SOFA iauRx). */
export function rotX(t: number): Mat3 {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [1, 0, 0, 0, c, s, 0, -s, c];
}

/** Frame rotation about y by θ (SOFA iauRy). */
export function rotY(t: number): Mat3 {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [c, 0, -s, 0, 1, 0, s, 0, c];
}

/** Frame rotation about z by θ (SOFA iauRz). */
export function rotZ(t: number): Mat3 {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [c, s, 0, -s, c, 0, 0, 0, 1];
}

/** Product of a list of matrices, rightmost applied first. */
export function chain(...ms: Mat3[]): Mat3 {
  return ms.reduce((acc, m) => multiply(acc, m), IDENTITY);
}

/** Matrix whose rows are the given basis vectors (maps world → basis coordinates). */
export function fromRows(x: Vec3, y: Vec3, z: Vec3): Mat3 {
  return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]];
}

export function row(m: Mat3, i: 0 | 1 | 2): Vec3 {
  return [m[3 * i]!, m[3 * i + 1]!, m[3 * i + 2]!];
}
