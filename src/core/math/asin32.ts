/**
 * Arcsine for shaders, as a polynomial, so a GPU result depends on float32 arithmetic alone
 * (see sinCos32.ts for why the platform's functions will not do): Cephes' asinf
 * (S. Moshier), good to 1.2 × 10⁻⁷ relative for |x| ≤ 0.5. Above, asin x = π/2 − 2 asin z
 * with z = √((1 − x)/2); there the input's own float32 rounding dominates (10⁻⁵ at
 * x = 0.999998, where asin's slope is 500). render/tslMath.ts evaluates the same constants
 * on the GPU; `asin32` is its float32 twin.
 */

/** asin r ≈ r + r·z·(A0 + z·(A1 + z·(A2 + z·(A3 + z·A4)))), z = r². */
export const ASIN_COEFFS = [
  1.6666752422e-1, 7.4953002686e-2, 4.5470025998e-2, 2.4181311049e-2, 4.2163199048e-2,
] as const;

const f = Math.fround;

/** asin x as a float32 GPU computes it from the constants above. */
export function asin32(x: number): number {
  const [a0, a1, a2, a3, a4] = ASIN_COEFFS;
  x = f(Math.min(1, Math.max(-1, x)));
  const a = Math.abs(x);
  const big = a > 0.5;
  const z = big ? f(f(1 - a) * 0.5) : f(a * a);
  const r = big ? f(Math.sqrt(z)) : a;
  const p = f(f(f(f(f(f(f(f(f(z * f(a4)) + f(a3)) * z) + f(a2)) * z) + f(a1)) * z) + f(a0)) * z);
  const s = f(f(p * r) + r);
  const y = big ? f(f(Math.PI / 2) - f(s + s)) : s;
  return x < 0 ? -y : y;
}
