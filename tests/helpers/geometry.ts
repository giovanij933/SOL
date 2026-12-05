/** Small vector helpers for accuracy tests (float64, plain arrays). */

export type V3 = readonly [number, number, number] | ArrayLike<number>;

export const sub3 = (a: V3, b: V3, ao = 0, bo = 0): [number, number, number] => [
  a[ao]! - b[bo]!,
  a[ao + 1]! - b[bo + 1]!,
  a[ao + 2]! - b[bo + 2]!,
];

export const norm3 = (a: V3, o = 0): number => Math.hypot(a[o]!, a[o + 1]!, a[o + 2]!);

/** |a − b| for 3-vectors starting at the given offsets. */
export const dist3 = (a: V3, b: V3, ao = 0, bo = 0): number => norm3(sub3(a, b, ao, bo));

/** Angle between two directions, arcseconds (robust for tiny angles). */
export function angleArcsec(a: V3, b: V3): number {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return (Math.atan2(Math.hypot(cx, cy, cz), d) * 180 * 3600) / Math.PI;
}

/**
 * Remove a smooth trend from each component of a vector series by least squares on the
 * basis {1, x, x², cos(2πkt/P), sin(2πkt/P) for k = 1…harmonics}, x = scaled time.
 * Used where the reference carries a slowly varying offset unrelated to what is tested
 * (e.g. Horizons planet centres built on an older barycentre ephemeris, which differs from
 * DE440 with the planet's orbital period P). Satellite signals (days to months) survive.
 */
export function detrendSmooth(
  t: readonly number[],
  v: readonly (readonly number[])[],
  periodDays?: number,
  harmonics = 2,
): number[][] {
  const n = t.length;
  const t0 = t.reduce((s, x) => s + x, 0) / n;
  const span = Math.max(...t.map((x) => Math.abs(x - t0))) || 1;
  const basis: ((ti: number) => number)[] = [
    () => 1,
    (ti) => (ti - t0) / span,
    (ti) => ((ti - t0) / span) ** 2,
  ];
  if (periodDays) {
    for (let k = 1; k <= harmonics; k++) {
      basis.push((ti) => Math.cos((2 * Math.PI * k * ti) / periodDays));
      basis.push((ti) => Math.sin((2 * Math.PI * k * ti) / periodDays));
    }
  }
  const m = basis.length;
  const rows = t.map((ti) => basis.map((f) => f(ti)));
  const ata = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (_, j) => rows.reduce((s, r) => s + r[i]! * r[j]!, 0)),
  );
  const out = v.map((row) => [...row]);
  for (let axis = 0; axis < v[0]!.length; axis++) {
    const atb = basis.map((_, i) => rows.reduce((s, r, k) => s + r[i]! * v[k]![axis]!, 0));
    const c = solveLinear(ata, atb);
    for (let i = 0; i < n; i++) out[i]![axis]! -= rows[i]!.reduce((s, b, j) => s + b * c[j]!, 0);
  }
  return out;
}

/** Gaussian elimination with partial pivoting (small dense systems). */
function solveLinear(a: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = b.length;
  const m = a.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let acc = m[r]![n]!;
    for (let k = r + 1; k < n; k++) acc -= m[r]![k]! * x[k]!;
    x[r] = acc / m[r]![r]!;
  }
  return x;
}
