import { describe, expect, it } from 'vitest';
import { DEG, wrapTwoPi } from '../math/angles';
import {
  ascendant,
  findAspects,
  formatSignPosition,
  houseCusps,
  houseOf,
  lahiriAyanamsa,
  LAHIRI_AT_EPOCH_DEG,
  LAHIRI_EPOCH_JD,
  midheaven,
  separationDeg,
  signOf,
} from '.';

describe('signs', () => {
  it('cuts the ecliptic into 30° signs from the equinox', () => {
    expect(signOf(0)).toEqual({ sign: 0, degrees: 0 });
    expect(signOf(45 * DEG).sign).toBe(1);
    expect(signOf(359.9999 * DEG).sign).toBe(11);
    const neg = signOf(-1 * DEG);
    expect(neg.sign).toBe(11);
    expect(neg.degrees).toBeCloseTo(29, 9);
  });

  it('formats degrees and whole minutes in the sign', () => {
    expect(formatSignPosition(125.37 * DEG)).toBe('5°22′ Leo');
    expect(formatSignPosition(29.99999 * DEG)).toBe('29°59′ Aries');
    expect(formatSignPosition(0.5 * DEG, true)).toBe('0°30′ ♈\uFE0E');
  });
});

describe('Lahiri ayanamsa', () => {
  it('holds its defining value at its epoch', () => {
    const t0 = (LAHIRI_EPOCH_JD - 2451545) / 36525;
    expect(lahiriAyanamsa(t0) / DEG).toBeCloseTo(LAHIRI_AT_EPOCH_DEG, 12);
  });

  it('grows by the general precession, about 50.3″ a year', () => {
    const perYear = ((lahiriAyanamsa(0.01) - lahiriAyanamsa(0)) / DEG) * 3600;
    expect(perYear).toBeCloseTo(50.29, 1);
    // Near 23°51′ at J2000.
    expect(lahiriAyanamsa(0) / DEG).toBeCloseTo(23.857, 2);
  });
});

describe('aspects', () => {
  it('measures separation along the ecliptic', () => {
    expect(separationDeg(10 * DEG, 350 * DEG)).toBeCloseTo(20, 9);
    expect(separationDeg(0, Math.PI)).toBeCloseTo(180, 9);
  });

  it('finds the tightest aspect per pair, tightest first', () => {
    const a = findAspects([0, 121 * DEG, 181 * DEG, 45 * DEG]);
    expect(a.map((x) => [x.a, x.b, x.kind])).toEqual([
      [1, 2, 'sextile'],
      [0, 1, 'trine'],
      [0, 2, 'opposition'],
    ]);
    expect(a[1]!.orbDeg).toBeCloseTo(1, 9);
  });
});

describe('angles and houses', () => {
  const eps = 23.44 * DEG;

  it('puts the midheaven at RAMC on the equinoxes and solstices', () => {
    for (const r of [0, 90, 180, 270]) expect(midheaven(r * DEG, eps) / DEG).toBeCloseTo(r, 9);
  });

  it('at the equator with RAMC 0, the ascendant is 0° Cancer (90°)', () => {
    expect(ascendant(0, eps, 0) / DEG).toBeCloseTo(90, 9);
  });

  it('equal and whole-sign houses', () => {
    const asc = ascendant(1, eps, 0.8);
    const eq = houseCusps('equal', 1, eps, 0.8)!;
    eq.forEach((c, i) => expect(separationDeg(c, asc + i * 30 * DEG)).toBeLessThan(1e-9));
    const ws = houseCusps('whole-sign', 1, eps, 0.8)!;
    const r = (ws[0]! / DEG) % 30;
    expect(Math.min(r, 30 - r)).toBeCloseTo(0, 9);
    expect(houseOf(asc, ws)).toBe(1);
  });

  it('Placidus at the equator: every semi-arc is 90°, so cusps lie 30° of RA apart', () => {
    const ramc = 0.7;
    const c = houseCusps('placidus', ramc, eps, 0)!;
    const ra = (lon: number) => wrapTwoPi(Math.atan2(Math.sin(lon) * Math.cos(eps), Math.cos(lon)));
    expect(ra(c[10]!) / DEG).toBeCloseTo((ramc / DEG + 30) % 360, 8);
    expect(ra(c[11]!) / DEG).toBeCloseTo((ramc / DEG + 60) % 360, 8);
    expect(ra(c[1]!) / DEG).toBeCloseTo((ramc / DEG + 120) % 360, 8);
  });

  it('Placidus cusps run counter-clockwise from the ascendant', () => {
    for (const lat of [-50, -20, 10, 40, 60]) {
      for (let r = 0; r < 360; r += 30) {
        const c = houseCusps('placidus', r * DEG, eps, lat * DEG)!;
        let total = 0;
        for (let i = 0; i < 12; i++) total += wrapTwoPi(c[(i + 1) % 12]! - c[i]!);
        expect(total / DEG).toBeCloseTo(360, 6);
      }
    }
  });

  it('Placidus is undefined for some sidereal times beyond the polar circle; the others never', () => {
    let undefinedCount = 0;
    for (let r = 0; r < 360; r += 5) {
      if (houseCusps('placidus', r * DEG, eps, 75 * DEG) === null) undefinedCount++;
      expect(houseCusps('whole-sign', r * DEG, eps, 75 * DEG)).not.toBeNull();
      expect(houseCusps('equal', r * DEG, eps, 75 * DEG)).not.toBeNull();
    }
    expect(undefinedCount).toBeGreaterThan(0);
  });
});
