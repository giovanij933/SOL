// AUTO-GENERATED FILE — DO NOT EDIT BY HAND.
// Generator: pipeline/src/orrery_pipeline/tables/run.py
// Source: IERS Leap_Second.dat (1972+); ERFA dat.c drift terms (1960–1971)
// Licence of source data: IERS data (free use with attribution); ERFA BSD-3-Clause
// Generated: 2026-12-05

/** 1960–1971: TAI−UTC = offset + (MJD − refMjd) · rate, from the first day of the month. */
export const PRE_1972_DRIFT: readonly { year: number; month: number; offset: number; refMjd: number; rate: number }[] = [
  { year: 1960, month: 1, offset: 1.417818, refMjd: 37300, rate: 0.001296 },
  { year: 1961, month: 1, offset: 1.422818, refMjd: 37300, rate: 0.001296 },
  { year: 1961, month: 8, offset: 1.372818, refMjd: 37300, rate: 0.001296 },
  { year: 1962, month: 1, offset: 1.845858, refMjd: 37665, rate: 0.0011232 },
  { year: 1963, month: 11, offset: 1.945858, refMjd: 37665, rate: 0.0011232 },
  { year: 1964, month: 1, offset: 3.24013, refMjd: 38761, rate: 0.001296 },
  { year: 1964, month: 4, offset: 3.34013, refMjd: 38761, rate: 0.001296 },
  { year: 1964, month: 9, offset: 3.44013, refMjd: 38761, rate: 0.001296 },
  { year: 1965, month: 1, offset: 3.54013, refMjd: 38761, rate: 0.001296 },
  { year: 1965, month: 3, offset: 3.64013, refMjd: 38761, rate: 0.001296 },
  { year: 1965, month: 7, offset: 3.74013, refMjd: 38761, rate: 0.001296 },
  { year: 1965, month: 9, offset: 3.84013, refMjd: 38761, rate: 0.001296 },
  { year: 1966, month: 1, offset: 4.31317, refMjd: 39126, rate: 0.002592 },
  { year: 1968, month: 2, offset: 4.21317, refMjd: 39126, rate: 0.002592 },
];

/** 1972+: integer TAI−UTC (seconds) valid from 0h UTC of `mjd`. */
export const LEAP_SECONDS: readonly { mjd: number; taiMinusUtc: number }[] = [
  { mjd: 41317, taiMinusUtc: 10 }, // 1972-01-01
  { mjd: 41499, taiMinusUtc: 11 }, // 1972-07-01
  { mjd: 41683, taiMinusUtc: 12 }, // 1973-01-01
  { mjd: 42048, taiMinusUtc: 13 }, // 1974-01-01
  { mjd: 42413, taiMinusUtc: 14 }, // 1975-01-01
  { mjd: 42778, taiMinusUtc: 15 }, // 1976-01-01
  { mjd: 43144, taiMinusUtc: 16 }, // 1977-01-01
  { mjd: 43509, taiMinusUtc: 17 }, // 1978-01-01
  { mjd: 43874, taiMinusUtc: 18 }, // 1979-01-01
  { mjd: 44239, taiMinusUtc: 19 }, // 1980-01-01
  { mjd: 44786, taiMinusUtc: 20 }, // 1981-07-01
  { mjd: 45151, taiMinusUtc: 21 }, // 1982-07-01
  { mjd: 45516, taiMinusUtc: 22 }, // 1983-07-01
  { mjd: 46247, taiMinusUtc: 23 }, // 1985-07-01
  { mjd: 47161, taiMinusUtc: 24 }, // 1988-01-01
  { mjd: 47892, taiMinusUtc: 25 }, // 1990-01-01
  { mjd: 48257, taiMinusUtc: 26 }, // 1991-01-01
  { mjd: 48804, taiMinusUtc: 27 }, // 1992-07-01
  { mjd: 49169, taiMinusUtc: 28 }, // 1993-07-01
  { mjd: 49534, taiMinusUtc: 29 }, // 1994-07-01
  { mjd: 50083, taiMinusUtc: 30 }, // 1996-01-01
  { mjd: 50630, taiMinusUtc: 31 }, // 1997-07-01
  { mjd: 51179, taiMinusUtc: 32 }, // 1999-01-01
  { mjd: 53736, taiMinusUtc: 33 }, // 2006-01-01
  { mjd: 54832, taiMinusUtc: 34 }, // 2009-01-01
  { mjd: 56109, taiMinusUtc: 35 }, // 2012-07-01
  { mjd: 57204, taiMinusUtc: 36 }, // 2015-07-01
  { mjd: 57754, taiMinusUtc: 37 }, // 2017-01-01
];

/** Date until which the IERS guarantees no further leap second (from Leap_Second.dat). */
export const LEAP_SECONDS_EXPIRE = '28 June 2027';
