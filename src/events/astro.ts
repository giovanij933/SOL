/**
 * The bridge to astronomy-engine for the events engine: time, observers, bodies.
 *
 * astronomy-engine runs with our ΔT (`installDeltaT`), so its UT and ours agree; its "TT"
 * argument receives TDB, as everywhere in Orrery (|TDB − TT| < 2 ms, far below the minute
 * these events are quoted to).
 */

import * as Astronomy from 'astronomy-engine';
import { Instant, J2000 } from '@/core/time';
import { astroTime } from '@/ephemeris/providers/astronomyEngine';

/** A place on Earth: geodetic latitude and longitude (east positive), height above sea level. */
export interface Observer {
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly heightM: number;
}

/** Bodies the events engine knows. */
export type SkyBody =
  | 'sun'
  | 'moon'
  | 'mercury'
  | 'venus'
  | 'mars'
  | 'jupiter'
  | 'saturn'
  | 'uranus'
  | 'neptune'
  | 'pluto';

export const SKY_BODIES: readonly SkyBody[] = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
];

const BODY: Record<SkyBody, Astronomy.Body> = {
  sun: Astronomy.Body.Sun,
  moon: Astronomy.Body.Moon,
  mercury: Astronomy.Body.Mercury,
  venus: Astronomy.Body.Venus,
  mars: Astronomy.Body.Mars,
  jupiter: Astronomy.Body.Jupiter,
  saturn: Astronomy.Body.Saturn,
  uranus: Astronomy.Body.Uranus,
  neptune: Astronomy.Body.Neptune,
  pluto: Astronomy.Body.Pluto,
};

export function aeBody(b: SkyBody): Astronomy.Body {
  return BODY[b];
}

export function aeObserver(o: Observer): Astronomy.Observer {
  return new Astronomy.Observer(o.latDeg, o.lonDeg, o.heightM);
}

export function toAstro(t: Instant): Astronomy.AstroTime {
  return astroTime(t.tdb);
}

export function fromAstro(t: Astronomy.AstroTime): Instant {
  return Instant.fromTDB({ jd1: J2000, jd2: t.tt });
}

export const DEG = Math.PI / 180;

/** Angle wrapped into (−180°, 180°]. */
export function wrap180(deg: number): number {
  const x = deg - 360 * Math.floor((deg + 180) / 360);
  return x === -180 ? 180 : x;
}
