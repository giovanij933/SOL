/**
 * The astrology layer against independent references (tests/fixtures/astrology/charts.json,
 * pipeline/src/orrery_pipeline/fixtures/astrology_reference.py): 36 charts 1900–2100.
 *
 * - Positions: the chart's apparent longitudes (sim/chart.ts on the DE440 tier) against
 *   Skyfield's reduction of DE440.
 * - Ascendant and midheaven: the closed formulas (core/astrology/houses.ts) against a
 *   vector solution, from the reference's own sidereal time and obliquity.
 * - Placidus: the fixed-point iteration against bracketing and bisection.
 * - Sidereal time: the app's GAST (IAU 2000B) from the reference's ΔT against Skyfield's.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { ascendant, eclipticOfDate, houseCusps, midheaven, separationDeg } from '@/core/astrology';
import { earthOrientation, gast } from '@/core/frames/precessionNutation';
import { DEG, RAD } from '@/core/math/angles';
import { addSeconds, Instant, makeJD } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { createDe440Provider, parseDe440Chunk } from '@/ephemeris/providers/de440';
import { apparentEcliptic, CHART_BODIES, computeChart } from '@/sim/chart';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

type Case = [
  number,
  number,
  number,
  number,
  number,
  number,
  Record<string, [number, number, number]>,
  number,
  number,
  number[],
];
const fx = loadFixture<{ cases: Case[] }>('astrology/charts.json');

const DIR = new URL('../../public/data/de440/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as {
  chunks: { file: string }[];
};
const de = createDe440Provider();
for (const c of manifest.chunks) {
  const b = readFileSync(new URL(c.file, DIR));
  de.add(parseDe440Chunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
}
const eph = createEphemeris(getCatalog(), { precision: [de] });

describe('astrology against independent references', () => {
  it('apparent ecliptic longitudes and latitudes (DE440 via Skyfield)', () => {
    const lon = new ErrorStats();
    const lat = new ErrorStats();
    let retroMismatch = 0;
    for (const [tt, , , , , , bodies] of fx.cases) {
      const instant = Instant.fromTT(makeJD(2451545.0, tt));
      const toEcl = eclipticOfDate(earthOrientation(instant.tt));
      for (const b of CHART_BODIES) {
        const ref = bodies[b.id]!;
        const [l, bt, rate] = apparentEcliptic(eph, b.id, instant, toEcl);
        lon.add(separationDeg(l, ref[0] * DEG) * 3600, `${b.id} ${tt}`);
        lat.add(Math.abs(bt * RAD - ref[1]) * 3600, `${b.id} ${tt}`);
        if (rate < 0 !== (ref[2] === 1)) retroMismatch++;
      }
    }
    lon.report('astrology: longitude (″)');
    lat.report('astrology: latitude (″)');
    expect(lon.max).toBeLessThan(TOL.astrology.lonArcsec);
    expect(lat.max).toBeLessThan(TOL.astrology.lonArcsec);
    expect(retroMismatch).toBe(0);
  });

  it('sidereal time from the same ΔT', () => {
    const s = new ErrorStats();
    for (const [tt, dT, , , gastDeg] of fx.cases) {
      const ttJd = makeJD(2451545.0, tt);
      const ut1 = addSeconds(ttJd, -dT);
      const g = gast(ut1, ttJd) * RAD;
      s.add(Math.abs(((g - gastDeg + 540) % 360) - 180) * 3600, String(tt));
    }
    s.report('astrology: GAST (″)');
    expect(s.max).toBeLessThan(TOL.astrology.gastArcsec);
  });

  it('ascendant, midheaven and Placidus cusps from the same sidereal time', () => {
    const angles = new ErrorStats();
    const cusps = new ErrorStats();
    for (const [, , lat, lon, gastDeg, epsDeg, , asc, mc, plac] of fx.cases) {
      const ramc = (gastDeg + lon) * DEG;
      const eps = epsDeg * DEG;
      angles.add(separationDeg(ascendant(ramc, eps, lat * DEG), asc * DEG) * 3600, 'asc');
      angles.add(separationDeg(midheaven(ramc, eps), mc * DEG) * 3600, 'mc');
      const c = houseCusps('placidus', ramc, eps, lat * DEG);
      expect(c).not.toBeNull();
      c!.forEach((x, i) => cusps.add(separationDeg(x, plac[i]! * DEG) * 3600, `cusp ${i + 1}`));
    }
    angles.report('astrology: ASC and MC (″)');
    cusps.report('astrology: Placidus cusps (″)');
    expect(angles.max).toBeLessThan(TOL.astrology.anglesArcsec);
    expect(cusps.max).toBeLessThan(TOL.astrology.anglesArcsec);
  });

  it('the whole chart, on the app’s own ΔT', () => {
    const s = new ErrorStats();
    const dts = new ErrorStats();
    for (const [tt, dT, lat, lon, , , , asc] of fx.cases) {
      const instant = Instant.fromTT(makeJD(2451545.0, tt));
      const chart = computeChart(eph, instant, lat, lon, {
        zodiac: 'tropical',
        houses: 'placidus',
      });
      expect(chart.points.length).toBe(CHART_BODIES.length + 1);
      expect(chart.cusps).not.toBeNull();
      dts.add(instant.deltaT - dT, String(tt));
      s.add(separationDeg(chart.ascendant, asc * DEG) * 3600, String(tt));
    }
    dts.report('astrology: the app’s ΔT − Skyfield’s (s)');
    s.report('astrology: ASC, the app’s ΔT (″)');
    expect(s.max).toBeLessThan(TOL.astrology.ascOwnDeltaTArcsec);
  });
});
