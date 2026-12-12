/**
 * Words and times for the Today panel: clock times in the place's zone, rounded to the
 * minute as almanacs give them, and a planet's night summed up in a phrase. Pure.
 */

import { wallTime } from '@/core/place/zone';
import type { Hidden, Night, PlanetReport, SkyEvent } from '@/events/today';

const pad = (n: number) => String(n).padStart(2, '0');

/** "08:33": the local time to the nearest minute. */
export function hm(ms: number | null, timeZone: string): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const w = wallTime(ms + 30_000, timeZone);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string, key: string, opts: Intl.DateTimeFormatOptions) {
  const k = `${key}|${timeZone}`;
  let f = formatters.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { ...opts, timeZone });
    formatters.set(k, f);
  }
  return f;
}

/** Weekday, day, month and year in that order, whatever the engine's punctuation. */
function dateParts(f: Intl.DateTimeFormat, ms: number): string {
  const parts = f.formatToParts(ms);
  const get = (type: string) => parts.find((x) => x.type === type)?.value;
  return [get('weekday'), get('day'), get('month'), get('year')].filter(Boolean).join(' ');
}

/** "Friday 11 December 2026". */
export function longDate(ms: number, timeZone: string): string {
  const f = fmt(timeZone, 'long', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return dateParts(f, ms);
}

/** "Thu 17 Dec", or "6 Feb 2027" with the year, for the instant as given (no rounding). */
export function shortDate(ms: number, timeZone: string, withYear = false): string {
  const f = withYear
    ? fmt(timeZone, 'dmy', { day: 'numeric', month: 'short', year: 'numeric' })
    : fmt(timeZone, 'wdm', { weekday: 'short', day: 'numeric', month: 'short' });
  return dateParts(f, ms);
}

/**
 * An event's date and time, to the precision its time is known: "Thu 17 Dec" and "06:42",
 * "Fri 1 Jan" and "≈ 18:00" (the nearest hour), or the date alone. The date is the rounded
 * time's: 23:59:40 to the minute is midnight, the next day.
 */
export function eventWhen(
  e: Pick<SkyEvent, 'timeMs' | 'precision'>,
  timeZone: string,
  withYear = false,
): { date: string; time: string } {
  if (e.precision === 'day') return { date: shortDate(e.timeMs, timeZone, withYear), time: '' };
  if (e.precision === 'hour') {
    const w = wallTime(e.timeMs + 1_800_000, timeZone);
    // The rounded hour's own instant: the half hour added, the minutes and seconds dropped.
    const hour = e.timeMs + 1_800_000 - (w.minute * 60 + w.second) * 1000;
    return { date: shortDate(hour, timeZone, withYear), time: `≈ ${pad(w.hour)}:00` };
  }
  return { date: shortDate(e.timeMs + 30_000, timeZone, withYear), time: hm(e.timeMs, timeZone) };
}

/** "8 h 20 min". */
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  if (h === 0) return `${m} min`;
  return `${h} h ${pad(m - 60 * h)} min`;
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** The nearest of eight compass points for an azimuth (from north through east). */
export function compass(azDeg: number): (typeof POINTS)[number] {
  const i = Math.round((((azDeg % 360) + 360) % 360) / 45) % 8;
  return POINTS[i]!;
}

/** What it takes to see a planet of this magnitude: nothing, binoculars, or a telescope. */
export function opticalAid(magnitude: number): '' | 'binoculars' | 'telescope' {
  if (magnitude <= 5) return '';
  return magnitude <= 8 ? 'binoculars' : 'telescope';
}

const HIDDEN: Record<Hidden, string> = {
  'no-darkness': 'No dark sky tonight',
  glare: 'Too close to the Sun',
  daylight: 'Up only in daylight',
  below: 'Stays below the horizon',
};

/** A minute either side of the night's ends counts as the end itself. */
const EDGE_MS = 60_000;

/**
 * When a planet can be seen tonight, in a phrase: "All night", "From dusk until 01:35",
 * "From 23:36 until dawn", "22:10 to 03:40"; in the polar night, whose window is the local
 * day, "All day", "Until 09:40", "From 14:20". Or why it cannot be seen.
 */
export function visibilityText(p: PlanetReport, night: Night, timeZone: string): string {
  const v = p.tonight;
  if (!v) return HIDDEN[p.hidden ?? 'below'];
  const atStart = (ms: number) => Math.abs(ms - night.startMs) < EDGE_MS;
  const atEnd = (ms: number) => Math.abs(ms - night.endMs) < EDGE_MS;
  const polar = night.kind === 'polar';
  const phrase = (s: { startMs: number; endMs: number }) => {
    const [a, b] = [hm(s.startMs, timeZone), hm(s.endMs, timeZone)];
    if (atStart(s.startMs) && atEnd(s.endMs)) return polar ? 'All day' : 'All night';
    if (atStart(s.startMs)) return polar ? `Until ${b}` : `From dusk until ${b}`;
    if (atEnd(s.endMs)) return polar ? `From ${a}` : `From ${a} until dawn`;
    return `${a} to ${b}`;
  };
  return v.spans
    .map(phrase)
    .map((x, i) => (i === 0 ? x : x.charAt(0).toLowerCase() + x.slice(1)))
    .join('; ');
}

/** "Highest 53° S at 06:03". */
export function bestText(p: PlanetReport, timeZone: string): string {
  const b = p.tonight?.best;
  if (!b) return '';
  return `highest ${Math.round(b.altDeg)}° ${compass(b.azDeg)} at ${hm(b.timeMs, timeZone)}`;
}
