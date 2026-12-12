/**
 * The sky the app draws against a plane-parallel solution of every order of scattering
 * (tests/fixtures/sky/successive-orders.json; pipeline: fixtures/sky_reference.py, which
 * documents the method): the light of the clear sky seen from the ground, for the Sun 0–70°
 * from the zenith and the eye 0–70° from it, at the three wavelengths, for the catalogue's
 * atmosphere. The twin (core/optics/atmosphere.ts) with its sky table is the sky as drawn;
 * without the table it is single scattering alone, as the app drew it before.
 *
 * The twin works in a spherical atmosphere and the reference in a flat one: with the Sun and
 * the eye 20° or more above the horizon, the curvature changes the sky by under 1 %.
 *
 * The twin takes the ozone that sunlight crosses before it scatters from the table (its
 * fourth channel); its first order is the drawn sky with the table's scattered light set to
 * zero and that column kept.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import type { Vec3 } from '@/core/math/vec3';
import {
  atmosphereSegment,
  integrateSegment,
  makeAtmosphere,
  withSkyTable,
  type Atmosphere,
} from '@/core/optics/atmosphere';
import { parseSkyTable } from '@/core/optics/skyTable';
import {
  atmosphereInputsOf,
  expectedSkyTableParameters,
  SKY_TABLE_SUN_ANGULAR_RADIUS,
} from '@/sim/atmosphereSpec';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

interface Case {
  sunZenithDeg: number;
  viewZenithDeg: number;
  azimuthDeg: number;
  /** All orders, radiance per unit solar irradiance (sr⁻¹). */
  radiance: Vec3;
  singleScattering: Vec3;
}

const DEG = Math.PI / 180;
const earth = getCatalog().get('earth');
const spec = earth.render.atmosphere!;
const R = earth.shape!.meanKm;
const SPHERE: Vec3 = [R, R, R];
const bytes = readFileSync(new URL('../../public/data/sky-earth.bin', import.meta.url));
const file = parseSkyTable(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const single = makeAtmosphere(atmosphereInputsOf(spec));
const drawn = withSkyTable(single, file.table);
const firstOrder = withSkyTable(single, {
  ...file.table,
  data: file.table.data.map((v, i) => (i % 4 === 3 ? v : 0)),
});
const cases = loadFixture<{ cases: Case[] }>('sky/successive-orders.json').cases;

/** Direction at elevation `el` and azimuth `az` (degrees), z up. */
function dir(elDeg: number, azDeg: number): Vec3 {
  const e = elDeg * DEG;
  const a = azDeg * DEG;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

/** Radiance (sr⁻¹ per unit solar irradiance) reaching the eye 1 m above the ground. */
function radiance(atm: Atmosphere, c: Case): Vec3 {
  const o: Vec3 = [0, 0, R + 0.001];
  const sun = dir(90 - c.sunZenithDeg, 0);
  const view = dir(90 - c.viewZenithDeg, c.azimuthDeg);
  const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
  const L = integrateSegment(
    atm,
    SPHERE,
    sun,
    SKY_TABLE_SUN_ANGULAR_RADIUS,
    o,
    view,
    seg.t0,
    seg.t1,
  ).inScatter;
  return [L[0] / Math.PI, L[1] / Math.PI, L[2] / Math.PI];
}

function compare(atm: Atmosphere, pick: (c: Case) => Vec3): ErrorStats {
  const stats = new ErrorStats();
  for (const c of cases) {
    const got = radiance(atm, c);
    const want = pick(c);
    for (let k = 0; k < 3; k++) {
      stats.add(got[k]! / want[k]! - 1, { ...c, channel: k, got: got[k], want: want[k] });
    }
  }
  return stats;
}

describe('the sky from the ground against every order of scattering', () => {
  it('the shipped sky table was built from the catalogue as it is', () => {
    expect(file.parameters).toEqual(expectedSkyTableParameters(earth));
  });

  it(`covers ${cases.length} directions and Sun heights`, () => {
    expect(cases.length).toBeGreaterThan(30);
  });

  it('single scattering agrees with the first order of the reference', () => {
    const s = compare(firstOrder, (c) => c.singleScattering).report(
      'single scattering vs first order',
    );
    expect(s.max).toBeLessThan(TOL.sky.singleScatteringRel);
  });

  it('with the table, the sky agrees with all orders', () => {
    const s = compare(drawn, (c) => c.radiance).report('sky as drawn vs all orders');
    expect(s.max).toBeLessThan(TOL.sky.radianceRel);
    expect(s.mean).toBeLessThan(TOL.sky.radianceMeanRel);
  });

  it('without it, the sky is far too dark: the table is what closes the gap', () => {
    const s = compare(firstOrder, (c) => c.radiance).report('single scattering vs all orders');
    expect(s.max).toBeGreaterThan(0.3);
  });
});
