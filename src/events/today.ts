/**
 * One place's day and night, for the Today panel:
 *
 * - when the Sun, the Moon and the planets rise, culminate and set on the local calendar
 *   day, with the Sun's twilights and the Moon's phase;
 * - which planets can be seen in the night under way or the next one, when and where;
 * - the sky's events in the weeks ahead, and the next eclipses seen from the place.
 *
 * Plain data in and out, with times as Unix milliseconds, so a report crosses postMessage
 * from the events worker unchanged. The searches are the engine's own, tested against USNO,
 * DE440 and NASA (tests/accuracy/events.test.ts). What this module adds, the night's bounds
 * and when a planet is high enough to see in it, is tested in today.test.ts.
 */

import * as Astronomy from 'astronomy-engine';
import { addDays, civilDate, startOfDay } from '@/core/place/zone';
import { Instant } from '@/core/time';
import { aeBody, aeObserver, toAstro, type Observer, type SkyBody } from './astro';
import {
  nextLocalSolarEclipse,
  nextLunarEclipse,
  nextSolarEclipse,
  solarEclipses,
  type LunarEclipse,
  type SolarEclipse,
} from './eclipses';
import { moonPhase, quarters, QUARTER_NAMES, type MoonPhase } from './moon';
import {
  closestApproaches,
  nextGreatestElongation,
  nextOpposition,
  nextSolarConjunction,
  type Planet,
} from './planets';
import { nextEarthApsis, seasons } from './seasons';
import { daySky, horizontal, nextTwilight, type Twilight } from './sky';

/** The planets the panel lists, in order from the Sun (Pluto is too faint to look for). */
export const TODAY_PLANETS: readonly Planet[] = [
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
];

/** Planets bright enough to see without optical aid, for the close-approach events. */
const BRIGHT: readonly Planet[] = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];

/**
 * A planet counts as visible while it is at least this high (degrees) and the Sun is below
 * the end of civil twilight. Lower than this, haze and the horizon's clutter hide it.
 */
export const VISIBLE_MIN_ALT_DEG = 5;
/** Closer to the Sun than this (degrees), a planet that cannot be seen is lost in its glare. */
export const GLARE_DEG = 15;
/** Moon–planet passes listed: closer than this (degrees). */
export const MOON_NEAR_DEG = 4;
/** Planet–planet passes listed: closer than this (degrees). */
export const PLANETS_NEAR_DEG = 3;
/** How often tonight's altitudes are sampled (ms); crossings are interpolated between. */
const STEP_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export interface TodayRequest {
  readonly observer: Observer;
  /** The place's IANA time zone: the local day is the calendar day holding `atMs` there. */
  readonly timeZone: string;
  /** The simulated instant (Unix ms). */
  readonly atMs: number;
  /** How far ahead to list events (days). */
  readonly aheadDays: number;
}

/** The local calendar day [startMs, endMs): 23 or 25 hours long on the days clocks change. */
export interface LocalDay {
  readonly startMs: number;
  readonly endMs: number;
}

export function localDay(atMs: number, timeZone: string): LocalDay {
  const d = civilDate(atMs, timeZone);
  return { startMs: startOfDay(d, timeZone), endMs: startOfDay(addDays(d, 1), timeZone) };
}

/** Rise, upper culmination and set within the local day (null where one does not occur). */
export interface RiseSet {
  readonly riseMs: number | null;
  readonly transit: { readonly timeMs: number; readonly altDeg: number } | null;
  readonly setMs: number | null;
  /** Neither rises nor sets that day: up all day (circumpolar) or down all day. */
  readonly always: 'up' | 'down' | null;
}

export interface SunReport extends RiseSet {
  /** Time above the horizon within the local day (seconds). */
  readonly daylightS: number;
  /** Morning twilight begins (`dawnMs`) and evening twilight ends (`duskMs`) that day. */
  readonly twilight: Record<
    Twilight,
    { readonly dawnMs: number | null; readonly duskMs: number | null }
  >;
}

export interface MoonReport extends RiseSet {
  /** At the simulated instant. */
  readonly phase: MoonPhase;
}

/**
 * The stretch the planets are looked for in: the Sun below −6° (civil dusk to civil dawn),
 * the night under way at the simulated instant or else the next one. `polar`: the Sun stays
 * below −6° all day, and the local day is used; `light`: it never gets that low (a white
 * night or the midnight Sun), and nothing is looked for.
 */
export interface Night {
  readonly kind: 'dark' | 'polar' | 'light';
  readonly startMs: number;
  readonly endMs: number;
}

export interface Span {
  readonly startMs: number;
  readonly endMs: number;
}

export interface Visibility {
  /**
   * When the planet is at least VISIBLE_MIN_ALT_DEG up in the night: one span, or two where
   * a long night holds both its setting and its rising.
   */
  readonly spans: readonly Span[];
  /** Its highest point within the spans: apparent altitude, azimuth from north through east. */
  readonly best: { readonly timeMs: number; readonly altDeg: number; readonly azDeg: number };
}

/** Why a planet cannot be seen in the night. */
export type Hidden = 'no-darkness' | 'glare' | 'daylight' | 'below';

export interface PlanetReport extends RiseSet {
  readonly body: Planet;
  /** Apparent visual magnitude at the simulated instant. */
  readonly magnitude: number;
  /** Angle from the Sun (degrees) and on which side: east of it sets after the Sun. */
  readonly elongationDeg: number;
  readonly side: 'morning' | 'evening';
  /** The IAU constellation it is in (Roman 1987 boundaries, via astronomy-engine). */
  readonly constellation: string;
  readonly tonight: Visibility | null;
  /** Null when `tonight` is set. */
  readonly hidden: Hidden | null;
}

export type SkyEventKind =
  | 'phase'
  | 'season'
  | 'earth-apsis'
  | 'opposition'
  | 'conjunction'
  | 'elongation'
  | 'moon-near'
  | 'planets-near'
  | 'solar-eclipse'
  | 'lunar-eclipse';

export interface SkyEvent {
  readonly kind: SkyEventKind;
  /**
   * When it happens. A solar eclipse seen from the place: its maximum there; one not seen:
   * the greatest eclipse (the shadow's axis closest to Earth's centre).
   */
  readonly timeMs: number;
  readonly title: string;
  /** What it means at the place, or the number that matters. May be empty. */
  readonly detail: string;
  /** The body to show for it (a catalogue id). */
  readonly focus: SkyBody | 'earth';
  /** Seen from the place (eclipses only; null for other events). */
  readonly visibleHere: boolean | null;
  /** How finely its time is known, and so shown (EVENT_PRECISION). */
  readonly precision: Precision;
}

export type Precision = 'minute' | 'hour' | 'day';

/**
 * How finely each kind of event is timed, from what the accuracy tests measure
 * (tests/accuracy/tolerances.ts, TOL.events):
 * - phases, seasons, eclipses: within about a minute of USNO and NASA;
 * - oppositions, conjunctions with the Sun: within 6 minutes of DE440, and almanacs give
 *   the hour; greatest elongations: an arcsecond moves a flat maximum by tens of minutes;
 * - close passes: a slow pair's minimum is ill-defined by up to an hour, and from the
 *   ground the Moon's parallax moves its pass by as much;
 * - Earth's perihelion and aphelion: the Moon swings Earth's centre about, and the instant
 *   is uncertain by hours (131 minutes measured against USNO): the date only.
 */
export const EVENT_PRECISION: Record<SkyEventKind, Precision> = {
  phase: 'minute',
  season: 'minute',
  'earth-apsis': 'day',
  opposition: 'hour',
  conjunction: 'hour',
  elongation: 'hour',
  'moon-near': 'hour',
  'planets-near': 'hour',
  'solar-eclipse': 'minute',
  'lunar-eclipse': 'minute',
};

export interface TodayReport {
  readonly request: TodayRequest;
  readonly day: LocalDay;
  readonly sun: SunReport;
  readonly moon: MoonReport;
  readonly night: Night;
  readonly planets: readonly PlanetReport[];
  /** Events in [atMs, atMs + aheadDays), eclipses apart, by time (skyEvents). */
  readonly events: readonly SkyEvent[];
  /**
   * The next solar and lunar eclipses after the simulated instant, however far ahead: the
   * next anywhere, then, if that one is not seen from the place, the next that is.
   */
  readonly eclipses: readonly SkyEvent[];
  /**
   * The IAU constellation each of the chart's bodies stands in at the simulated instant,
   * seen from Earth's centre (Roman 1987 boundaries): what the sky shows, beside the sign
   * astrology gives it (ui/ChartPanel.tsx).
   */
  readonly constellations: Readonly<Record<string, string>>;
}

/** The bodies whose constellation the report names, by catalogue id. */
const CONSTELLATION_BODIES: readonly [string, Astronomy.Body][] = [
  ['sun', Astronomy.Body.Sun],
  ['moon', Astronomy.Body.Moon],
  ['mercury', Astronomy.Body.Mercury],
  ['venus', Astronomy.Body.Venus],
  ['mars', Astronomy.Body.Mars],
  ['jupiter', Astronomy.Body.Jupiter],
  ['saturn', Astronomy.Body.Saturn],
  ['uranus', Astronomy.Body.Uranus],
  ['neptune', Astronomy.Body.Neptune],
  ['pluto', Astronomy.Body.Pluto],
];

function constellations(atMs: number): Record<string, string> {
  const t = toAstro(at(atMs));
  const out: Record<string, string> = {};
  for (const [id, body] of CONSTELLATION_BODIES) {
    const eq = Astronomy.EquatorFromVector(Astronomy.GeoVector(body, t, true));
    out[id] = Astronomy.Constellation(eq.ra, eq.dec).name;
  }
  return out;
}

const ms = (t: Instant) => t.toUnixMs();
const at = (unixMs: number) => Instant.fromUnixMs(unixMs);

function riseSet(body: SkyBody, observer: Observer, day: LocalDay): RiseSet {
  const d = daySky(body, observer, at(day.startMs), at(day.endMs));
  return {
    riseMs: d.rise ? ms(d.rise) : null,
    transit: d.transit ? { timeMs: ms(d.transit.time), altDeg: d.transit.altDeg } : null,
    setMs: d.set ? ms(d.set) : null,
    always: d.always,
  };
}

/** Time above the horizon within the day, from its first rise and first set (seconds). */
export function daylightSeconds(rs: RiseSet, day: LocalDay): number {
  const length = day.endMs - day.startMs;
  const { riseMs: rise, setMs: set } = rs;
  let up: number;
  if (rs.always) up = rs.always === 'up' ? length : 0;
  else if (rise !== null && set !== null)
    up = set > rise ? set - rise : set - day.startMs + (day.endMs - rise);
  else if (rise !== null) up = day.endMs - rise;
  else if (set !== null) up = set - day.startMs;
  else up = 0;
  return up / 1000;
}

function sunReport(observer: Observer, day: LocalDay): SunReport {
  const rs = riseSet('sun', observer, day);
  const from = at(day.startMs);
  const days = (day.endMs - day.startMs) / DAY_MS;
  const within = (t: Instant | null) => (t && ms(t) < day.endMs ? ms(t) : null);
  const twilight = {} as Record<Twilight, { dawnMs: number | null; duskMs: number | null }>;
  for (const kind of ['civil', 'nautical', 'astronomical'] as const) {
    twilight[kind] = {
      dawnMs: within(nextTwilight(observer, from, 'dawn', kind, days)),
      duskMs: within(nextTwilight(observer, from, 'dusk', kind, days)),
    };
  }
  return { ...rs, daylightS: daylightSeconds(rs, day), twilight };
}

/** The night under way at `atMs`, or the next one (see Night). */
export function nightOf(observer: Observer, atMs: number, day: LocalDay): Night {
  const t = at(atMs);
  const dawn = nextTwilight(observer, t, 'dawn', 'civil', 1.5);
  if (dawn) {
    // Dusks come a day apart, so the first after (dawn − 1 day) is the one before the dawn.
    const dusk = nextTwilight(observer, dawn.plusDays(-1), 'dusk', 'civil', 1);
    const endMs = ms(dawn);
    const startMs = dusk && ms(dusk) < endMs ? ms(dusk) : endMs - DAY_MS;
    return { kind: 'dark', startMs, endMs };
  }
  // No civil dawn for a day and a half: the Sun stays on one side of −6°.
  const sunAlt = horizontal('sun', observer, t).altDeg;
  return sunAlt < -6
    ? { kind: 'polar', startMs: day.startMs, endMs: day.endMs }
    : { kind: 'light', startMs: atMs, endMs: atMs };
}

/** When `body` is at least VISIBLE_MIN_ALT_DEG up during `night`; null if never. */
export function visibility(body: SkyBody, observer: Observer, night: Night): Visibility | null {
  if (night.kind === 'light' || night.endMs <= night.startMs) return null;
  const n = Math.max(1, Math.ceil((night.endMs - night.startMs) / STEP_MS));
  const step = (night.endMs - night.startMs) / n;
  const min = VISIBLE_MIN_ALT_DEG;
  // Where the altitude passes `min` between two samples (linear: 5 minutes is short).
  const cross = (t0: number, a0: number, t1: number, a1: number) =>
    t0 + ((t1 - t0) * (min - a0)) / (a1 - a0);
  const spans: Span[] = [];
  let best: Visibility['best'] | null = null;
  let open: number | null = null;
  let prevT = night.startMs;
  let prevAlt = NaN;
  for (let i = 0; i <= n; i++) {
    const t = i === n ? night.endMs : night.startMs + i * step;
    const h = horizontal(body, observer, at(t));
    if (h.altDeg >= min) {
      if (open === null) open = i === 0 ? t : cross(prevT, prevAlt, t, h.altDeg);
      if (!best || h.altDeg > best.altDeg) best = { timeMs: t, altDeg: h.altDeg, azDeg: h.azDeg };
    } else if (open !== null) {
      spans.push({ startMs: open, endMs: cross(prevT, prevAlt, t, h.altDeg) });
      open = null;
    }
    prevT = t;
    prevAlt = h.altDeg;
  }
  if (open !== null) spans.push({ startMs: open, endMs: night.endMs });
  return best ? { spans, best } : null;
}

function planetReport(
  body: Planet,
  observer: Observer,
  day: LocalDay,
  night: Night,
  atMs: number,
): PlanetReport {
  const t = toAstro(at(atMs));
  const ae = aeBody(body);
  const rs = riseSet(body, observer, day);
  const elong = Astronomy.Elongation(ae, t);
  const eqj = Astronomy.Equator(ae, t, aeObserver(observer), false, true);
  const tonight = visibility(body, observer, night);
  let hidden: Hidden | null = null;
  if (!tonight) {
    if (night.kind === 'light') hidden = 'no-darkness';
    else if (elong.elongation < GLARE_DEG) hidden = 'glare';
    else if (rs.always === 'up' || (rs.transit?.altDeg ?? -90) >= VISIBLE_MIN_ALT_DEG)
      hidden = 'daylight';
    else hidden = 'below';
  }
  return {
    ...rs,
    body,
    magnitude: Astronomy.Illumination(ae, t).mag,
    elongationDeg: elong.elongation,
    side: elong.visibility === 'evening' ? 'evening' : 'morning',
    constellation: Astronomy.Constellation(eqj.ra, eqj.dec).name,
    tonight,
    hidden,
  };
}

// ---------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------

const NAME: Record<SkyBody, string> = {
  sun: 'Sun',
  moon: 'Moon',
  mercury: 'Mercury',
  venus: 'Venus',
  mars: 'Mars',
  jupiter: 'Jupiter',
  saturn: 'Saturn',
  uranus: 'Uranus',
  neptune: 'Neptune',
  pluto: 'Pluto',
};

export function bodyName(b: SkyBody): string {
  return NAME[b];
}

const deg1 = (x: number) => `${x.toFixed(1)}°`;
const signed = (m: number) => (m < 0 ? `−${(-m).toFixed(1)}` : m.toFixed(1));
const percent = (f: number) => `${Math.round(100 * f)}%`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Repeats `next` from `from`, a day past each hit, while the hits fall before `to`. */
function each<T>(from: Instant, to: Instant, next: (after: Instant) => T, time: (x: T) => Instant) {
  const out: T[] = [];
  let x = next(from);
  while (time(x).secondsSince(to) < 0) {
    out.push(x);
    x = next(time(x).plusDays(1));
  }
  return out;
}

/** The planet's angle from the Sun at `t` (degrees). */
function elongationAt(p: Planet, t: Instant): number {
  return Astronomy.Elongation(aeBody(p), toAstro(t)).elongation;
}

const SEASON_TEXT = {
  north: [
    'Start of astronomical spring',
    'Longest day of the year',
    'Start of astronomical autumn',
    'Shortest day of the year',
  ],
  south: [
    'Start of astronomical autumn',
    'Shortest day of the year',
    'Start of astronomical spring',
    'Longest day of the year',
  ],
};

function seasonEvents(observer: Observer, from: Instant, to: Instant): SkyEvent[] {
  const out: SkyEvent[] = [];
  const y0 = new Date(ms(from)).getUTCFullYear();
  const y1 = new Date(ms(to)).getUTCFullYear();
  // Near the equator days barely change length: name the event, nothing more.
  const text =
    Math.abs(observer.latDeg) < 1 ? null : SEASON_TEXT[observer.latDeg > 0 ? 'north' : 'south'];
  for (let y = y0; y <= y1; y++) {
    const s = seasons(y);
    const list: [string, Instant][] = [
      ['March equinox', s.marchEquinox],
      ['June solstice', s.juneSolstice],
      ['September equinox', s.septemberEquinox],
      ['December solstice', s.decemberSolstice],
    ];
    list.forEach(([title, t], i) => {
      if (t.secondsSince(from) < 0 || t.secondsSince(to) >= 0) return;
      out.push({
        kind: 'season',
        timeMs: ms(t),
        title,
        detail: text?.[i] ?? '',
        focus: 'earth',
        visibleHere: null,
        precision: EVENT_PRECISION['season'],
      });
    });
  }
  return out;
}

function planetEvents(from: Instant, to: Instant): SkyEvent[] {
  const out: SkyEvent[] = [];
  const event = (
    kind: SkyEventKind,
    t: Instant,
    p: Planet,
    title: string,
    detail: string,
  ): SkyEvent => ({
    kind,
    timeMs: ms(t),
    title,
    detail,
    focus: p,
    visibleHere: null,
    precision: EVENT_PRECISION[kind],
  });
  for (const p of ['mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const) {
    for (const t of each(
      from,
      to,
      (a) => nextOpposition(p, a),
      (x) => x,
    )) {
      const mag = Astronomy.Illumination(aeBody(p), toAstro(t)).mag;
      out.push(
        event(
          'opposition',
          t,
          p,
          `${NAME[p]} at opposition`,
          `Up all night, magnitude ${signed(mag)}`,
        ),
      );
    }
  }
  for (const p of TODAY_PLANETS) {
    for (const c of each(
      from,
      to,
      (a) => nextSolarConjunction(p, a),
      (x) => x.time,
    )) {
      const title =
        c.kind === 'conjunction'
          ? `${NAME[p]} in conjunction with the Sun`
          : `${NAME[p]} at ${c.kind} conjunction`;
      const detail = c.kind === 'inferior' ? 'Passes between Earth and the Sun' : 'Behind the Sun';
      out.push(event('conjunction', c.time, p, title, detail));
    }
  }
  for (const p of ['mercury', 'venus'] as const) {
    for (const e of each(
      from,
      to,
      (a) => nextGreatestElongation(p, a),
      (x) => x.time,
    )) {
      const side = e.side === 'evening' ? 'east' : 'west';
      out.push(
        event(
          'elongation',
          e.time,
          p,
          `${NAME[p]} at greatest elongation`,
          `${deg1(e.elongationDeg)} ${side} of the Sun: best in the ${e.side}`,
        ),
      );
    }
  }
  return out;
}

/** Passes of the Moon near the bright planets, and of those planets near each other. */
function approachEvents(from: Instant, to: Instant): SkyEvent[] {
  const out: SkyEvent[] = [];
  // A pass within the Sun's glare cannot be seen anywhere: leave it out.
  const seen = (p: Planet, t: Instant) => elongationAt(p, t) >= GLARE_DEG;
  for (const p of BRIGHT) {
    for (const a of closestApproaches('moon', p, from, to, MOON_NEAR_DEG, 0.25)) {
      if (!seen(p, a.time)) continue;
      out.push({
        kind: 'moon-near',
        timeMs: ms(a.time),
        title: `Moon near ${NAME[p]}`,
        detail: `${deg1(a.separationDeg)} apart`,
        focus: 'moon',
        visibleHere: null,
        precision: EVENT_PRECISION['moon-near'],
      });
    }
  }
  BRIGHT.forEach((p, i) => {
    for (const q of BRIGHT.slice(i + 1)) {
      for (const a of closestApproaches(p, q, from, to, PLANETS_NEAR_DEG, 1)) {
        if (!seen(p, a.time) || !seen(q, a.time)) continue;
        out.push({
          kind: 'planets-near',
          timeMs: ms(a.time),
          title: `${NAME[p]} near ${NAME[q]}`,
          detail: `${deg1(a.separationDeg)} apart`,
          focus: p,
          visibleHere: null,
          precision: EVENT_PRECISION['planets-near'],
        });
      }
    }
  });
  return out;
}

function solarEclipseEvent(e: SolarEclipse, observer: Observer): SkyEvent {
  const title = `${capital(e.kind)} solar eclipse`;
  // The next eclipse seen from here (the search skips those wholly below the horizon): this
  // one if its peak falls within hours of the global peak.
  const local = nextLocalSolarEclipse(observer, e.peak.plusDays(-1));
  const here = Math.abs(local.peak.time.secondsSince(e.peak)) < 6 * 3600;
  let detail = 'Not seen from here';
  if (here) {
    const how =
      local.kind === 'partial'
        ? `Partial from here: ${percent(local.obscuration)} of the Sun covered`
        : `${capital(local.kind)} from here`;
    // Its peak below the horizon: only its start (or end) is seen, as the Sun sets (rises).
    const low =
      local.peak.sunAltDeg < 0
        ? local.partialBegin.sunAltDeg > 0
          ? '; the Sun sets during it'
          : '; the Sun rises during it'
        : '';
    detail = how + low;
  }
  return {
    kind: 'solar-eclipse',
    // When to look: the maximum seen from here, or else the greatest eclipse on Earth.
    timeMs: ms(here ? local.peak.time : e.peak),
    title,
    detail,
    focus: 'earth',
    visibleHere: here,
    precision: EVENT_PRECISION['solar-eclipse'],
  };
}

/** The phase whose start and end bound what can be seen of a lunar eclipse. */
function lunarBounds(e: LunarEclipse): [Instant, Instant] {
  const sd =
    e.semiDurationMin.partial > 0 ? e.semiDurationMin.partial : e.semiDurationMin.penumbral;
  return [e.peak.plusSeconds(-60 * sd), e.peak.plusSeconds(60 * sd)];
}

function lunarEclipseEvent(e: LunarEclipse, observer: Observer): SkyEvent {
  const title = `${capital(e.kind)} lunar eclipse`;
  const alt = (t: Instant) => horizontal('moon', observer, t).altDeg;
  const [begin, end] = lunarBounds(e);
  const peakAlt = alt(e.peak);
  const a0 = alt(begin);
  const a1 = alt(end);
  let detail: string;
  let here = true;
  if (peakAlt > 0) detail = `Seen from here, the Moon ${Math.round(peakAlt)}° up at mid-eclipse`;
  else if (a0 > 0) detail = 'Partly seen from here: the Moon sets during it';
  else if (a1 > 0) detail = 'Partly seen from here: the Moon rises during it';
  else {
    detail = 'Not seen from here: the Moon is below the horizon';
    here = false;
  }
  return {
    kind: 'lunar-eclipse',
    timeMs: ms(e.peak),
    title,
    detail,
    focus: 'moon',
    visibleHere: here,
    precision: EVENT_PRECISION['lunar-eclipse'],
  };
}

/** At most this many lunar eclipses are tried for the next one seen from the place. */
const LUNAR_TRIES = 12;

function nextEclipses(observer: Observer, from: Instant): SkyEvent[] {
  const out: SkyEvent[] = [];
  const solar = solarEclipseEvent(nextSolarEclipse(from), observer);
  out.push(solar);
  if (!solar.visibleHere) {
    const local = nextLocalSolarEclipse(observer, from);
    const global = solarEclipses(local.peak.time.plusDays(-1), local.peak.time.plusDays(1))[0];
    if (global) out.push(solarEclipseEvent(global, observer));
  }
  let e = nextLunarEclipse(from);
  const lunar = lunarEclipseEvent(e, observer);
  out.push(lunar);
  for (let i = 0; !lunar.visibleHere && i < LUNAR_TRIES; i++) {
    e = nextLunarEclipse(e.peak.plusDays(1));
    const next = lunarEclipseEvent(e, observer);
    if (next.visibleHere) {
      out.push(next);
      break;
    }
  }
  return out.sort((a, b) => a.timeMs - b.timeMs);
}

/**
 * Events in [from, to), by time: the Moon's quarters, equinoxes and solstices, Earth's
 * perihelion and aphelion, the planets' oppositions, conjunctions with the Sun and greatest
 * elongations, and close passes of the Moon and the bright planets. Eclipses are apart
 * (nextEclipses): they matter however far ahead they are.
 */
export function skyEvents(observer: Observer, from: Instant, to: Instant): SkyEvent[] {
  const out: SkyEvent[] = [];
  for (const q of quarters(from, to)) {
    out.push({
      kind: 'phase',
      timeMs: ms(q.time),
      title: QUARTER_NAMES[q.quarter],
      detail: '',
      focus: 'moon',
      visibleHere: null,
      precision: EVENT_PRECISION['phase'],
    });
  }
  out.push(...seasonEvents(observer, from, to));
  for (const a of each(from, to, nextEarthApsis, (x) => x.time)) {
    out.push({
      kind: 'earth-apsis',
      timeMs: ms(a.time),
      title: `Earth at ${a.kind}`,
      detail: `${(a.distKm / Astronomy.KM_PER_AU).toFixed(4)} AU from the Sun`,
      focus: 'earth',
      visibleHere: null,
      precision: EVENT_PRECISION['earth-apsis'],
    });
  }
  out.push(...planetEvents(from, to), ...approachEvents(from, to));
  // Refined searches can land a little before the instant they started from.
  const [a, b] = [ms(from), ms(to)];
  return out.filter((e) => e.timeMs >= a && e.timeMs < b).sort((x, y) => x.timeMs - y.timeMs);
}

export function todayReport(req: TodayRequest): TodayReport {
  const { observer, atMs } = req;
  const day = localDay(atMs, req.timeZone);
  const night = nightOf(observer, atMs, day);
  const from = at(atMs);
  const to = from.plusDays(req.aheadDays);
  return {
    request: req,
    day,
    sun: sunReport(observer, day),
    moon: { ...riseSet('moon', observer, day), phase: moonPhase(from) },
    night,
    planets: TODAY_PLANETS.map((p) => planetReport(p, observer, day, night, atMs)),
    events: skyEvents(observer, from, to),
    eclipses: nextEclipses(observer, from),
    constellations: constellations(atMs),
  };
}
