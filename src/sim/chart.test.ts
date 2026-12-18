import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { lahiriAyanamsa, separationDeg, signOf } from '@/core/astrology';
import { earthOrientation } from '@/core/frames/precessionNutation';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { computeChart } from './chart';

const eph = createEphemeris(getCatalog());
const instant = Instant.fromIso('2026-12-18T12:00:00Z');

describe('chart', () => {
  const trop = computeChart(eph, instant, 48.8566, 2.3522, {
    zodiac: 'tropical',
    houses: 'placidus',
  });
  const sid = computeChart(eph, instant, 48.8566, 2.3522, {
    zodiac: 'sidereal',
    houses: 'whole-sign',
  });

  it('puts the Sun in Sagittarius on 18 December, late in the tropical sign and early in the sidereal one', () => {
    const sun = trop.points.find((p) => p.id === 'sun')!;
    expect(signOf(sun.lon).sign).toBe(8); // Sagittarius, 26°
    const sSun = sid.points.find((p) => p.id === 'sun')!;
    expect(signOf(sSun.lon).sign).toBe(8); // sidereal Sagittarius, about 2°
  });

  it('sidereal longitudes are the tropical ones less the ayanamsa and the nutation', () => {
    const eo = earthOrientation(instant.tt);
    const shift = lahiriAyanamsa(eo.t) + eo.nutation.dpsi;
    trop.points.forEach((p, i) => {
      expect(separationDeg(p.lon - shift, sid.points[i]!.lon)).toBeLessThan(1e-9);
    });
  });

  it('whole-sign houses start at the ascendant’s own sign in the chart’s zodiac', () => {
    expect(sid.cusps).not.toBeNull();
    expect(signOf(sid.cusps![0]!).sign).toBe(signOf(sid.ascendant).sign);
    expect(signOf(sid.cusps![0]!).degrees).toBeCloseTo(0, 9);
  });

  it('every point has a house; Placidus gives none near the pole', () => {
    expect(trop.points.every((p) => p.house !== null)).toBe(true);
    const north = computeChart(eph, Instant.fromIso('2026-06-21T06:00:00Z'), 78.2, 15.6, {
      zodiac: 'tropical',
      houses: 'placidus',
    });
    expect(north.cusps).toBeNull();
    expect(north.points.every((p) => p.house === null)).toBe(true);
  });
});
