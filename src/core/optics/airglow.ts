/**
 * Airglow (pure): the light the upper atmosphere emits by night, chemiluminescence of atoms
 * and molecules the Sun split by day. Twin of the shader half in render/atmosphereOptics.ts.
 *
 * Model
 * - Each layer is a shell of uniform emission between two heights over the planet's
 *   ellipsoid (grown by the height on every axis, as the atmosphere's top is). A ray's
 *   radiance is the emission per km times its path inside the shell, so the van Rhijn
 *   brightening towards the horizon seen from the ground, and the bright band at the limb
 *   seen from space, follow from the geometry. The catalogue gives each layer's zenith
 *   radiance, the column the shell emits: the light seen looking straight up through it.
 * - The shells lie above the scattering atmosphere (`Atmosphere.topKm`), so along any ray
 *   the air's extinction falls wholly between a shell's near part (crossed before the ray
 *   enters the air: unattenuated) and its far part (after the ray leaves the air: dimmed by
 *   the air's transmittance along the ray, and hidden where the ray ends on the ground).
 *
 * Not modelled: the glow's light scattered by the air below it; its changes with the solar
 * cycle, the season and the night (a factor of two and more); waves and bands across it.
 *
 * Units: radiances in the renderer's relative luminance per channel (sim/exposure.ts), an
 * absolute unit: the glow does not scale with sunlight.
 */

import type { MutableVec3, Vec3 } from '@/core/math/vec3';
import { rayEllipsoid } from './atmosphere';

export interface AirglowLayer {
  /** Heights above the surface between which the layer emits (km). */
  readonly bottomKm: number;
  readonly topKm: number;
  /** Radiance looking straight up through the whole layer, per channel. */
  readonly zenith: Vec3;
}

/** The layers of a planet drawn S times larger: heights × S, the same radiances. */
export function scaleAirglow(layers: readonly AirglowLayer[], s: number): AirglowLayer[] {
  return layers.map((l) => ({ ...l, bottomKm: l.bottomKm * s, topKm: l.topKm * s }));
}

/** The highest any layer reaches (km), 0 without layers. */
export function airglowTopKm(layers: readonly AirglowLayer[]): number {
  return layers.reduce((m, l) => Math.max(m, l.topKm), 0);
}

const grow = (radii: Vec3, h: number): Vec3 => [radii[0] + h, radii[1] + h, radii[2] + h];

/**
 * Path (km) of the ray o + t·d, t ≥ 0 (d a unit vector), inside the shell between heights
 * bottomKm and topKm: `near`, the part before the ray enters the inner ellipsoid (or all of
 * it, if the ray misses that), and `far`, the part after it leaves it.
 */
export function shellPaths(
  o: Vec3,
  d: Vec3,
  radii: Vec3,
  bottomKm: number,
  topKm: number,
): { near: number; far: number } {
  const outer = rayEllipsoid(o, d, grow(radii, topKm));
  if (!outer || outer[1] <= 0) return { near: 0, far: 0 };
  const inner = rayEllipsoid(o, d, grow(radii, bottomKm));
  const clip = (a: number, b: number) => Math.max(0, b - Math.max(a, 0));
  if (!inner) return { near: clip(outer[0], outer[1]), far: 0 };
  return { near: clip(outer[0], inner[0]), far: clip(inner[1], outer[1]) };
}

/**
 * Airglow along a ray, per channel: `T` is the air's transmittance along the ray (1 if it
 * misses the air), `ground` whether the ray ends on the planet, which hides the far parts.
 */
export function airglowAlong(
  layers: readonly AirglowLayer[],
  radii: Vec3,
  o: Vec3,
  d: Vec3,
  T: Vec3,
  ground: boolean,
): Vec3 {
  const L: MutableVec3 = [0, 0, 0];
  for (const l of layers) {
    const { near, far } = shellPaths(o, d, radii, l.bottomKm, l.topKm);
    const perKm = 1 / (l.topKm - l.bottomKm);
    for (let k = 0; k < 3; k++) {
      L[k]! += l.zenith[k]! * perKm * (near + (ground ? 0 : far * T[k]!));
    }
  }
  return L;
}
