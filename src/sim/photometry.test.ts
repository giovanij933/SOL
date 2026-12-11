import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { AU_KM, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { COMET_MODEL, headMagnitude } from './comets';
import {
  apparentMagnitude,
  hgMagnitude,
  lambertAlbedo,
  lambertPhase,
  nearFieldFactor,
} from './photometry';
import { World } from './world';

/**
 * Light from a unit sphere shaded with Lambert albedo A, lit along s and seen along v (unit
 * vectors from the body), integrated over what the observer sees: ∫ A(n·s)(n·v) dω over the
 * lit, visible hemisphere. Times (R/Δ)² this is ∫ L dΩ in units of E☉/π.
 */
function diskIntegral(A: number, alpha: number, n = 400): number {
  const s = [1, 0, 0];
  const v = [Math.cos(alpha), Math.sin(alpha), 0];
  let sum = 0;
  // Midpoint rule over the unit sphere (θ from +z, φ around it).
  for (let i = 0; i < n; i++) {
    const theta = (Math.PI * (i + 0.5)) / n;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let j = 0; j < 2 * n; j++) {
      const phi = (Math.PI * (j + 0.5)) / n;
      const nx = st * Math.cos(phi);
      const ny = st * Math.sin(phi);
      const ns = nx * s[0]! + ny * s[1]! + ct * s[2]!;
      const nv = nx * v[0]! + ny * v[1]! + ct * v[2]!;
      if (ns > 0 && nv > 0) sum += A * ns * nv * st;
    }
  }
  return sum * (Math.PI / n) * (Math.PI / n);
}

describe('Lambert spheres', () => {
  it('phase function: 1 full, 1/π at quadrature, 0 new', () => {
    expect(lambertPhase(0)).toBeCloseTo(1, 12);
    expect(lambertPhase(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 12);
    expect(lambertPhase(Math.PI)).toBeCloseTo(0, 12);
  });

  it('a sphere shaded with A = 3p/2 carries the flux of geometric albedo p, at every phase', () => {
    // The magnitude model: F/F☉ = p·Φ(α)·(R/Δ)², i.e. ∫ L dΩ = π·p·Φ(α)·(R/Δ)².
    const p = 0.442;
    for (const deg of [0, 10, 50, 90, 150]) {
      const alpha = (deg * Math.PI) / 180;
      const want = Math.PI * p * lambertPhase(alpha);
      expect(diskIntegral(lambertAlbedo(p), alpha) / want, `${deg}°`).toBeCloseTo(1, 3);
    }
  });
});

/**
 * The same, for an observer at distance 1/x from the centre of a unit sphere (no far-field
 * approximation): ∫ (n·s)₊ (n·(o − p))₊ / |o − p|³ dA, brute force over the whole sphere.
 */
function nearIntegral(x: number, alpha: number, n = 600): number {
  const d = 1 / x;
  const s = [Math.sin(alpha), 0, Math.cos(alpha)];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const theta = (Math.PI * (i + 0.5)) / n;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let j = 0; j < 2 * n; j++) {
      const phi = (Math.PI * (j + 0.5)) / n;
      const p = [st * Math.cos(phi), st * Math.sin(phi), ct];
      const ns = p[0]! * s[0]! + p[2]! * s[2]!;
      const toObs = [-p[0]!, -p[1]!, d - p[2]!];
      const nv = p[0]! * toObs[0]! + p[1]! * toObs[1]! + p[2]! * toObs[2]!;
      if (ns > 0 && nv > 0) sum += (ns * nv * st) / Math.hypot(...toObs) ** 3;
    }
  }
  return sum * (Math.PI / n) ** 2;
}

describe('a Lambert sphere seen from close by', () => {
  it('matches the closed form at zero phase', () => {
    for (const x of [0.01, 0.1, 1 / 5.5, 0.5, 0.9]) {
      const want = (2 + x ** 3 - (2 + x * x) * Math.sqrt(1 - x * x)) / x ** 3;
      // Measured: 2·10⁻⁹ at x = 0.9, where the light of the near side peaks sharply.
      expect(nearFieldFactor(x, 0) / want, `x ${x}`).toBeCloseTo(1, 8);
    }
    // 5.5 radii away, 14 % brighter than the far-field formula.
    expect(nearFieldFactor(1 / 5.5, 0)).toBeCloseTo(1.138, 3);
  });

  it('matches brute-force integration over the sphere at any phase', () => {
    const x = 1 / 5.5;
    for (const deg of [10, 60, 120]) {
      const alpha = (deg * Math.PI) / 180;
      const want = nearIntegral(x, alpha) / (((2 * Math.PI) / 3) * lambertPhase(alpha) * x * x);
      expect(Math.abs(nearFieldFactor(x, alpha) / want - 1), `${deg}°`).toBeLessThan(1e-3);
    }
  });

  it('tends to the far-field formula with distance, and grows as the observer closes in', () => {
    for (const deg of [0, 10, 50, 90, 150]) {
      const alpha = (deg * Math.PI) / 180;
      expect(nearFieldFactor(1e-5, alpha), `${deg}°`).toBeCloseTo(1, 3);
    }
    let last = 1;
    for (const x of [0.01, 0.05, 0.1, 0.2, 0.4]) {
      const f = nearFieldFactor(x, (10 * Math.PI) / 180);
      expect(f).toBeGreaterThan(last);
      last = f;
    }
  });
});

describe('the H, G system', () => {
  it('gives H at 1 au from the Sun and the observer, at zero phase', () => {
    expect(hgMagnitude(3.31, 0.12, 1, 1, 0)).toBeCloseTo(3.31, 12);
  });

  it('dims with distance as 5 log₁₀(r·Δ) and with phase', () => {
    expect(hgMagnitude(3.31, 0.12, 2.77, 1.9, 0) - 3.31).toBeCloseTo(
      5 * Math.log10(2.77 * 1.9),
      12,
    );
    expect(hgMagnitude(3.31, 0.12, 1, 1, 0.3)).toBeGreaterThan(3.31);
  });
});

describe('a comet’s magnitude', () => {
  const catalog = getCatalog();
  /** Halley's magnitude from Earth at `iso`, and its pieces. */
  const halleyAt = (iso: string) => {
    const w = new World(catalog, createEphemeris(catalog));
    w.update(Instant.fromIso(iso));
    const [halley, sun, earth] = [w.get('halley'), w.get('sun'), w.get('earth')];
    const at = (b: typeof sun) => [b.state[0]!, b.state[1]!, b.state[2]!];
    const d = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    const r = d(at(halley), at(sun));
    const delta = d(at(halley), at(earth));
    const law = halley.body.magnitude;
    if (law?.model !== 'comet') throw new Error('Halley has no comet magnitude law');
    const alpha = Math.acos(
      ((halley.state[0]! - sun.state[0]!) * (halley.state[0]! - earth.state[0]!) +
        (halley.state[1]! - sun.state[1]!) * (halley.state[1]! - earth.state[1]!) +
        (halley.state[2]! - sun.state[2]!) * (halley.state[2]! - earth.state[2]!)) /
        (r * delta),
    );
    return {
      m: apparentMagnitude(halley, sun, earth.state),
      lawMag: law.M1 + 5 * Math.log10(delta / AU_KM) + law.K1 * Math.log10(r / AU_KM),
      H: headMagnitude(law, r),
      nucleus:
        SUN_APPARENT_MAG_V -
        2.5 *
          Math.log10(
            halley.body.render.albedo! *
              lambertPhase(alpha) *
              (halley.meanRadiusKm / delta) ** 2 *
              (AU_KM / r) ** 2,
          ),
    };
  };

  it('follows its magnitude law while active (Halley, March 1986)', () => {
    const h = halleyAt('1986-03-10T00:00:00Z');
    expect(h.H).toBeLessThanOrEqual(COMET_MODEL.faintestTailMag);
    expect(h.m).toBe(h.lawMag);
  });

  it('is its bare nucleus when inactive (Halley near aphelion, 2026)', () => {
    const h = halleyAt('2026-12-11T13:00:00Z');
    expect(h.H).toBeGreaterThan(COMET_MODEL.faintestTailMag);
    expect(h.m).toBeCloseTo(h.nucleus, 9);
    // The law would claim a coma 4 magnitudes brighter than the nucleus.
    expect(h.lawMag).toBeLessThan(h.m - 3.5);
    expect(h.m).toBeGreaterThan(29);
    expect(h.m).toBeLessThan(30);
  });
});
