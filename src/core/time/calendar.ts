/**
 * Proleptic Gregorian calendar ↔ Julian date, and Unix-epoch interop.
 *
 * Algorithms: Fliegel & Van Flandern (1968), as used by IAU SOFA `iauCal2jd`/`iauJd2cal`.
 * Calendar fields are in the same time scale as the Julian date (UTC for civil time).
 */

import { makeJD, MJD_ZERO, SECONDS_PER_DAY, type JulianDate } from './julian';

export interface CalendarDateTime {
  year: number;
  /** 1–12 */
  month: number;
  /** 1–31 */
  day: number;
  hour: number;
  minute: number;
  /** May include a fraction. */
  second: number;
}

/** Unix epoch (1970-01-01T00:00Z) as a Julian date. */
export const UNIX_EPOCH_JD = 2440587.5;
const MS_PER_DAY = SECONDS_PER_DAY * 1000;

/** Modified Julian Day number of 0h on the given Gregorian date (integer). */
export function calendarToMjd(year: number, month: number, day: number): number {
  const my = Math.trunc((month - 14) / 12);
  const iypmy = year + my;
  return (
    Math.trunc((1461 * (iypmy + 4800)) / 4) +
    Math.trunc((367 * (month - 2 - 12 * my)) / 12) -
    Math.trunc((3 * Math.trunc((iypmy + 4900) / 100)) / 4) +
    day -
    2432076
  );
}

/** Calendar date and time → two-part Julian date. */
export function calendarToJD(c: CalendarDateTime): JulianDate {
  const mjd0 = calendarToMjd(c.year, c.month, c.day);
  const frac = (c.hour * 3600 + c.minute * 60 + c.second) / SECONDS_PER_DAY;
  return makeJD(MJD_ZERO + mjd0, frac);
}

/** Two-part Julian date → calendar fields (seconds keep their fraction). */
export function jdToCalendar(d: JulianDate): CalendarDateTime {
  const n = makeJD(d.jd1, d.jd2);
  // n.jd1 is midnight (x.5); the Julian Day Number of that civil day is jd1 + 0.5.
  const jdn = n.jd1 + 0.5;
  let l = jdn + 68569;
  const nn = Math.trunc((4 * l) / 146097);
  l -= Math.trunc((146097 * nn + 3) / 4);
  const i = Math.trunc((4000 * (l + 1)) / 1461001);
  l -= Math.trunc((1461 * i) / 4) - 31;
  const k = Math.trunc((80 * l) / 2447);
  const day = l - Math.trunc((2447 * k) / 80);
  const l2 = Math.trunc(k / 11);
  const month = k + 2 - 12 * l2;
  const year = 100 * (nn - 49) + i + l2;

  const secs = n.jd2 * SECONDS_PER_DAY;
  const hour = Math.floor(secs / 3600);
  const minute = Math.floor((secs - hour * 3600) / 60);
  const second = secs - hour * 3600 - minute * 60;
  return { year, month, day, hour, minute, second };
}

/** Unix milliseconds (POSIX, no leap seconds) → UTC Julian date. */
export function unixMsToJD(ms: number): JulianDate {
  const days = Math.floor(ms / MS_PER_DAY);
  return makeJD(UNIX_EPOCH_JD + days, (ms - days * MS_PER_DAY) / MS_PER_DAY);
}

/** UTC Julian date → Unix milliseconds. */
export function jdToUnixMs(d: JulianDate): number {
  return (d.jd1 - UNIX_EPOCH_JD) * MS_PER_DAY + d.jd2 * MS_PER_DAY;
}

/** Decimal year (for ΔT polynomials and display); 2000.0 = 2000-01-01T00:00. */
export function decimalYear(d: JulianDate): number {
  const c = jdToCalendar(d);
  const start = calendarToMjd(c.year, 1, 1);
  const next = calendarToMjd(c.year + 1, 1, 1);
  const mjd = d.jd1 - MJD_ZERO + d.jd2;
  return c.year + (mjd - start) / (next - start);
}

/** ISO-8601 UTC string with millisecond precision, e.g. 2024-04-08T18:18:29.000Z. */
export function formatIsoUtc(d: JulianDate): string {
  return new Date(Math.round(jdToUnixMs(d))).toISOString();
}

/** Parse an ISO-8601 instant (Z or offset required) into a UTC Julian date. */
export function parseIsoUtc(iso: string): JulianDate {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new RangeError(`Unparseable date: ${iso}`);
  return unixMsToJD(ms);
}
