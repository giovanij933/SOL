/**
 * An astrological chart for a moment and a place: where the Sun, the Moon and the planets
 * stand on the ecliptic as seen from Earth's centre, the chart's angles and houses, and the
 * aspects between them (core/astrology). A presentation of positions in astrology's
 * coordinates; the app makes no claim about their meaning.
 *
 * Positions come from the app's own ephemeris (DE440 where its chunk is held), reduced as
 * almanacs and astrological software do: light time (iterated), annual aberration (SOFA
 * iauAb, Earth's barycentric velocity), then the true ecliptic and equinox of date
 * (IAU 2006/2000B). Light deflection is left out (under 0.01″ 45° from the Sun, 1.75″ at
 * its limb). The longitude speed, for the retrograde mark, is the geometric one.
 *
 * Pure apart from the ephemeris it reads.
 */

import {
  ascendant,
  eclipticOfDate,
  findAspects,
  houseCusps,
  houseOf,
  meanLunarNode,
  midheaven,
  trueObliquity,
  zodiacLongitude,
  type Aspect,
  type HouseSystem,
  type Zodiac,
} from '@/core/astrology';
import { aberration } from '@/core/frames/apparent';
import { earthOrientation, gast } from '@/core/frames/precessionNutation';
import { DEG, wrapTwoPi } from '@/core/math/angles';
import { apply } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';
import { addSeconds, type Instant } from '@/core/time';
import { AU_KM, C_KM_S } from '@/core/units/constants';
import type { CompositeEphemeris } from '@/ephemeris/composite';
import { newState, type BodyId } from '@/ephemeris/types';

/** The chart's bodies, in the order charts list them. */
export const CHART_BODIES: readonly { id: BodyId; name: string; glyph: string }[] = [
  { id: 'sun', name: 'Sun', glyph: '☉' },
  { id: 'moon', name: 'Moon', glyph: '☽' },
  { id: 'mercury', name: 'Mercury', glyph: '☿' },
  { id: 'venus', name: 'Venus', glyph: '♀' },
  { id: 'mars', name: 'Mars', glyph: '♂' },
  { id: 'jupiter', name: 'Jupiter', glyph: '♃' },
  { id: 'saturn', name: 'Saturn', glyph: '♄' },
  { id: 'uranus', name: 'Uranus', glyph: '♅' },
  { id: 'neptune', name: 'Neptune', glyph: '♆' },
  { id: 'pluto', name: 'Pluto', glyph: '♇' },
];

export interface ChartPoint {
  readonly id: string;
  readonly name: string;
  readonly glyph: string;
  /** Longitude in the chart's zodiac, radians. */
  readonly lon: number;
  /** Ecliptic latitude, radians (0 for the node and the angles). */
  readonly lat: number;
  /** Moving backwards along the zodiac (seen from Earth). */
  readonly retrograde: boolean;
  /** House (1–12), when the chart has houses. */
  readonly house: number | null;
}

export interface ChartOptions {
  readonly zodiac: Zodiac;
  readonly houses: HouseSystem;
}

export interface Chart {
  readonly zodiac: Zodiac;
  readonly houseSystem: HouseSystem;
  /** Bodies, then the Moon's mean node; those the ephemeris cannot give are left out. */
  readonly points: readonly ChartPoint[];
  readonly ascendant: number;
  readonly midheaven: number;
  /** Twelve cusps in the chart's zodiac, or null where the system is undefined (Placidus near the poles). */
  readonly cusps: readonly number[] | null;
  /** Aspects between the points (indices into `points`). */
  readonly aspects: readonly Aspect[];
}

/** Apparent geocentric place of a body on the true ecliptic of date: [lon, lat, lonRate rad/day]. */
export function apparentEcliptic(
  eph: CompositeEphemeris,
  id: BodyId,
  instant: Instant,
  toEcliptic: ReturnType<typeof eclipticOfDate>,
): [number, number, number] {
  const tdb = instant.tdb;
  const earth = eph.baryState('earth', tdb);
  const e: Vec3 = [earth[0]!, earth[1]!, earth[2]!];
  const ve: Vec3 = [earth[3]!, earth[4]!, earth[5]!];
  const s = newState();
  let tau = 0;
  let rel: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    eph.baryState(id, addSeconds(tdb, -tau), s);
    rel = [s[0]! - e[0], s[1]! - e[1], s[2]! - e[2]];
    tau = Math.hypot(...rel) / C_KM_S;
  }
  const dist = Math.hypot(...rel);
  const u: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist];
  const sun = eph.baryState('sun', tdb);
  const sunDistAu = Math.hypot(e[0] - sun[0]!, e[1] - sun[1]!, e[2] - sun[2]!) / AU_KM;
  const p = apply(toEcliptic, aberration(u, ve, sunDistAu));
  const lon = wrapTwoPi(Math.atan2(p[1], p[0]));
  const lat = Math.asin(Math.max(-1, Math.min(1, p[2])));
  // Geometric rate of longitude, from the relative velocity (rad/day).
  const r = apply(toEcliptic, rel);
  const v = apply(toEcliptic, [s[3]! - ve[0], s[4]! - ve[1], s[5]! - ve[2]]);
  const rate = ((r[0] * v[1] - r[1] * v[0]) / (r[0] * r[0] + r[1] * r[1])) * 86400;
  return [lon, lat, rate];
}

/** The chart for `instant` at a place (geodetic latitude and east longitude, degrees). */
export function computeChart(
  eph: CompositeEphemeris,
  instant: Instant,
  latDeg: number,
  lonDeg: number,
  opts: ChartOptions,
): Chart {
  const eo = earthOrientation(instant.tt);
  const toEcliptic = eclipticOfDate(eo);
  const eps = trueObliquity(eo);
  const ramc = wrapTwoPi(gast(instant.ut1, instant.tt, eo) + lonDeg * DEG);
  const lat = latDeg * DEG;
  const z = (lon: number) => zodiacLongitude(lon, opts.zodiac, eo);
  const asc = ascendant(ramc, eps, lat);
  const mc = midheaven(ramc, eps);
  const rawCusps = houseCusps(opts.houses, ramc, eps, lat);
  // Whole-sign houses start at the ascendant's sign in the chart's own zodiac.
  const cusps =
    opts.houses === 'whole-sign'
      ? Array.from({ length: 12 }, (_, i) =>
          wrapTwoPi(Math.floor(z(asc) / (Math.PI / 6)) * (Math.PI / 6) + (i * Math.PI) / 6),
        )
      : (rawCusps?.map(z) ?? null);
  const houseFor = (lon: number): number | null => (cusps ? houseOf(lon, cusps) : null);
  const points: ChartPoint[] = [];
  for (const b of CHART_BODIES) {
    if (!eph.available(b.id, instant.tdb) || !eph.available('earth', instant.tdb)) continue;
    const [lon, latB, rate] = apparentEcliptic(eph, b.id, instant, toEcliptic);
    const zl = z(lon);
    points.push({ ...b, lon: zl, lat: latB, retrograde: rate < 0, house: houseFor(zl) });
  }
  const node = z(meanLunarNode(eo));
  points.push({
    id: 'node',
    name: 'North Node',
    glyph: '☊',
    lon: node,
    lat: 0,
    retrograde: true,
    house: houseFor(node),
  });
  return {
    zodiac: opts.zodiac,
    houseSystem: opts.houses,
    points,
    ascendant: z(asc),
    midheaven: z(mc),
    cusps,
    aspects: findAspects(points.map((p) => p.lon)),
  };
}
