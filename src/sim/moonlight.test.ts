import * as Astronomy from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { LUMA } from '@/core/optics/colour';
import { Instant } from '@/core/time';
import { AU_KM, SUN_APPARENT_MAG_V, SUN_B_MINUS_V } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { moonColour, moonlightOn } from './moonlight';
import { apparentMagnitude, phasePolynomialMagnitude } from './photometry';
import { ShadowPlan } from './shadows';
import { World } from './world';

const catalog = getCatalog();
const lum = (c: readonly number[]) => LUMA[0] * c[0]! + LUMA[1] * c[1]! + LUMA[2] * c[2]!;

function worldAt(date: Date) {
  const w = new World(catalog, createEphemeris(catalog));
  w.update(Instant.fromIso(date.toISOString()));
  return w;
}

const dist = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('the Moon’s phase law', () => {
  const law = { V0: -12.73, distanceKm: 384_400, b: 0.026, c: 4e-9 };

  it('is −12.73 full at its mean distance, 2.6 magnitudes fainter at quarter', () => {
    expect(phasePolynomialMagnitude(law, 1, 384_400, 0)).toBeCloseTo(-12.73, 12);
    // 0.026·90 + 4·10⁻⁹·90⁴ = 2.34 + 0.262.
    expect(phasePolynomialMagnitude(law, 1, 384_400, Math.PI / 2)).toBeCloseTo(-10.12756, 5);
    // Nearer and farther: 5 log₁₀ of the distances.
    expect(phasePolynomialMagnitude(law, 1.01, 356_500, 0)).toBeCloseTo(
      -12.73 + 5 * Math.log10((1.01 * 356_500) / 384_400),
      12,
    );
  });

  it('gives the Moon’s magnitude astronomy-engine gives, within 0.02', () => {
    // The same law (Allen's), normalised there at 385 000.6 km.
    for (const iso of ['2026-12-24T01:00:00Z', '2026-12-31T12:00:00Z', '2027-01-03T00:00:00Z']) {
      const date = new Date(iso);
      const w = worldAt(date);
      const m = apparentMagnitude(w.get('moon'), w.get('sun'), w.get('earth').state);
      const ref = Astronomy.Illumination(Astronomy.Body.Moon, date).mag;
      expect(Math.abs(m - ref), iso).toBeLessThan(0.02);
    }
  });
});

describe('moonlight', () => {
  it('is the Sun’s colour, reddened by the Moon’s B − V, at unit luminance', () => {
    const c = moonColour(0.92);
    expect(lum(c)).toBeCloseTo(1, 12);
    // Blue over green is 10^(−0.4·(0.92 − 0.653)) = 0.78199; red over green, the same power
    // of the wavelength, (680/550)^1.1021 = 1.2634.
    expect(c[2] / c[1]).toBeCloseTo(0.78199, 5);
    expect(c[0] / c[1]).toBeCloseTo(1.2634, 4);
    const grey = moonColour(SUN_B_MINUS_V);
    for (const x of grey) expect(x).toBeCloseTo(1, 12);
  });

  it('at full Moon is 2.4 millionths of sunlight, from the Moon’s direction and size', () => {
    const full = Astronomy.SearchMoonPhase(180, new Date('2026-12-15T00:00:00Z'), 40)!.date;
    const w = worldAt(full);
    const earth = w.get('earth');
    const moon = w.get('moon');
    const sun = w.get('sun');
    const ml = moonlightOn(w, earth)!;
    expect(ml.moon).toBe(moon);
    const m = apparentMagnitude(moon, sun, earth.state);
    const mSun = SUN_APPARENT_MAG_V + 5 * Math.log10(dist(sun.state, earth.state) / AU_KM);
    expect(lum(ml.weight) / Math.pow(10, -0.4 * (m - mSun))).toBeCloseTo(1, 12);
    expect(lum(ml.weight)).toBeGreaterThan(1.8e-6);
    expect(lum(ml.weight)).toBeLessThan(3.2e-6);
    // Redder than sunlight.
    expect(ml.weight[0]).toBeGreaterThan(ml.weight[2]);
    const d = dist(moon.state, earth.state);
    expect(ml.angularRadius).toBeCloseTo(Math.asin(moon.meanRadiusKm / d), 12);
    for (let k = 0; k < 3; k++) {
      expect(ml.dirIcrf[k]).toBeCloseTo((moon.state[k]! - earth.state[k]!) / d, 12);
    }
  });

  it('at first quarter is about a tenth of full Moon’s', () => {
    const quarter = Astronomy.SearchMoonPhase(90, new Date('2026-12-01T00:00:00Z'), 40)!.date;
    const full = Astronomy.SearchMoonPhase(180, new Date('2026-12-15T00:00:00Z'), 40)!.date;
    const q = lum(moonlightOn(worldAt(quarter), worldAt(quarter).get('earth'))!.weight);
    const wf = worldAt(full);
    const f = lum(moonlightOn(wf, wf.get('earth'))!.weight);
    expect(q / f).toBeGreaterThan(0.07);
    expect(q / f).toBeLessThan(0.13);
  });

  it('goes out in a total lunar eclipse (14 March 2025)', () => {
    const w = worldAt(new Date('2025-03-14T06:58:43Z'));
    const shadows = new ShadowPlan(w);
    shadows.update();
    const earth = w.get('earth');
    const moon = w.get('moon');
    expect(moonlightOn(w, earth)).not.toBeNull();
    // No sunlight reaches the Moon's centre in the umbra (refraction is not modelled).
    expect(shadows.centreLight[moon.index]).toBeLessThan(1e-3);
    const eclipsed = moonlightOn(w, earth, shadows.centreLight);
    const plain = lum(moonlightOn(w, earth)!.weight);
    expect(eclipsed === null || lum(eclipsed.weight) < 1e-3 * plain).toBe(true);
  });

  it('comes from Mars’s moons faintly, and from none for Venus', () => {
    const w = worldAt(new Date('2026-12-12T00:00:00Z'));
    expect(moonlightOn(w, w.get('venus'))).toBeNull();
    const mars = moonlightOn(w, w.get('mars'));
    if (mars) {
      expect(['phobos', 'deimos']).toContain(mars.moon.id);
      expect(lum(mars.weight)).toBeLessThan(1e-6);
    }
  });
});
