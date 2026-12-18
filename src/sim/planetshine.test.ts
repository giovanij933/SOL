import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { Instant } from '@/core/time';
import { AU_KM, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { phasePolynomialMagnitude } from './photometry';
import { planetshineOn } from './planetshine';
import { World } from './world';

const catalog = getCatalog();

function worldAt(iso: string) {
  const w = new World(catalog, createEphemeris(catalog));
  w.update(Instant.fromIso(iso));
  return w;
}

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number] => [
  a[0]! - b[0]!,
  a[1]! - b[1]!,
  a[2]! - b[2]!,
];
const len = (v: readonly number[]) => Math.hypot(v[0]!, v[1]!, v[2]!);

/** Mallama & Hilton (2018), Earth: V(r, Δ, α) with r, Δ in au and α in degrees. */
const mallamaHilton = (r: number, delta: number, alphaDeg: number) =>
  -3.99 + 5 * Math.log10(r * delta) - 1.06e-3 * alphaDeg + 2.054e-4 * alphaDeg ** 2;

describe('Earth’s phase law', () => {
  const law = catalog.bodies.find((b) => b.id === 'earth')!.magnitude;

  it('is Mallama & Hilton (2018)’s, as the catalogue holds it', () => {
    if (law?.model !== 'phase-polynomial') throw new Error('Earth has no phase law');
    for (const alpha of [0, 30, 90, 150, 170]) {
      const m = phasePolynomialMagnitude(law, 1.01, 0.0025 * AU_KM, (alpha * Math.PI) / 180);
      expect(m, `α = ${alpha}°`).toBeCloseTo(mallamaHilton(1.01, 0.0025, alpha), 10);
    }
  });
});

describe('planetshine', () => {
  it('lights the Moon with Earth’s light, from Earth', () => {
    const w = worldAt('2027-03-10T12:00:00Z');
    const moon = w.get('moon');
    const earth = w.get('earth');
    const sun = w.get('sun');
    const ps = planetshineOn(w, moon)!;
    expect(ps.planet.id).toBe('earth');
    const toEarth = sub(earth.state, moon.state);
    for (let k = 0; k < 3; k++) expect(ps.dirIcrf[k]).toBeCloseTo(toEarth[k]! / len(toEarth), 12);
    // Earth's phase angle: Sun–Earth–Moon.
    const es = sub(sun.state, earth.state);
    const em = sub(moon.state, earth.state);
    const alpha =
      (Math.acos((es[0] * em[0] + es[1] * em[1] + es[2] * em[2]) / (len(es) * len(em))) * 180) /
      Math.PI;
    const v = mallamaHilton(len(es) / AU_KM, len(em) / AU_KM, alpha);
    const sunAtMoon = SUN_APPARENT_MAG_V + 5 * Math.log10(len(sub(sun.state, moon.state)) / AU_KM);
    const want = Math.pow(10, -0.4 * (v - sunAtMoon));
    for (const c of ps.weight) expect(c / want).toBeCloseTo(1, 10);
    // Two days after new Moon, Earth nearly full: about 10⁻⁴ of sunlight (some 14 lux).
    expect(want).toBeGreaterThan(8e-5);
    expect(want).toBeLessThan(1.3e-4);
  });

  it('is strongest at new Moon, under a full Earth, and faint at full Moon', () => {
    const atNew = planetshineOn(
      worldAt('2027-03-08T09:30:00Z'),
      worldAt('2027-03-08T09:30:00Z').get('moon'),
    )!;
    const wFull = worldAt('2027-03-22T10:45:00Z');
    const atFull = planetshineOn(wFull, wFull.get('moon'))!;
    // Earth's phase law spans −3.99 at α = 0 to about +0.3 at 170°.
    expect(atNew.weight[1] / atFull.weight[1]).toBeGreaterThan(20);
  });

  it('comes from a moon’s planet only: Jupiter on Io, nothing on the planets', () => {
    const w = worldAt('2027-03-10T12:00:00Z');
    expect(planetshineOn(w, w.get('io'))!.planet.id).toBe('jupiter');
    expect(planetshineOn(w, w.get('earth'))).toBeNull();
    expect(planetshineOn(w, w.get('jupiter'))).toBeNull();
    expect(planetshineOn(w, w.get('sun'))).toBeNull();
  });
});
