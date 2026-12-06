import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { beckmann, glint, schlick, WATER_F0 } from './ocean';

const DEG = Math.PI / 180;
const N: Vec3 = [0, 0, 1];
/** Cox–Munk mean-square slope for a 7 m/s wind. */
const M2 = 0.003 + 0.00512 * 7;

/** Unit vector at elevation el (from the surface) and azimuth az. */
function dir(elDeg: number, azDeg = 0): Vec3 {
  const e = elDeg * DEG;
  const a = azDeg * DEG;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

describe('Beckmann facet distribution', () => {
  it('is normalised: the projected facet area per unit surface is 1', () => {
    // ∫ D(θ)·cos θ dω over the hemisphere.
    for (const m2 of [0.01, M2, 0.2]) {
      const n = 20000;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const th = ((i + 0.5) / n) * (Math.PI / 2);
        sum += beckmann(Math.cos(th), m2) * Math.cos(th) * Math.sin(th) * 2 * Math.PI;
      }
      expect(sum * (Math.PI / 2 / n)).toBeCloseTo(1, 4);
    }
  });

  it('peaks at the mirror direction with 1/(π m²)', () => {
    expect(beckmann(1, M2)).toBeCloseTo(1 / (Math.PI * M2), 12);
    expect(beckmann(Math.cos(10 * DEG), M2)).toBeLessThan(beckmann(1, M2));
  });
});

describe('sun glint', () => {
  it('Schlick gives 2 % at normal incidence and 100 % grazing', () => {
    expect(schlick(1)).toBeCloseTo(WATER_F0, 12);
    expect(schlick(0)).toBeCloseTo(1, 12);
  });

  it('is brightest at the mirror point and falls off around it', () => {
    const l = dir(40, 0);
    const mirror = dir(40, 180);
    const peak = glint(N, mirror, l, M2);
    // Specular peak for a 7 m/s sea: π·F/(4 π m² cos θ) · G ≈ 0.18 at 50° from the zenith.
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThan(0.3);
    expect(glint(N, dir(40, 160), l, M2)).toBeLessThan(peak / 2);
    expect(glint(N, dir(60, 180), l, M2)).toBeLessThan(peak);
  });

  it('a calmer sea gives a smaller, brighter glint', () => {
    const l = dir(40, 0);
    const v = dir(40, 180);
    const calm = 0.003 + 0.00512 * 1;
    expect(glint(N, v, l, calm)).toBeGreaterThan(glint(N, v, l, M2));
    // 20° from the mirror direction (10° of facet tilt) the calm sea's glint has gone.
    expect(glint(N, dir(20, 180), l, calm)).toBeLessThan(glint(N, dir(20, 180), l, M2));
  });

  it('reflects no more light than arrives: directional albedo ≤ 1', () => {
    for (const sunEl of [80, 40, 10, 3]) {
      const l = dir(sunEl);
      // Albedo = (1/π) ∫ (I/F)·cos θ_v dω_v over the upper hemisphere.
      const n = 400;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const el = ((i + 0.5) / n) * 90;
        for (let j = 0; j < n; j++) {
          const az = ((j + 0.5) / n) * 360;
          const v = dir(el, az);
          const dOmega = Math.cos(el * DEG) * (90 / n) * DEG * (360 / n) * DEG;
          sum += glint(N, v, l, M2) * v[2] * dOmega;
        }
      }
      const albedo = sum / Math.PI / Math.sin(sunEl * DEG);
      expect(albedo).toBeGreaterThan(0);
      expect(albedo).toBeLessThanOrEqual(1);
    }
  });

  it('is zero for a facet field the Sun or the camera cannot see', () => {
    expect(glint(N, dir(30, 180), dir(-5), M2)).toBe(0);
    expect(glint(N, dir(-5, 180), dir(30), M2)).toBe(0);
  });
});
