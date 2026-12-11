/**
 * Planetary phenomena, as almanacs define them.
 *
 * - Opposition and conjunction with the Sun: the planet's apparent geocentric ecliptic
 *   longitude (true ecliptic of date) differs from the Sun's by 180° or 0°. This is the US
 *   Naval Observatory's definition; astronomy-engine's own search uses heliocentric
 *   longitudes, minutes to hours away (Neptune 5 min, Mars 2 min in 2018).
 * - Greatest elongation (Mercury, Venus): the largest angle from the Sun.
 * - Closest approach of two bodies in the sky (a "conjunction" in the everyday sense): the
 *   minimum of their apparent geocentric separation.
 */

import * as Astronomy from 'astronomy-engine';
import type { Instant } from '@/core/time';
import { aeBody, DEG, fromAstro, toAstro, wrap180, type SkyBody } from './astro';

export type Planet = Exclude<SkyBody, 'sun' | 'moon'>;
export const OUTER: readonly Planet[] = ['mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
export const INNER: readonly Planet[] = ['mercury', 'venus'];

/** Apparent geocentric ecliptic longitude of date (degrees). */
function eclipticLon(body: Astronomy.Body, t: Astronomy.AstroTime): number {
  const v = Astronomy.GeoVector(body, t, true);
  const e = Astronomy.RotateVector(Astronomy.Rotation_EQJ_ECT(t), v);
  return Math.atan2(e.y, e.x) / DEG;
}

/** Planet − Sun longitude minus `target`, wrapped to (−180°, 180°]. */
function relativeLon(planet: Astronomy.Body, target: number, t: Astronomy.AstroTime): number {
  return wrap180(eclipticLon(planet, t) - eclipticLon(Astronomy.Body.Sun, t) - target);
}

/**
 * The geocentric event nearest the heliocentric one astronomy-engine finds: the relative
 * longitude passes through `target` within a few days of it, and nowhere near the wrap.
 */
function refine(
  planet: Astronomy.Body,
  target: number,
  helio: Astronomy.AstroTime,
): Astronomy.AstroTime {
  const f = (t: Astronomy.AstroTime) => relativeLon(planet, target, t);
  const a = helio.AddDays(-4);
  const b = helio.AddDays(4);
  // The planet gains on the Sun (outer planets near opposition move retrograde, so the
  // difference falls; inner planets at inferior conjunction too): search whichever way the
  // difference crosses zero.
  const rising = f(b) > f(a);
  const t = Astronomy.Search(rising ? f : (x) => -f(x), a, b, { dt_tolerance_seconds: 1 });
  return t ?? helio;
}

/**
 * The next opposition of an outer planet after `after`. (astronomy-engine's relative
 * longitude is heliocentric planet − Earth: 0° at an outer planet's opposition.)
 */
export function nextOpposition(planet: Planet, after: Instant): Instant {
  const body = aeBody(planet);
  const helio = Astronomy.SearchRelativeLongitude(body, 0, toAstro(after));
  return fromAstro(refine(body, 180, helio));
}

/**
 * The next conjunction with the Sun after `after`; for Mercury and Venus, inferior (between
 * Earth and the Sun) or superior (beyond it).
 */
export function nextSolarConjunction(
  planet: Planet,
  after: Instant,
): { time: Instant; kind: 'inferior' | 'superior' | 'conjunction' } {
  const body = aeBody(planet);
  if (INNER.includes(planet)) {
    const inf = Astronomy.SearchRelativeLongitude(body, 0, toAstro(after));
    const sup = Astronomy.SearchRelativeLongitude(body, 180, toAstro(after));
    const first =
      inf.tt < sup.tt
        ? { t: inf, kind: 'inferior' as const }
        : { t: sup, kind: 'superior' as const };
    return { time: fromAstro(refine(body, 0, first.t)), kind: first.kind };
  }
  const helio = Astronomy.SearchRelativeLongitude(body, 180, toAstro(after));
  return { time: fromAstro(refine(body, 0, helio)), kind: 'conjunction' };
}

/** The next greatest elongation of Mercury or Venus. */
export function nextGreatestElongation(
  planet: 'mercury' | 'venus',
  after: Instant,
): { time: Instant; elongationDeg: number; side: 'morning' | 'evening' } {
  const e = Astronomy.SearchMaxElongation(aeBody(planet), toAstro(after));
  return {
    time: fromAstro(e.time),
    elongationDeg: e.elongation,
    side: e.visibility as 'morning' | 'evening',
  };
}

/** Apparent geocentric angle between two bodies (degrees). */
export function separationDeg(a: SkyBody, b: SkyBody, at: Instant): number {
  const t = toAstro(at);
  return Astronomy.AngleBetween(
    Astronomy.GeoVector(aeBody(a), t, true),
    Astronomy.GeoVector(aeBody(b), t, true),
  );
}

/**
 * A dip in two bodies' separation shallower than this is not an approach (degrees): where
 * their paths run nearly parallel the separation can wobble by arcseconds, and whether such
 * a wobble is a minimum at all is decided by errors far below the ephemeris's.
 */
export const MIN_APPROACH_DIP_DEG = 0.05;
/** How far beyond the range to look for the separation's maxima that bound a dip (days). */
const DIP_MARGIN_DAYS = 30;

/**
 * Closest approaches of `a` and `b` in [from, to) closer than `maxDeg`: minima of their
 * apparent geocentric separation at least MIN_APPROACH_DIP_DEG below the largest separation
 * on either side before the next minimum. Found where the separation's rate of change rises
 * through zero, sampled every `stepDays` (the Moon needs a few hours; planets a day or two).
 */
export function closestApproaches(
  a: SkyBody,
  b: SkyBody,
  from: Instant,
  to: Instant,
  maxDeg: number,
  stepDays: number,
): { time: Instant; separationDeg: number }[] {
  const A = aeBody(a);
  const B = aeBody(b);
  const sep = (t: Astronomy.AstroTime) =>
    Astronomy.AngleBetween(Astronomy.GeoVector(A, t, true), Astronomy.GeoVector(B, t, true));
  const rate = (t: Astronomy.AstroTime) => sep(t.AddDays(1 / 1440)) - sep(t.AddDays(-1 / 1440));
  const t0 = toAstro(from).AddDays(-DIP_MARGIN_DAYS);
  const days = to.secondsSince(from) / 86400 + 2 * DIP_MARGIN_DAYS;
  // Each minimum with the largest separation sampled since the one before it.
  const minima: { t: Astronomy.AstroTime; s: number; before: number }[] = [];
  let peak = sep(t0);
  let prev = rate(t0);
  for (let d = stepDays; d < days + stepDays; d += stepDays) {
    const t = t0.AddDays(Math.min(d, days));
    const r = rate(t);
    if (prev < 0 && r >= 0) {
      const tm = Astronomy.Search(rate, t.AddDays(-stepDays), t, { dt_tolerance_seconds: 1 });
      if (tm) minima.push({ t: tm, s: sep(tm), before: peak });
      peak = sep(t);
    } else peak = Math.max(peak, sep(t));
    prev = r;
  }
  const out: { time: Instant; separationDeg: number }[] = [];
  minima.forEach((m, i) => {
    const after = minima[i + 1]?.before ?? peak;
    const time = fromAstro(m.t);
    if (time.secondsSince(from) < 0 || time.secondsSince(to) >= 0) return;
    if (m.s < maxDeg && Math.min(m.before, after) - m.s >= MIN_APPROACH_DIP_DEG)
      out.push({ time, separationDeg: m.s });
  });
  return out;
}
