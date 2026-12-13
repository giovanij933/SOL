import { describe, expect, it } from 'vitest';
import { SOLAR_ILLUMINANCE_LUX } from '@/core/units/constants';
import {
  cieCmf,
  emissionXyz,
  LUMA,
  LUMINOUS_EFFICACY,
  PER_CANDELA,
  planck,
  rayleighRadiance,
  renderRgb,
  SUN_TEFF_K,
  SUNLIGHT_SRGB,
  xyzToLinearSrgb,
} from './colour';

const lum = (c: readonly number[]) => LUMA[0] * c[0]! + LUMA[1] * c[1]! + LUMA[2] * c[2]!;

describe('colour-matching functions', () => {
  it('follow the CIE 1931 2° tables within 0.04 (the fit is within ~1 % of the peaks)', () => {
    // CIE 1931 standard observer, 5-nm table.
    const table: [number, number, number, number][] = [
      [450, 0.3362, 0.038, 1.77211],
      [500, 0.0049, 0.323, 0.272],
      [550, 0.43345, 0.99495, 0.00875],
      [600, 1.0622, 0.631, 0.0008],
      [650, 0.2835, 0.107, 0],
    ];
    for (const [nm, x, y, z] of table) {
      const c = cieCmf(nm);
      expect(Math.abs(c[0] - x), `x̄(${nm})`).toBeLessThan(0.04);
      expect(Math.abs(c[1] - y), `ȳ(${nm})`).toBeLessThan(0.04);
      expect(Math.abs(c[2] - z), `z̄(${nm})`).toBeLessThan(0.04);
    }
  });

  it('integrate to the tables’ areas within 1 %', () => {
    // ∫ x̄, ȳ, z̄ dλ over 360–830 nm: 106.865, 106.857, 106.892 nm (CIE 1931 2°, 1 nm).
    const s = [0, 0, 0];
    for (let nm = 360; nm <= 830; nm++) {
      const c = cieCmf(nm);
      for (let k = 0; k < 3; k++) s[k]! += c[k]!;
    }
    expect(s[0]! / 106.865).toBeCloseTo(1, 1.7);
    expect(s[1]! / 106.857).toBeCloseTo(1, 1.7);
    expect(s[2]! / 106.892).toBeCloseTo(1, 1.7);
  });
});

describe('black body and photometry', () => {
  it('Planck peaks where Wien’s law says (b = 2.897771955 mm·K)', () => {
    const peak = 2.897771955e6 / SUN_TEFF_K;
    expect(planck(peak, SUN_TEFF_K)).toBeGreaterThan(planck(peak - 1, SUN_TEFF_K));
    expect(planck(peak, SUN_TEFF_K)).toBeGreaterThan(planck(peak + 1, SUN_TEFF_K));
  });

  it('Planck integrates to σT⁴/π', () => {
    let s = 0;
    for (let nm = 10; nm < 200_000; nm += 1) s += planck(nm + 0.5, SUN_TEFF_K);
    const sigma = 5.670374419e-8;
    expect(s / ((sigma * SUN_TEFF_K ** 4) / Math.PI)).toBeCloseTo(1, 3);
  });

  it('one rayleigh is 10¹⁰/4π photons m⁻² s⁻¹ sr⁻¹', () => {
    // At 557.7 nm a photon carries hc/λ = 3.5618 × 10⁻¹⁹ J.
    expect(rayleighRadiance(557.7) / ((1e10 / (4 * Math.PI)) * 3.5618e-19)).toBeCloseTo(1, 4);
  });

  it('a line’s luminance is 683 lm/W × ȳ × its radiance', () => {
    const xyz = emissionXyz({ lines: [{ nm: 557.7, rayleigh: 250 }], continua: [] });
    const want = LUMINOUS_EFFICACY * cieCmf(557.7)[1] * 250 * rayleighRadiance(557.7);
    expect(xyz[1] / want).toBeCloseTo(1, 12);
  });

  it('a continuum sums its wavelengths: 4 R/nm over 300 nm in 1-nm steps', () => {
    const xyz = emissionXyz({
      lines: [],
      continua: [{ fromNm: 400, toNm: 700, rayleighPerNm: 4 }],
    });
    let y = 0;
    for (let nm = 400.5; nm < 700; nm++)
      y += LUMINOUS_EFFICACY * cieCmf(nm)[1] * 4 * rayleighRadiance(nm);
    expect(xyz[1] / y).toBeCloseTo(1, 12);
  });
});

describe('the renderer’s colours', () => {
  it('sunlight is near white at unit luminance', () => {
    expect(lum(SUNLIGHT_SRGB)).toBeCloseTo(1, 12);
    for (const c of SUNLIGHT_SRGB) {
      expect(c).toBeGreaterThan(0.8);
      expect(c).toBeLessThan(1.2);
    }
    // Warmer than D65: red above blue.
    expect(SUNLIGHT_SRGB[0]).toBeGreaterThan(SUNLIGHT_SRGB[2]);
  });

  it('a 5772 K black body comes out white, at its luminance in the renderer’s unit', () => {
    const xyz: [number, number, number] = [0, 0, 0];
    for (let nm = 360; nm <= 830; nm++) {
      const c = cieCmf(nm);
      for (let k = 0; k < 3; k++) xyz[k]! += 1e-9 * c[k]! * planck(nm, SUN_TEFF_K);
    }
    const rgb = renderRgb(xyz);
    const y = xyz[1] * PER_CANDELA;
    for (const c of rgb) expect(c / y).toBeCloseTo(1, 9);
  });

  it('the green line is clipped into the gamut and keeps its luminance', () => {
    const xyz = emissionXyz({ lines: [{ nm: 557.7, rayleigh: 250 }], continua: [] });
    // Outside the gamut, beyond its green–red edge: linear sRGB has negative blue.
    const raw = xyzToLinearSrgb(xyz);
    expect(raw[0]).toBeGreaterThan(0);
    expect(raw[2]).toBeLessThan(0);
    const rgb = renderRgb(xyz);
    expect(rgb[2]).toBe(0);
    expect(rgb[1]).toBeGreaterThan(2 * rgb[0]);
    expect(lum(rgb) / (xyz[1] * PER_CANDELA)).toBeCloseTo(1, 12);
  });

  it('1 cd/m² is π/E☉ in the renderer’s unit', () => {
    expect(PER_CANDELA * (SOLAR_ILLUMINANCE_LUX / Math.PI)).toBeCloseTo(1, 12);
  });
});
