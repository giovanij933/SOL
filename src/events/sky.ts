/**
 * Where a body is in an observer's sky, and when it rises, transits and sets.
 *
 * Conventions are the US Naval Observatory's, so the times compare with its tables:
 * - rise and set: the Sun's and the Moon's upper limb, a planet's centre, on a sea-level
 *   horizon, with 34′ of refraction at the horizon; the Moon's parallax included;
 * - transit: the upper culmination (hour angle 0);
 * - twilight: the Sun's centre at a geometric altitude of −6° (civil), −12° (nautical) or
 *   −18° (astronomical), without refraction.
 */

import * as Astronomy from 'astronomy-engine';
import type { Instant } from '@/core/time';
import { aeBody, aeObserver, fromAstro, toAstro, type Observer, type SkyBody } from './astro';

export type Twilight = 'civil' | 'nautical' | 'astronomical';

export const TWILIGHT_DEPRESSION_DEG: Record<Twilight, number> = {
  civil: 6,
  nautical: 12,
  astronomical: 18,
};

/** The next rise (or set) after `after`, within `limitDays`; null if there is none. */
export function nextRiseSet(
  body: SkyBody,
  observer: Observer,
  after: Instant,
  kind: 'rise' | 'set',
  limitDays = 2,
): Instant | null {
  const t = Astronomy.SearchRiseSet(
    aeBody(body),
    aeObserver(observer),
    kind === 'rise' ? +1 : -1,
    toAstro(after),
    limitDays,
  );
  return t ? fromAstro(t) : null;
}

/** The next upper culmination after `after`, with the body's apparent altitude then. */
export function nextTransit(
  body: SkyBody,
  observer: Observer,
  after: Instant,
): { time: Instant; altDeg: number } {
  const e = Astronomy.SearchHourAngle(aeBody(body), aeObserver(observer), 0, toAstro(after), +1);
  return { time: fromAstro(e.time), altDeg: e.hor.altitude };
}

/** The next start of morning twilight (`dawn`) or end of evening twilight (`dusk`). */
export function nextTwilight(
  observer: Observer,
  after: Instant,
  kind: 'dawn' | 'dusk',
  twilight: Twilight,
  limitDays = 2,
): Instant | null {
  const t = Astronomy.SearchAltitude(
    Astronomy.Body.Sun,
    aeObserver(observer),
    kind === 'dawn' ? +1 : -1,
    toAstro(after),
    limitDays,
    -TWILIGHT_DEPRESSION_DEG[twilight],
  );
  return t ? fromAstro(t) : null;
}

/** Apparent altitude (refracted) and azimuth (from north through east) of a body. */
export function horizontal(
  body: SkyBody,
  observer: Observer,
  at: Instant,
): { altDeg: number; azDeg: number } {
  const o = aeObserver(observer);
  const t = toAstro(at);
  const eq = Astronomy.Equator(aeBody(body), t, o, true, true);
  const h = Astronomy.Horizon(t, o, eq.ra, eq.dec, 'normal');
  return { altDeg: h.altitude, azDeg: h.azimuth };
}

/** Rise, transit and set of a body within [from, to) (each null where it does not occur). */
export interface DaySky {
  rise: Instant | null;
  transit: { time: Instant; altDeg: number } | null;
  set: Instant | null;
  /** Up all the time between `from` and `to` (circumpolar that day), or never. */
  always: 'up' | 'down' | null;
}

export function daySky(body: SkyBody, observer: Observer, from: Instant, to: Instant): DaySky {
  const days = to.secondsSince(from) / 86400;
  const within = (t: Instant | null) => (t && t.secondsSince(to) < 0 ? t : null);
  const rise = within(nextRiseSet(body, observer, from, 'rise', days));
  const set = within(nextRiseSet(body, observer, from, 'set', days));
  const tr = nextTransit(body, observer, from);
  const transit = within(tr.time) ? tr : null;
  let always: DaySky['always'] = null;
  if (!rise && !set) always = horizontal(body, observer, from).altDeg > 0 ? 'up' : 'down';
  return { rise, transit, set, always };
}
