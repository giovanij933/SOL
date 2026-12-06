import { describe, expect, it } from 'vitest';
import { gaussLegendre, integrate } from './quadrature';

describe('Gauss–Legendre quadrature', () => {
  it('has weights summing to 2 and symmetric nodes', () => {
    for (const n of [1, 2, 5, 16, 24]) {
      const { x, w } = gaussLegendre(n);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(2, 13);
      const sorted = [...x].sort((a, b) => a - b);
      for (let i = 0; i < n; i++) expect(sorted[i]! + sorted[n - 1 - i]!).toBeCloseTo(0, 13);
    }
  });

  it('is exact for polynomials up to degree 2n − 1', () => {
    const rule = gaussLegendre(5);
    // ∫₀² x⁹ dx = 2¹⁰/10.
    expect(integrate((x) => x ** 9, [0, 2], rule)).toBeCloseTo(102.4, 9);
    // Degree 10 is not: the rule is not exact past 2n − 1.
    expect(Math.abs(integrate((x) => x ** 10, [0, 2], rule) - 2048 / 11)).toBeGreaterThan(1e-3);
  });

  it('converges on smooth functions, and on kinked ones when split at the kink', () => {
    const rule = gaussLegendre(16);
    expect(integrate(Math.sin, [0, Math.PI], rule)).toBeCloseTo(2, 13);
    // |x − 0.3| on [0, 1]: (0.3² + 0.7²) / 2 = 0.29.
    expect(integrate((x) => Math.abs(x - 0.3), [0, 0.3, 1], rule)).toBeCloseTo(0.29, 14);
    expect(Math.abs(integrate((x) => Math.abs(x - 0.3), [0, 1], rule) - 0.29)).toBeGreaterThan(
      1e-6,
    );
  });
});
