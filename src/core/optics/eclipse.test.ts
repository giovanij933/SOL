import { describe, expect, it } from 'vitest';
import {
  circleOverlap,
  coveredHalfAngle,
  SUN_LIMB_DARKENING,
  sunVisibleFraction,
  uniformVisibleFraction,
} from './eclipse';

/** A small, deterministic pseudo-random sequence (mulberry32). */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Limb-darkened brightness at distance r from the centre of a disk of radius a. */
function brightness(r: number, a: number, [u1, u2] = SUN_LIMB_DARKENING): number {
  if (r >= a) return 0;
  const mu = Math.sqrt(1 - (r / a) ** 2);
  return 1 - u1 * (1 - mu) - u2 * (1 - mu) ** 2;
}

/** Brute force: the visible light on an n × n grid over the Sun's disk. */
function gridVisibleFraction(a: number, b: number, d: number, n = 1200, ld = SUN_LIMB_DARKENING) {
  let total = 0;
  let seen = 0;
  for (let j = 0; j < n; j++) {
    const y = a * ((2 * (j + 0.5)) / n - 1);
    for (let i = 0; i < n; i++) {
      const x = a * ((2 * (i + 0.5)) / n - 1);
      const w = brightness(Math.hypot(x, y), a, ld);
      if (w <= 0) continue;
      total += w;
      if (Math.hypot(x - d, y) >= b) seen += w;
    }
  }
  return seen / total;
}

describe('circle overlap', () => {
  it('is zero apart, the smaller disk when one contains the other', () => {
    expect(circleOverlap(1, 2, 3)).toBe(0);
    expect(circleOverlap(1, 2, 3.5)).toBe(0);
    expect(circleOverlap(1, 3, 1.5)).toBeCloseTo(Math.PI, 12);
    expect(circleOverlap(3, 1, 0)).toBeCloseTo(Math.PI, 12);
  });

  it('two unit circles a radius apart overlap by 2π/3 − √3/2', () => {
    expect(circleOverlap(1, 1, 1)).toBeCloseTo((2 * Math.PI) / 3 - Math.sqrt(3) / 2, 12);
  });

  it('is symmetric and matches a Monte Carlo estimate', () => {
    const rnd = random(7);
    for (let k = 0; k < 20; k++) {
      const a = 0.2 + rnd();
      const b = 0.2 + rnd();
      const d = (a + b) * rnd();
      expect(circleOverlap(a, b, d)).toBeCloseTo(circleOverlap(b, a, d), 12);
      // Points uniform in the square around the first circle.
      let hits = 0;
      const n = 200_000;
      for (let i = 0; i < n; i++) {
        const x = a * (2 * rnd() - 1);
        const y = a * (2 * rnd() - 1);
        if (x * x + y * y < a * a && (x - d) ** 2 + y * y < b * b) hits++;
      }
      const mc = (hits / n) * 4 * a * a;
      expect(Math.abs(circleOverlap(a, b, d) - mc)).toBeLessThan(0.01 * Math.PI * a * a);
    }
  });
});

describe('the visible fraction of the Sun', () => {
  const a = 0.00465; // the Sun from 1 au

  it('is 1 with nothing in front, 0 in totality, the annulus in an annular eclipse', () => {
    expect(sunVisibleFraction(a, 0.9 * a, 2 * a)).toBe(1);
    expect(sunVisibleFraction(a, 1.05 * a, 0.02 * a)).toBe(0);
    // Uniform disk: 1 − (b/a)².
    expect(uniformVisibleFraction(a, 0.5 * a, 0)).toBeCloseTo(0.75, 12);
  });

  it('without limb darkening, agrees with the exact uniform-disk overlap', () => {
    let worst = 0;
    for (const bRatio of [0.1, 0.5, 0.97, 1, 1.03, 3, 200]) {
      for (let k = 0; k <= 40; k++) {
        const b = bRatio * a;
        const d = ((a + b) * k) / 40;
        const err = Math.abs(sunVisibleFraction(a, b, d, [0, 0]) - uniformVisibleFraction(a, b, d));
        worst = Math.max(worst, err);
      }
    }
    // Measured: 3.9·10⁻⁴, near-grazing (b = 0.97a, d = 0.93a).
    expect(worst).toBeLessThan(5e-4);
  });

  it('with limb darkening, agrees with brute-force integration over the disk', () => {
    for (const [b, d] of [
      [0.5 * a, 0], // centred, annular: the bright centre is gone
      [0.5 * a, 0.7 * a],
      [1.02 * a, 0.5 * a], // the Moon, half-way to totality
      [1.02 * a, 1.9 * a], // first contact just past
      [50 * a, 50.3 * a], // a planet's limb, a large disk's edge
    ] as const) {
      const got = sunVisibleFraction(a, b, d);
      const want = gridVisibleFraction(a, b, d);
      expect(Math.abs(got - want), `b ${b / a}a, d ${d / a}a`).toBeLessThan(2e-3);
    }
  });

  it('a centred occulter takes more light than area: the centre is brightest', () => {
    const uniform = uniformVisibleFraction(a, 0.5 * a, 0);
    const darkened = sunVisibleFraction(a, 0.5 * a, 0);
    expect(darkened).toBeLessThan(uniform - 0.03);
  });

  it('the last crescent before totality is dimmer than its area: the limb is dark', () => {
    const b = 1.02 * a;
    const d = 0.1 * a;
    expect(sunVisibleFraction(a, b, d)).toBeLessThan(0.7 * uniformVisibleFraction(a, b, d));
    expect(sunVisibleFraction(a, b, d)).toBeGreaterThan(0);
  });

  it('grows steadily as the occulter moves off', () => {
    let last = -1;
    for (let k = 0; k <= 60; k++) {
      const v = sunVisibleFraction(a, 1.02 * a, (2.02 * a * k) / 60);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
    expect(last).toBe(1);
  });

  it('a planet’s limb through the Sun’s centre hides about half of it', () => {
    // Earth from 400 km: 70° in radius, its edge almost straight across the Sun.
    const b = (70 * Math.PI) / 180;
    expect(sunVisibleFraction(a, b, b)).toBeCloseTo(0.5, 2);
  });

  it('covered arcs: none, all, or the chord’s angle', () => {
    expect(coveredHalfAngle(1, 0.5, 3)).toBe(0); // the occulter is out of reach
    expect(coveredHalfAngle(1, 0.2, 0.1)).toBe(0); // the ring encircles it
    expect(coveredHalfAngle(0.5, 2, 1)).toBe(Math.PI); // the ring is inside it
    // A unit ring and a unit occulter at distance 1 cross at ±60°.
    expect(coveredHalfAngle(1, 1, 1)).toBeCloseTo(Math.PI / 3, 12);
  });
});
