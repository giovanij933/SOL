import { describe, expect, it } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import {
  daysBetween,
  deltaT,
  deltaTEspenakMeeus,
  makeJD,
  taiMinusUtc,
  tdbMinusTt,
  utcToTai,
  utcToTt,
  ttToUtc,
  DELTA_T_TABLE_END_MJD,
} from '@/core/time';
import { ErrorStats, loadFixture, type FixtureMeta } from '../helpers/fixtures';
import { TOL } from './tolerances';

interface TimeCase {
  utc: [number, number];
  tai: [number, number];
  tt: [number, number];
  taiMinusUtc: number;
  tdbMinusTt: number;
}

const fx = loadFixture<{ meta: FixtureMeta; cases: TimeCase[] }>('erfa/time.json');

describe('time scales vs ERFA', () => {
  it(`uses fixtures from ${fx.meta.source}`, () => {
    expect(fx.cases.length).toBeGreaterThan(250);
  });

  it('TAI−UTC matches iauDat for 1960–2099 (incl. 1960s drift and leap seconds)', () => {
    const s = new ErrorStats();
    for (const c of fx.cases) {
      s.add(taiMinusUtc(makeJD(c.utc[0], c.utc[1])) - c.taiMinusUtc, c.utc);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.time.taiMinusUtcS,
    );
  });

  it('UTC→TAI and UTC→TT match iauUtctai/iauTaitt', () => {
    const sTai = new ErrorStats();
    const sTt = new ErrorStats();
    for (const c of fx.cases) {
      const utc = makeJD(c.utc[0], c.utc[1]);
      sTai.add(daysBetween(utcToTai(utc), makeJD(c.tai[0], c.tai[1])), c.utc);
      sTt.add(daysBetween(utcToTt(utc), makeJD(c.tt[0], c.tt[1])), c.utc);
    }
    expect(sTai.report(expect.getState().currentTestName ?? '').max, sTai.toString()).toBeLessThan(
      TOL.time.utcToTtDays,
    );
    expect(sTt.report(expect.getState().currentTestName ?? '').max, sTt.toString()).toBeLessThan(
      TOL.time.utcToTtDays,
    );
  });

  it('TT→UTC round-trips', () => {
    for (const c of fx.cases) {
      const utc = makeJD(c.utc[0], c.utc[1]);
      const back = ttToUtc(utcToTt(utc));
      expect(Math.abs(daysBetween(back, utc))).toBeLessThan(1e-11);
    }
  });

  it('TDB−TT matches iauDtdb (geocentric) within the Circular 179 bound', () => {
    const s = new ErrorStats();
    for (const c of fx.cases) {
      s.add(tdbMinusTt(makeJD(c.tt[0], c.tt[1])) - c.tdbMinusTt, c.tt);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.time.tdbMinusTtS,
    );
  });
});

describe('ΔT', () => {
  it('Espenak–Meeus polynomials agree with astronomy-engine (independent implementation)', () => {
    // astronomy-engine converts days since J2000 to a year with a tropical year;
    // replicate that mapping so both evaluate the same polynomial argument.
    for (let ut = -365.25 * 300; ut < 365.25 * 150; ut += 97.3) {
      const y = 2000 + (ut - 14) / 365.24217;
      expect(Math.abs(deltaTEspenakMeeus(y) - Astronomy.DeltaT_EspenakMeeus(ut))).toBeLessThan(
        TOL.time.deltaTPolynomialS,
      );
    }
  });

  it('is continuous across the table/polynomial boundary (1962) and extrapolation (≥2027)', () => {
    const start = 37665;
    expect(Math.abs(deltaT(start - 1e-6) - deltaT(start))).toBeLessThan(0.05);
    expect(
      Math.abs(deltaT(DELTA_T_TABLE_END_MJD + 1e-6) - deltaT(DELTA_T_TABLE_END_MJD)),
    ).toBeLessThan(1e-4);
  });

  it('matches known modern values (IERS): ΔT(2000-01-01) ≈ 63.83 s, ΔT(2024-01-01) ≈ 69.2 s', () => {
    // Values implied by IERS C04: 32.184 + (TAI−UTC) − (UT1−UTC).
    expect(deltaT(51544)).toBeCloseTo(63.83, 1);
    expect(deltaT(60310)).toBeCloseTo(69.2, 0);
  });

  it('stays within a plausible envelope through 2100', () => {
    for (let y = 2027; y <= 2100; y++) {
      const mjd = 51544.5 + (y - 2000) * 365.25;
      const v = deltaT(mjd);
      expect(v).toBeGreaterThan(55);
      expect(v).toBeLessThan(130);
    }
  });
});
