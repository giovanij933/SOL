/**
 * Positions of every body against JPL, per tier (ADR-0003):
 *
 *  - B tier (astronomy-engine) against JPL DE440 barycentres, 1900–2100.
 *  - The Moon against Horizons (DE441) geocentric vectors, 1970–2040.
 *  - Galilean moons (L1.2) against Horizons jup365.
 *  - Satellite theories through planetary reflex motion against Horizons centres.
 *  - K tier (two-body) against Horizons small-body integrations, by time from epoch.
 *
 * Errors are printed with ACCURACY_REPORT=1 (see CLAUDE.md); tolerances and their
 * justifications live in tolerances.ts.
 */
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { makeJD } from '@/core/time';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { angleArcsec, detrendSmooth, dist3, sub3 } from '../helpers/geometry';
import { TOL } from './tolerances';

const catalog = getCatalog();
const eph = createEphemeris(catalog);

interface DeFixture {
  bodies: string[];
  epochs: { tdb: [number, number]; states: Record<string, number[]> }[];
}
type VRow = [[number, number], number[], number[]];
interface VSet {
  file?: string;
  target: string;
  rows: VRow[];
}

describe('B tier (astronomy-engine) vs JPL DE440, 1900–2100', () => {
  const de = loadFixture<DeFixture>('de440/barycentric.json');
  const bodies = Object.keys(TOL.ephemeris.baseline) as (keyof typeof TOL.ephemeris.baseline)[];

  it.each(bodies)('%s', (body) => {
    const tol = TOL.ephemeris.baseline[body];
    const pos = new ErrorStats();
    const dir = new ErrorStats();
    // Direction error as seen from the Earth (from the Sun for Earth itself).
    const observer = body === 'earth' || body === 'emb' ? 'sun' : 'earth';
    for (const ep of de.epochs) {
      const t = makeJD(ep.tdb[0], ep.tdb[1]);
      const ref = ep.states[body]!;
      const s = eph.baryState(body, t);
      pos.add(dist3(s, ref), ep.tdb);
      const o = eph.baryState(observer, t);
      dir.add(angleArcsec(sub3(s, o), sub3(ref, ep.states[observer]!)), ep.tdb);
    }
    pos.report(`B vs DE440 ${body} position km`);
    dir.report(`B vs DE440 ${body} direction from ${observer} arcsec`);
    expect(pos.max).toBeLessThan(tol.km);
    expect(dir.max).toBeLessThan(tol.arcsec);
  });
});

describe('Moon and Galilean satellites vs Horizons', () => {
  it('geocentric Moon (DE441), 1970–2040', () => {
    const fx = loadFixture<{ sets: VSet[] }>('horizons/planetCentres.json');
    const set = fx.sets.find((s) => s.file === 'GeoMoon.txt')!;
    const pos = new ErrorStats();
    for (const [tdb, p] of set.rows) {
      pos.add(dist3(eph.relativeState('moon', 'earth', makeJD(tdb[0], tdb[1])), p), tdb);
    }
    pos.report('geocentric Moon km');
    expect(pos.max).toBeLessThan(TOL.ephemeris.geoMoonKm);
  });

  it.each(['io', 'europa', 'ganymede', 'callisto'] as const)('%s jovicentric (jup365)', (id) => {
    const fx = loadFixture<{ sets: VSet[] }>('horizons/jupiterMoons.json');
    const set = fx.sets.find((s) => s.target.toLowerCase().startsWith(id))!;
    const pos = new ErrorStats();
    for (const [tdb, p] of set.rows) {
      pos.add(dist3(eph.relativeState(id, 'jupiter', makeJD(tdb[0], tdb[1])), p), tdb);
    }
    pos.report(`${id} jovicentric km`);
    expect(pos.max).toBeLessThan(TOL.ephemeris.galileanKm[id]);
  });
});

describe('satellite theories via planetary reflex (centre − barycentre) vs Horizons', () => {
  const fx = loadFixture<{ sets: VSet[] }>('horizons/planetReflex.json');
  const cases = [
    ['jupiter', 'Jupiter'],
    ['saturn', 'Saturn'],
    ['uranus', 'Uranus'],
    ['neptune', 'Neptune'],
    ['mars', 'Mars'],
  ] as const;

  it.each(cases)('%s', (planet, label) => {
    const tol = TOL.ephemeris.reflex[planet];
    const set = fx.sets.find((s) => s.target.startsWith(label))!;
    const times: number[] = [];
    const resid: number[][] = [];
    const vel = new ErrorStats();
    for (const [tdb, rk, rv] of set.rows) {
      const t = makeJD(tdb[0], tdb[1]);
      const r = eph.relativeState(planet, `${planet}-barycentre`, t);
      times.push(tdb[0] + tdb[1]);
      resid.push(sub3(r, rk));
      vel.add(dist3(r, rv, 3, 0), tdb);
    }
    // Saturn and Mars centres in Horizons sit on older barycentre chains (sat427/DE438,
    // mar097): a slowly varying offset (~120 km) that is not reflex motion. Removing a
    // smooth trend (quadratic + harmonics of the planet's orbital period) keeps every
    // satellite-period signal (days to months).
    const series = tol.detrend ? detrendSmooth(times, resid, tol.detrend) : resid;
    const pos = new ErrorStats();
    series.forEach((v, i) => pos.add(Math.hypot(v[0]!, v[1]!, v[2]!), times[i]));
    pos.report(`${planet} reflex position km${tol.detrend ? ' (detrended)' : ''}`);
    vel.report(`${planet} reflex velocity km/s`);
    expect(pos.max).toBeLessThan(tol.km);
    expect(vel.max).toBeLessThan(tol.kmS);
  });

  it('Triton phase calibration holds out of sample (2000–2100)', () => {
    // The offset was fitted on 1900–2000 (pipeline tables/calibration.py); check 2000+.
    const set = fx.sets.find((s) => s.target.startsWith('Neptune'))!;
    const gmRatio = catalog.get('triton').gm!.value / catalog.get('neptune').system!.gm.value;
    const pos = new ErrorStats();
    for (const [tdb, rk] of set.rows) {
      if (tdb[0] < 2451544.5) continue;
      const r = eph.relativeState('neptune', 'neptune-barycentre', makeJD(tdb[0], tdb[1]));
      // Reflex residual / μ = Triton position error.
      pos.add(dist3(r, rk) / gmRatio, tdb);
    }
    pos.report('Triton position (from reflex), 2000–2100, km');
    expect(pos.n).toBeGreaterThan(50);
    expect(pos.max).toBeLessThan(TOL.ephemeris.tritonKm);
  });
});

describe('K tier (two-body) vs Horizons small-body integrations', () => {
  const fx = loadFixture<{ sets: VSet[] }>('horizons/smallBodies.json');
  const ids: Record<string, string> = {
    'Ceres.txt': 'ceres',
    'Pallas.txt': 'pallas',
    'Juno.txt': 'juno',
    'Vesta.txt': 'vesta',
    'Bennu.txt': 'bennu',
    'Halley.txt': 'halley',
  };

  it.each(Object.entries(ids))('%s', (file, id) => {
    const set = fx.sets.find((s) => s.file === file)!;
    const epoch = catalog.elementsOf(id).epochJdTdb;
    const k = TOL.ephemeris.kepler;
    const bands = id === 'bennu' ? k.bennu : id === 'halley' ? k.halley : k.mainBelt;
    const stats = bands.map(() => new ErrorStats());
    const atEpoch = new ErrorStats();
    for (const [tdb, p] of set.rows) {
      const t = makeJD(tdb[0], tdb[1]);
      const years = Math.abs(tdb[0] + tdb[1] - epoch) / 365.25;
      const s = eph.baryState(id, t);
      const e = eph.baryState('earth', t);
      const ang = angleArcsec(sub3(s, e), sub3(p, e));
      if (years < 1e-6) atEpoch.add(dist3(s, p), tdb);
      const i = bands.findIndex((b) => years <= b.withinYears);
      if (i >= 0) stats[i]!.add(ang, tdb);
    }
    // At the osculation epoch the heliocentric state is exact, so the only error left is
    // the B-tier Sun the heliocentric orbit hangs from.
    if (atEpoch.n) expect(atEpoch.max).toBeLessThan(TOL.ephemeris.baseline.sun.km);
    bands.forEach((b, i) => {
      if (!stats[i]!.n) return;
      stats[i]!.report(`${id} within ${b.withinYears} y of epoch, arcsec from Earth`);
      expect(stats[i]!.max, `${id} ≤ ${b.withinYears} y`).toBeLessThan(b.arcsec);
    });
  });

  it('distant bodies: SSB-centred two-body beats heliocentric (Pluto vs DE440)', () => {
    // Proxy for Eris/Haumea/Makemake, whose elements are re-expressed about the SSB by
    // the pipeline: take Pluto-system states from DE440 at the epoch closest to 2024-10-17
    // and propagate both ways across 1900–2100.
    const de = loadFixture<DeFixture>('de440/barycentric.json');
    const target = 2460600.5;
    const e0 = de.epochs.reduce((a, b) =>
      Math.abs(a.tdb[0] + a.tdb[1] - target) < Math.abs(b.tdb[0] + b.tdb[1] - target) ? a : b,
    );
    const gmSun = catalog.get('sun').gm!.value;
    const gmTotal =
      gmSun +
      catalog.bodies.reduce(
        (s, b) =>
          s +
          (b.kind === 'planet' || b.id === 'pluto' ? (b.system?.gm.value ?? b.gm?.value ?? 0) : 0),
        0,
      );
    const bary = Float64Array.from(e0.states['pluto-barycentre']!);
    const helio = Float64Array.from(
      sub3(bary, e0.states.sun!).concat(sub3(bary, e0.states.sun!, 3, 3)),
    );
    const errB = new ErrorStats();
    const errH = new ErrorStats();
    const out = new Float64Array(6);
    for (const ep of de.epochs) {
      const dt = (ep.tdb[0] - e0.tdb[0] + (ep.tdb[1] - e0.tdb[1])) * 86400;
      const ref = ep.states['pluto-barycentre']!;
      propagate(bary, dt, gmTotal, out);
      errB.add(angleArcsec(sub3(out, ep.states.earth!), sub3(ref, ep.states.earth!)), ep.tdb);
      propagate(helio, dt, gmSun, out);
      const sun = ep.states.sun!;
      const p = [out[0]! + sun[0]!, out[1]! + sun[1]!, out[2]! + sun[2]!];
      errH.add(angleArcsec(sub3(p, ep.states.earth!), sub3(ref, ep.states.earth!)), ep.tdb);
    }
    errB.report('Pluto two-body about SSB, arcsec from Earth (1900–2100)');
    errH.report('Pluto two-body about Sun, arcsec from Earth (1900–2100)');
    expect(errB.max).toBeLessThan(errH.max);
    expect(errB.max).toBeLessThan(TOL.ephemeris.tnoBarycentricArcsec);
  });
});

import { propagateUniversal } from '@/ephemeris/kepler/universal';
function propagate(s0: Float64Array, dt: number, mu: number, out: Float64Array): void {
  propagateUniversal(s0, dt, mu, out);
}
