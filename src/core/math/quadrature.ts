/**
 * Numerical integration: Gauss–Legendre rules.
 */

/** Nodes on [−1, 1] and their weights. */
export interface QuadratureRule {
  readonly x: readonly number[];
  readonly w: readonly number[];
}

/** The n-point Gauss–Legendre rule on [−1, 1] (Newton's method on Pₙ). */
export function gaussLegendre(n: number): QuadratureRule {
  const x: number[] = [];
  const w: number[] = [];
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 0;
    for (let iter = 0; iter < 100; iter++) {
      let p0 = 1;
      let p1 = z;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (z * p1 - p0)) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-15) break;
    }
    x.push(z);
    w.push(2 / ((1 - z * z) * dp * dp));
  }
  return { x, w };
}

/**
 * ∫ f over [lo, hi] with `rule`, on each of the intervals between consecutive `cuts`
 * (ascending, ending at lo and hi): split where f has a kink and each piece converges fast.
 */
export function integrate(
  f: (x: number) => number,
  cuts: readonly number[],
  rule: QuadratureRule,
): number {
  let sum = 0;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const lo = cuts[k]!;
    const hi = cuts[k + 1]!;
    if (!(hi > lo)) continue;
    const half = (hi - lo) / 2;
    for (let i = 0; i < rule.x.length; i++) {
      sum += rule.w[i]! * half * f(lo + half * (1 + rule.x[i]!));
    }
  }
  return sum;
}
