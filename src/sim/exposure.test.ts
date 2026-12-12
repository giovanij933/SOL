import { describe, expect, it } from 'vitest';
import { AU_KM, SOLAR_ILLUMINANCE_LUX } from '@/core/units/constants';
import {
  adapt,
  ADAPT_BRIGHTER_S,
  COVERAGE_FULL,
  COVERAGE_MIN,
  darkExposure,
  KEY_VALUE,
  largestObject,
  LIMB_DARKENING,
  LIMB_DARKENING_MEAN,
  meter,
  MIN_EXPOSURE,
  pointMagnitudeShift,
  pointStyle,
  PSF_SHARPNESS,
  SUN_CENTRE_LUMINANCE,
  SUN_COVERAGE_FULL,
  SUN_COVERAGE_MIN,
  SUN_DISK_LUMINANCE,
  SUN_KEY_VALUE,
  sunlightAt,
} from './exposure';

const FOV = (50 * Math.PI) / 180;
const E_DARK = darkExposure(FOV, 900);
/** A 128 × 64 metering grid. */
const W = 128;
const N = W * 64;

/** A frame: `fraction` of the blocks at luminance `l`, the rest at `rest`. */
function frame(fraction: number, l: number, rest = 0): Float64Array {
  const f = new Float64Array(N).fill(rest);
  const k = Math.round(fraction * N);
  for (let i = 0; i < k; i++) f[i] = l;
  return f;
}

describe('light units', () => {
  it('sunlight falls off as the inverse square of the distance', () => {
    expect(sunlightAt(AU_KM)).toBeCloseTo(1, 12);
    expect(sunlightAt(2 * AU_KM)).toBeCloseTo(0.25, 12);
    expect(sunlightAt(30 * AU_KM)).toBeCloseTo(1 / 900, 12);
  });

  it('the Sun’s disk is about 46 000 times a sunlit white surface', () => {
    // Its luminance is 1.6 Gcd/m² (Allen); a white surface at 1 au is E☉/π.
    expect(SUN_DISK_LUMINANCE).toBeGreaterThan(46_000);
    expect(SUN_DISK_LUMINANCE).toBeLessThan(46_500);
    const cdM2 = (SUN_DISK_LUMINANCE * SOLAR_ILLUMINANCE_LUX) / Math.PI;
    expect(cdM2 / 1e9).toBeCloseTo(1.88, 1);
  });

  it('limb darkening: the disk mean is the integral of the law over the disk', () => {
    // Midpoint rule over μ, weight 2μ dμ (equal-area rings of the disk).
    const [a, b] = LIMB_DARKENING;
    const n = 100_000;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const mu = (i + 0.5) / n;
      sum += (1 - a * (1 - mu) - b * (1 - mu) ** 2) * 2 * mu;
    }
    expect(LIMB_DARKENING_MEAN).toBeCloseTo(sum / n, 9);
    expect(LIMB_DARKENING_MEAN).toBeCloseTo(0.805, 3);
    expect(SUN_CENTRE_LUMINANCE * LIMB_DARKENING_MEAN).toBeCloseTo(SUN_DISK_LUMINANCE, 6);
  });
});

describe('point sources at the dark-sky exposure', () => {
  it('a magnitude-3.5 star’s sprite carries its physical flux', () => {
    // Sprite integral (display·px²) = E · π·e / Ω_px, by construction of E_dark.
    const { gain, radiusPx } = pointStyle(3.5);
    expect(gain).toBeCloseTo(1, 12);
    const integral = ((gain * 2 * Math.PI) / PSF_SHARPNESS) * radiusPx * radiusPx;
    const pixel = FOV / 900;
    const e = Math.pow(10, -0.4 * (3.5 + 26.76));
    expect((E_DARK * Math.PI * e) / (pixel * pixel)).toBeCloseTo(integral, 9);
  });

  it('is about a million: 14 magnitudes above a sunlit planet’s exposure', () => {
    expect(E_DARK).toBeGreaterThan(5e5);
    expect(E_DARK).toBeLessThan(3e6);
    expect(pointMagnitudeShift(KEY_VALUE / 0.15, E_DARK)).toBeGreaterThan(13);
  });

  it('points dim by 2.5·log10 of the exposure ratio, never brighten', () => {
    expect(pointMagnitudeShift(E_DARK, E_DARK)).toBe(0);
    expect(pointMagnitudeShift(E_DARK / 100, E_DARK)).toBeCloseTo(5, 12);
    expect(pointMagnitudeShift(E_DARK * 10, E_DARK)).toBe(0);
  });

  it('a shorter exposure dims a point linearly, its halo shrinking with it', () => {
    const night = pointStyle(3);
    const dusk = pointStyle(3, 5);
    expect(pointStyle(3, 0)).toEqual(night);
    expect(dusk.gain).toBeCloseTo(night.gain / 100, 12);
    expect(dusk.radiusPx).toBeLessThan(night.radiusPx);
    // The cap applies to the drawn brightness: a star too bright for it at night (Sirius)
    // dims from its uncapped value, and outlasts fainter ones.
    expect(pointStyle(-1.46).gain).toBe(pointStyle(0).gain);
    expect(pointStyle(-1.46, 5).gain).toBeGreaterThan(pointStyle(0, 5).gain);
  });
});

describe('metering', () => {
  /** Meter a frame with no Sun in it. */
  const target = (blocks: ArrayLike<number>): number => meter(blocks, W, 0, E_DARK).target;

  it('a dark frame rests at the dark-sky exposure', () => {
    expect(target(new Float64Array(N))).toBe(E_DARK);
    expect(target(new Float64Array(0))).toBe(E_DARK);
  });

  it('keys on a planet filling a fifth of the frame', () => {
    const m = meter(frame(0.2, 0.2), W, 0, E_DARK);
    expect(m.coverage).toBeCloseTo(0.2, 3);
    expect(m.key).toBeCloseTo(0.2, 12);
    expect(m.target).toBeCloseTo(KEY_VALUE / 0.2, 9);
  });

  it('keys on the bright part: the dim edge of the region counts, the night side not', () => {
    // One object: a day side at 0.2, a terminator band 4 stops down, a night side 10 down.
    const f = new Float64Array(N);
    const day = 0.1 * N;
    const dusk = 0.02 * N;
    const night = 0.1 * N;
    for (let i = 0; i < day + dusk + night; i++)
      f[i] = i < day ? 0.2 : i < day + dusk ? 0.2 / 16 : 0.2 / 1024;
    const m = meter(f, W, 0, E_DARK);
    expect(m.coverage).toBeCloseTo(0.22, 3);
    expect(Math.log(m.key)).toBeCloseTo((10 * Math.log(0.2) + 2 * Math.log(0.2 / 16)) / 12, 3);
  });

  it('ignores a planet a few pixels across: the stars stay', () => {
    expect(target(frame(1 / N, 0.2))).toBe(E_DARK);
    expect(target(frame(3 / N, 0.2))).toBe(E_DARK);
  });

  it('ignores a scatter of small disks, however many', () => {
    // 40 disks of 2 × 1 blocks, apart: 80 lit blocks, a 1 % of the frame, but no object.
    const f = new Float64Array(N);
    for (let k = 0; k < 40; k++) {
      const i = (2 + 3 * (k % 10)) * W + 4 + 6 * Math.floor(k / 10);
      f[i] = f[i + 1] = 0.3;
    }
    expect(target(f)).toBe(E_DARK);
  });

  it('keys on the largest object, even a dimmer one', () => {
    // A night side with city lights filling half the frame, a small bright moon apart.
    const f = frame(0.5, 2e-6);
    for (const i of [60 * W + 10, 60 * W + 11, 61 * W + 10]) f[i] = 0.1;
    const m = meter(f, W, 0, E_DARK);
    expect(m.key).toBeCloseTo(2e-6, 12);
    expect(m.target).toBeCloseTo(KEY_VALUE / 2e-6, 6);
  });

  it('finds 4-connected objects; diagonal neighbours are apart', () => {
    const f = new Float64Array(4 * 4);
    f[0] = f[1] = f[4] = 1; // an L of three
    f[10] = f[15] = 1; // diagonal pair: two objects of one
    expect(largestObject(f, 4).sort((a, b) => a - b)).toEqual([0, 1, 4]);
    // No wrap from the end of one row to the start of the next.
    const g = new Float64Array(4 * 2);
    g[3] = g[4] = 1;
    expect(largestObject(g, 4)).toHaveLength(1);
  });

  it('blends in between, monotonically', () => {
    let last = Infinity;
    for (const c of [5e-4, 1e-3, 1.5e-3, 1.1 * COVERAGE_FULL]) {
      const t = target(frame(c, 0.2));
      expect(t).toBeLessThan(last);
      last = t;
    }
    expect(last).toBeCloseTo(KEY_VALUE / 0.2, 6);
  });

  it('is not moved by a small Sun beside a planet', () => {
    const planet = frame(0.2, 0.2);
    expect(meter(planet, W, SUN_COVERAGE_MIN, E_DARK).target).toBeCloseTo(KEY_VALUE / 0.2, 9);
    // Nor, alone, does it hide the stars (its glare is M2c-2's).
    expect(meter(new Float64Array(N), W, 1e-4, E_DARK).target).toBe(E_DARK);
  });

  it('exposes for the Sun’s surface once it fills the view', () => {
    const t = meter(new Float64Array(N), W, SUN_COVERAGE_FULL, E_DARK).target;
    expect(t).toBeCloseTo(SUN_KEY_VALUE / SUN_DISK_LUMINANCE, 12);
    expect(t).toBeGreaterThan(MIN_EXPOSURE);
    // With a planet in front of it too: the Sun wins.
    expect(meter(frame(0.2, 0.2), W, 0.5, E_DARK).target).toBeCloseTo(t, 12);
  });

  it('a daylight sky hides every star; a twilight sky the faint ones', () => {
    // Sky luminance relative to E☉/π: about 0.1 at noon, 5·10⁻⁵ at the end of civil twilight.
    // The sky is drawn at KEY_VALUE; a star shows if its peak adds a few 8-bit sRGB levels.
    const srgb = (v: number) => 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    const levels = (gain: number) => 255 * (srgb(KEY_VALUE + gain) - srgb(KEY_VALUE));
    const day = pointMagnitudeShift(target(frame(1, 0.1)), E_DARK);
    expect(day).toBeGreaterThan(12);
    expect(levels(pointStyle(-1.46, day).gain), 'Sirius at noon').toBeLessThan(0.01);
    const dusk = pointMagnitudeShift(target(frame(1, 5e-5)), E_DARK);
    expect(dusk).toBeGreaterThan(4);
    expect(dusk).toBeLessThan(8);
    expect(levels(pointStyle(-1.46, dusk).gain), 'Sirius at dusk').toBeGreaterThan(5);
    expect(levels(pointStyle(3.5, dusk).gain), 'a 3.5-magnitude star at dusk').toBeLessThan(1);
  });

  describe('from the ground: disks metered apart', () => {
    // A moonless night sky, one object over the whole frame (sim/exposure.ts), and the Moon:
    // gibbous, its lit face at 0.1, its earthshine side 10 stops down.
    const NIGHT = 1e-9;
    const MOON = 0.1;
    /** A Moon `radius` blocks across, centred at block (64, 32), as the GPU would meter it. */
    function moon(
      radius: number,
      crescent = false,
    ): { luminance: Float64Array; share: Float64Array } {
      const luminance = new Float64Array(N);
      const share = new Float64Array(N);
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < W; x++) {
          // 4 × 4 taps per block, as postprocess.ts takes them.
          let on = 0;
          let lit = 0;
          for (let j = 0; j < 4; j++)
            for (let i = 0; i < 4; i++) {
              const dx = x + (i + 0.5) / 4 - 64;
              const dy = y + (j + 0.5) / 4 - 32;
              if (dx * dx + dy * dy > radius * radius) continue;
              on++;
              if (!crescent || dx > 0.6 * radius) lit++;
            }
          if (!on) continue;
          share[y * W + x] = on / 16;
          luminance[y * W + x] = (lit * MOON + ((on - lit) * MOON) / 1024) / on;
        }
      return { luminance, share };
    }
    const sky = frame(1, NIGHT);

    it('a small Moon leaves the night exposed for the stars', () => {
      // 0.3 blocks: the Moon in a 70° view.
      const m = meter(sky, W, 0, E_DARK, moon(0.3));
      expect(m.diskCoverage).toBeGreaterThan(0);
      expect(m.diskCoverage).toBeLessThan(COVERAGE_MIN);
      expect(m.diskKey).toBeCloseTo(MOON, 9);
      expect(m.target).toBe(E_DARK);
      // Metered with the sky instead, the Moon's blocks would be its bright part: the
      // exposure falls by more than 10 magnitudes and no star is left.
      const merged = Float64Array.from(sky);
      const { luminance, share } = moon(0.3);
      for (let i = 0; i < N; i++) merged[i] = merged[i]! + share[i]! * luminance[i]!;
      const night = meter(merged, W, 0, E_DARK).target;
      expect(pointMagnitudeShift(night, E_DARK)).toBeGreaterThan(10);
    });

    it('keys on the Moon once it fills the view, on its lit part', () => {
      // 20 blocks across: 3.8 % of the frame.
      const m = meter(sky, W, 0, E_DARK, moon(10));
      expect(m.diskCoverage).toBeGreaterThan(COVERAGE_FULL);
      expect(m.target).toBeCloseTo(KEY_VALUE / MOON, 9);
      // A crescent: its earthshine side, 10 stops down, is left out, its antialiased edge in.
      const c = meter(sky, W, 0, E_DARK, moon(10, true));
      expect(c.diskKey).toBeLessThan(MOON);
      expect(c.diskKey).toBeGreaterThan(MOON / 4);
    });

    it('blends in between, monotonically', () => {
      let last = Infinity;
      for (const r of [1, 1.5, 2, 2.5, 3, 3.5, 4]) {
        const t = meter(sky, W, 0, E_DARK, moon(r)).target;
        expect(t).toBeLessThanOrEqual(last * (1 + 1e-12));
        last = t;
      }
      expect(last).toBeCloseTo(KEY_VALUE / MOON, 6);
    });

    it('leaves a daylight sky alone, and the Sun wins over it', () => {
      const day = frame(1, 0.05);
      expect(meter(day, W, 0, E_DARK, moon(0.3)).target).toBeCloseTo(KEY_VALUE / 0.05, 9);
      const t = meter(day, W, SUN_COVERAGE_FULL, E_DARK, moon(10)).target;
      expect(t).toBeCloseTo(SUN_KEY_VALUE / SUN_DISK_LUMINANCE, 9);
    });

    it('ignores disks with nothing lit on them', () => {
      const dark = moon(10);
      dark.luminance.fill(0);
      const m = meter(sky, W, 0, E_DARK, dark);
      expect(m.diskKey).toBe(0);
      expect(m.target).toBe(meter(sky, W, 0, E_DARK).target);
    });
  });

  it('Neptune at 30 au is exposed like Earth at 1 au', () => {
    const earth = target(frame(0.3, 0.3 * sunlightAt(AU_KM)));
    const neptune = target(frame(0.3, 0.3 * sunlightAt(30 * AU_KM)));
    expect(neptune / earth).toBeCloseTo(900, 6);
  });
});

describe('adaptation', () => {
  it('moves towards the target in log space and reaches it', () => {
    expect(adapt(1, 100, 0)).toBe(1);
    const half = adapt(1, 100, ADAPT_BRIGHTER_S * 100);
    expect(half).toBeCloseTo(100, 6);
    // One time constant towards a brighter scene (lower exposure): 63 % of the way in log.
    const e = adapt(100, 1, ADAPT_BRIGHTER_S);
    expect(Math.log(e)).toBeCloseTo(Math.log(100) * Math.exp(-1), 9);
  });

  it('adapts to brightness faster than to darkness', () => {
    const toBright = Math.log(100) - Math.log(adapt(100, 1, 0.2));
    const toDark = Math.log(adapt(1, 100, 0.2));
    expect(toBright).toBeGreaterThan(toDark);
  });

  it('starts at the target when it has no exposure yet', () => {
    expect(adapt(0, 5, 0.01)).toBe(5);
    expect(adapt(NaN, 5, 0.01)).toBe(5);
  });
});
