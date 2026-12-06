import { describe, expect, it } from 'vitest';
import { SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { POINT_REFERENCE_MAG, POINT_STYLE, pointStyle } from './exposure';
import { GLARE, glareEnergy, glareExtentPx, glareProfile, glareStrength } from './glare';

describe('the glare’s strength and energy', () => {
  it('measures the Sun in reference stars, dimmed by the exposure and what is in the way', () => {
    // From 1 au at the dark-sky exposure: 10^(0.4·(3.5 + 26.74)).
    const x = glareStrength(SUN_APPARENT_MAG_V, 0, 1);
    expect(Math.log10(x)).toBeCloseTo(0.4 * (POINT_REFERENCE_MAG - SUN_APPARENT_MAG_V), 12);
    expect(glareStrength(SUN_APPARENT_MAG_V, 2.5, 1) / x).toBeCloseTo(0.1, 12);
    expect(glareStrength(SUN_APPARENT_MAG_V, 0, 0.25) / x).toBeCloseTo(0.25, 12);
    expect(glareStrength(SUN_APPARENT_MAG_V, 0, 0)).toBe(0);
  });

  it('starts where the night style stops growing a point, without a jump', () => {
    const magAt = (x: number) => POINT_REFERENCE_MAG - 2.5 * Math.log10(x);
    expect(pointStyle(magAt(GLARE.onset)).radiusPx).toBeCloseTo(POINT_STYLE.maxRadiusPx, 9);
    expect(pointStyle(magAt(0.9 * GLARE.onset)).radiusPx).toBeLessThan(POINT_STYLE.maxRadiusPx);
    expect(glareEnergy(GLARE.onset)).toBe(0);
    expect(glareEnergy(0.5 * GLARE.onset)).toBe(0);
    expect(glareEnergy(1.0001 * GLARE.onset)).toBeGreaterThan(0);
    expect(glareEnergy(1.0001 * GLARE.onset)).toBeLessThan(0.1);
  });

  it('grows steadily, compressed: ten times the light, twice the energy', () => {
    let last = 0;
    for (let x = GLARE.onset * 1.5; x < 1e13; x *= 3) {
      const q = glareEnergy(x);
      expect(q).toBeGreaterThan(last);
      last = q;
    }
    expect(glareEnergy(1e12) / glareEnergy(1e11)).toBeCloseTo(10 ** GLARE.exponent, 1);
  });
});

describe('the glare’s profile', () => {
  it('carries its energy: the integral over the plane is Q', () => {
    const q = 1000;
    // ∫ G 2πρ dρ, in u = ρ/ρc to u = 10⁴ (the tail beyond holds 10⁻⁴ of it).
    let sum = 0;
    const n = 200_000;
    const uMax = 1e4;
    for (let i = 0; i < n; i++) {
      // Logarithmic steps: u from 10⁻⁴ to uMax.
      const u0 = 1e-4 * (uMax / 1e-4) ** (i / n);
      const u1 = 1e-4 * (uMax / 1e-4) ** ((i + 1) / n);
      const um = Math.sqrt(u0 * u1);
      const rho = um * GLARE.coreRadiusPx;
      sum += glareProfile(rho, q) * 2 * Math.PI * rho * (u1 - u0) * GLARE.coreRadiusPx;
    }
    expect(sum / q).toBeCloseTo(1, 3);
  });

  it('is flat on the disk and falls as ρ⁻³ far out', () => {
    expect(glareProfile(-5, 100)).toBe(glareProfile(0, 100));
    const far = glareProfile(1000, 100) / glareProfile(2000, 100);
    expect(far).toBeCloseTo(8, 3);
  });

  it('is drawn out to the cutoff, and not at all when too faint', () => {
    for (const q of [1, 100, 1e4, 1e6]) {
      expect(glareProfile(glareExtentPx(q), q) / GLARE.cutoff).toBeCloseTo(1, 9);
    }
    expect(glareExtentPx(0)).toBe(0);
    expect(glareExtentPx(1e-6)).toBe(0);
  });

  it('has the size chosen for it: about 100 px for a planet-lit frame, a few hundred in the dark', () => {
    // A frame exposed for a sunlit planet at 1 au: E ≈ 1.5 against E_dark ≈ 1.6·10⁶.
    const planetLit = glareExtentPx(glareEnergy(glareStrength(SUN_APPARENT_MAG_V, 15, 1)));
    expect(planetLit).toBeGreaterThan(80);
    expect(planetLit).toBeLessThan(130);
    const dark = glareExtentPx(glareEnergy(glareStrength(SUN_APPARENT_MAG_V, 0, 1)));
    expect(dark).toBeGreaterThan(350);
    expect(dark).toBeLessThan(550);
  });
});
