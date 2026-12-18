/**
 * The zodiac (pure): the signs of astrology as a coordinate on the ecliptic, not a claim
 * about the sky's influence.
 *
 * - **Tropical zodiac**: twelve 30° signs of ecliptic longitude counted from the March
 *   equinox of date, the convention of Western astrology. The signs are named after the
 *   constellations the Sun stood in some two thousand years ago; precession has since
 *   moved the equinox about 24° west along the ecliptic, so a sign now lies mostly over the
 *   constellation before it, and the Sun also crosses Ophiuchus, which has no sign.
 * - **Sidereal zodiac**: the same signs fixed to the stars, longitude less the ayanamsa,
 *   the convention of Indian astrology. Lahiri's ayanamsa (India's Calendar Reform
 *   Committee, 1955), as Swiss Ephemeris defines it: 23.245524743° on JD 2435553.5
 *   (1956 March 21), carried by the general precession in longitude (IAU 2006, Capitaine
 *   et al. 2003). It is a mean value: sidereal longitudes are taken from the mean equinox
 *   (the true longitude less the nutation in longitude), as Swiss Ephemeris does.
 *
 * Longitudes here are apparent geocentric ecliptic longitudes on the true ecliptic and
 * equinox of date (light time and aberration applied), as almanacs and astrological
 * software give them. `eclipticOfDate` gives the rotation from ICRF.
 */

import { ARCSEC, DEG, wrapTwoPi } from '../math/angles';
import { chain, rotX, type Mat3 } from '../math/mat3';
import type { EarthOrientation } from '../frames/precessionNutation';

/** The twelve signs in order from 0° (the March equinox). */
export const SIGNS = [
  { name: 'Aries', glyph: '♈' },
  { name: 'Taurus', glyph: '♉' },
  { name: 'Gemini', glyph: '♊' },
  { name: 'Cancer', glyph: '♋' },
  { name: 'Leo', glyph: '♌' },
  { name: 'Virgo', glyph: '♍' },
  { name: 'Libra', glyph: '♎' },
  { name: 'Scorpio', glyph: '♏' },
  { name: 'Sagittarius', glyph: '♐' },
  { name: 'Capricorn', glyph: '♑' },
  { name: 'Aquarius', glyph: '♒' },
  { name: 'Pisces', glyph: '♓' },
] as const;

export type Zodiac = 'tropical' | 'sidereal';

/** Text presentation (U+FE0E): without it some systems draw the glyphs as emoji. */
export const TEXT_STYLE = '\uFE0E';

export interface SignPosition {
  /** 0 = Aries … 11 = Pisces. */
  readonly sign: number;
  /** Degrees into the sign, [0, 30). */
  readonly degrees: number;
}

/** The sign and degree of a longitude (radians, any range). */
export function signOf(lonRad: number): SignPosition {
  const d = (wrapTwoPi(lonRad) * 180) / Math.PI;
  // A cusp computed as k·30° in radians can come back a hair under it: 1e-9° is 4 µas.
  const sign = Math.min(11, Math.floor(d / 30 + 1e-9)) % 12;
  return { sign, degrees: Math.max(0, d - 30 * sign) };
}

/** "14°22′ Leo": degrees and whole minutes in the sign (the minutes truncated, as charts do). */
export function formatSignPosition(lonRad: number, glyph = false): string {
  const { sign, degrees } = signOf(lonRad);
  let deg = Math.floor(degrees);
  let min = Math.floor((degrees - deg) * 60 + 1e-9);
  if (min === 60) {
    min = 0;
    deg += 1;
  }
  const s = SIGNS[sign]!;
  return `${deg}°${String(min).padStart(2, '0')}′ ${glyph ? s.glyph + TEXT_STYLE : s.name}`;
}

/** Lahiri's reference epoch (JD, TT) and its value there (degrees). */
export const LAHIRI_EPOCH_JD = 2435553.5;
export const LAHIRI_AT_EPOCH_DEG = 23.245524743;

/** General precession in longitude p_A (IAU 2006, arcseconds), T in Julian centuries TT. */
export function precessionInLongitudeArcsec(t: number): number {
  return (
    (5028.796195 + (1.1054348 + (0.00007964 + (-0.000023857 + -0.0000000383 * t) * t) * t) * t) * t
  );
}

/** Lahiri's (mean) ayanamsa, radians, at T Julian centuries TT from J2000. */
export function lahiriAyanamsa(t: number): number {
  const t0 = (LAHIRI_EPOCH_JD - 2451545.0) / 36525;
  return (
    LAHIRI_AT_EPOCH_DEG * DEG +
    (precessionInLongitudeArcsec(t) - precessionInLongitudeArcsec(t0)) * ARCSEC
  );
}

/**
 * Longitude in the chosen zodiac from an apparent longitude on the true ecliptic and
 * equinox of date (radians). Sidereal: from the mean equinox, less the ayanamsa.
 */
export function zodiacLongitude(trueLon: number, zodiac: Zodiac, eo: EarthOrientation): number {
  if (zodiac === 'tropical') return wrapTwoPi(trueLon);
  return wrapTwoPi(trueLon - eo.nutation.dpsi - lahiriAyanamsa(eo.t));
}

/** True obliquity of the ecliptic of date (radians). */
export function trueObliquity(eo: EarthOrientation): number {
  return eo.epsA + eo.nutation.deps;
}

/** ICRF (GCRS) → true ecliptic and equinox of date (x the equinox, z the ecliptic's pole). */
export function eclipticOfDate(eo: EarthOrientation): Mat3 {
  return chain(rotX(trueObliquity(eo)), eo.npb);
}

/**
 * The Moon's mean ascending node (radians), on the ecliptic of date, from the true
 * equinox (the mean value plus the nutation in longitude). Meeus (1998), eq. 47.7, from
 * the ELP-2000/82 theory (Chapront-Touzé & Chapront 1988).
 */
export function meanLunarNode(eo: EarthOrientation): number {
  const t = eo.t;
  const deg =
    125.0445479 -
    1934.1362891 * t +
    0.0020754 * t * t +
    (t * t * t) / 467441 -
    (t * t * t * t) / 60616000;
  return wrapTwoPi(deg * DEG + eo.nutation.dpsi);
}
