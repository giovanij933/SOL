import * as Astronomy from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { cross, dot, norm, normalize, type Vec3 } from '../math/vec3';
import { C_KM_S } from '../units/constants';
import {
  AIR_SCALE_HEIGHT_KM,
  airDensityRatio,
  apparentPlace,
  REFRACTION_HOLD_RAD,
  refract,
  refractionRad,
  refractionSlope,
  retarded,
  trueAltitude,
  unrefract,
} from './apparent';
import { refractionDeg } from './topocentric';

const DEG = Math.PI / 180;
const ARCSEC = DEG / 3600;

/** Angle between two vectors, exact near 0. */
const angle = (a: Vec3, b: Vec3) => Math.atan2(norm(cross(a, b)), dot(a, b));

/** A seeded generator, so a failure can be reproduced. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomUnit(rand: () => number): Vec3 {
  const z = 2 * rand() - 1;
  const phi = 2 * Math.PI * rand();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(phi), r * Math.sin(phi), z];
}

/** Altitude (radians) of `u` above the plane normal to `zenith`. */
const altitude = (u: Vec3, zenith: Vec3) => Math.asin(dot(normalize(u), zenith));

describe('refraction by the air', () => {
  it('is Saemundsson’s formula as JPL Horizons applies it (astronomy-engine’s jplhor)', () => {
    for (let hDeg = -5; hDeg <= 90; hDeg += 0.05) {
      const ours = refractionRad(hDeg * DEG, 1) / DEG;
      expect(ours).toBeCloseTo(refractionDeg(hDeg), 14);
      expect(Math.abs(ours - Astronomy.Refraction('jplhor', hDeg))).toBeLessThan(1e-13);
    }
    // 29.0′ at a true altitude of 0, 34.4′ at an apparent one; held at 38.8′ below −1°.
    expect(refractionRad(0, 1) / ARCSEC / 60).toBeCloseTo(28.98, 2);
    expect(-trueAltitude(0, 1) / ARCSEC / 60).toBeCloseTo(34.43, 2);
    expect(refractionRad(REFRACTION_HOLD_RAD, 1) / ARCSEC / 60).toBeCloseTo(38.79, 2);
    expect(refractionRad(-3 * DEG, 1)).toBe(refractionRad(REFRACTION_HOLD_RAD, 1));
    // Thinner air bends less, in proportion.
    expect(refractionRad(5 * DEG, 0.37)).toBeCloseTo(0.37 * refractionRad(5 * DEG, 1), 15);
    expect(refractionRad(5 * DEG, 0)).toBe(0);
  });

  it('has the slope of its formula', () => {
    for (let hDeg = -0.99; hDeg < 90; hDeg += 0.37) {
      const h = hDeg * DEG;
      const e = 1e-7;
      const numeric = (refractionRad(h + e, 0.8) - refractionRad(h - e, 0.8)) / (2 * e);
      expect(Math.abs(refractionSlope(h, 0.8) - numeric)).toBeLessThan(1e-7);
    }
    expect(refractionSlope(-2 * DEG, 1)).toBe(0);
  });

  it('inverts to the true altitude (astronomy-engine’s InverseRefraction)', () => {
    let worst = 0;
    for (let hDeg = -0.999; hDeg <= 90; hDeg += 0.013) {
      const h = hDeg * DEG;
      const a = h + refractionRad(h, 1);
      worst = Math.max(worst, Math.abs(trueAltitude(a, 1) - h));
      const ae = (a / DEG + Astronomy.InverseRefraction('jplhor', a / DEG)) * DEG;
      expect(Math.abs(trueAltitude(a, 1) - ae)).toBeLessThan(1e-14);
    }
    expect(worst).toBeLessThan(1e-14);
    // Below −1° the lift is held, so the inverse is a plain shift…
    const held = refractionRad(REFRACTION_HOLD_RAD, 1);
    expect(trueAltitude(-5 * DEG + held, 1)).toBeCloseTo(-5 * DEG, 15);
    // …and the apparent altitudes nothing reaches give the nearest end.
    expect(trueAltitude(-89.9 * DEG, 1)).toBe(-Math.PI / 2);
    expect(trueAltitude(Math.PI / 2, 1)).toBe(Math.PI / 2);
    expect(trueAltitude(0.3, 0)).toBe(0.3);
  });

  it('turns a direction towards the zenith by the refraction, keeping its azimuth', () => {
    const rand = lcg(7);
    for (let i = 0; i < 2000; i++) {
      const zenith = randomUnit(rand);
      const u = randomUnit(rand);
      const k = [0, 0.37, 1][i % 3]!;
      const v = refract(u, zenith, k);
      expect(Math.abs(norm(v) - 1)).toBeLessThan(1e-15);
      const h = altitude(u, zenith);
      if (h > -Math.PI / 2 + 1e-6 && h < Math.PI / 2 - 1e-6) {
        expect(Math.abs(altitude(v, zenith) - h - refractionRad(h, k))).toBeLessThan(1e-14);
        // u, v and the zenith lie in one vertical plane.
        expect(Math.abs(dot(cross(u, v), zenith))).toBeLessThan(1e-15);
      }
    }
  });

  it('un-refracts what it refracts', () => {
    const rand = lcg(11);
    let worst = 0;
    for (let i = 0; i < 5000; i++) {
      const zenith = randomUnit(rand);
      const u = randomUnit(rand);
      // Within 0.65° of the nadir the held lift leaves directions nothing reaches.
      if (altitude(u, zenith) < -89 * DEG) continue;
      const k = [0.37, 1][i % 2]!;
      worst = Math.max(worst, angle(unrefract(refract(u, zenith, k), zenith, k), u));
    }
    expect(worst).toBeLessThan(1e-14);
    // At the zenith there is nothing to turn.
    const z: Vec3 = [0, 0, 1];
    expect(refract(z, z, 1)).toEqual(z);
    expect(unrefract(z, z, 1)).toEqual(z);
  });

  it('fades with the air above the ground', () => {
    expect(airDensityRatio(0.0017, 0.0017)).toBe(1);
    expect(airDensityRatio(0, 0.0017)).toBe(1);
    expect(airDensityRatio(AIR_SCALE_HEIGHT_KM + 0.0017, 0.0017)).toBeCloseTo(Math.exp(-1), 15);
    expect(airDensityRatio(400)).toBeLessThan(1e-20);
  });
});

describe('light time and aberration', () => {
  it('sees a body where it was when its light left', () => {
    // 1,000 light-seconds away, moving across the line at 10 km/s: 10,000 km behind.
    const r = retarded([1000 * C_KM_S, 0, 0], [0, 10, 0]);
    expect(r[0]).toBe(1000 * C_KM_S);
    expect(r[1]).toBeCloseTo(-10_000, 9);
    expect(r[2]).toBe(0);
  });

  it('tilts a direction by the observer’s speed over c: 20.6″ at 30 km/s', () => {
    const p = apparentPlace([1e8, 0, 0], [0, 0, 0], [0, 30, 0], [0, 0, 1], 0);
    // Perpendicular to the motion the tilt is asin(v/c) (special relativity).
    expect(angle(p.airless, [1, 0, 0]) / ARCSEC).toBeCloseTo(Math.asin(30 / C_KM_S) / ARCSEC, 6);
    expect(p.airless[1]).toBeGreaterThan(0);
    expect(p.apparent).toEqual(p.airless);
    expect(p.distKm).toBe(1e8);
  });

  it('cancels when observer and body move together (no apparent displacement)', () => {
    // Light time and aberration together depend on the relative velocity only, to first
    // order: a body moving with the observer is seen where it is, to (v/c)² = 9 × 10⁻⁹.
    const rel: Vec3 = [3e8, 4e8, 1e8];
    const v: Vec3 = [12, -25, 7];
    const p = apparentPlace(rel, v, v, [0, 0, 1], 0);
    expect(angle(p.airless, normalize(rel))).toBeLessThan((norm(v) / C_KM_S) ** 2);
  });

  it('refracts after the aberration, towards the zenith', () => {
    const zenith: Vec3 = [0, 0, 1];
    const p = apparentPlace([1e8, 0, 1e6], [0, 0, 0], [0, 0, 0], zenith, 1);
    const h = altitude(p.airless, zenith);
    expect(altitude(p.apparent, zenith) - h).toBeCloseTo(refractionRad(h, 1), 15);
  });
});
