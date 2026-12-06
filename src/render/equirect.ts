/**
 * Equirectangular (plate carrée) texture lookup on a body, shared by the materials that
 * sample a body map at a ray-traced point: the surface, its night lights and ocean mask, and
 * the cloud deck.
 *
 * Planetocentric longitude and latitude of a body-frame point → UV with the left edge at
 * 180°W. The UV gradients for mip selection come from Tarini's seam fix: the longitude is
 * taken in two parametrisations, [−½, ½) and [0, 1), and the derivatives from whichever has
 * no seam at this pixel, so there is no line of tiny mips along the antimeridian.
 */

import { abs, atan, dFdx, dFdy, fract, length, select, vec2 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';

type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

export interface EquirectUv {
  readonly uv: V2;
  /** d(uv)/dx and d(uv)/dy across the screen. */
  readonly gradX: V2;
  readonly gradY: V2;
}

/** UV and its screen-space gradients for the body-frame point p (any length unit). */
export function equirectUv(p: V3): EquirectUv {
  const lon = atan(p.y, p.x);
  const lat = atan(p.z, length(p.xy));
  const uA = lon.div(2 * Math.PI).add(0.5);
  const uB = fract(lon.div(2 * Math.PI)).sub(0.5);
  const dUa = vec2(dFdx(uA), dFdy(uA));
  const dUb = vec2(dFdx(uB), dFdy(uB));
  const useB = abs(dUa.x)
    .add(abs(dUa.y))
    .greaterThan(abs(dUb.x).add(abs(dUb.y)));
  const dU = select(useB, dUb, dUa);
  const v = lat.div(Math.PI).add(0.5);
  const dV = vec2(dFdx(v), dFdy(v));
  return { uv: vec2(uA, v), gradX: vec2(dU.x, dV.x), gradY: vec2(dU.y, dV.y) };
}

/** Sample `map` at `e` with explicit gradients. */
export function sampleEquirect(map: TextureNode, e: EquirectUv): Node<'vec4'> {
  return map.sample(e.uv).grad(e.gradX, e.gradY);
}
