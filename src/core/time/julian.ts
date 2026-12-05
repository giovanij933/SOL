/**
 * Two-part Julian dates.
 *
 * A single float64 Julian date (~2.46e6) resolves ~40 µs. Splitting it into a whole-day
 * part and a fraction keeps sub-nanosecond resolution, which matters when differences
 * of nearly equal dates are taken (time-scale offsets, Chebyshev time normalisation).
 *
 * Normal form used throughout: `jd1` is an integer + 0.5 (a midnight), `0 <= jd2 < 1`.
 * Any (jd1, jd2) split is accepted as input; `makeJD` normalises.
 */

export interface JulianDate {
  /** Midnight-aligned whole part: integer + 0.5 in normal form. */
  readonly jd1: number;
  /** Fraction of the day since `jd1`, in [0, 1) in normal form. */
  readonly jd2: number;
}

/** JD of J2000.0 = 2000 January 1, 12h TT. */
export const J2000 = 2451545.0;
/** JD of the MJD origin (1858 November 17, 0h). */
export const MJD_ZERO = 2400000.5;
export const SECONDS_PER_DAY = 86400;
export const DAYS_PER_JULIAN_CENTURY = 36525;
export const DAYS_PER_JULIAN_YEAR = 365.25;

/** Build a normalised two-part Julian date from any split. */
export function makeJD(a: number, b = 0): JulianDate {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    throw new RangeError(`Invalid Julian date parts: ${a}, ${b}`);
  }
  // Pick the midnight at or before the sum. `a - base` is exact when `a` and `base` are
  // within a factor of two (Sterbenz), which holds for any realistic date.
  let base = Math.floor(a + b - 0.5) + 0.5;
  let frac = a - base + b;
  if (frac >= 1) {
    base += 1;
    frac -= 1;
  } else if (frac < 0) {
    base -= 1;
    frac += 1;
  }
  return { jd1: base, jd2: frac };
}

/** The Julian date as one number (loses precision below ~40 µs; fine for display). */
export function jdValue(d: JulianDate): number {
  return d.jd1 + d.jd2;
}

export function addDays(d: JulianDate, days: number): JulianDate {
  const whole = Math.trunc(days);
  return makeJD(d.jd1 + whole, d.jd2 + (days - whole));
}

export function addSeconds(d: JulianDate, seconds: number): JulianDate {
  return addDays(d, seconds / SECONDS_PER_DAY);
}

/** a − b in days, computed part-wise for full precision. */
export function daysBetween(a: JulianDate, b: JulianDate): number {
  return a.jd1 - b.jd1 + (a.jd2 - b.jd2);
}

/** Days since J2000.0 (in whatever time scale `d` is expressed). */
export function daysSinceJ2000(d: JulianDate): number {
  return d.jd1 - J2000 + d.jd2;
}

/** Julian centuries since J2000.0. */
export function centuriesSinceJ2000(d: JulianDate): number {
  return daysSinceJ2000(d) / DAYS_PER_JULIAN_CENTURY;
}

export function toMjd(d: JulianDate): number {
  return d.jd1 - MJD_ZERO + d.jd2;
}

export function fromMjd(mjd: number): JulianDate {
  return makeJD(MJD_ZERO + Math.floor(mjd), mjd - Math.floor(mjd));
}

export function compareJD(a: JulianDate, b: JulianDate): number {
  return daysBetween(a, b);
}
