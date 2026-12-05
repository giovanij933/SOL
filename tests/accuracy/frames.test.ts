import { describe, expect, it } from 'vitest';
import {
  earthRotationAngle,
  fwAngles,
  fw2m,
  gast,
  geodeticToItrs,
  itrsToGeodetic,
  gmst06,
  meanObliquity,
  nutation2000B,
  centuriesTT,
  aberration,
  lightDeflection,
} from '@/core/frames';
import { makeJD } from '@/core/time';
import { wrapPi } from '@/core/math';
import { angleBetween, type Vec3 } from '@/core/math/vec3';
import { AU_KM } from '@/core/units/constants';
import { ErrorStats, loadFixture, type FixtureMeta } from '../helpers/fixtures';
import { TOL } from './tolerances';

interface FrameCase {
  tt: [number, number];
  ut1: [number, number];
  obl06: number;
  fw: [number, number, number, number];
  nut00b: [number, number];
  npb: number[];
  era00: number;
  gmst06: number;
  gst06: number;
  gst06a: number;
}
interface GeoCase {
  latDeg: number;
  lonDeg: number;
  heightM: number;
  itrsKm: [number, number, number];
}
interface AppCase {
  p: Vec3;
  vKmS: Vec3;
  sunDistAu: number;
  aberrated: Vec3;
  q: Vec3;
  e: Vec3;
  emAu: number;
  deflected: Vec3;
}

const fx = loadFixture<{
  meta: FixtureMeta;
  frames: FrameCase[];
  geodetic: GeoCase[];
  apparent: AppCase[];
}>('erfa/frames.json');

describe('precession–nutation vs ERFA', () => {
  it('obliquity and Fukushima–Williams angles (IAU 2006)', () => {
    const s = new ErrorStats();
    for (const c of fx.frames) {
      const t = centuriesTT(makeJD(c.tt[0], c.tt[1]));
      s.add(meanObliquity(t) - c.obl06);
      const fw = fwAngles(t);
      s.add(fw.gamb - c.fw[0]);
      s.add(fw.phib - c.fw[1]);
      s.add(fw.psib - c.fw[2]);
      s.add(fw.epsa - c.fw[3]);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.formulaRad,
    );
  });

  it('IAU 2000B nutation', () => {
    const s = new ErrorStats();
    for (const c of fx.frames) {
      const n = nutation2000B(centuriesTT(makeJD(c.tt[0], c.tt[1])));
      s.add(n.dpsi - c.nut00b[0]);
      s.add(n.deps - c.nut00b[1]);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.nutationRad,
    );
  });

  it('bias-precession-nutation matrix (iauFw2m)', () => {
    const s = new ErrorStats();
    for (const c of fx.frames) {
      const [g, p, ps, e] = c.fw;
      const m = fw2m(g, p, ps + c.nut00b[0], e + c.nut00b[1]);
      m.forEach((v, i) => s.add(v - c.npb[i]!));
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.formulaRad,
    );
  });

  it('Earth rotation angle and GMST (IAU 2006)', () => {
    const s = new ErrorStats();
    for (const c of fx.frames) {
      const ut1 = makeJD(c.ut1[0], c.ut1[1]);
      const tt = makeJD(c.tt[0], c.tt[1]);
      s.add(wrapPi(earthRotationAngle(ut1) - c.era00));
      s.add(wrapPi(gmst06(ut1, tt) - c.gmst06));
    }
    // ERA multiplies days by 2π: float64 limits agreement to ~1e-11 rad.
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(5e-11);
  });

  it('GAST (equinox-based) matches CIO-based iauGst06 with the same NPB', () => {
    const s = new ErrorStats();
    const sa = new ErrorStats();
    for (const c of fx.frames) {
      const g = gast(makeJD(c.ut1[0], c.ut1[1]), makeJD(c.tt[0], c.tt[1]));
      s.add(wrapPi(g - c.gst06), c.tt);
      sa.add(wrapPi(g - c.gst06a), c.tt);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.gastRad,
    );
    expect(sa.report(expect.getState().currentTestName ?? '').max, sa.toString()).toBeLessThan(
      TOL.frames.gast2000BvsARad,
    );
  });
});

describe('geodetic (WGS84) vs ERFA iauGd2gc', () => {
  it('geodetic → Cartesian', () => {
    const s = new ErrorStats();
    for (const c of fx.geodetic) {
      const r = geodeticToItrs(c);
      for (let i = 0; i < 3; i++) s.add(r[i]! - c.itrsKm[i]!);
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.geodeticKm,
    );
  });

  it('Cartesian → geodetic round-trips to < 1 mm', () => {
    for (const c of fx.geodetic) {
      const g = itrsToGeodetic(c.itrsKm);
      expect(Math.abs(g.latDeg - c.latDeg)).toBeLessThan(1e-8);
      expect(Math.abs(g.heightM - c.heightM)).toBeLessThan(1e-3);
    }
  });
});

describe('aberration and light deflection vs ERFA', () => {
  it('relativistic aberration (iauAb)', () => {
    const s = new ErrorStats();
    for (const c of fx.apparent)
      s.add(angleBetween(aberration(c.p, c.vKmS, c.sunDistAu), c.aberrated));
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.apparentRad,
    );
  });

  it('solar light deflection (iauLd)', () => {
    const s = new ErrorStats();
    for (const c of fx.apparent) {
      s.add(angleBetween(lightDeflection(1, c.p, c.q, c.e, c.emAu * AU_KM), c.deflected));
    }
    expect(s.report(expect.getState().currentTestName ?? '').max, s.toString()).toBeLessThan(
      TOL.frames.apparentRad,
    );
  });
});
