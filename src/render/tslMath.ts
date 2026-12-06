/**
 * Shader functions whose accuracy does not depend on the platform (core/math/sinCos32.ts):
 * the GPU's own sin and cos may be off by 2 × 10⁻⁴ (SwiftShader) where these polynomials
 * keep to 8 × 10⁻⁸.
 */

import type { Node } from 'three/webgpu';
import { floor, round, select, vec2 } from 'three/tsl';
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
