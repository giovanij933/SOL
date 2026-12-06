import { describe, expect, it } from 'vitest';
import { sinCos32 } from './sinCos32';

describe('sinCos32 (the shaders’ sine and cosine)', () => {
  it('is good to 1.2 × 10⁻⁷ in float32 over the angles the shaders use', () => {
    let worst = 0;
    for (let k = -200_000; k <= 200_000; k++) {
      // The GPU receives float32 angles: compare with the exact functions of those.
      const x = Math.fround((k / 200_000) * 4 * Math.PI);
      const [s, c] = sinCos32(x);
      worst = Math.max(worst, Math.abs(s - Math.sin(x)), Math.abs(c - Math.cos(x)));
    }
    // Measured 7.6 × 10⁻⁸ (at −3.89), a little over one float32 step of 1.
    expect(worst).toBeLessThan(1.2e-7);
  });

  it('keeps the quadrant signs and the identity', () => {
    for (const x of [0.3, 2, 3, 4, 5.9, 7, 9, -0.3, -2, -3, -4, -5.9, -7, -9]) {
      const [s, c] = sinCos32(x);
      expect(Math.sign(s)).toBe(Math.sign(Math.sin(x)));
      expect(Math.sign(c)).toBe(Math.sign(Math.cos(x)));
      expect(Math.abs(s * s + c * c - 1)).toBeLessThan(5e-7);
    }
    expect(sinCos32(0)).toEqual([0, 1]);
  });
});
