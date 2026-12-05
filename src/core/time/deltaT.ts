/**
 * ΔT = TT − UT1 (seconds).
 *
 * Sources, in order of preference for a given date:
 *  1. 1962 → ~1 year ahead: IERS EOP C04 + Bulletin A (generated table, 10-day grid,
 *     linear interpolation; interpolation error < 0.1 ms).
 *  2. Before 1962: Espenak & Meeus polynomial fits to the historical record
 *     (NASA "Five Millennium Canon of Solar Eclipses", 2006; ~0.1–1 s in 1800–1962).
 *  3. After the last IERS prediction: extrapolation that starts from the last value and
 *     slope and bends with the long-term tidal curvature (32 s/cy² ⇒ 0.0032 s/yr²,
 *     Morrison & Stephenson 2004). Uncertainty grows quickly; see `deltaTUncertainty`.
 */

import { DELTA_T_TABLE } from './generated/deltaT';

const T = DELTA_T_TABLE;
const N = T.values.length;
const END_MJD = T.startMjd + (N - 1) * T.stepDays;
/** Long-term quadratic coefficient (s/yr²) from the 32 s/cy² parabola. */
const LONG_TERM_CURVATURE = 0.0032;
const DAYS_PER_YEAR = 365.25;

/** Slope (s/day) of the table over its final year, used to start the extrapolation. */
const END_SLOPE_PER_DAY = (() => {
  const span = Math.min(N - 1, Math.round(DAYS_PER_YEAR / T.stepDays));
  return (T.values[N - 1]! - T.values[N - 1 - span]!) / (span * T.stepDays);
})();

/** Decimal year from MJD (Julian-year approximation, adequate for ΔT polynomials). */
function mjdToYear(mjd: number): number {
  return 2000 + (mjd - 51544.5) / DAYS_PER_YEAR;
}

/** Espenak & Meeus (2006) polynomial expressions for ΔT, valid −1999 … +3000. */
export function deltaTEspenakMeeus(year: number): number {
  const y = year;
  if (y < -500) {
    const u = (y - 1820) / 100;
    return -20 + 32 * u * u;
  }
  if (y < 500) {
    const u = y / 100;
    return (
      10583.6 -
      1014.41 * u +
      33.78311 * u ** 2 -
      5.952053 * u ** 3 -
      0.1798452 * u ** 4 +
      0.022174192 * u ** 5 +
      0.0090316521 * u ** 6
    );
  }
  if (y < 1600) {
    const u = (y - 1000) / 100;
    return (
      1574.2 -
      556.01 * u +
      71.23472 * u ** 2 +
      0.319781 * u ** 3 -
      0.8503463 * u ** 4 -
      0.005050998 * u ** 5 +
      0.0083572073 * u ** 6
    );
  }
  if (y < 1700) {
    const t = y - 1600;
    return 120 - 0.9808 * t - 0.01532 * t ** 2 + t ** 3 / 7129;
  }
  if (y < 1800) {
    const t = y - 1700;
    return 8.83 + 0.1603 * t - 0.0059285 * t ** 2 + 0.00013336 * t ** 3 - t ** 4 / 1174000;
  }
  if (y < 1860) {
    const t = y - 1800;
    return (
      13.72 -
      0.332447 * t +
      0.0068612 * t ** 2 +
      0.0041116 * t ** 3 -
      0.00037436 * t ** 4 +
      0.0000121272 * t ** 5 -
      0.0000001699 * t ** 6 +
      0.000000000875 * t ** 7
    );
  }
  if (y < 1900) {
    const t = y - 1860;
    return (
      7.62 +
      0.5737 * t -
      0.251754 * t ** 2 +
      0.01680668 * t ** 3 -
      0.0004473624 * t ** 4 +
      t ** 5 / 233174
    );
  }
  if (y < 1920) {
    const t = y - 1900;
    return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
  }
  if (y < 1941) {
    const t = y - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
  }
  if (y < 1961) {
    const t = y - 1950;
    return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
  }
  if (y < 1986) {
    const t = y - 1975;
    return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
  }
  if (y < 2005) {
    const t = y - 2000;
    return (
      63.86 +
      0.3345 * t -
      0.060374 * t ** 2 +
      0.0017275 * t ** 3 +
      0.000651814 * t ** 4 +
      0.00002373599 * t ** 5
    );
  }
  if (y < 2050) {
    const t = y - 2000;
    return 62.92 + 0.32217 * t + 0.005589 * t ** 2;
  }
  if (y < 2150) {
    return -20 + 32 * ((y - 1820) / 100) ** 2 - 0.5628 * (2150 - y);
  }
  const u = (y - 1820) / 100;
  return -20 + 32 * u * u;
}

/**
 * ΔT in seconds at the given MJD. The argument may be in UT1, UTC or TT: ΔT changes by
 * < 2 ms per day, so the ~69 s difference between those scales is immaterial.
 */
export function deltaT(mjd: number): number {
  if (mjd < T.startMjd) return deltaTEspenakMeeus(mjdToYear(mjd));
  if (mjd <= END_MJD) {
    const x = (mjd - T.startMjd) / T.stepDays;
    const i = Math.min(Math.floor(x), N - 2);
    const f = x - i;
    return T.values[i]! * (1 - f) + T.values[i + 1]! * f;
  }
  const dd = mjd - END_MJD;
  const dy = dd / DAYS_PER_YEAR;
  return T.values[N - 1]! + END_SLOPE_PER_DAY * dd + LONG_TERM_CURVATURE * dy * dy;
}

/** Rough 1-σ uncertainty of `deltaT` in seconds (shown in the UI, not used in math). */
export function deltaTUncertainty(mjd: number): number {
  if (mjd < T.startMjd) {
    const y = mjdToYear(mjd);
    return y > 1900 ? 0.5 : y > 1800 ? 1 : 0.8 * ((y - 1820) / 100) ** 2 + 5;
  }
  if (mjd < T.predictedFromMjd) return 0.0001;
  if (mjd <= END_MJD) return 0.01 + (0.05 * (mjd - T.predictedFromMjd)) / DAYS_PER_YEAR;
  const dy = (mjd - T.predictedFromMjd) / DAYS_PER_YEAR;
  return 0.06 * dy ** 1.5;
}

/** First MJD whose ΔT is an IERS prediction rather than an observation. */
export const DELTA_T_PREDICTED_FROM_MJD = T.predictedFromMjd;
/** Last MJD covered by IERS values; beyond it ΔT is extrapolated. */
export const DELTA_T_TABLE_END_MJD = END_MJD;
