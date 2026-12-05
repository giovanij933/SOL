/**
 * Render frame and floating origin (ADR-0002).
 *
 * World axes in three.js: X = ecliptic X (♈︎), Y = ecliptic north, Z = −ecliptic Y
 * (right-handed, Y-up). The camera always sits at the render origin: every object is placed
 * at `(position − camera)` computed in float64 and rounded to float32 once, here.
 */

import type { Matrix3, Quaternion, Vector3 } from 'three';
import { Matrix4 } from 'three';
import { ICRF_TO_ECLIPTIC } from '@/core/frames';
import { multiply, type Mat3 } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';

const ECLIPTIC_TO_RENDER: Mat3 = [1, 0, 0, 0, 0, 1, 0, -1, 0];

/** ICRF → render frame (row-major). */
export const ICRF_TO_RENDER: Mat3 = multiply(ECLIPTIC_TO_RENDER, ICRF_TO_ECLIPTIC);

/** Write ICRF_TO_RENDER · v into a three.js vector (the one place float64 becomes float32). */
export function icrfToRender(v: ArrayLike<number>, out: Vector3): Vector3 {
  const m = ICRF_TO_RENDER;
  const x = v[0]!;
  const y = v[1]!;
  const z = v[2]!;
  return out.set(
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  );
}

/** Camera-relative render-frame position of an SSB-relative ICRF point. */
export function relativeToCamera(p: ArrayLike<number>, camera: Vec3, out: Vector3): Vector3 {
  const rel: Vec3 = [p[0]! - camera[0], p[1]! - camera[1], p[2]! - camera[2]];
  return icrfToRender(rel, out);
}

/**
 * Set a three.js quaternion from a body-fixed → render rotation, given ICRF → body (rows are
 * body axes in ICRF).
 */
export function bodyToRenderQuaternion(icrfToBody: Mat3, out: Quaternion): Quaternion {
  const m = ICRF_TO_RENDER;
  // R = ICRF_TO_RENDER · icrfToBodyᵀ; columns are the body axes in the render frame.
  const c = (r: number, k: number) =>
    m[3 * r]! * icrfToBody[3 * k]! +
    m[3 * r + 1]! * icrfToBody[3 * k + 1]! +
    m[3 * r + 2]! * icrfToBody[3 * k + 2]!;
  tmp4.set(
    c(0, 0),
    c(0, 1),
    c(0, 2),
    0,
    c(1, 0),
    c(1, 1),
    c(1, 2),
    0,
    c(2, 0),
    c(2, 1),
    c(2, 2),
    0,
    0,
    0,
    0,
    1,
  );
  return out.setFromRotationMatrix(tmp4);
}

/** Camera orientation (render frame) from ICRF forward/up vectors. */
export function cameraQuaternion(forward: Vec3, up: Vec3, out: Quaternion): Quaternion {
  const f = toRender(forward);
  const u = toRender(up);
  // right = forward × up; three's camera looks down −Z: columns (right, up, −forward).
  const r: Vec3 = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  tmp4.set(r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(tmp4);
}

/**
 * view → body-fixed rotation for the ray-traced ellipsoid shader: columns are the camera's
 * right, up and back axes expressed in the body frame.
 */
export function viewToBody(icrfToBody: Mat3, forward: Vec3, up: Vec3, out: Matrix3): Matrix3 {
  const right: Vec3 = [
    forward[1] * up[2] - forward[2] * up[1],
    forward[2] * up[0] - forward[0] * up[2],
    forward[0] * up[1] - forward[1] * up[0],
  ];
  const back: Vec3 = [-forward[0], -forward[1], -forward[2]];
  const m = icrfToBody;
  const b = (v: Vec3, r: number) => m[3 * r]! * v[0] + m[3 * r + 1]! * v[1] + m[3 * r + 2]! * v[2];
  // Matrix3.set takes row-major arguments.
  return out.set(
    b(right, 0),
    b(up, 0),
    b(back, 0),
    b(right, 1),
    b(up, 1),
    b(back, 1),
    b(right, 2),
    b(up, 2),
    b(back, 2),
  );
}

export function toRender(v: Vec3): Vec3 {
  const m = ICRF_TO_RENDER;
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

const tmp4 = new Matrix4();
