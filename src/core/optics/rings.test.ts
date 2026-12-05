import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import {
  distanceToAnnulus,
  LUMA,
  ringAlbedo,
  ellipsoidShadow,
  henyeyGreenstein,
  opticalDepth,
  reflectedFactor,
  ringIoverF,
  ringPhase,
  ringShadowTransmittance,
  transmittedFactor,
  viewOpacity,
} from './rings';

/** Mean of f(μ) over the hemisphere's cosine, ∫₀¹ f(μ) dμ (midpoint rule). */
function integrate(f: (mu: number) => number, n = 4000): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += f((i + 0.5) / n);
  return s / n;
}

const SATURN: Vec3 = [60268, 60268, 54364];
/** The Sun's angular radius from Saturn (rad). */
const SUN_AT_SATURN = 696_000 / 1.43e9;

describe('ring optical depth and opacity', () => {
  it('maps texture opacity monotonically to a finite optical depth', () => {
    expect(opticalDepth(0)).toBe(0);
    let last = 0;
    for (let a = 0.05; a <= 1; a += 0.05) {
      const t = opticalDepth(a);
      expect(t).toBeGreaterThan(last);
      last = t;
    }
    expect(opticalDepth(1)).toBeLessThan(16);
  });

  it('is translucent face-on and opaque edge-on', () => {
    const tau = opticalDepth(0.7); // A-ring-like
    expect(viewOpacity(tau, 1)).toBeLessThan(0.5);
    expect(viewOpacity(tau, 0.02)).toBeGreaterThan(0.999);
  });
});

describe('ring particle albedo', () => {
  const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
  // Linear colours of the strip: brightest B ring texel and a typical C ring texel.
  const bRing: Vec3 = [0.3, 0.27, 0.22];
  const cRing: Vec3 = [0.035, 0.032, 0.028];

  it('gives the B ring ϖ ≈ 0.6 and the C ring about a third of it, keeping the hue', () => {
    expect(lum(ringAlbedo(bRing))).toBeCloseTo(0.6, 1);
    const ratio = lum(ringAlbedo(cRing)) / lum(ringAlbedo(bRing));
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.45);
    const a = ringAlbedo(bRing);
    expect(a[0] / a[2]).toBeCloseTo(bRing[0] / bRing[2], 12);
  });
});

describe('ring phase function', () => {
  it.each([-0.5, 0, 0.7])('Henyey–Greenstein g = %s has mean 1 over the sphere', (g) => {
    // (1/4π)∫P dΩ = (1/2)∫₋₁¹ P(cosθ) dcosθ
    expect(integrate((u) => henyeyGreenstein(g, 2 * u - 1), 20000)).toBeCloseTo(1, 3);
  });

  it('backscatters: brighter at opposition than at quadrature, with a forward lobe', () => {
    expect(integrate((u) => ringPhase(2 * u - 1), 20000)).toBeCloseTo(1, 3);
    const zero = ringPhase(1);
    const quad = ringPhase(0);
    const forward = ringPhase(-1);
    expect(zero).toBeGreaterThan(5 * quad);
    expect(forward).toBeGreaterThan(quad);
  });
});

describe('single-scattering slab', () => {
  it('reflection tends to Lommel–Seeliger for a thick ring and to τ/μ for a thin one', () => {
    expect(reflectedFactor(50, 0.6, 0.3)).toBeCloseTo(0.6 / 0.9, 9);
    expect(reflectedFactor(1e-6, 0.6, 0.3) / 1e-6).toBeCloseTo(1 / 0.3, 4);
  });

  it('transmission vanishes for a thick ring, is τ/μ for a thin one, and is continuous at μ = μ₀', () => {
    expect(transmittedFactor(50, 0.6, 0.3)).toBeLessThan(1e-30);
    expect(transmittedFactor(1e-6, 0.6, 0.3) / 1e-6).toBeCloseTo(1 / 0.3, 4);
    const tau = 0.4;
    const limit = transmittedFactor(tau, 0.5, 0.5);
    expect(transmittedFactor(tau, 0.5, 0.5 + 1.0001e-3)).toBeCloseTo(limit, 2);
    expect(transmittedFactor(tau, 0.5, 0.5 - 1.0001e-3)).toBeCloseTo(limit, 2);
  });

  // Flux budget with ϖ = 1 and an isotropic phase function (I/F = ¼·factor): scattered flux
  // out of both faces plus the directly transmitted beam never exceeds the incident flux,
  // and equals it to first order in τ (single scattering is exact for thin rings).
  it.each([
    [0.01, 0.5],
    [0.1, 0.5],
    [1, 0.3],
    [3, 0.9],
  ])('conserves energy at τ = %s, μ₀ = %s', (tau, mu0) => {
    const out = (f: (m: number) => number) => (2 / mu0) * integrate((m) => 0.25 * f(m) * m);
    const reflected = out((m) => reflectedFactor(tau, mu0, m));
    const transmitted = out((m) => transmittedFactor(tau, mu0, m));
    const total = reflected + transmitted + Math.exp(-tau / mu0);
    expect(total).toBeLessThanOrEqual(1 + 1e-6);
    if (tau <= 0.01) expect(total).toBeGreaterThan(1 - 2 * (tau / mu0) ** 2);
  });

  it('shows the B ring dark and the C ring bright from the unlit side, and the reverse lit', () => {
    const sun: Vec3 = [0.9, 0, 0.436]; // Sun 26° above the ring plane, northern side
    const down: Vec3 = [0.6, 0, -0.8]; // view ray going down: camera on the north side
    const up: Vec3 = [0.6, 0, 0.8]; // camera on the south side
    const b = 0.97; // B-ring-like opacity
    const c = 0.4; // C-ring-like
    expect(ringIoverF(b, 0.6, sun, down, 1)).toBeGreaterThan(ringIoverF(c, 0.6, sun, down, 1));
    expect(ringIoverF(b, 0.6, sun, up, -1)).toBeLessThan(ringIoverF(c, 0.6, sun, up, -1));
  });
});

describe('Saturn’s shadow on its rings', () => {
  it('falls behind the planet when the Sun is in the ring plane', () => {
    const sun: Vec3 = [1, 0, 0];
    expect(ellipsoidShadow([-100_000, 0, 0], sun, SATURN, SUN_AT_SATURN)).toBe(0);
    expect(ellipsoidShadow([100_000, 0, 0], sun, SATURN, SUN_AT_SATURN)).toBe(1);
    expect(ellipsoidShadow([-100_000, 59_500, 0], sun, SATURN, SUN_AT_SATURN)).toBe(0);
    expect(ellipsoidShadow([-100_000, 61_000, 0], sun, SATURN, SUN_AT_SATURN)).toBe(1);
  });

  it('ends where the ray to the Sun grazes the oblate limb (Sun 26.7° above the rings)', () => {
    const e = (26.7 * Math.PI) / 180;
    const sun: Vec3 = [Math.cos(e), 0, Math.sin(e)];
    const [a, , c] = SATURN;
    // Tangency of the ray from (−x, 0, 0) along `sun` to the spheroid x²/a² + z²/c² = 1.
    const xEnd = Math.sqrt(c * c * Math.cos(e) ** 2 + a * a * Math.sin(e) ** 2) / Math.sin(e);
    expect(xEnd).toBeCloseTo(123_780, -2);
    expect(ellipsoidShadow([-(xEnd - 300), 0, 0], sun, SATURN, SUN_AT_SATURN)).toBeLessThan(0.01);
    expect(ellipsoidShadow([-(xEnd + 300), 0, 0], sun, SATURN, SUN_AT_SATURN)).toBeGreaterThan(
      0.99,
    );
    const mid = ellipsoidShadow([-xEnd, 0, 0], sun, SATURN, SUN_AT_SATURN);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
  });
});

describe('the rings’ shadow on Saturn', () => {
  const e = (20 * Math.PI) / 180;
  const sun: Vec3 = [Math.cos(e), 0, Math.sin(e)];
  const inner = 74_658;
  const outer = 136_780;

  it('dims the hemisphere facing the unlit side by e^(−τ/μ₀) where the sunward ray crosses the rings', () => {
    // From the south pole the ray to the Sun crosses the ring plane at x = c·cot e ≈ 149,000
    // km: outside the rings. Halfway down the southern hemisphere it crosses the B ring.
    const p: Vec3 = [30_000, 0, -30_000];
    const t = 30_000 / Math.sin(e);
    const r = 30_000 + t * Math.cos(e);
    expect(r).toBeGreaterThan(inner);
    expect(r).toBeLessThan(outer);
    const T = ringShadowTransmittance(p, sun, inner, outer, () => 0.95);
    expect(T).toBeCloseTo(Math.exp(-opticalDepth(0.95) / Math.sin(e)), 12);
    expect(ringShadowTransmittance([0, 0, -54_364], sun, inner, outer, () => 0.95)).toBe(1);
  });

  it('leaves the sunlit side of the ring plane untouched', () => {
    expect(ringShadowTransmittance([30_000, 0, 30_000], sun, inner, outer, () => 0.95)).toBe(1);
  });
});

describe('distance to the ring annulus', () => {
  it('measures to the plane above the rings and to the nearest edge elsewhere', () => {
    expect(distanceToAnnulus([100_000, 0, 1e-3], 74_658, 136_780)).toBe(1e-3);
    expect(distanceToAnnulus([0, 0, 0], 74_658, 136_780)).toBe(74_658);
    expect(distanceToAnnulus([0, 140_000, -4_000], 74_658, 136_780)).toBeCloseTo(
      Math.hypot(3_220, 4_000),
      6,
    );
  });
});
