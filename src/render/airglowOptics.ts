/**
 * TSL version of the airglow in `core/optics/airglow.ts`: shells of uniform emission above
 * the scattering air, whose light along a ray is the emission per km times the ray's path
 * inside each shell, split at the shell's inner surface into a near part (in front of the
 * air) and a far part (behind it, seen through the air). The twin's tests define the
 * behaviour.
 *
 * Each shell surface is the planet's ellipsoid grown by a height, intersected in its unit-
 * sphere space with the constant term c = |o|² − 1 from float64 on the CPU, as for the
 * planet and the top of the air (atmosphereMaterial.ts). Lengths are displayed kilometres:
 * readable scale multiplies the heights and divides the emission per km, so every column is
 * unchanged (`scaleAirglow`).
 */

import { Vector3 } from 'three';
import { dot, float, max, min, select, sqrt, uniform, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { AirglowLayer } from '@/core/optics/airglow';
import type { Vec3 } from '@/core/math/vec3';

type F = Node<'float'>;
type V3 = Node<'vec3'>;
type B = Node<'bool'>;

/** One shell surface: the camera in its unit-sphere space, |·|² − 1, 1 / its semi-axes. */
interface SurfaceUniforms {
  readonly unit: { value: Vector3 };
  readonly c: { value: number };
  readonly invRadii: { value: Vector3 };
}

interface SurfaceNodes {
  readonly unit: V3;
  readonly c: F;
  readonly invRadii: V3;
}

export interface AirglowLayerUniforms {
  readonly outer: SurfaceUniforms;
  readonly inner: SurfaceUniforms;
  /** Emission per displayed km of path, per channel: zenith radiance / thickness. */
  readonly perKm: { value: Vector3 };
}

interface AirglowLayerNodes {
  readonly outer: SurfaceNodes;
  readonly inner: SurfaceNodes;
  readonly perKm: V3;
}

export interface AirglowNodes {
  readonly layers: readonly AirglowLayerNodes[];
}

function surface(): SurfaceNodes {
  return {
    unit: uniform(new Vector3(0, 0, 10)),
    c: uniform(99),
    invRadii: uniform(new Vector3(1, 1, 1)),
  };
}

/** Uniforms for `count` layers (all dark until `setAirglow`). */
export function createAirglowUniforms(count: number): {
  uniforms: AirglowLayerUniforms[];
  nodes: AirglowNodes;
} {
  const layers = Array.from({ length: count }, () => ({
    outer: surface(),
    inner: surface(),
    perKm: uniform(new Vector3()),
  }));
  return { uniforms: layers as unknown as AirglowLayerUniforms[], nodes: { layers } };
}

function setSurface(s: SurfaceUniforms, radii: Vec3, h: number, cam: Vec3): void {
  const a = radii[0] + h;
  const b = radii[1] + h;
  const c = radii[2] + h;
  const x = cam[0] / a;
  const y = cam[1] / b;
  const z = cam[2] / c;
  s.unit.value.set(x, y, z);
  s.c.value = x * x + y * y + z * z - 1;
  s.invRadii.value.set(1 / a, 1 / b, 1 / c);
}

/**
 * Set the layers (true size) of a planet drawn `s` times larger (`scaleAirglow`), of
 * displayed semi-axes `radii`, seen from `cam` (body frame, displayed km), in float64.
 */
export function setAirglow(
  u: readonly AirglowLayerUniforms[],
  layers: readonly AirglowLayer[],
  s: number,
  radii: Vec3,
  cam: Vec3,
): void {
  u.forEach((l, i) => {
    const layer = layers[i];
    if (!layer) {
      l.perKm.value.set(0, 0, 0);
      return;
    }
    setSurface(l.outer, radii, layer.topKm * s, cam);
    setSurface(l.inner, radii, layer.bottomKm * s, cam);
    const k = 1 / ((layer.topKm - layer.bottomKm) * s);
    l.perKm.value.set(layer.zenith[0] * k, layer.zenith[1] * k, layer.zenith[2] * k);
  });
}

/** Both roots of the ray against a surface, and whether it meets it (twin: `rayEllipsoid`). */
function roots(s: SurfaceNodes, d: V3): { t0: F; t1: F; hit: B } {
  const du = d.mul(s.invRadii);
  const a = dot(du, du);
  const b = dot(s.unit, du);
  const disc = b.mul(b).sub(a.mul(s.c));
  const sq = sqrt(max(disc, 0));
  const q = b.negate().sub(select(b.greaterThanEqual(0), sq, sq.negate()));
  const x = q.div(a);
  const zero = q.equal(0);
  const y = select(zero, float(0), s.c.div(select(zero, float(1), q)));
  return { t0: min(x, y), t1: max(x, y), hit: disc.greaterThanEqual(0) };
}

/** max(0, b − max(a, 0)): the part of [a, b] in front of the camera. */
const clip = (a: F, b: F): F => max(b.sub(max(a, 0)), 0);

/**
 * The airglow along the view ray d (body frame, unit vector) from the camera: the light of
 * the near parts of the shells (`near`) and of the far parts (`far`, to be dimmed by the
 * air's transmittance along the ray and hidden where it ends on the ground), per channel;
 * whether the ray meets any shell in front of the camera (`hit`), and the distance at which
 * it first enters one (`entry`, 0 from inside). Twin: `shellPaths`, `airglowAlong`.
 */
export function airglowAlongRay(n: AirglowNodes, d: V3): { near: V3; far: V3; hit: B; entry: F } {
  let near: V3 = vec3(0);
  let far: V3 = vec3(0);
  let hit: B | null = null;
  let entry: F = float(1e30);
  for (const l of n.layers) {
    const o = roots(l.outer, d);
    const i = roots(l.inner, d);
    const meets = o.hit.and(o.t1.greaterThan(0));
    const nearKm = select(meets, select(i.hit, clip(o.t0, i.t0), clip(o.t0, o.t1)), float(0));
    const farKm = select(meets.and(i.hit), clip(i.t1, o.t1), float(0));
    near = near.add(l.perKm.mul(nearKm));
    far = far.add(l.perKm.mul(farKm));
    hit = hit ? hit.or(meets) : meets;
    entry = min(entry, select(meets, max(o.t0, 0), float(1e30)));
  }
  return { near, far, hit: hit ?? float(0).greaterThan(1), entry };
}
