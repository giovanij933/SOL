/**
 * Sine and cosine for shaders, as polynomials, so a GPU result depends on float32 arithmetic
 * alone and not on the platform's transcendental functions. Those vary widely: the WGSL and
 * Vulkan specifications allow an absolute error of 2⁻¹¹ (4.9 × 10⁻⁴) on [−π, π], and
 * SwiftShader, the software renderer the e2e tests run on, is off by 1.9 × 10⁻⁴; the
 * polynomials below are good to 8 × 10⁻⁸ wherever float32 arithmetic is IEEE.
 *
 * Range reduction by quadrants, with π/2 split in three (Cody and Waite) so that k·C1 is
 * exact; on [−π/4, π/4], the minimax polynomials of Cephes' sinf and cosf (S. Moshier).
 * render/tslMath.ts evaluates the same constants on the GPU; `sinCos32` is its float32 twin,
 * rounding after every operation as a GPU does (one that fuses multiply–adds rounds less and
 * does no worse).
 */

/** π/2 = C1 + C2 + C3; C1 has 8 significant bits, so k·C1 is exact for |k| < 2¹⁶. */
export const HALF_PI_PARTS = [1.5703125, 4.837512969970703125e-4, 7.549789954891882e-8] as const;
/** sin r ≈ r + r·z·(S0 + z·(S1 + z·S2)), z = r². */
export const SIN_COEFFS = [-1.6666654611e-1, 8.3321608736e-3, -1.9515295891e-4] as const;
/** cos r ≈ 1 − z/2 + z²·(C0 + z·(C1 + z·C2)). */
export const COS_COEFFS = [
  4.166664568298827e-2, -1.388731625493765e-3, 2.443315711809948e-5,
] as const;

const f = Math.fround;

/** sin x and cos x as a float32 GPU computes them from the constants above. */
export function sinCos32(x: number): [number, number] {
  const [c1, c2, c3] = HALF_PI_PARTS;
  const [s0, s1, s2] = SIN_COEFFS;
  const [k0, k1, k2] = COS_COEFFS;
  x = f(x);
  const k = Math.round(f(x * f(2 / Math.PI)));
  const r = f(f(f(x - f(k * f(c1))) - f(k * f(c2))) - f(k * f(c3)));
  const z = f(r * r);
  const ps = f(f(f(f(f(z * f(s2)) + f(s1)) * z) + f(s0)) * z);
  const s = f(f(ps * r) + r);
  const pc = f(f(f(f(z * f(k2)) + f(k1)) * z) + f(k0));
  const c = f(f(f(f(pc * z) * z) - f(z * 0.5)) + 1);
  const q = k - 4 * Math.floor(k / 4);
  if (q === 0) return [s, c];
  if (q === 1) return [c, -s];
  if (q === 2) return [-s, -c];
  return [-c, s];
}
