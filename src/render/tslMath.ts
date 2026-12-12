/**
 * Shader functions whose accuracy does not depend on the platform (core/math/sinCos32.ts,
 * core/math/asin32.ts): the GPU's own sin and cos may be off by 2 × 10⁻⁴ (SwiftShader) where
 * these polynomials keep to 8 × 10⁻⁸.
 */

import type { Node } from 'three/webgpu';
import { abs, clamp, float, floor, round, select, sqrt, vec2 } from 'three/tsl';
import { ASIN_COEFFS } from '@/core/math/asin32';
import { COS_COEFFS, HALF_PI_PARTS, SIN_COEFFS } from '@/core/math/sinCos32';

/** (sin x, cos x), the twin of `sinCos32`, operation for operation. */
export function sinCos(x: Node<'float'>): Node<'vec2'> {
  const [c1, c2, c3] = HALF_PI_PARTS;
  const [s0, s1, s2] = SIN_COEFFS;
  const [k0, k1, k2] = COS_COEFFS;
  const k = round(x.mul(2 / Math.PI)).toVar();
  const r = x.sub(k.mul(c1)).sub(k.mul(c2)).sub(k.mul(c3)).toVar();
  const z = r.mul(r).toVar();
  const s = z.mul(s2).add(s1).mul(z).add(s0).mul(z).mul(r).add(r).toVar();
  const c = z.mul(k2).add(k1).mul(z).add(k0).mul(z).mul(z).sub(z.mul(0.5)).add(1).toVar();
  const q = k.sub(floor(k.mul(0.25)).mul(4));
  const sin = select(
    q.lessThan(0.5),
    s,
    select(q.lessThan(1.5), c, select(q.lessThan(2.5), s.negate(), c.negate())),
  );
  const cos = select(
    q.lessThan(0.5),
    c,
    select(q.lessThan(1.5), s.negate(), select(q.lessThan(2.5), c.negate(), s)),
  );
  return vec2(sin, cos);
}

/** asin x, the twin of `asin32`, operation for operation. */
export function asinPoly(x: Node<'float'>): Node<'float'> {
  const [a0, a1, a2, a3, a4] = ASIN_COEFFS;
  const xc = clamp(x, -1, 1).toVar();
  const a = abs(xc).toVar();
  const big = a.greaterThan(0.5);
  const z = select(big, float(1).sub(a).mul(0.5), a.mul(a)).toVar();
  const r = select(big, sqrt(z), a).toVar();
  const p = z.mul(a4).add(a3).mul(z).add(a2).mul(z).add(a1).mul(z).add(a0).mul(z);
  const s = p.mul(r).add(r).toVar();
  const y = select(big, float(Math.PI / 2).sub(s.add(s)), s);
  return select(xc.lessThan(0), y.negate(), y);
}
