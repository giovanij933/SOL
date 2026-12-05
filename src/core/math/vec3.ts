/**
 * 3-vectors as plain float64 tuples. Small, allocation-friendly, easy to read.
 * Hot loops (belts, stars) use typed arrays directly instead.
 */

export type Vec3 = readonly [number, number, number];
export type MutableVec3 = [number, number, number];

export const ZERO: Vec3 = [0, 0, 0];

export const vec3 = (x: number, y: number, z: number): Vec3 => [x, y, z];

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/** a + b·s */
export function addScaled(a: Vec3, b: Vec3, s: number): Vec3 {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function norm(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function normSq(a: Vec3): number {
  return a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
}

export function normalize(a: Vec3): Vec3 {
  const n = norm(a);
  return n === 0 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function negate(a: Vec3): Vec3 {
  return [-a[0], -a[1], -a[2]];
}

/** Angle between two vectors in radians, numerically stable for tiny and near-π angles. */
export function angleBetween(a: Vec3, b: Vec3): number {
  return Math.atan2(norm(cross(a, b)), dot(a, b));
}

/** Spherical (lon, lat) in radians → unit vector. */
export function fromSpherical(lon: number, lat: number, r = 1): Vec3 {
  const cl = Math.cos(lat);
  return [r * cl * Math.cos(lon), r * cl * Math.sin(lon), r * Math.sin(lat)];
}

/** Vector → spherical (lon in [0, 2π), lat in [−π/2, π/2], r). */
export function toSpherical(a: Vec3): { lon: number; lat: number; r: number } {
  const r = norm(a);
  const lon = Math.atan2(a[1], a[0]);
  return {
    lon: lon < 0 ? lon + 2 * Math.PI : lon,
    lat: r === 0 ? 0 : Math.asin(Math.max(-1, Math.min(1, a[2] / r))),
    r,
  };
}
