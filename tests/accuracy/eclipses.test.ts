/**
 * Eclipse geometry vs NASA's catalogues (Espenak): the shadows the renderer draws come from
 * `ShadowPlan` (sim/shadows.ts), so its light-time corrected positions are checked here
 * against every central solar eclipse and every total and penumbral lunar eclipse of
 * 1901–2100, and the light Earth's air bends onto the Moon in a sample of the totals.
 */

import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import type { Vec3 } from '@/core/math/vec3';
import { itrsToGeodetic } from '@/core/frames/topocentric';
import { Instant, parseIsoUtc } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { ShadowPlan } from '@/sim/shadows';
import { World } from '@/sim/world';
import { ErrorStats, loadFixture, type FixtureMeta } from '../helpers/fixtures';
import { TOL } from './tolerances';

interface SolarRow {
  td: string;
  deltaT: number;
  type: 'T' | 'A' | 'H' | 'P';
  gamma: number;
  magnitude: number;
  latDeg: number;
  lonDeg: number;
  sunAltDeg: number;
}

interface LunarRow {
  ut: string;
  type: 'N' | 'P' | 'T';
  penumbralMag: number;
  umbralMag: number;
}

const solar = loadFixture<{ meta: FixtureMeta; rows: SolarRow[] }>('eclipses/solar.json');
const lunar = loadFixture<{ meta: FixtureMeta; rows: LunarRow[] }>('eclipses/lunar.json');

const catalog = getCatalog();
const world = new World(catalog, createEphemeris(catalog));
const plan = new ShadowPlan(world);
const earth = world.get('earth');
const moon = world.get('moon');
const DEG = Math.PI / 180;
/** Earth's rotation, degrees per second of UT1. */
const EARTH_DEG_PER_S = 360.98564736629 / 86400;

const mul = (m: readonly number[], v: Vec3): Vec3 => [
  m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
  m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2],
  m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2],
];
const mulT = (m: readonly number[], v: Vec3): Vec3 => [
  m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
  m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
  m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2],
];

/** Great-circle distance (km, on a 6371 km sphere) between two places, degrees. */
function surfaceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const h =
    Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lon2 - lon1) * DEG) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(Math.sqrt(h), 1));
}

/**
 * The Moon's shadow at greatest eclipse: where its axis (Sun → Moon, light-time corrected)
 * meets Earth's ellipsoid, the light left there, and the Moon's apparent size against the
 * Sun's.
 */
function shadowAxis(td: string) {
  world.update(Instant.fromTT(parseIsoUtc(td)));
  plan.update();
  const rec = plan.receivers[earth.index]!;
  const m = rec.occulters.indexOf(moon.index);
  if (m < 0) return null;
  const o = rec.offsets[m]!;
  const s = rec.sun;
  const n = Math.hypot(o[0] - s[0], o[1] - s[1], o[2] - s[2]);
  const u: Vec3 = [(o[0] - s[0]) / n, (o[1] - s[1]) / n, (o[2] - s[2]) / n];
  // In Earth's frame, scaled to the unit sphere: the first crossing of the ellipsoid.
  const R = earth.icrfToBody!;
  const [ra, rb, rc] = earth.radiiKm!;
  const ob = mul(R, o);
  const ub = mul(R, u);
  const os: Vec3 = [ob[0] / ra, ob[1] / rb, ob[2] / rc];
  const us: Vec3 = [ub[0] / ra, ub[1] / rb, ub[2] / rc];
  const qa = us[0] ** 2 + us[1] ** 2 + us[2] ** 2;
  const qb = os[0] * us[0] + os[1] * us[1] + os[2] * us[2];
  const qc = os[0] ** 2 + os[1] ** 2 + os[2] ** 2 - 1;
  const disc = qb * qb - qa * qc;
  if (disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / qa;
  const pb: Vec3 = [ob[0] + t * ub[0], ob[1] + t * ub[1], ob[2] + t * ub[2]];
  const where = itrsToGeodetic(pb);
  const p = mulT(R, pb);
  const sunDist = Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2]);
  const moonDist = Math.hypot(o[0] - p[0], o[1] - p[1], o[2] - p[2]);
  const ratio = Math.asin(moon.meanRadiusKm / moonDist) / Math.asin(plan.sunRadiusKm / sunDist);
  return {
    latDeg: where.latDeg,
    lonDeg: where.lonDeg,
    light: plan.lightAt(earth.index, p),
    ratio,
    deltaT: world.instant.deltaT,
  };
}

describe('solar eclipses vs NASA’s catalogue', () => {
  // Central eclipses with the Sun at least 20° up at greatest eclipse: lower, the place
  // where the axis meets the ground moves by 1/sin(altitude) of any error in the axis.
  const central = solar.rows.filter((r) => r.type !== 'P' && r.sunAltDeg >= 20);

  it(`uses ${central.length} central eclipses from ${solar.meta.source}`, () => {
    expect(central.length).toBeGreaterThan(250);
  });

  it('puts the shadow’s axis where NASA puts greatest eclipse', () => {
    const place = new ErrorStats();
    for (const r of central) {
      const got = shadowAxis(r.td);
      expect(got, r.td).not.toBeNull();
      // Same instant (TD), but Earth's rotation follows UT1: correct for the difference in
      // ΔT (ours, from the Espenak–Meeus polynomials and IERS values, against the catalogue's).
      const lon = got!.lonDeg - (got!.deltaT - r.deltaT) * EARTH_DEG_PER_S;
      place.add(surfaceKm(got!.latDeg, lon, r.latDeg, r.lonDeg), r.td);
    }
    place.report(expect.getState().currentTestName ?? '');
    expect(place.max, place.toString()).toBeLessThan(TOL.eclipses.greatestEclipseKm);
  });

  it('is total, annular or hybrid where NASA says, with the Moon’s size against the Sun’s', () => {
    const ratio = new ErrorStats();
    for (const r of central) {
      const got = shadowAxis(r.td)!;
      ratio.add(got.ratio - r.magnitude, r.td);
      // Within 0.002 of equal sizes the type turns on the radii: NASA's central phases use a
      // lunar radius of 0.272281 Earth radii (1736.6 km), ours is the IAU mean (1737.4 km),
      // and its Sun is 0.04 % larger than the IAU nominal one.
      if (Math.abs(r.magnitude - 1) < 0.002) continue;
      if (r.type === 'T') expect(got.light, `${r.td} total`).toBe(0);
      if (r.type === 'A') expect(got.light, `${r.td} annular`).toBeGreaterThan(0);
      // A hybrid eclipse is total at greatest eclipse.
      if (r.type === 'H') expect(got.light, `${r.td} hybrid`).toBe(0);
    }
    ratio.report(expect.getState().currentTestName ?? '');
    expect(ratio.max, ratio.toString()).toBeLessThan(TOL.eclipses.magnitude);
  });
});

describe('lunar eclipses vs NASA’s catalogue', () => {
  const totals = lunar.rows.filter((r) => r.type === 'T');
  // Penumbral eclipses deep enough that the Moon's centre is in the penumbra (a penumbral
  // magnitude above ½ puts it there; 0.6 leaves room for the minute the times are rounded
  // to): in shallower ones only its limb is.
  const penumbral = lunar.rows.filter((r) => r.type === 'N' && r.penumbralMag >= 0.6);

  it(`uses ${totals.length} total and ${penumbral.length} penumbral eclipses from ${lunar.meta.source}`, () => {
    expect(totals.length).toBeGreaterThan(80);
    expect(penumbral.length).toBeGreaterThan(40);
  });

  it('darkens the Moon’s centre in every total eclipse, and never in a penumbral one', () => {
    for (const r of totals) {
      world.update(Instant.fromIso(r.ut));
      plan.update();
      expect(plan.receivers[moon.index]!.occulters, r.ut).toContain(earth.index);
      expect(plan.centreLight[moon.index], `${r.ut} total`).toBe(0);
    }
    for (const r of penumbral) {
      world.update(Instant.fromIso(r.ut));
      plan.update();
      expect(plan.receivers[moon.index]!.occulters, r.ut).toContain(earth.index);
      const f = plan.centreLight[moon.index]!;
      expect(f, `${r.ut} penumbral`).toBeGreaterThan(0);
      expect(f, `${r.ut} penumbral`).toBeLessThan(1);
    }
  });

  it('lights the Moon’s centre copper in total eclipses, darker and redder the deeper', () => {
    // Earth's air bends sunlight into its umbra (ADR-0020). A sample spread over the umbral
    // magnitude (each table of bent light takes a twentieth of a second). Without volcanic
    // aerosol in the model, real eclipses can be far darker (Danjon L = 0, as in 1982).
    const sample = [...totals]
      .sort((p, q) => p.umbralMag - q.umbralMag)
      .filter((_, k) => k % 6 === 0);
    const seen = sample.map((r) => {
      world.update(Instant.fromIso(r.ut));
      plan.update();
      const c = plan.centreRefracted(moon.index);
      const y = plan.centreRefractedLuminance(moon.index);
      // 9 to 11.5 magnitudes below the full Moon over all 166 (2.8·10⁻⁵ to 2.7·10⁻⁴ of
      // sunlight); red, with little blue.
      expect(y, r.ut).toBeGreaterThan(1.5e-5);
      expect(y, r.ut).toBeLessThan(1e-3);
      expect(c[0]! / c[1]!, r.ut).toBeGreaterThan(3);
      expect(c[2]! / c[1]!, r.ut).toBeLessThan(0.3);
      return { mag: r.umbralMag, y, red: c[0]! / c[1]! };
    });
    const mean = (rows: typeof seen, f: (s: (typeof seen)[number]) => number) =>
      rows.reduce((s, r) => s + f(r), 0) / rows.length;
    const shallow = seen.filter((s) => s.mag < 1.15);
    const deep = seen.filter((s) => s.mag > 1.5);
    expect(shallow.length).toBeGreaterThan(3);
    expect(deep.length).toBeGreaterThan(3);
    expect(mean(shallow, (s) => s.y)).toBeGreaterThan(2 * mean(deep, (s) => s.y));
    expect(mean(shallow, (s) => s.red)).toBeLessThan(mean(deep, (s) => s.red));
  });
});
