/**
 * Galactic coordinates (core/frames/galactic.ts, the Milky Way's map's frame) against ERFA's
 * own icrs2g, on places spread over the sky (tests/fixtures/galactic.json).
 */

import { describe, expect, it } from 'vitest';
import { galacticToIcrf, icrfToGalactic } from '@/core/frames/galactic';
import type { Vec3 } from '@/core/math/vec3';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

interface Fixture {
  places: { ra: number; dec: number; l: number; b: number }[];
}

const unit = (lon: number, lat: number): Vec3 => [
  Math.cos(lat) * Math.cos(lon),
  Math.cos(lat) * Math.sin(lon),
  Math.sin(lat),
];

describe('galactic coordinates against ERFA icrs2g', () => {
  const { places } = loadFixture<Fixture>('galactic.json');

  it('put every place where ERFA does', () => {
    const s = new ErrorStats();
    for (const p of places) {
      const g = icrfToGalactic(unit(p.ra, p.dec));
      const want = unit(p.l, p.b);
      s.add(Math.hypot(g[0] - want[0], g[1] - want[1], g[2] - want[2]));
    }
    s.report('galactic vs ERFA icrs2g (rad)');
    expect(s.n).toBeGreaterThan(60);
    expect(s.max).toBeLessThan(TOL.frames.formulaRad);
  });

  it('turn back, and put the centre at l = b = 0 and the north pole at b = 90°', () => {
    const v = unit(1.2, -0.3);
    const back = galacticToIcrf(icrfToGalactic(v));
    expect(Math.hypot(back[0] - v[0], back[1] - v[1], back[2] - v[2])).toBeLessThan(1e-15);
    // The fixture's first places: the galactic centre and north pole by their ICRS places.
    expect(icrfToGalactic(unit(places[0]!.ra, places[0]!.dec))[0]).toBeCloseTo(1, 9);
    expect(icrfToGalactic(unit(places[1]!.ra, places[1]!.dec))[2]).toBeCloseTo(1, 9);
  });
});
