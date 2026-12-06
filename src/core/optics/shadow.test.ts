import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { ellipsoidVisibleFraction, sunVisibleFraction } from './eclipse';
import {
  buildVisibleFractionTable,
  contactRatio,
  penumbraReaches,
  roundToHalf,
  SHADOW_TABLE,
  tableCoords,
  tableRatios,
  tabulatedEllipsoidFraction,
  tabulatedVisibleFraction,
  visibleFractionAt,
} from './shadow';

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

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};

const TABLE = buildVisibleFractionTable();

describe('half floats', () => {
  it('rounds as the GPU stores them', () => {
    expect(roundToHalf(1)).toBe(1);
    expect(roundToHalf(0.1)).toBe(0.0999755859375);
    expect(roundToHalf(1 / 3)).toBe(0.333251953125);
    expect(roundToHalf(65504)).toBe(65504);
    expect(roundToHalf(1e-7)).toBe(2 * 2 ** -24);
    expect(roundToHalf(0)).toBe(0);
    // Near 1 the spacing is 2⁻¹¹ below and 2⁻¹⁰ above.
    expect(Math.abs(roundToHalf(0.9995) - 0.9995)).toBeLessThanOrEqual(2 ** -12);
  });
});

describe('the visible-fraction table', () => {
  it('spans centres aligned to first contact, a straight limb to no occulter', () => {
    expect(tableRatios(0, 0)).toEqual({ q: 0, w: -1 });
    expect(tableRatios(SHADOW_TABLE.wSamples - 1, SHADOW_TABLE.qSamples - 1)).toEqual({
      q: 1,
      w: 1,
    });
    // The kinks fall on samples.
    expect(tableRatios((SHADOW_TABLE.wSamples - 1) / 2, (SHADOW_TABLE.qSamples - 1) / 2)).toEqual({
      q: 0.5,
      w: 0,
    });
    for (let j = 0; j < 40; j++) {
      const q = j / 40;
      expect(visibleFractionAt(q, 1)).toBeCloseTo(1, 12);
      expect(visibleFractionAt(q, 1.5)).toBe(1);
      // Second contact for an occulter at least as large as the Sun, and inside it.
      if (q <= 0.5) expect(visibleFractionAt(q, 0)).toBeCloseTo(0, 12);
      if (q <= 0.5) expect(visibleFractionAt(q, -0.5)).toBe(0);
    }
    expect(visibleFractionAt(1, 0)).toBe(1);
    // A straight limb through the centre hides half the Sun (an occulter 10⁶ Sun radii
    // across bulges by 10⁻⁶ of one).
    expect(visibleFractionAt(0, 0.5)).toBeCloseTo(0.5, 6);
    // An annular eclipse with the centres aligned: the annulus.
    const b = 0.9;
    expect(visibleFractionAt(1 / (1 + b), -1)).toBeCloseTo(sunVisibleFraction(1, b, 0), 12);
  });

  it('places the contacts where the disks touch', () => {
    for (const [a, b] of [
      [1, 3],
      [1, 0.4],
      [1, 1],
    ] as const) {
      expect(contactRatio(a, b, a + b)).toBeCloseTo(1, 12);
      expect(contactRatio(a, b, Math.abs(a - b))).toBeCloseTo(0, 12);
      if (a !== b) expect(contactRatio(a, b, 0)).toBe(-1);
    }
  });

  it('is read where the shader reads it: texel centres on the samples', () => {
    for (const [i, j] of [
      [0, 0],
      [17, 5],
      [256, 127],
      [128, 64],
      [200, 70],
    ] as const) {
      const { q, w } = tableRatios(i, j);
      const a = 0.004;
      const b = (a * (1 - q)) / Math.max(q, 1e-9);
      const diff = Math.abs(a - b);
      const d = w >= 0 ? diff + 2 * Math.min(a, b) * w : diff * (w + 1);
      const { u, v } = tableCoords(a, b, d);
      expect(u * SHADOW_TABLE.wSamples - 0.5).toBeCloseTo(i, 6);
      expect(v * SHADOW_TABLE.qSamples - 0.5).toBeCloseTo(j, 6);
    }
  });

  it('matches the exact visible fraction everywhere between its samples', () => {
    const rnd = random(11);
    let worst = 0;
    for (let k = 0; k < 40_000; k++) {
      const q = rnd();
      const s = 2.2 * rnd() - 1.1;
      const a = 0.0046;
      const b = (a * (1 - q)) / q;
      const d = Math.max(b + s * a, 0);
      const err = Math.abs(tabulatedVisibleFraction(TABLE, a, b, d) - sunVisibleFraction(a, b, d));
      worst = Math.max(worst, err);
    }
    // Measured: 4.4·10⁻⁴: half-float rounding (up to 2.4·10⁻⁴ near 1) and the (1 − w)^1.5
    // shape of first contact between samples.
    expect(worst).toBeLessThan(6e-4);
  });

  it('reads the same as the exact fraction for real shadows', () => {
    // The Moon's shadow on Earth, Earth's on the Moon, Io's on Jupiter, Jupiter's on Io,
    // Titan's on Saturn: the Sun's angular radius from each, the occulter's from points
    // across its shadow.
    const cases: { a: number; b: number }[] = [
      { a: 0.00465, b: 0.00452 }, // Moon from Earth, near perigee: annular to total
      { a: 0.00465, b: 0.0166 }, // Earth from the Moon
      { a: 0.000895, b: 0.000433 }, // Io from Jupiter's cloud tops
      { a: 0.000895, b: 0.17 }, // Jupiter from Io
      { a: 0.000486, b: 0.00218 }, // Titan from Saturn's cloud tops
    ];
    let worst = 0;
    for (const { a, b } of cases) {
      for (let k = 0; k <= 400; k++) {
        const d = Math.max(b - 1.2 * a, 0) + (k / 400) * 2.4 * a;
        const err = Math.abs(
          tabulatedVisibleFraction(TABLE, a, b, d) - sunVisibleFraction(a, b, d),
        );
        worst = Math.max(worst, err);
      }
    }
    expect(worst).toBeLessThan(6e-4);
  });

  it('gives the shader’s ellipsoid shadow the exact one’s value', () => {
    // Points behind an oblate occulter (Saturn's flattening), across its penumbra.
    const rnd = random(5);
    const radii: Vec3 = [60268, 60268, 54364];
    const a = 0.000486;
    let worst = 0;
    for (let k = 0; k < 4000; k++) {
      const sun = unit([rnd() - 0.5, rnd() - 0.5, 0.6 * (rnd() - 0.5)]);
      // A point behind the occulter, near its limb as seen from there.
      const dist = 1.2e5 + 1e6 * rnd();
      const off = 60268 * (0.85 + 0.3 * rnd());
      const side = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
      const dot = side[0] * sun[0] + side[1] * sun[1] + side[2] * sun[2];
      const perp = unit([side[0] - dot * sun[0], side[1] - dot * sun[1], side[2] - dot * sun[2]]);
      const o: Vec3 = [
        -sun[0] * dist + perp[0] * off,
        -sun[1] * dist + perp[1] * off,
        -sun[2] * dist + perp[2] * off,
      ];
      const exact = ellipsoidVisibleFraction(o, sun, a, radii);
      const tab = tabulatedEllipsoidFraction(TABLE, o, sun, a, radii);
      worst = Math.max(worst, Math.abs(exact - tab));
    }
    expect(worst).toBeLessThan(6e-4);
  });
});

describe('which occulters to test', () => {
  const SUN: Vec3 = [0, 0, 0];
  const R_SUN = 695_700;

  it('finds the Moon’s shadow on Earth at an eclipse, and not a week later', () => {
    const earth: Vec3 = [1.496e8, 0, 0];
    const eclipse: Vec3 = [1.496e8 - 384_400, 3000, 0];
    expect(penumbraReaches(SUN, R_SUN, eclipse, 1737.4, earth, 6378)).toBe(true);
    const later: Vec3 = [1.496e8, 384_400, 0];
    expect(penumbraReaches(SUN, R_SUN, later, 1737.4, earth, 6378)).toBe(false);
    // Nor on a receiver between the occulter and the Sun.
    const full: Vec3 = [1.496e8 + 384_400, 0, 0];
    expect(penumbraReaches(SUN, R_SUN, full, 1737.4, earth, 6378)).toBe(false);
  });

  it('never rejects a receiver any part of which is in the penumbra', () => {
    const rnd = random(23);
    let shadowed = 0;
    for (let k = 0; k < 3000; k++) {
      const L = 1e8 * (0.3 + 9 * rnd());
      const occR = 10 ** (2 + 3 * rnd());
      const recR = 10 ** (2 + 3 * rnd());
      const occ: Vec3 = [L, 0, 0];
      // The receiver within a few penumbra widths of the axis, anywhere from beside the
      // occulter to far behind it.
      const t = (occR + recR) * (rnd() * 4 - 1) + 3e6 * rnd() ** 3;
      const width = occR + recR + (t * (R_SUN + occR)) / L;
      const phi = 2 * Math.PI * rnd();
      const r = width * 1.6 * rnd();
      const rec: Vec3 = [L + t, r * Math.cos(phi), r * Math.sin(phi)];
      if (Math.hypot(rec[0] - L, rec[1], rec[2]) < occR + recR) continue;
      // Points over the receiver's sphere.
      let anyShadow = false;
      for (let m = 0; m < 200 && !anyShadow; m++) {
        const n = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
        const p: Vec3 = [rec[0] + recR * n[0], rec[1] + recR * n[1], rec[2] + recR * n[2]];
        const toSun = Math.hypot(...p);
        const sunDir: Vec3 = [-p[0] / toSun, -p[1] / toSun, -p[2] / toSun];
        const o: Vec3 = [p[0] - L, p[1], p[2]];
        const f = ellipsoidVisibleFraction(o, sunDir, Math.asin(R_SUN / toSun), [occR, occR, occR]);
        if (f < 1 - 1e-9) anyShadow = true;
      }
      if (anyShadow) {
        shadowed++;
        expect(penumbraReaches(SUN, R_SUN, occ, occR, rec, recR)).toBe(true);
      }
    }
    // Enough of the random receivers were shadowed for the check to mean something.
    expect(shadowed).toBeGreaterThan(300);
  });
});
