/**
 * Planetshine (pure): the light a moon's planet sends it, the second light on a moon's
 * surface. On the Moon it is earthshine, the "old Moon in the new Moon's arms".
 *
 * The planet's brightness seen from the moon's centre comes from the planet's magnitude law
 * (sim/photometry.ts; Earth's is Mallama & Hilton 2018's, fitted to earthshine measurements of
 * Earth's reflectance), as an irradiance relative to the Sun's there: 10^(−0.4·(m − m☉)).
 * It arrives from the planet's centre, as from a point: from the Moon Earth is 2° across, and
 * its light falls on a hemisphere of the Moon whose edge is blurred by as much, which the
 * Moon's own terrain blurs far more. Its colour is the Sun's reddened by the planet's
 * reflectance where the law gives a B − V colour (`moonColour`), else the Sun's.
 *
 * Not modelled: the blue of Earth's light (its colour index is not in the catalogue, so
 * earthlight is drawn the Sun's colour), the near-field gain of a planet close to its moon
 * (1 % for Earth from the Moon; for Io, Jupiter fills 19° of its sky), and the planet's own
 * shadow on the moon, which only an eclipse of the moon brings (then the Sun is gone too, and
 * the planet's lit side faces away).
 */

import type { Vec3 } from '@/core/math/vec3';
import { AU_KM, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { moonColour } from './moonlight';
import { apparentMagnitude } from './photometry';
import type { BodyRuntime, World } from './world';

export interface Planetshine {
  readonly planet: BodyRuntime;
  /** Unit vector from the moon's centre towards the planet's, ICRF (true positions). */
  readonly dirIcrf: Vec3;
  /** Irradiance per channel relative to the Sun's on the moon. */
  readonly weight: Vec3;
}

/** The light `rt`'s planet sends it, or null if it orbits no planet (or there is no Sun). */
export function planetshineOn(world: World, rt: BodyRuntime): Planetshine | null {
  const parentId = rt.body.parent;
  if (!parentId || !world.has(parentId) || !world.has('sun')) return null;
  const planet = world.get(parentId);
  const sun = world.get('sun');
  if (planet === sun || planet.body.kind === 'star') return null;
  if (!planet.available || !sun.available || !rt.available) return null;
  const s = rt.state;
  const ss = sun.state;
  const sunMag =
    SUN_APPARENT_MAG_V +
    5 * Math.log10(Math.hypot(ss[0]! - s[0]!, ss[1]! - s[1]!, ss[2]! - s[2]!) / AU_KM);
  const mag = apparentMagnitude(planet, sun, s);
  if (!Number.isFinite(mag)) return null;
  const v = Math.pow(10, -0.4 * (mag - sunMag));
  const law = planet.body.magnitude;
  const c: Vec3 =
    law?.model === 'phase-polynomial' && law.bMinusV ? moonColour(law.bMinusV.value) : [1, 1, 1];
  const ps = planet.state;
  const dx = ps[0]! - s[0]!;
  const dy = ps[1]! - s[1]!;
  const dz = ps[2]! - s[2]!;
  const d = Math.hypot(dx, dy, dz);
  return { planet, dirIcrf: [dx / d, dy / d, dz / d], weight: [v * c[0], v * c[1], v * c[2]] };
}
