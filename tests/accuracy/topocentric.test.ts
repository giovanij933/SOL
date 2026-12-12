/**
 * Apparent places from a place on Earth against JPL Horizons' observer tables
 * (tests/fixtures/horizons/topocentric.json): the sky view's pipeline (core/frames/
 * apparent.ts: light time, aberration, refraction) on the app's ephemeris, at the sites and
 * instants of the tables, compared by the angle between our azimuth and altitude and
 * Horizons', refracted and airless.
 *
 * Errors are printed with ACCURACY_REPORT=1; tolerances and their justifications live in
 * tolerances.ts.
 */
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { apparentPlace, observerState, toHorizontal, type GeodeticLocation } from '@/core/frames';
import { DEG } from '@/core/math/angles';
import { AU_KM } from '@/core/units/constants';
import { Instant } from '@/core/time';
import { parseIsoUtc } from '@/core/time/calendar';
import { DELTA_T_TABLE } from '@/core/time/generated/deltaT';
import { toMjd, type JulianDate } from '@/core/time/julian';
import { ut1ToTt } from '@/core/time/scales';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { ErrorStats, loadFixture, type FixtureMeta } from '../helpers/fixtures';
import { TOL } from './tolerances';

const eph = createEphemeris(getCatalog());
const ARCSEC = DEG / 3600;

type Row = [string, number, number, number, number, number, number];
interface TopoSet {
  file: string;
  target: string;
  site: GeodeticLocation;
  refraction: boolean;
  columns: string[];
  rows: Row[];
}
const fx = loadFixture<{ meta: FixtureMeta; sets: TopoSet[] }>('horizons/topocentric.json');

/**
 * The instant of a Horizons row and the UT1 to turn the Earth by. Horizons' "UT" is UT1
 * before 1962 and UTC after (the fixture's note). Past the Earth rotation it knew, Horizons
 * takes UT1 = UTC, where we predict ΔT's growth (deltaT.ts): at one clock time the two then
 * differ by ΔT − 69.184 s of the Earth's turning, 36″ by 2037 and 420″ by 2095 (measured).
 * That is a convention about an unknown future, not an error, so rows past our measured ΔT
 * are compared at Horizons' UT1.
 */
function timesOf(ut: string): { t: Instant; ut1: JulianDate } {
  if (ut < '1962') {
    const t = Instant.fromTT(ut1ToTt(parseIsoUtc(ut)));
    return { t, ut1: t.ut1 };
  }
  const t = Instant.fromIso(ut);
  return { t, ut1: toMjd(t.tt) >= DELTA_T_TABLE.predictedFromMjd ? t.utc : t.ut1 };
}

/** Unit vector of an azimuth and altitude (degrees) in east–north–up axes. */
function enu(azDeg: number, altDeg: number): [number, number, number] {
  const a = azDeg * DEG;
  const h = altDeg * DEG;
  return [Math.cos(h) * Math.sin(a), Math.cos(h) * Math.cos(a), Math.sin(h)];
}

function separation(a: [number, number, number], b: [number, number, number]): number {
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.atan2(Math.hypot(c[0]!, c[1]!, c[2]!), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

/** Our azimuth and altitude (degrees) of `id` from `site` at Horizons' instant `ut`. */
function ours(id: string, site: GeodeticLocation, ut: string, refraction: boolean) {
  const { t, ut1 } = timesOf(ut);
  const obs = observerState(site, ut1, t.tt);
  const e = eph.baryState('earth', t.tdb);
  const b = eph.baryState(id, t.tdb);
  const s = eph.baryState('sun', t.tdb);
  const o = [e[0]! + obs.position[0], e[1]! + obs.position[1], e[2]! + obs.position[2]];
  const p = apparentPlace(
    [b[0]! - o[0]!, b[1]! - o[1]!, b[2]! - o[2]!],
    [b[3]!, b[4]!, b[5]!],
    [e[3]! + obs.velocity[0], e[4]! + obs.velocity[1], e[5]! + obs.velocity[2]],
    obs.up,
    refraction ? 1 : 0,
    Math.hypot(s[0]! - o[0]!, s[1]! - o[1]!, s[2]! - o[2]!) / AU_KM,
  );
  return toHorizontal(p.apparent, obs);
}

const idOf = (target: string) => target.split(' ')[0]!.toLowerCase();

describe('apparent places from the ground vs JPL Horizons', () => {
  it.each(fx.sets.map((s) => [s.file, s] as const))('%s', (_file, set) => {
    const id = idOf(set.target);
    // Tables spanning days test the pipeline; those spanning centuries, the ephemeris.
    const days = (Date.parse(set.rows.at(-1)![0]) - Date.parse(set.rows[0]![0])) / 86_400_000;
    const tol =
      days < 10
        ? TOL.topocentric.denseArcsec
        : TOL.topocentric.arcsec[id as keyof typeof TOL.topocentric.arcsec];
    expect(tol, `a tolerance for ${id}`).toBeDefined();
    const err = new ErrorStats();
    for (const [ut, , , , , azDeg, elDeg] of set.rows) {
      // Below −1° Horizons' refraction is held at its −1° value, as ours is; the bodies
      // are under the ground there, so only rows above the horizon's dip count.
      if (elDeg < -1) continue;
      const h = ours(id, set.site, ut, set.refraction);
      err.add(separation(enu(h.azDeg, h.altDeg), enu(azDeg, elDeg)) / ARCSEC, ut);
    }
    expect(err.n).toBeGreaterThan(20);
    expect(err.report(`topocentric ${set.file}`).max, err.toString()).toBeLessThan(tol);
  });

  it('refraction lifts the low Sun as Horizons does (equinox at 0°, 0°)', () => {
    // The two tables differ by refraction alone; so do ours. Their difference near the
    // horizon tests refraction apart from the ephemeris.
    const air = fx.sets.find((s) => s.file === 'Sun_equinox.txt')!;
    const vac = fx.sets.find((s) => s.file === 'airless_Sun_equinox.txt')!;
    const err = new ErrorStats();
    let lowest = 90;
    for (let i = 0; i < air.rows.length; i++) {
      const [ut, , , , , , el] = air.rows[i]!;
      const elVac = vac.rows[i]![6];
      if (vac.rows[i]![0] !== ut || elVac < -1 || elVac > 10) continue;
      lowest = Math.min(lowest, elVac);
      const a = ours('sun', air.site, ut, true).altDeg - ours('sun', air.site, ut, false).altDeg;
      err.add((a - (el - elVac)) * 3600, ut);
    }
    expect(lowest).toBeLessThan(0);
    expect(err.n).toBeGreaterThan(5);
    // Horizons rounds altitudes to 0.0001° (0.36″); the difference of two, to 0.72″.
    expect(err.report('refraction lift vs Horizons').max, err.toString()).toBeLessThan(
      TOL.topocentric.liftArcsec,
    );
  });
});
