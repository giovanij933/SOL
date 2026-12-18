/**
 * A chart's angles and houses (pure).
 *
 * Inputs: the right ascension of the midheaven (RAMC: the local apparent sidereal time),
 * the true obliquity ε and the place's geodetic latitude φ. Outputs are ecliptic
 * longitudes of date (radians, from the true equinox).
 *
 * - **Midheaven (MC)**: where the ecliptic crosses the upper meridian:
 *   tan λ = tan RAMC / cos ε, in RAMC's quadrant.
 * - **Ascendant (ASC)**: where the ecliptic crosses the eastern horizon:
 *   λ = atan2(cos RAMC, −(sin RAMC cos ε + tan φ sin ε)).
 * - **Houses**, twelve cusps from the ascendant (cusp 1) counter-clockwise in longitude:
 *   - whole sign: each house is a whole sign, the first the ascendant's;
 *   - equal: 30° steps from the ascendant;
 *   - Placidus: cusps 11 and 12 are the points of the ecliptic that have covered a third
 *     and two thirds of their own diurnal semi-arc since culminating; 2 and 3 likewise
 *     along their nocturnal semi-arc below the horizon; the others are opposite. Solved by
 *     iteration from the cusp's right ascension. Where the ecliptic has points that never
 *     rise or set (|φ| above about 66.6°, near the polar circles) the semi-arcs, and with
 *     them Placidus's cusps, can be undefined: the system then gives none (`null`).
 *
 * Formulas: Meeus (1998) ch. 13 for the transformation; the Placidus method as Swiss
 * Ephemeris's documentation (§6.3) describes it.
 */

import { TAU, wrapTwoPi } from '../math/angles';

export type HouseSystem = 'placidus' | 'whole-sign' | 'equal';

export const HOUSE_SYSTEMS: readonly { id: HouseSystem; name: string }[] = [
  { id: 'placidus', name: 'Placidus' },
  { id: 'whole-sign', name: 'Whole sign' },
  { id: 'equal', name: 'Equal' },
];

/** The midheaven's ecliptic longitude. */
export function midheaven(ramc: number, eps: number): number {
  return wrapTwoPi(Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(eps)));
}

/** The ascendant's ecliptic longitude. */
export function ascendant(ramc: number, eps: number, lat: number): number {
  return wrapTwoPi(
    Math.atan2(Math.cos(ramc), -(Math.sin(ramc) * Math.cos(eps) + Math.tan(lat) * Math.sin(eps))),
  );
}

/** The ecliptic point with right ascension `ra` (radians). */
function eclipticAtRa(ra: number, eps: number): number {
  return wrapTwoPi(Math.atan2(Math.sin(ra), Math.cos(ra) * Math.cos(eps)));
}

/**
 * One Placidus cusp. Above the horizon (`below` false) the cusp's right ascension is
 * RAMC + f·DSA (cusp 11: f = ⅓, cusp 12: ⅔); below it, RAMC + 180° − f·NSA (cusp 2:
 * f = ⅔, cusp 3: ⅓), DSA and NSA = 180° − DSA being the cusp's own diurnal and nocturnal
 * semi-arcs. Null where the semi-arc is undefined (the point never rises or never sets).
 */
function placidusCusp(
  ramc: number,
  eps: number,
  lat: number,
  f: number,
  below: boolean,
): number | null {
  const tanLat = Math.tan(lat);
  const raOf = (ad: number) =>
    below ? ramc + Math.PI - f * (Math.PI / 2 - ad) : ramc + f * (Math.PI / 2 + ad);
  // Start as if every semi-arc were 90°.
  let lon = eclipticAtRa(raOf(0), eps);
  for (let i = 0; i < 200; i++) {
    const dec = Math.asin(Math.sin(eps) * Math.sin(lon));
    const x = tanLat * Math.tan(dec);
    if (Math.abs(x) >= 1) return null;
    // Ascensional difference: the diurnal semi-arc is 90° + AD, the nocturnal 90° − AD.
    const next = eclipticAtRa(raOf(Math.asin(x)), eps);
    const step = Math.abs(((next - lon + 3 * Math.PI) % TAU) - Math.PI);
    lon = next;
    if (step < 1e-13) return lon;
  }
  return null;
}

/**
 * The twelve cusps (index 0 = house 1), or null where the system is undefined here.
 */
export function houseCusps(
  system: HouseSystem,
  ramc: number,
  eps: number,
  lat: number,
): number[] | null {
  const asc = ascendant(ramc, eps, lat);
  if (system === 'equal')
    return Array.from({ length: 12 }, (_, i) => wrapTwoPi(asc + (i * TAU) / 12));
  if (system === 'whole-sign') {
    const start = Math.floor(asc / (TAU / 12)) * (TAU / 12);
    return Array.from({ length: 12 }, (_, i) => wrapTwoPi(start + (i * TAU) / 12));
  }
  const mc = midheaven(ramc, eps);
  const c11 = placidusCusp(ramc, eps, lat, 1 / 3, false);
  const c12 = placidusCusp(ramc, eps, lat, 2 / 3, false);
  const c2 = placidusCusp(ramc, eps, lat, 2 / 3, true);
  const c3 = placidusCusp(ramc, eps, lat, 1 / 3, true);
  if (c11 === null || c12 === null || c2 === null || c3 === null) return null;
  const first = [asc, c2, c3, wrapTwoPi(mc + Math.PI), 0, 0, 0, 0, 0, mc, c11, c12];
  for (let i = 4; i < 9; i++) first[i] = wrapTwoPi(first[(i + 6) % 12]! + Math.PI);
  return first;
}

/** The house (1–12) a longitude falls in, given the cusps. */
export function houseOf(lon: number, cusps: readonly number[]): number {
  const l = wrapTwoPi(lon);
  for (let i = 0; i < 12; i++) {
    const a = cusps[i]!;
    const span = wrapTwoPi(cusps[(i + 1) % 12]! - a);
    if (wrapTwoPi(l - a) < span) return i + 1;
  }
  return 12;
}
