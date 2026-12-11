/**
 * The Moon's phases (the quarters and the phase at any instant) and its perigees and apogees.
 *
 * Phases are defined, as almanacs define them, by the Moon's and the Sun's apparent
 * geocentric ecliptic longitudes. astronomy-engine's own quarter search compares geometric
 * longitudes, which leaves out the Sun's 20.5″ of aberration and puts every quarter 26–49 s
 * late (measured against DE440, tests/accuracy/events.test.ts); its quarters are refined
 * here.
 */

import * as Astronomy from 'astronomy-engine';
import type { Instant } from '@/core/time';
import { DEG, fromAstro, toAstro, wrap180 } from './astro';

const C_KM_PER_S = 299792.458;

/**
 * The Moon's apparent geocentric position. astronomy-engine gives the geometric one; seen from
 * the geocentre the Moon is where it was a light time (1.3 s) earlier: the Earth–Moon pair's
 * motion around the Sun during that time and the annual aberration cancel.
 */
function apparentMoon(t: Astronomy.AstroTime): Astronomy.Vector {
  const g = Astronomy.GeoMoon(t);
  const lightDays = (Math.hypot(g.x, g.y, g.z) * Astronomy.KM_PER_AU) / C_KM_PER_S / 86400;
  return Astronomy.GeoMoon(t.AddDays(-lightDays));
}

/** Moon − Sun apparent ecliptic longitude on the true ecliptic of date, 0–360°. */
function elongation(t: Astronomy.AstroTime): number {
  const rot = Astronomy.Rotation_EQJ_ECT(t);
  const m = Astronomy.RotateVector(rot, apparentMoon(t));
  const s = Astronomy.RotateVector(rot, Astronomy.GeoVector(Astronomy.Body.Sun, t, true));
  const d = (Math.atan2(m.y, m.x) - Math.atan2(s.y, s.x)) / DEG;
  return ((d % 360) + 360) % 360;
}

/**
 * The instant near `guess` (within a couple of hours) when the elongation is `targetDeg`.
 * The elongation always grows, by about 12° a day, so the root is unique there.
 */
function refine(targetDeg: number, guess: Astronomy.AstroTime): Astronomy.AstroTime {
  const f = (t: Astronomy.AstroTime) => wrap180(elongation(t) - targetDeg);
  const t = Astronomy.Search(f, guess.AddDays(-0.1), guess.AddDays(0.1), {
    dt_tolerance_seconds: 0.1,
  });
  if (!t) throw new Error(`no Moon phase ${targetDeg}° near ${guess.toString()}`);
  return t;
}

const quarterTime = (q: Astronomy.MoonQuarter) => fromAstro(refine(90 * q.quarter, q.time));

/** 0 new Moon, 1 first quarter, 2 full Moon, 3 last quarter. */
export type Quarter = 0 | 1 | 2 | 3;

export const QUARTER_NAMES: Record<Quarter, string> = {
  0: 'New Moon',
  1: 'First quarter',
  2: 'Full Moon',
  3: 'Last quarter',
};

/**
 * The next quarter after `after`: the instant the Moon's apparent geocentric ecliptic
 * longitude exceeds the Sun's by 0°, 90°, 180° or 270°.
 */
export function nextQuarter(after: Instant): { quarter: Quarter; time: Instant } {
  // astronomy-engine's quarters fall up to a minute after the apparent ones: start an hour
  // early and skip any that refine to before `after`, or to within a second of it (the
  // search's precision), so that the next quarter after a quarter's own time is the next one.
  let q = Astronomy.SearchMoonQuarter(toAstro(after).AddDays(-1 / 24));
  for (;;) {
    const time = quarterTime(q);
    if (time.secondsSince(after) > 1) return { quarter: q.quarter as Quarter, time };
    q = Astronomy.NextMoonQuarter(q);
  }
}

/** Every quarter in [from, to). */
export function quarters(from: Instant, to: Instant): { quarter: Quarter; time: Instant }[] {
  const out: { quarter: Quarter; time: Instant }[] = [];
  let q = Astronomy.SearchMoonQuarter(toAstro(from).AddDays(-1 / 24));
  for (;;) {
    const time = quarterTime(q);
    if (time.secondsSince(to) >= 0) return out;
    if (time.secondsSince(from) >= 0) out.push({ quarter: q.quarter as Quarter, time });
    q = Astronomy.NextMoonQuarter(q);
  }
}

export interface MoonPhase {
  /** Moon − Sun apparent ecliptic longitude, 0–360° (0 new, 180 full). */
  elongationDeg: number;
  /** Illuminated fraction of the disk, 0–1. */
  illuminated: number;
  waxing: boolean;
  /** Days since the last new Moon. */
  ageDays: number;
  name: string;
}

/** The phase at `at`, named as almanacs do (quarters within ±1 day of their instant). */
export function moonPhase(at: Instant): MoonPhase {
  const t = toAstro(at);
  const elongationDeg = elongation(t);
  const illuminated = Astronomy.Illumination(Astronomy.Body.Moon, t).phase_fraction;
  // The last new Moon, searched backwards from a little after `at` (astronomy-engine's new
  // Moons fall up to a minute late), then refined; if that lands after `at`, the one before.
  let guess = Astronomy.SearchMoonPhase(0, t.AddDays(0.1), -31);
  let lastNew = guess ? refine(0, guess) : null;
  if (guess && lastNew && lastNew.tt > t.tt) {
    guess = Astronomy.SearchMoonPhase(0, guess.AddDays(-1), -31);
    lastNew = guess ? refine(0, guess) : null;
  }
  const ageDays = lastNew ? t.tt - lastNew.tt : NaN;
  return {
    elongationDeg,
    illuminated,
    waxing: elongationDeg < 180,
    ageDays,
    name: phaseName(at, elongationDeg),
  };
}

function phaseName(at: Instant, e: number): string {
  // A quarter's name within a day of its instant; the phases between them otherwise.
  const q = nextQuarter(at.plusDays(-1));
  if (Math.abs(q.time.secondsSince(at)) < 86400) return QUARTER_NAMES[q.quarter];
  if (e < 90) return 'Waxing crescent';
  if (e < 180) return 'Waxing gibbous';
  if (e < 270) return 'Waning gibbous';
  return 'Waning crescent';
}

/** The Moon at its nearest (perigee) or farthest (apogee) from Earth's centre. */
export interface LunarApsis {
  kind: 'perigee' | 'apogee';
  time: Instant;
  /** Centre-to-centre distance (km). */
  distKm: number;
}

/** The next perigee or apogee after `after`. */
export function nextLunarApsis(after: Instant): LunarApsis {
  const a = Astronomy.SearchLunarApsis(toAstro(after));
  return {
    kind: a.kind === Astronomy.ApsisKind.Pericenter ? 'perigee' : 'apogee',
    time: fromAstro(a.time),
    distKm: a.dist_km,
  };
}
