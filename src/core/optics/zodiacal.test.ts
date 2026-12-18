import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { LUMA, reshapedSunlightRgb, S10_LUMINANCE } from './colour';
import {
  TABLE17_PER_S10,
  ZODIACAL_500NM,
  ZODIACAL_BETA_DEG,
  ZODIACAL_DLON_DEG,
} from './generated/zodiacal';
import {
  helioecliptic,
  ZODIACAL_RGB_30,
  ZODIACAL_RGB_90,
  ZODIACAL_S10,
  zodiacalFromGrid,
  zodiacalGrid,
  zodiacalRgb,
  zodiacalS10,
  zodiacalWeight,
} from './zodiacal';

const DEG = Math.PI / 180;
const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
const grid = zodiacalGrid();

describe('the zodiacal light table', () => {
  it('is Leinert et al. (1998) Table 17 in S10☉ at every node the paper fills', () => {
    let n = 0;
    ZODIACAL_DLON_DEG.forEach((dl, i) =>
      ZODIACAL_BETA_DEG.forEach((b, j) => {
        const v = ZODIACAL_500NM[i]![j];
        if (v === null || v === undefined) return;
        expect(zodiacalS10(dl, b)).toBeCloseTo(v / TABLE17_PER_S10, 9);
        n++;
      }),
    );
    expect(n).toBe(19 * 11 - 8);
    // The pole: 77 in Table 17's unit, 60 S10☉.
    expect(zodiacalS10(0, 90)).toBeCloseTo(60.16, 2);
  });

  it('is symmetric in the signs of λ − λ☉ and β, and folds over 180°', () => {
    for (const [dl, b] of [
      [37, 12],
      [100, 3],
      [170, 50],
    ] as const) {
      const v = zodiacalS10(dl, b);
      expect(zodiacalS10(-dl, b)).toBeCloseTo(v, 12);
      expect(zodiacalS10(dl, -b)).toBeCloseTo(v, 12);
      expect(zodiacalS10(360 - dl, b)).toBeCloseTo(v, 9);
    }
  });

  it('fills the blank cells near the Sun brighter towards it, on each row’s log slope', () => {
    const blank: [number, number][] = [];
    ZODIACAL_500NM.forEach((r, i) => r.forEach((v, j) => v === null && blank.push([i, j])));
    expect(blank).toHaveLength(8);
    for (const [i, j] of blank) {
      expect(ZODIACAL_S10[i]![j]!).toBeGreaterThan(ZODIACAL_S10[i + 1]![j]!);
      // The log slope carries on unchanged from the first two cells the paper fills.
      const step = (k: number) => Math.log(ZODIACAL_S10[k]![j]! / ZODIACAL_S10[k + 1]![j]!);
      let k0 = i;
      while (ZODIACAL_500NM[k0]![j] === null) k0++;
      expect(step(i)).toBeCloseTo(step(k0), 9);
    }
    // In the ecliptic the brightness grows by 1.8 per 5° towards the Sun (6400 → 11500).
    expect(zodiacalS10(10, 0) / zodiacalS10(15, 0)).toBeCloseTo(11500 / 6400, 9);
  });
});

describe('the shader’s 1° grid', () => {
  it('reproduces the log-bilinear interpolation everywhere, to float32 rounding', () => {
    let worst = 0;
    for (let k = 0; k < 2000; k++) {
      const dl = (k * 61.803398875) % 180;
      const b = (k * 37.1) % 90;
      const r = zodiacalFromGrid(grid, dl, b) / zodiacalS10(dl, b) - 1;
      worst = Math.max(worst, Math.abs(r));
    }
    expect(worst).toBeLessThan(2e-6);
    expect(zodiacalFromGrid(grid, 180, 90)).toBeCloseTo(zodiacalS10(180, 90), 3);
  });
});

describe('the zodiacal light’s colour and brightness', () => {
  it('measures 1 S10☉ of sunlight as 27.78 V mag/arcsec², white', () => {
    const white = reshapedSunlightRgb(() => 1);
    for (const c of white) expect(c).toBeCloseTo(S10_LUMINANCE, 20);
    const arcsec2 = (Math.PI / 648_000) ** 2;
    const mag = SUN_APPARENT_MAG_V - 2.5 * Math.log10((S10_LUMINANCE * arcsec2) / Math.PI);
    expect(mag).toBeCloseTo(10 + 2.5 * Math.log10(3600 ** 2), 9);
    expect(mag).toBeCloseTo(27.78, 2);
  });

  it('is sunlight slightly reddened: more so near the Sun, a few per cent brighter in V', () => {
    for (const c of [ZODIACAL_RGB_30, ZODIACAL_RGB_90]) {
      expect(c[0]).toBeGreaterThan(c[1]);
      expect(c[1]).toBeGreaterThan(c[2]);
      const k = lum(c) / S10_LUMINANCE;
      expect(k).toBeGreaterThan(1.01);
      expect(k).toBeLessThan(1.06);
    }
    expect(ZODIACAL_RGB_30[0] / ZODIACAL_RGB_30[2]).toBeGreaterThan(
      ZODIACAL_RGB_90[0] / ZODIACAL_RGB_90[2],
    );
  });
});

describe('helioecliptic places', () => {
  const sun: Vec3 = [1, 0, 0];
  it('reads the Sun, the antisolar point, the ecliptic poles and the quadratures', () => {
    expect(helioecliptic([1, 0, 0], sun)).toEqual({ dLon: 0, beta: 0, elong: 0 });
    const anti = helioecliptic([-1, 0, 0], sun);
    expect(anti.dLon).toBeCloseTo(180, 12);
    expect(anti.elong).toBeCloseTo(180, 12);
    const pole = helioecliptic([0, -1, 0], sun);
    expect(pole.beta).toBeCloseTo(90, 12);
    expect(pole.elong).toBeCloseTo(90, 12);
    const quad = helioecliptic([0, 0, 1], sun);
    expect(quad.dLon).toBeCloseTo(90, 12);
    expect(quad.beta).toBe(0);
  });

  it('takes λ − λ☉ in the ecliptic plane and β from it (y is ecliptic north)', () => {
    const b = 20 * DEG;
    const l = 50 * DEG;
    const d: Vec3 = [Math.cos(b) * Math.cos(l), Math.sin(b), -Math.cos(b) * Math.sin(l)];
    const h = helioecliptic(d, sun);
    expect(h.dLon).toBeCloseTo(50, 10);
    expect(h.beta).toBeCloseTo(20, 10);
    expect(h.elong).toBeCloseTo(Math.acos(Math.cos(b) * Math.cos(l)) / DEG, 10);
  });

  it('gives the table’s light, in the colour of its elongation', () => {
    const d: Vec3 = [0, 0, 1];
    const c = zodiacalRgb(grid, d, sun);
    const n = zodiacalS10(90, 0);
    // The grid holds float32 logs: equal to a part in 10⁶.
    for (let k = 0; k < 3; k++) expect(c[k]! / (n * ZODIACAL_RGB_90[k]!)).toBeCloseTo(1, 6);
  });
});

describe('where the table holds', () => {
  it('is drawn in full near Earth’s orbit and fades out away from it', () => {
    expect(zodiacalWeight([1, 0, 0])).toBe(1);
    expect(zodiacalWeight([0.6, 0, 0.8])).toBe(1);
    expect(zodiacalWeight([1.04, 0.015, 0])).toBe(1);
    expect(zodiacalWeight([1.1, 0, 0])).toBeGreaterThan(0);
    expect(zodiacalWeight([1.1, 0, 0])).toBeLessThan(1);
    expect(zodiacalWeight([1.524, 0, 0])).toBe(0);
    expect(zodiacalWeight([0.723, 0, 0])).toBe(0);
    expect(zodiacalWeight([1, 0.07, 0])).toBe(0);
  });
});
