import { describe, expect, it } from 'vitest';
import { aberration, refract, unrefract } from '../frames/apparent';
import { asin32 } from '../math/asin32';
import { cross, dot, norm, normalize, type Vec3 } from '../math/vec3';
import { aberrate32, refract32, unrefract32 } from './skyOptics';

const DEG = Math.PI / 180;
const C_KM_S = 299_792.458;

/** Angle between two vectors, exact near 0. */
const angle = (a: Vec3, b: Vec3) => Math.atan2(norm(cross(a, b)), dot(a, b));

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomUnit(rand: () => number): Vec3 {
  const z = 2 * rand() - 1;
  const phi = 2 * Math.PI * rand();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(phi), r * Math.sin(phi), z];
}

/** A unit vector at altitude `hDeg` above the plane normal to `zenith`, any azimuth. */
function atAltitude(zenith: Vec3, hDeg: number, rand: () => number): Vec3 {
  const e = normalize(cross(zenith, randomUnit(rand)));
  const h = hDeg * DEG;
  return normalize([
    Math.cos(h) * e[0] + Math.sin(h) * zenith[0],
    Math.cos(h) * e[1] + Math.sin(h) * zenith[1],
    Math.cos(h) * e[2] + Math.sin(h) * zenith[2],
  ]);
}

const f32 = (v: Vec3): Vec3 => [Math.fround(v[0]), Math.fround(v[1]), Math.fround(v[2])];

describe('the arcsine polynomial (float32)', () => {
  it('keeps to float32 rounding', () => {
    let rel = 0;
    let abs = 0;
    for (let i = 0; i <= 200_000; i++) {
      const x = -1 + i / 100_000;
      const e = Math.abs(asin32(x) - Math.asin(Math.fround(x)));
      if (Math.abs(x) <= 0.5) rel = Math.max(rel, e / Math.max(Math.abs(Math.asin(x)), 1e-30));
      else abs = Math.max(abs, e);
    }
    expect(rel).toBeLessThan(2e-7);
    expect(abs).toBeLessThan(3e-7);
    expect(asin32(0)).toBe(0);
    expect(asin32(1)).toBeCloseTo(Math.PI / 2, 6);
  });
});

describe('the shaders’ refraction (float32) against the float64 original', () => {
  const rand = lcg(3);
  const cases = Array.from({ length: 4000 }, (_, i) => {
    const zenith = f32(randomUnit(rand));
    // Every altitude from −2° to the zenith, the low ones most.
    const hDeg = i % 2 ? -2 + 12 * rand() : -2 + 92 * rand();
    return { zenith, u: f32(atAltitude(zenith, hDeg, rand)), k: [1, 0.6, 0.05][i % 3]! };
  });

  it('refracts stars to 0.1″', () => {
    let worst = 0;
    for (const { zenith, u, k } of cases) {
      worst = Math.max(worst, angle(refract32(u, zenith, k), refract(u, zenith, k)));
    }
    expect(worst).toBeLessThan(5e-7);
  });

  it('un-refracts the bodies’ rays to 0.1″', () => {
    let worst = 0;
    for (const { zenith, u, k } of cases) {
      worst = Math.max(worst, angle(unrefract32(u, zenith, k), unrefract(u, zenith, k)));
    }
    expect(worst).toBeLessThan(5e-7);
  });

  it('does nothing without air, and stays finite at the zenith and nadir', () => {
    const z: Vec3 = [0, 0, 1];
    const u = f32(normalize([0.3, -0.2, 0.4]));
    expect(refract32(u, z, 0)).toEqual(u);
    expect(unrefract32(u, z, 0)).toEqual(u);
    for (const v of [z, [0, 0, -1] as Vec3, f32(normalize([1e-9, 0, -1]))]) {
      for (const w of [refract32(v, z, 1), unrefract32(v, z, 1)]) {
        expect(w.every(Number.isFinite)).toBe(true);
        expect(Math.abs(norm(w) - 1)).toBeLessThan(1e-4);
      }
    }
  });
});

describe('the shaders’ aberration of starlight (float32)', () => {
  it('matches SOFA’s to 0.05″ at Earth’s speed', () => {
    const rand = lcg(5);
    let worst = 0;
    for (let i = 0; i < 2000; i++) {
      const v = randomUnit(rand).map((x) => 30.3 * x) as unknown as Vec3;
      const beta = v.map((x) => x / C_KM_S) as unknown as Vec3;
      const u = f32(randomUnit(rand));
      worst = Math.max(worst, angle(aberrate32(u, beta), aberration(u, v, 1)));
    }
    // First order against SOFA's relativistic form: (v/c)² = 10⁻⁸ rad, plus float32.
    expect(worst).toBeLessThan(2.5e-7);
  });
});
