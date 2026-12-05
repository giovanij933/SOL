/**
 * Time scales: UTC ↔ TAI ↔ TT ↔ TDB, and UT1.
 *
 * Conventions (match IAU SOFA/ERFA):
 * - UTC Julian dates follow POSIX/JavaScript `Date`: every day has 86400 s and the leap
 *   second itself (23:59:60) is not representable. (SOFA instead stretches the day before
 *   a leap second to 86401 s; the two agree everywhere except inside that one day.)
 * - 1960-01-01 → 1972-01-01: TAI − UTC follows the IERS drift formulas.
 * - Before 1960 there is no UTC; civil time is taken to be UT1, so TT − UTC = ΔT.
 * - TT = TAI + 32.184 s exactly.
 * - TDB − TT: Fairhead & Bretagnon (1990) series truncated as in USNO Circular 179
 *   (eq. 2.6), accurate to ~10 µs for 1600–2200.
 */

import { deltaT } from './deltaT';
import { LEAP_SECONDS, PRE_1972_DRIFT } from './generated/leapSeconds';
import { addSeconds, makeJD, MJD_ZERO, SECONDS_PER_DAY, toMjd, type JulianDate } from './julian';
import { calendarToMjd } from './calendar';

export const TT_MINUS_TAI = 32.184;

/** MJD of 1960-01-01, the start of UTC. */
const UTC_START_MJD = 36934;
const FIRST_LEAP_MJD = LEAP_SECONDS[0]!.mjd; // 1972-01-01

const DRIFT_STARTS = PRE_1972_DRIFT.map((e) => ({ ...e, mjd: calendarToMjd(e.year, e.month, 1) }));

/** Is this UTC date before the start of UTC (1960)? Then "UTC" means UT1. */
export function isPreUtc(utc: JulianDate): boolean {
  return toMjd(utc) < UTC_START_MJD;
}

/**
 * TAI − UTC in seconds for a UTC date (≥ 1960). Throws for earlier dates; use
 * `utcToTt`, which handles them via ΔT.
 */
export function taiMinusUtc(utc: JulianDate): number {
  const mjd = toMjd(utc);
  if (mjd < UTC_START_MJD) throw new RangeError('TAI−UTC undefined before 1960');
  if (mjd >= FIRST_LEAP_MJD) {
    // Binary search the last entry with entry.mjd <= floor(mjd).
    let lo = 0;
    let hi = LEAP_SECONDS.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (LEAP_SECONDS[mid]!.mjd <= mjd) lo = mid;
      else hi = mid - 1;
    }
    return LEAP_SECONDS[lo]!.taiMinusUtc;
  }
  let entry = DRIFT_STARTS[0]!;
  for (const e of DRIFT_STARTS) if (e.mjd <= mjd) entry = e;
  // Evaluated at the instant itself; equivalent to SOFA iauUtctai's rubber-second scaling.
  return entry.offset + (mjd - entry.refMjd) * entry.rate;
}

export function utcToTai(utc: JulianDate): JulianDate {
  return addSeconds(utc, taiMinusUtc(utc));
}

export function taiToUtc(tai: JulianDate): JulianDate {
  // Iterate: UTC ≈ TAI − (TAI−UTC)(UTC). Converges in ≤ 3 steps except inside a leap
  // second, where the result lands on the following 00:00:00 (as `Date` would).
  let utc = addSeconds(tai, -taiMinusUtc(tai));
  for (let i = 0; i < 3; i++) {
    const next = addSeconds(tai, -taiMinusUtc(utc));
    if (next.jd1 === utc.jd1 && next.jd2 === utc.jd2) break;
    utc = next;
  }
  return utc;
}

export function taiToTt(tai: JulianDate): JulianDate {
  return addSeconds(tai, TT_MINUS_TAI);
}

export function ttToTai(tt: JulianDate): JulianDate {
  return addSeconds(tt, -TT_MINUS_TAI);
}

/** UTC → TT. Before 1960, "UTC" is UT1 and TT = UT1 + ΔT. */
export function utcToTt(utc: JulianDate): JulianDate {
  if (isPreUtc(utc)) return addSeconds(utc, deltaT(toMjd(utc)));
  return taiToTt(utcToTai(utc));
}

export function ttToUtc(tt: JulianDate): JulianDate {
  const approxUtcMjd = toMjd(tt) - deltaT(toMjd(tt)) / SECONDS_PER_DAY;
  if (approxUtcMjd < UTC_START_MJD) return ttToUt1(tt);
  return taiToUtc(ttToTai(tt));
}

/** UT1 = TT − ΔT. */
export function ttToUt1(tt: JulianDate): JulianDate {
  return addSeconds(tt, -deltaT(toMjd(tt)));
}

export function ut1ToTt(ut1: JulianDate): JulianDate {
  // ΔT varies < 2 ms/day, so evaluating it at UT1 instead of TT is exact enough.
  return addSeconds(ut1, deltaT(toMjd(ut1)));
}

/** TDB − TT in seconds (geocentric; USNO Circular 179 eq. 2.6). */
export function tdbMinusTt(tt: JulianDate): number {
  const t = (tt.jd1 - 2451545.0 + tt.jd2) / 36525;
  return (
    0.001657 * Math.sin(628.3076 * t + 6.2401) +
    0.000022 * Math.sin(575.3385 * t + 4.297) +
    0.000014 * Math.sin(1256.6152 * t + 6.1969) +
    0.000005 * Math.sin(606.9777 * t + 4.0212) +
    0.000005 * Math.sin(52.9691 * t + 0.4444) +
    0.000002 * Math.sin(21.3299 * t + 5.5431) +
    0.00001 * t * Math.sin(628.3076 * t + 4.249)
  );
}

export function ttToTdb(tt: JulianDate): JulianDate {
  return addSeconds(tt, tdbMinusTt(tt));
}

export function tdbToTt(tdb: JulianDate): JulianDate {
  // One fixed-point step is exact to < 1e-12 s (TDB−TT varies < 1e-8 s per s).
  return addSeconds(tdb, -tdbMinusTt(tdb));
}

/** Convenience: MJD → two-part JD. */
export function mjdToJD(mjd: number): JulianDate {
  const whole = Math.floor(mjd);
  return makeJD(MJD_ZERO + whole, mjd - whole);
}
