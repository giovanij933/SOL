/**
 * The belts' dots against JPL (ADR-0012): the MPC's osculating elements at its standard
 * epoch, decoded as the app decodes them and moved by the twin of the GPU's two-body
 * propagation (core/belts).
 *
 *  - Main belt and near-Earth: Ceres, Pallas, Juno, Vesta and Bennu vs Horizons.
 *  - Trans-Neptunian: Pluto vs DE440, 1900–2100.
 *  - The Jupiter Trojans of the shipped tier 0 stay in swarms about L4 and L5.
 *
 * The bodies used here are left out of the shipped belts (the catalogue draws them); their
 * records come from tests/fixtures/belts/reference.json, written by the same encoder.
 * Angles are as seen from the Sun: how far along its orbit a dot is misplaced.
 */
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { BELT_CLASSES, beltElements, beltPosition, type BeltElements } from '@/core/belts';
import { eclipticToIcrf, icrfToEcliptic } from '@/core/frames/ecliptic';
import { makeJD } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { angleArcsec, sub3 } from '../helpers/geometry';
import { referenceOrbits, shippedTier } from '../helpers/belts';
import { TOL } from './tolerances';

const eph = createEphemeris(getCatalog());
const { ref, orbits } = referenceOrbits();
const epochJd = ref.epochJdTt;

type VRow = [[number, number], number[], number[]];
interface DeFixture {
  epochs: { tdb: [number, number]; states: Record<string, number[]> }[];
}

/** SSB-relative ICRF km of a belt orbit, hung from the given barycentric Sun. */
function placed(el: BeltElements, jdTdb: number, sun: ArrayLike<number>): number[] {
  // TT − TDB is under 2 ms: nothing at the belts' scale.
  const h = beltPosition(el, jdTdb - epochJd);
  const icrf = eclipticToIcrf([h[0] * AU_KM, h[1] * AU_KM, h[2] * AU_KM]);
  return [icrf[0] + sun[0]!, icrf[1] + sun[1]!, icrf[2] + sun[2]!];
}

function elementsOf(id: string): BeltElements {
  return beltElements(orbits, ref.ids.indexOf(id));
}

describe('belt dots vs Horizons small-body integrations', () => {
  const hz = loadFixture<{ sets: { file: string; rows: VRow[] }[] }>('horizons/smallBodies.json');
  const files: Record<string, string> = {
    ceres: 'Ceres.txt',
    pallas: 'Pallas.txt',
    juno: 'Juno.txt',
    vesta: 'Vesta.txt',
    bennu: 'Bennu.txt',
  };

  it.each(Object.keys(files))('%s', (id) => {
    const bands = id === 'bennu' ? TOL.belts.nearEarthDeg : TOL.belts.mainBeltDeg;
    const stats = bands.map(() => new ErrorStats());
    const fromEarth = new ErrorStats();
    const el = elementsOf(id);
    for (const [tdb, p] of hz.sets.find((s) => s.file === files[id])!.rows) {
      const t = makeJD(tdb[0], tdb[1]);
      const sun = eph.baryState('sun', t);
      const earth = eph.baryState('earth', t);
      const q = placed(el, tdb[0] + tdb[1], sun);
      const years = Math.abs(tdb[0] + tdb[1] - epochJd) / 365.25;
      const k = bands.findIndex((b) => years < b.withinYears);
      if (k >= 0) stats[k]!.add(angleArcsec(sub3(q, sun), sub3(p, sun)) / 3600, tdb);
      fromEarth.add(angleArcsec(sub3(q, earth), sub3(p, earth)) / 3600, tdb);
    }
    fromEarth.report(`${id} belt dot, degrees from the Earth`);
    bands.forEach((b, k) => {
      stats[k]!.report(
        `${id} belt dot within ${b.withinYears} y of the epoch, degrees from the Sun`,
      );
      expect(stats[k]!.n, `${id} has rows within ${b.withinYears} y`).toBeGreaterThan(0);
      expect(stats[k]!.max, `${id} < ${b.withinYears} y`).toBeLessThan(b.deg);
    });
  });
});

describe('belt dots vs DE440', () => {
  it('Pluto as a trans-Neptunian belt dot, 1900–2100', () => {
    const de = loadFixture<DeFixture>('de440/barycentric.json');
    const bands = TOL.belts.transNeptunianArcsec;
    const stats = bands.map(() => new ErrorStats());
    const el = elementsOf('pluto');
    for (const ep of de.epochs) {
      const sun = ep.states.sun!;
      const q = placed(el, ep.tdb[0] + ep.tdb[1], sun);
      const years = Math.abs(ep.tdb[0] + ep.tdb[1] - epochJd) / 365.25;
      const k = bands.findIndex((b) => years < b.withinYears);
      const p = ep.states['pluto-barycentre']!;
      if (k >= 0) stats[k]!.add(angleArcsec(sub3(q, sun), sub3(p, sun)), ep.tdb);
    }
    bands.forEach((b, k) => {
      stats[k]!.report(
        `Pluto belt dot within ${b.withinYears} y of the epoch, arcsec from the Sun`,
      );
      expect(stats[k]!.n).toBeGreaterThan(5);
      expect(stats[k]!.max, `< ${b.withinYears} y`).toBeLessThan(b.arcsec);
    });
  });
});

describe('the Jupiter Trojans of the shipped belts', () => {
  const tier0 = shippedTier(0);
  const tierEpoch = tier0.epoch.jd1 + tier0.epoch.jd2;
  const trojans: BeltElements[] = [];
  for (let k = 0; k < tier0.count; k++) {
    const el = beltElements(tier0, k);
    if (BELT_CLASSES[el.cls] === 'trojan') trojans.push(el);
  }

  it.each([1900, 1950, 2000, 2026, 2050, 2100])('swarm about L4 and L5 in %i', (year) => {
    const jd = 2451545.0 + (year - 2000) * 365.25;
    const t = makeJD(jd);
    const j = icrfToEcliptic(sub3(eph.baryState('jupiter', t), eph.baryState('sun', t)));
    const lonJ = Math.atan2(j[1], j[0]);
    const sum = { l4: [0, 0, 0], l5: [0, 0, 0] };
    for (const el of trojans) {
      const p = beltPosition(el, jd - tierEpoch);
      const d = Math.atan2(p[1], p[0]) - lonJ;
      const s = sum[Math.sin(d) > 0 ? 'l4' : 'l5'];
      s[0]! += Math.cos(d);
      s[1]! += Math.sin(d);
      s[2]! += 1;
    }
    const centre = (s: number[]) => (Math.atan2(s[1]!, s[0]!) * 180) / Math.PI;
    expect(trojans.length).toBeGreaterThan(3000);
    // Both swarms keep most of their members (L4 is the larger, as observed).
    expect(sum.l4[2]!).toBeGreaterThan(0.55 * trojans.length);
    expect(sum.l5[2]!).toBeGreaterThan(0.3 * trojans.length);
    expect(Math.abs(centre(sum.l4) - 60)).toBeLessThan(TOL.belts.trojanSwarmDeg);
    expect(Math.abs(centre(sum.l5) + 60)).toBeLessThan(TOL.belts.trojanSwarmDeg);
  });
});
