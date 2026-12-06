/**
 * Sun glint on water: the plain-math twin of the ocean term in the body shader
 * (`render/bodyMaterial.ts`).
 *
 * The sea surface is a Cook–Torrance microfacet reflector: facet slopes Gaussian and
 * isotropic with mean-square slope σ² (Cox & Munk 1954: σ² = 0.003 + 0.00512·U for wind
 * speed U in m/s), which is the Beckmann distribution with m² = σ²; Fresnel reflectance
 * from Schlick's approximation with F₀ = 0.02 (water, n ≈ 1.33); the Cook–Torrance
 * shadowing-masking term. Radiance is I/F (π·L/E☉, the surfaces' unit):
 *
 *   I/F = π · D(h)·F(v·h)·G / (4·(n·v)).
 *
 * Not modelled: whitecaps, light from below the surface, anisotropy with wind direction.
 */

import type { Vec3 } from '@/core/math/vec3';

/** Fresnel reflectance of water at normal incidence ((n − 1)/(n + 1))² with n = 1.333. */
export const WATER_F0 = 0.02;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function normalize(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** Beckmann facet distribution (per steradian of half-vector), cos θ_h = `nh`. */
export function beckmann(nh: number, m2: number): number {
  if (nh <= 0) return 0;
  const c2 = nh * nh;
  return Math.exp((c2 - 1) / (m2 * c2)) / (Math.PI * m2 * c2 * c2);
}

/** Schlick's Fresnel approximation at cos θ_d = `vh`. */
export function schlick(vh: number, f0 = WATER_F0): number {
  return f0 + (1 - f0) * Math.pow(1 - Math.max(vh, 0), 5);
}

/** Cook–Torrance shadowing and masking. */
export function cookTorranceG(nh: number, nv: number, nl: number, vh: number): number {
  return Math.min(1, (2 * nh * nv) / vh, (2 * nh * nl) / vh);
}

/**
 * Glint radiance (I/F) of a water facet field with normal n, seen from direction v (towards
 * the camera), lit from l (towards the Sun); all unit vectors.
 */
export function glint(n: Vec3, v: Vec3, l: Vec3, m2: number, f0 = WATER_F0): number {
  const nl = dot(n, l);
  const nv = dot(n, v);
  if (nl <= 0 || nv <= 0) return 0;
  const h = normalize([l[0] + v[0], l[1] + v[1], l[2] + v[2]]);
  const nh = dot(n, h);
  const vh = Math.max(dot(v, h), 1e-6);
  return (Math.PI * beckmann(nh, m2) * schlick(vh, f0) * cookTorranceG(nh, nv, nl, vh)) / (4 * nv);
}
