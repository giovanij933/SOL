import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { type AirglowLayer, airglowAlong, airglowTopKm, scaleAirglow, shellPaths } from './airglow';

const EARTH: Vec3 = [6378.137, 6378.137, 6356.752];
const SPHERE: Vec3 = [6371, 6371, 6371];
const BOTTOM = 85;
const TOP = 100;

const norm = (v: readonly number[]): Vec3 => {
  const n = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / n, v[1]! / n, v[2]! / n];
};
const inside = (p: readonly number[], radii: Vec3, h: number) =>
  (p[0]! / (radii[0] + h)) ** 2 + (p[1]! / (radii[1] + h)) ** 2 + (p[2]! / (radii[2] + h)) ** 2 < 1;

/** The shell's near and far paths by marching the ray in steps of `dt` km. */
function bruteForce(o: Vec3, d: Vec3, radii: Vec3, tMax: number, dt = 0.01) {
  let near = 0;
  let far = 0;
  let enteredInner = false;
  let leftInner = false;
  for (let t = dt / 2; t < tMax; t += dt) {
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const inInner = inside(p, radii, BOTTOM);
    if (inInner) enteredInner = true;
    if (enteredInner && !inInner) leftInner = true;
    if (inInner || !inside(p, radii, TOP)) continue;
    if (leftInner) far += dt;
    else near += dt;
  }
  return { near, far };
}

describe('airglow shells', () => {
  it('paths through the shell agree with marching the ray (to 0.05 km)', () => {
    const R = EARTH[0];
    const cases: { name: string; o: Vec3; d: Vec3 }[] = [];
    // From the ground on the equator, at several zenith angles (toward +y).
    for (const z of [0, 45, 80, 89, 90]) {
      const zr = (z * Math.PI) / 180;
      cases.push({
        name: `ground z=${z}`,
        o: [R + 0.001, 0, 0],
        d: [Math.cos(zr), Math.sin(zr), 0],
      });
    }
    // From space, along rays whose closest approach is at several heights.
    const far = 2 * R;
    for (const h of [50, 90, 99, 101]) {
      const b = R + h;
      cases.push({ name: `limb h=${h}`, o: [-far, b, 0], d: [1, 0, 0] });
    }
    // Over the pole (the ellipsoid's short axis).
    cases.push({ name: 'polar limb', o: [-far, 0, EARTH[2] + 92], d: [1, 0, 0] });
    // From inside the shell, horizontally and down into the air.
    cases.push({ name: 'inside, level', o: [R + 92, 0, 0], d: [0, 1, 0] });
    cases.push({ name: 'inside, down', o: [R + 92, 0, 0], d: norm([-0.2, 1, 0]) });
    for (const c of cases) {
      const got = shellPaths(c.o, c.d, EARTH, BOTTOM, TOP);
      const want = bruteForce(c.o, c.d, EARTH, 5 * R);
      expect(Math.abs(got.near - want.near), `${c.name} near`).toBeLessThan(0.05);
      expect(Math.abs(got.far - want.far), `${c.name} far`).toBeLessThan(0.05);
    }
  });

  it('brighten towards the horizon by the van Rhijn factor, exactly for a sphere', () => {
    // From radius r at zenith angle z, a shell between radii a and b holds
    // √(b² − r² sin² z) − √(a² − r² sin² z) of the ray; for a thin shell this is its
    // thickness over √(1 − (r/(R + h))² sin² z) (van Rhijn 1921).
    const r = SPHERE[0] + 0.5;
    const a = SPHERE[0] + BOTTOM;
    const b = SPHERE[0] + TOP;
    for (const z of [0, 30, 60, 75, 85, 90]) {
      const zr = (z * Math.PI) / 180;
      const s2 = Math.sin(zr) ** 2;
      const want = Math.sqrt(b * b - r * r * s2) - Math.sqrt(a * a - r * r * s2);
      const got = shellPaths([r, 0, 0], [Math.cos(zr), Math.sin(zr), 0], SPHERE, BOTTOM, TOP);
      expect(got.near, `z=${z}`).toBe(0);
      expect(got.far / want, `z=${z}`).toBeCloseTo(1, 10);
    }
    // The factor at the horizon for a shell at 92.5 km: about 5.9.
    const level = shellPaths([r, 0, 0], [0, 1, 0], SPHERE, BOTTOM, TOP).far / (TOP - BOTTOM);
    expect(level).toBeGreaterThan(5.5);
    expect(level).toBeLessThan(6.2);
  });
});

describe('airglow along a ray', () => {
  const layer: AirglowLayer = { bottomKm: BOTTOM, topKm: TOP, zenith: [1e-9, 3e-9, 0.5e-9] };
  const red: AirglowLayer = { bottomKm: 200, topKm: 300, zenith: [2e-10, 0, 0] };

  it('is the zenith radiance straight up, dimmed by the air below the shell', () => {
    const o: Vec3 = [SPHERE[0] + 0.001, 0, 0];
    const up: Vec3 = [1, 0, 0];
    const L = airglowAlong([layer], SPHERE, o, up, [1, 1, 1], false);
    for (let k = 0; k < 3; k++) expect(L[k]! / layer.zenith[k]!).toBeCloseTo(1, 9);
    const T: Vec3 = [0.9, 0.8, 0.6];
    const dim = airglowAlong([layer, red], SPHERE, o, up, T, false);
    for (let k = 0; k < 3; k++) {
      expect(dim[k]).toBeCloseTo((layer.zenith[k]! + red.zenith[k]!) * T[k]!, 20);
    }
  });

  it('seen from space, the shell in front counts in full and the far side only past the air', () => {
    const o: Vec3 = [3 * SPHERE[0], 0, 0];
    const down: Vec3 = [-1, 0, 0];
    // Straight down onto the disk: the near crossing, vertical, holds one zenith column; the
    // far side is behind the planet.
    const L = airglowAlong([layer], SPHERE, o, down, [0.5, 0.5, 0.5], true);
    for (let k = 0; k < 3; k++) expect(L[k]! / layer.zenith[k]!).toBeCloseTo(1, 9);
    // Through the limb below the shell, above the ground: near part plus the far part
    // dimmed by the air between.
    const b = SPHERE[0] + 40;
    const o2: Vec3 = [-3 * SPHERE[0], b, 0];
    const p = shellPaths(o2, [1, 0, 0], SPHERE, BOTTOM, TOP);
    expect(p.near).toBeGreaterThan(0);
    expect(p.far / p.near).toBeCloseTo(1, 9);
    const T: Vec3 = [0.7, 0.5, 0.2];
    const limb = airglowAlong([layer], SPHERE, o2, [1, 0, 0], T, false);
    const perKm = 1 / (TOP - BOTTOM);
    for (let k = 0; k < 3; k++) {
      expect(limb[k]! / (layer.zenith[k]! * perKm * (p.near + p.far * T[k]!))).toBeCloseTo(1, 12);
    }
  });

  it('is unchanged when the planet is drawn S times larger', () => {
    const S = 1000;
    const big: Vec3 = [EARTH[0] * S, EARTH[1] * S, EARTH[2] * S];
    const layers = [layer, red];
    for (const [o, d] of [
      [[EARTH[0] + 0.002, 0, 0], norm([0.3, 1, 0.1])],
      [
        [-2 * EARTH[0], EARTH[0] + 95, 0],
        [1, 0, 0],
      ],
    ] as [Vec3, Vec3][]) {
      const want = airglowAlong(layers, EARTH, o, d, [1, 1, 1], false);
      const oS: Vec3 = [o[0] * S, o[1] * S, o[2] * S];
      const got = airglowAlong(scaleAirglow(layers, S), big, oS, d, [1, 1, 1], false);
      for (let k = 0; k < 3; k++) {
        if (want[k] === 0) expect(got[k]).toBe(0);
        else expect(got[k]! / want[k]!).toBeCloseTo(1, 6);
      }
    }
    expect(airglowTopKm(scaleAirglow(layers, S))).toBe(300 * S);
  });
});
