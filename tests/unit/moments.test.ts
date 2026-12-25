/**
 * Curated moments (src/catalog/data/moments.json): every claim a moment makes is checked
 * here, against the source it names or against the app's own ephemeris and events engine
 * (themselves checked against JPL, USNO and NASA in tests/accuracy). A moment's place is
 * named as the city list names the nearest city, so a label cannot drift from its point.
 */

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { ICRF_TO_ECLIPTIC } from '@/core/frames/ecliptic';
import { geodeticToItrs, observerState, toHorizontal } from '@/core/frames/topocentric';
import { CityIndex, type CitiesDocument } from '@/core/place';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import {
  createJplSmallBodyProvider,
  parseSmallBodyChunk,
} from '@/ephemeris/providers/jplSmallBodies';
import { nextLocalSolarEclipse } from '@/events/eclipses';
import { closestApproaches, separationDeg } from '@/events/planets';
import { horizontal } from '@/events/sky';
import { FULL_ACCURACY_RANGE } from '@/sim/clock';
import { ShadowPlan } from '@/sim/shadows';
import { MOMENTS, momentView, type Moment } from '@/sim/moments';
import { decodeView, type ViewState } from '@/sim/viewState';
import { World } from '@/sim/world';
import { loadFixture } from '../helpers/fixtures';

const AU = 149_597_870.7;
const catalog = getCatalog();
const world = new World(catalog, createEphemeris(catalog));
let cities: CityIndex;

beforeAll(() => {
  const doc = JSON.parse(
    readFileSync(new URL('../../public/data/cities.json', import.meta.url), 'utf8'),
  ) as CitiesDocument;
  cities = new CityIndex(doc);
});

function moment(id: string): { m: Moment; v: ViewState; t: Instant } {
  const m = MOMENTS.find((x) => x.id === id);
  if (!m) throw new Error(`no moment ${id}`);
  const v = momentView(m);
  return { m, v, t: v.instant! };
}

/** Geometric topocentric altitude and azimuth of a catalogue body (degrees). */
function seen(id: string, v: ViewState, t: Instant) {
  const p = v.place!;
  world.update(t);
  const obs = observerState(
    { latDeg: p.latDeg, lonDeg: p.lonDeg, heightM: p.heightM },
    t.ut1,
    t.tt,
  );
  const e = world.positionOf('earth');
  const b = world.positionOf(id);
  return toHorizontal(
    [b[0] - e[0] - obs.position[0], b[1] - e[1] - obs.position[1], b[2] - e[2] - obs.position[2]],
    obs,
  );
}

/** Smallest difference between two azimuths (degrees). */
const azGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('every curated moment', () => {
  it.each(MOMENTS.map((m) => [m.id, m] as const))('%s opens cleanly', (_id, m) => {
    const { state, problems } = decodeView(new URLSearchParams(m.view));
    expect(problems).toEqual([]);
    expect(state.instant, 'a moment has a time').toBeDefined();
    expect(state.instant!.secondsSince(FULL_ACCURACY_RANGE.min)).toBeGreaterThan(0);
    expect(state.instant!.secondsSince(FULL_ACCURACY_RANGE.max)).toBeLessThan(0);
    expect(state.focus && catalog.has(state.focus)).toBe(true);
    expect(catalog.sources[m.source], `source ${m.source}`).toBeDefined();
    expect(MOMENTS.filter((x) => x.id === m.id)).toHaveLength(1);
    // The sky view needs a place, and a moment names its place.
    if (state.mode === 'sky') expect(state.place && m.place).toBeTruthy();
    // A moment resting on provisional elements says so, and only then.
    const body = catalog.get(state.focus!);
    const provisional =
      body.ephemeris.kind === 'kepler' && body.ephemeris.elements?.provisional === true;
    expect(m.provisional ?? false).toBe(provisional);
  });

  it.each(MOMENTS.filter((m) => m.place).map((m) => [m.id, m] as const))(
    '%s names its place as the city list does',
    (_id, m) => {
      const p = momentView(m).place!;
      const near = cities.nearest(p.latDeg, p.lonDeg);
      expect(near.distKm).toBeLessThan(10);
      expect(m.place!.name).toBe(near.city.name);
      expect(m.place!.detail).toBe(
        [near.city.region, cities.countryName(near.city.country)].filter(Boolean).join(', '),
      );
      expect(p.timeZone).toBe(near.city.timeZone);
    },
  );
});

describe('the 2024 total eclipse', () => {
  interface LocalRow {
    latDeg: number;
    lonDeg: number;
    kind: string;
    totalBegin: [string, number] | null;
    peak: [string, number];
    totalEnd: [string, number] | null;
  }
  const rows = loadFixture<{ rows: LocalRow[] }>('eclipses/localSolar.json').rows;

  it('is total at the place at the moment, for 3 min 45 s (EclipseWise)', () => {
    const { v, t } = moment('eclipse-2024');
    const row = rows.find(
      (r) =>
        Math.abs(r.latDeg - v.place!.latDeg) < 1e-4 && Math.abs(r.lonDeg - v.place!.lonDeg) < 1e-4,
    )!;
    expect(row.kind).toBe('T');
    const begin = Instant.fromIso(row.totalBegin![0]);
    const end = Instant.fromIso(row.totalEnd![0]);
    expect(t.secondsSince(begin)).toBeGreaterThan(0);
    expect(t.secondsSince(end)).toBeLessThan(0);
    expect(end.secondsSince(begin)).toBeCloseTo(3 * 60 + 45, 3);
    // "50° up": EclipseWise's altitude at the peak.
    expect(Math.round(row.peak[1])).toBe(50);
  });

  it('the events engine agrees, and the view looks down on the shadow there', () => {
    const { v, t } = moment('eclipse-2024');
    const e = nextLocalSolarEclipse(v.place!, t.plusDays(-1));
    expect(e.kind).toBe('total');
    expect(t.secondsSince(e.centralBegin!.time)).toBeGreaterThan(0);
    expect(t.secondsSince(e.centralEnd!.time)).toBeLessThan(0);
    // In lock mode the camera's azimuth and elevation are Earth-fixed: a longitude and a
    // (geocentric) latitude.
    expect(v.focus).toBe('earth');
    expect(v.mode).toBe('lock');
    const r = geodeticToItrs(v.place!);
    const lon = Math.atan2(r[1], r[0]);
    const lat = Math.atan2(r[2], Math.hypot(r[0], r[1]));
    const az = (v.view!.azDeg * Math.PI) / 180;
    const el = (v.view!.elDeg * Math.PI) / 180;
    const cos = Math.sin(lat) * Math.sin(el) + Math.cos(lat) * Math.cos(el) * Math.cos(lon - az);
    expect((Math.acos(cos) * 180) / Math.PI).toBeLessThan(15);
  });

  it('the shadow crossed from Mexico to Canada', () => {
    const { t } = moment('eclipse-2024');
    const mazatlan = { latDeg: 23.2494, lonDeg: -106.4111, heightM: 0 };
    const niagaraFallsOntario = { latDeg: 43.0896, lonDeg: -79.0849, heightM: 0 };
    for (const place of [mazatlan, niagaraFallsOntario]) {
      expect(nextLocalSolarEclipse(place, t.plusDays(-1)).kind).toBe('total');
    }
  });
});

describe('the 2025 total lunar eclipse', () => {
  interface LunarRow {
    ut: string;
    type: string;
    umbralMag: number;
    totalSemiDurationMin: number | null;
  }
  const rows = loadFixture<{ rows: LunarRow[] }>('eclipses/lunar.json').rows;

  it('is total, the whole Moon in the umbra for 82 minutes, at greatest eclipse (NASA)', () => {
    const { t } = moment('copper-moon-2025');
    const row = rows.find((r) => Math.abs(Instant.fromIso(r.ut).secondsSince(t)) <= 60)!;
    expect(row.type).toBe('T');
    expect(row.umbralMag).toBeGreaterThan(1);
    expect(2 * row.totalSemiDurationMin!).toBe(82);
  });

  it('lights the Moon only through Earth’s air, some 10⁴ times dimmer, copper; the view faces it', () => {
    const { v, t } = moment('copper-moon-2025');
    world.update(t);
    const plan = new ShadowPlan(world);
    plan.update();
    const moon = world.get('moon');
    expect(plan.centreLight[moon.index]).toBe(0);
    const y = plan.centreRefractedLuminance(moon.index);
    expect(y).toBeGreaterThan(0.5e-4);
    expect(y).toBeLessThan(2e-4);
    const c = plan.centreRefracted(moon.index);
    expect(c[0]! / c[1]!).toBeGreaterThan(4);
    expect(c[2]! / c[1]!).toBeLessThan(0.1);
    // In lock mode the camera's azimuth and elevation are the Moon's own longitude and
    // latitude: it looks down on the sunward (Earth-facing) side, within a degree of the
    // point under the Sun.
    expect(v.focus).toBe('moon');
    expect(v.mode).toBe('lock');
    const m = world.positionOf('moon');
    const s = world.positionOf('sun');
    const R = moon.icrfToBody!;
    const toSun: [number, number, number] = [s[0] - m[0], s[1] - m[1], s[2] - m[2]];
    const b = [0, 1, 2].map(
      (i) => R[3 * i]! * toSun[0] + R[3 * i + 1]! * toSun[1] + R[3 * i + 2]! * toSun[2],
    );
    const DEG = Math.PI / 180;
    const az = v.view!.azDeg * DEG;
    const el = v.view!.elDeg * DEG;
    const look = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const cos = (look[0]! * b[0]! + look[1]! * b[1]! + look[2]! * b[2]!) / Math.hypot(...b);
    expect(Math.acos(Math.min(cos, 1)) / DEG).toBeLessThan(1);
  });
});

describe('Hale–Bopp, 1997', () => {
  it('is at perihelion, 0.91 AU from the Sun', () => {
    const { t } = moment('hale-bopp-1997');
    const el = catalog.elementsOf('hale-bopp');
    expect(Math.abs(t.tdb.jd1 + t.tdb.jd2 - el.tpJdTdb)).toBeLessThan(1);
    world.update(t);
    const r = world.distanceKm('hale-bopp', 'sun') / AU;
    expect(Math.abs(r - el.qAu)).toBeLessThan(5e-4);
    expect(r.toFixed(2)).toBe('0.91');
  });

  it('stands 24° up in the north-west after dusk, where the view looks', () => {
    const { v, t } = moment('hale-bopp-1997');
    const c = seen('hale-bopp', v, t);
    expect(Math.round(c.altDeg)).toBe(24);
    expect(azGap(c.azDeg, 315)).toBeLessThan(22.5);
    expect(horizontal('sun', v.place!, t).altDeg).toBeLessThan(-12);
    expect(azGap(v.look!.azDeg, c.azDeg)).toBeLessThan(1);
    expect(Math.abs(v.look!.altDeg - c.altDeg)).toBeLessThan(1);
  });
});

describe('3I/ATLAS passes Mars, 2025', () => {
  // As the app shows it: JPL Horizons' integration (the decade's small-body chunk, kept at
  // install), not the two-body orbit from elements osculating 14 months later, past Jupiter.
  const sb = createJplSmallBodyProvider();
  const chunk = readFileSync(new URL('../../public/data/smallbodies/sb-17.bin', import.meta.url));
  sb.add(
    parseSmallBodyChunk(chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength)),
  );
  const precise = new World(catalog, createEphemeris(catalog, { precision: [sb] }));

  it('passes 29 million km from Mars at the moment', () => {
    const { t } = moment('3i-atlas-mars-2025');
    expect(precise.ephemeris.sourceOf('3i-atlas', t.tdb).provider).toBe('jpl-small-bodies');
    let best = { km: Infinity, h: 0 };
    for (let h = -5 * 24; h <= 5 * 24; h++) {
      precise.update(t.plusSeconds(h * 3600));
      const km = precise.distanceKm('3i-atlas', 'mars');
      if (km < best.km) best = { km, h };
    }
    expect(Math.abs(best.h)).toBeLessThanOrEqual(1);
    expect(Math.round(best.km / 1e6)).toBe(29);
  });

  it('crosses the inner Solar System on a hyperbolic path', () => {
    const { t } = moment('3i-atlas-mars-2025');
    const el = catalog.elementsOf('3i-atlas');
    expect(el.e).toBeGreaterThan(1);
    // Its perihelion lies inside Mars's orbit.
    world.update(t);
    expect(el.qAu).toBeLessThan(world.distanceKm('mars', 'sun') / AU);
  });

  it('the view has Mars in the frame', () => {
    const { v, t } = moment('3i-atlas-mars-2025');
    world.update(t);
    const c = world.positionOf('3i-atlas');
    const m = world.positionOf('mars');
    const { azDeg, elDeg, altitudeKm } = v.view!;
    const az = (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    // Camera offset in the ecliptic frame (orbit mode), back to ICRF: v = Fᵀ u.
    const u = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const F = ICRF_TO_ECLIPTIC;
    const off = [0, 1, 2].map(
      (i) => (F[i]! * u[0]! + F[3 + i]! * u[1]! + F[6 + i]! * u[2]!) * altitudeKm,
    );
    const cam = [c[0] + off[0]!, c[1] + off[1]!, c[2] + off[2]!];
    const toC = [c[0] - cam[0]!, c[1] - cam[1]!, c[2] - cam[2]!];
    const toM = [m[0] - cam[0]!, m[1] - cam[1]!, m[2] - cam[2]!];
    const cos =
      (toC[0]! * toM[0]! + toC[1]! * toM[1]! + toC[2]! * toM[2]!) /
      (Math.hypot(...toC) * Math.hypot(...toM));
    const offCentreDeg = (Math.acos(cos) * 180) / Math.PI;
    // Inside the 50° vertical field, clear of its edge, and apart from the comet.
    expect(offCentreDeg).toBeLessThan(20);
    expect(offCentreDeg).toBeGreaterThan(0.5);
  });
});

describe('the great conjunction of 2020', () => {
  const at = (iso: string) => Instant.fromIso(iso);

  it('Jupiter and Saturn came 6′ apart on 21 December 2020', () => {
    const [c] = closestApproaches(
      'jupiter',
      'saturn',
      at('2020-12-01T00:00:00Z'),
      at('2021-01-10T00:00:00Z'),
      1,
      1,
    );
    expect(c!.time.toIsoUtc().slice(0, 10)).toBe('2020-12-21');
    expect(Math.round(c!.separationDeg * 60)).toBe(6);
  });

  it('their closest since 1623', () => {
    const [now] = closestApproaches(
      'jupiter',
      'saturn',
      at('2020-12-01T00:00:00Z'),
      at('2021-01-10T00:00:00Z'),
      1,
      1,
    );
    const before = closestApproaches(
      'jupiter',
      'saturn',
      at('1623-01-01T00:00:00Z'),
      at('2020-12-01T00:00:00Z'),
      1.5,
      4,
    );
    const in1623 = before.filter((c) => c.time.toIsoUtc().startsWith('1623'));
    const since = before.filter((c) => !c.time.toIsoUtc().startsWith('1623'));
    expect(in1623.length).toBe(1);
    expect(in1623[0]!.separationDeg).toBeLessThan(now!.separationDeg);
    expect(since.length).toBeGreaterThan(10);
    for (const c of since) expect(c.separationDeg).toBeGreaterThan(now!.separationDeg);
  });

  it('low in the south-west at dusk from Rome, where the view looks', () => {
    const { v, t } = moment('great-conjunction-2020');
    const sun = horizontal('sun', v.place!, t);
    expect(sun.altDeg).toBeLessThan(-4);
    expect(sun.altDeg).toBeGreaterThan(-12);
    const j = horizontal('jupiter', v.place!, t);
    expect(j.altDeg).toBeGreaterThan(10);
    expect(j.altDeg).toBeLessThan(20);
    expect(azGap(j.azDeg, 225)).toBeLessThan(22.5);
    expect(azGap(v.look!.azDeg, j.azDeg)).toBeLessThan(0.2);
    expect(Math.abs(v.look!.altDeg - j.altDeg)).toBeLessThan(0.2);
    // Both in the field of view.
    expect(separationDeg('jupiter', 'saturn', t)).toBeLessThan(v.look!.fovDeg / 4);
  });
});
