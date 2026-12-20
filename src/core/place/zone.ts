/**
 * Civil time in IANA time zones, from the runtime's own time-zone database (ECMA-402
 * `Intl`, which browsers, workers and Node all carry), so daylight-saving rules are as
 * current as the browser.
 *
 * Instants here are Unix milliseconds (UTC, without leap seconds), as `Instant.toUnixMs()`
 * gives them. Calendar dates are proleptic Gregorian, astronomical years (1 BC is year 0).
 */

export interface CivilDate {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
  /** 1–31 */
  readonly day: number;
}

export interface WallTime extends CivilDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Whether the runtime knows `timeZone` as an IANA time zone. */
export function isTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/**
 * The runtime's own spelling of a zone. Engines differ: Chrome calls India's zone
 * "Asia/Calcutta" where Firefox and the IANA database say "Asia/Kolkata". Compare zones
 * by this, never by the name as given.
 */
export function canonicalZone(timeZone: string): string {
  return formatter(timeZone).resolvedOptions().timeZone;
}

/** The device's time zone, or UTC if the runtime does not say. */
export function deviceTimeZone(): string {
  const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tz && isTimeZone(tz) ? tz : 'UTC';
}

/** The wall-clock reading in `timeZone` at `unixMs` (to the whole second, rounded down). */
export function wallTime(unixMs: number, timeZone: string): WallTime {
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let bc = false;
  for (const p of formatter(timeZone).formatToParts(unixMs)) {
    switch (p.type) {
      case 'year':
        year = Number(p.value);
        break;
      case 'month':
        month = Number(p.value);
        break;
      case 'day':
        day = Number(p.value);
        break;
      case 'hour':
        hour = Number(p.value) % 24;
        break;
      case 'minute':
        minute = Number(p.value);
        break;
      case 'second':
        second = Number(p.value);
        break;
      case 'era':
        bc = p.value.startsWith('B');
        break;
    }
  }
  return { year: bc ? 1 - year : year, month, day, hour, minute, second };
}

/** Unix ms of a wall-clock reading taken as UTC (any year, unlike `Date.UTC`). */
export function wallAsUtcMs(w: CivilDate & Partial<WallTime>): number {
  const d = new Date(0);
  d.setUTCFullYear(w.year, w.month - 1, w.day);
  d.setUTCHours(w.hour ?? 0, w.minute ?? 0, w.second ?? 0, 0);
  return d.getTime();
}

/** How far `timeZone`'s clocks are ahead of UTC at `unixMs`, in seconds. */
export function zoneOffsetSeconds(unixMs: number, timeZone: string): number {
  const wholeSecond = Math.floor(unixMs / 1000) * 1000;
  return Math.round((wallAsUtcMs(wallTime(unixMs, timeZone)) - wholeSecond) / 1000);
}

/** The calendar date in `timeZone` at `unixMs`. */
export function civilDate(unixMs: number, timeZone: string): CivilDate {
  const { year, month, day } = wallTime(unixMs, timeZone);
  return { year, month, day };
}

export function addDays(date: CivilDate, days: number): CivilDate {
  const d = new Date(wallAsUtcMs(date) + days * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function compareDates(a: CivilDate, b: CivilDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/**
 * The first instant of `date` in `timeZone`, in Unix ms.
 *
 * Usually local midnight. Where clocks spring forward at midnight (Chile, Paraguay, Cuba,
 * Lebanon, Egypt) the day begins at the jump, at 01:00; where they fall back over midnight,
 * at the first of the two midnights. A day the zone skipped altogether (Samoa's
 * 30 December 2011) begins and ends at the same instant.
 */
export function startOfDay(date: CivilDate, timeZone: string): number {
  const wall = wallAsUtcMs(date);
  const before = zoneOffsetSeconds(wall - DAY_MS, timeZone);
  const after = zoneOffsetSeconds(wall + DAY_MS, timeZone);
  const candidates = [wall - before * 1000, wall - after * 1000].sort((a, b) => a - b);
  for (const t of candidates) {
    const w = wallTime(t, timeZone);
    if (compareDates(w, date) === 0 && w.hour === 0 && w.minute === 0 && w.second === 0) return t;
  }
  // No midnight that day: the day begins at the first second whose date is `date` or later.
  let lo = candidates[0]! - DAY_MS;
  let hi = candidates[1]! + DAY_MS;
  if (compareDates(civilDate(lo, timeZone), date) >= 0) return lo;
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (compareDates(civilDate(mid, timeZone), date) >= 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** "UTC", "UTC+1", "UTC−3:30", "UTC+5:45" (with a true minus sign). */
export function formatUtcOffset(seconds: number): string {
  if (seconds === 0) return 'UTC';
  const sign = seconds > 0 ? '+' : '−';
  const total = Math.round(Math.abs(seconds) / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/**
 * The instants (Unix ms) at which `timeZone`'s clocks read `wall`: one as a rule, two in
 * the hour clocks repeat when they fall back, none in the hour they skip when they spring
 * forward. Earliest first. Before 1970 the offsets are only as good as the runtime's
 * time-zone data (see the CLAUDE.md note on pre-1970 zones).
 */
export function wallToUtcCandidates(wall: WallTime, timeZone: string): number[] {
  const asUtc = wallAsUtcMs(wall);
  const offsets = new Set([
    zoneOffsetSeconds(asUtc - DAY_MS, timeZone),
    zoneOffsetSeconds(asUtc, timeZone),
    zoneOffsetSeconds(asUtc + DAY_MS, timeZone),
  ]);
  const out = new Set<number>();
  for (const off of offsets) {
    const t = asUtc - off * 1000;
    const w = wallTime(t, timeZone);
    if (
      w.year === wall.year &&
      w.month === wall.month &&
      w.day === wall.day &&
      w.hour === wall.hour &&
      w.minute === wall.minute &&
      w.second === wall.second
    )
      out.add(t);
  }
  return [...out].sort((a, b) => a - b);
}
