/**
 * Moonlight (pure): the light a body's brightest moon sends it, as a second light for its
 * air (core/optics/atmosphere.ts, `SecondLight`) and its surface.
 *
 * The moon's brightness seen from the body's centre comes from its magnitude law
 * (sim/photometry.ts; the Moon's is Allen's phase law), as an irradiance relative to the
 * Sun's there: 10^(−0.4·(m − m☉)). A lunar eclipse dims it by the share of sunlight reaching
 * the moon's centre (sim/shadows.ts). Its colour is the Sun's reddened by the moon's
 * reflectance, from its B − V colour index (`moonColour`).
 *
 * The moon is near: seen from different places on the body its direction differs (by up to
 * 1° for the Moon), so the shaders take it from each point, from `offsetIcrf`.
 *
 * Not modelled: the opposition surge near full Moon (about +35 % within a few degrees,
 * which only an eclipse season brings), the eclipsed Moon's copper glow, the light of a
 * planet on its moons (Saturn's on Titan's haze).
 */

import type { Vec3 } from '@/core/math/vec3';
import { LUMA } from '@/core/optics/colour';
import { AU_KM, SUN_APPARENT_MAG_V, SUN_B_MINUS_V } from '@/core/units/constants';
import { apparentMagnitude } from './photometry';
import type { BodyRuntime, World } from './world';

export interface Moonlight {
  readonly moon: BodyRuntime;
  /** Unit vector from the body's centre towards the moon, ICRF (true positions). */
  readonly dirIcrf: Vec3;
  /** The moon's position relative to the body's centre, ICRF (true km). */
  readonly offsetIcrf: Vec3;
  /** The moon's angular radius seen from the body's centre (rad). */
  readonly angularRadius: number;
  /** Irradiance per channel relative to the Sun's on the body. */
  readonly weight: Vec3;
}

/**
 * A reflector's colour relative to sunlight's, per channel (680, 550, 440 nm), at unit
 * luminance: its reflectance taken as a power of the wavelength, fixed by the B − V excess
 * over the Sun's (the B and V bands' effective wavelengths are near the blue and green
 * channels'). The Moon's 0.92 against the Sun's 0.653 gives 1.27 : 1 : 0.78 before
 * normalising.
 */
export function moonColour(bMinusV: number): Vec3 {
  const blue = Math.pow(10, -0.4 * (bMinusV - SUN_B_MINUS_V));
  const beta = Math.log(blue) / Math.log(440 / 550);
  const c: Vec3 = [Math.pow(680 / 550, beta), 1, blue];
  const y = LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
  return [c[0] / y, c[1] / y, c[2] / y];
}

/**
 * The brightest moon of `rt` and its light there, or null if it has none (or no Sun).
 * `centreLight` is the share of sunlight reaching each body's centre (ShadowPlan's), by
 * body index; omitted, no eclipses.
 */
export function moonlightOn(
  world: World,
  rt: BodyRuntime,
  centreLight?: ArrayLike<number>,
): Moonlight | null {
  const sun = world.has('sun') ? world.get('sun') : null;
  if (!sun || !sun.available || !rt.available || sun === rt) return null;
  const s = rt.state;
  const ss = sun.state;
  const sunMag =
    SUN_APPARENT_MAG_V +
    5 * Math.log10(Math.hypot(ss[0]! - s[0]!, ss[1]! - s[1]!, ss[2]! - s[2]!) / AU_KM);
  let best: Moonlight | null = null;
  let bestY = 0;
  for (const m of world.bodies) {
    if (m.body.parent !== rt.id || !m.available || !(m.meanRadiusKm > 0)) continue;
    const mag = apparentMagnitude(m, sun, s);
    if (!Number.isFinite(mag)) continue;
    const share = centreLight ? centreLight[m.index]! : 1;
    const v = Math.pow(10, -0.4 * (mag - sunMag)) * share;
    const law = m.body.magnitude;
    const c: Vec3 =
      law?.model === 'phase-polynomial' && law.bMinusV ? moonColour(law.bMinusV.value) : [1, 1, 1];
    const y = v * (LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2]);
    if (!(y > bestY)) continue;
    const ms = m.state;
    const dx = ms[0]! - s[0]!;
    const dy = ms[1]! - s[1]!;
    const dz = ms[2]! - s[2]!;
    const dist = Math.hypot(dx, dy, dz);
    bestY = y;
    best = {
      moon: m,
      dirIcrf: [dx / dist, dy / dist, dz / dist],
      offsetIcrf: [dx, dy, dz],
      angularRadius: Math.asin(Math.min(m.meanRadiusKm / dist, 1)),
      weight: [v * c[0], v * c[1], v * c[2]],
    };
  }
  return best;
}
