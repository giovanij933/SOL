/**
 * The World Magnetic Model 2025 (core/geomag/wmm.ts) against NOAA's 100 official test values
 * (WMM2025_TEST_VALUES.txt, through the pipeline: tests/fixtures/geomag/wmm2025.json): every
 * component of the field at heights from 0 to 100 km, from pole to pole, 2025.0 to 2030.0.
 */

import { describe, expect, it } from 'vitest';
import { decimalYear, magneticField } from '@/core/geomag/wmm';
import fixture from '../fixtures/geomag/wmm2025.json';
import { TOL } from './tolerances';

interface Point {
  year: number;
  heightKm: number;
  latDeg: number;
  lonDeg: number;
  declDeg: number;
  inclDeg: number;
  xNt: number;
  yNt: number;
  zNt: number;
  hNt: number;
  fNt: number;
}

const points = fixture.points as Point[];
const report = (s: string) => {
  if (process.env.ACCURACY_REPORT) console.log(s);
};

describe('World Magnetic Model 2025 vs NOAA test values', () => {
  it('has the hundred points', () => {
    expect(points.length).toBe(100);
  });

  it('gives X, Y, Z to a hundredth of a nanotesla and D, I as printed', () => {
    let worstNt = 0;
    let worstDeg = 0;
    let worstDeclDeg = 0;
    for (const p of points) {
      const f = magneticField(p.latDeg, p.lonDeg, p.heightKm, p.year);
      const dNt = Math.max(
        Math.abs(f.xNt - p.xNt),
        Math.abs(f.yNt - p.yNt),
        Math.abs(f.zNt - p.zNt),
        Math.abs(f.hNt - p.hNt),
        Math.abs(f.fNt - p.fNt),
      );
      worstNt = Math.max(worstNt, dNt);
      // D and I are printed to 0.01°: compare them rounded.
      const dDeg = Math.max(
        Math.abs(Math.round(f.declDeg * 100) / 100 - p.declDeg),
        Math.abs(Math.round(f.inclDeg * 100) / 100 - p.inclDeg),
      );
      worstDeg = Math.max(worstDeg, dDeg);
      // The declination from the test values' own X and Y, unrounded.
      const declRef = (Math.atan2(p.yNt, p.xNt) * 180) / Math.PI;
      worstDeclDeg = Math.max(worstDeclDeg, Math.abs(f.declDeg - declRef));
      expect(f.valid).toBe(true);
    }
    report(
      `WMM2025: worst component ${worstNt.toExponential(2)} nT, worst D/I (rounded) ${worstDeg} deg, worst D ${worstDeclDeg.toExponential(2)} deg`,
    );
    expect(worstNt).toBeLessThanOrEqual(TOL.geomag.componentNt);
    expect(worstDeg).toBeLessThanOrEqual(TOL.geomag.printedDeg);
    expect(worstDeclDeg).toBeLessThanOrEqual(TOL.geomag.declinationDeg);
  });

  it('is finite at the geographic poles, the limit of its neighbourhood', () => {
    // NOAA's points stop at 89°: the poles take the east component's limit (P / sin θ).
    for (const lat of [90, -90]) {
      const at = magneticField(lat, 0, 0, 2027);
      const near = magneticField(lat - Math.sign(lat) * 1e-7, 0, 0, 2027);
      for (const k of ['xNt', 'yNt', 'zNt'] as const) {
        expect(Number.isFinite(at[k])).toBe(true);
        expect(Math.abs(at[k] - near[k])).toBeLessThan(0.05);
      }
    }
  });

  it('is marked as extrapolated outside 2025.0–2030.0', () => {
    expect(magneticField(51.5, 0, 0, 2024.9).valid).toBe(false);
    expect(magneticField(51.5, 0, 0, 2030.1).valid).toBe(false);
    expect(magneticField(51.5, 0, 0, 2027).valid).toBe(true);
  });

  it('counts decimal years by the calendar', () => {
    expect(decimalYear(Date.UTC(2025, 0, 1))).toBe(2025);
    expect(decimalYear(Date.UTC(2026, 6, 2, 12))).toBeCloseTo(2026 + 182.5 / 365, 12);
    expect(decimalYear(Date.UTC(2028, 6, 2))).toBeCloseTo(2028 + 183 / 366, 12);
  });
});
