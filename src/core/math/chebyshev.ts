/**
 * Chebyshev series evaluation (Clenshaw recurrence), as used by JPL DE ephemerides.
 */

/**
 * Evaluate Σ cₖ Tₖ(x) for x ∈ [−1, 1], reading `n` coefficients from `coeffs` starting at
 * `offset`. Returns value and derivative d/dx.
 */
export function chebyshevWithDerivative(
  coeffs: ArrayLike<number>,
  offset: number,
  n: number,
  x: number,
): { value: number; derivative: number } {
  // Clenshaw for value: b₀ holds bₖ, b₁ holds bₖ₊₁.
  let b0 = 0;
  let b1 = 0;
  // Clenshaw for derivative using U-polynomial relation: d/dx Tₖ = k·Uₖ₋₁.
  let d0 = 0;
  let d1 = 0;
  const twoX = 2 * x;
  for (let k = n - 1; k >= 1; k--) {
    const c = coeffs[offset + k]!;
    const b = twoX * b0 - b1 + c;
    b1 = b0;
    b0 = b;
    const d = twoX * d0 - d1 + k * c;
    d1 = d0;
    d0 = d;
  }
  const c0 = coeffs[offset]!;
  const value = x * b0 - b1 + c0;
  // The second recurrence is Clenshaw for the U-series Σ aₘ Uₘ(x) with aₘ = (m+1)·cₘ₊₁,
  // whose sum is simply its final b₀ = d0.
  return { value, derivative: d0 };
}

/** Value only (faster). */
export function chebyshev(coeffs: ArrayLike<number>, offset: number, n: number, x: number): number {
  let b0 = 0;
  let b1 = 0;
  const twoX = 2 * x;
  for (let k = n - 1; k >= 1; k--) {
    const b = twoX * b0 - b1 + coeffs[offset + k]!;
    b1 = b0;
    b0 = b;
  }
  return x * b0 - b1 + coeffs[offset]!;
}
