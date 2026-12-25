/**
 * Sanity checks for 3I/ATLAS's two-body elements (JPL SBDB solution 55, entered by hand in
 * comets.json). These are *not* accuracy tests (tests/accuracy/smallBodies.test.ts measures
 * them against Horizons): they check that the elements reproduce widely reported
 * circumstances, so a typo cannot slip through.
 *
 * Reported values: NASA "Comet 3I/ATLAS" facts (science.nasa.gov, 2025): closest to Mars
 * 0.19 AU on 2025-10-03, to Earth 1.8 AU on 2025-12-19; JPL: Jupiter 0.36 AU on 2026-03-16.
 * Its magnitude law is the Minor Planet Center's (CometEls.txt: H = 8.0, n = 4.0); at
 * perihelion JPL Horizons gives r = 1.35657 au and Δ = 2.31178 au.
 */
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { makeJD } from '@/core/time';
import { activeHeadKm } from '@/sim/comets';

const AU = 149_597_870.7;
const eph = createEphemeris(getCatalog());

function closest(target: string, centreJd: number, spanDays: number): { au: number; jd: number } {
  let best = { au: Infinity, jd: 0 };
  for (let h = -spanDays * 24; h <= spanDays * 24; h++) {
    const jd = centreJd + h / 24;
    const r = eph.relativeState('3i-atlas', target, makeJD(jd));
    const au = Math.hypot(r[0]!, r[1]!, r[2]!) / AU;
    if (au < best.au) best = { au, jd };
  }
  return best;
}

describe('3I/ATLAS elements (SBDB)', () => {
  it.each([
    ['mars', 2460951.5, 0.19, 0.01, 1.5],
    ['earth', 2461028.5, 1.8, 0.02, 3],
    ['jupiter', 2461115.5, 0.36, 0.01, 1.5],
  ] as const)('closest approach to %s', (target, jd, au, auTol, dayTol) => {
    const c = closest(target, jd, 10);
    expect(Math.abs(c.au - au)).toBeLessThan(auTol);
    expect(Math.abs(c.jd - jd)).toBeLessThan(dayTol);
  });

  it('is hyperbolic with v∞ ≈ 58 km/s', () => {
    const el = getCatalog().elementsOf('3i-atlas');
    const vInf = Math.sqrt((el.gm * (el.e - 1)) / (el.qAu * AU));
    expect(el.e).toBeGreaterThan(1);
    expect(vInf).toBeGreaterThan(57);
    expect(vInf).toBeLessThan(59);
  });

  it("has the MPC's magnitude law, with a head and tails near perihelion", () => {
    const mag = getCatalog().get('3i-atlas').magnitude;
    if (mag?.model !== 'comet') throw new Error('3I/ATLAS has no comet magnitude law');
    // Horizons' r and Δ: the two-body elements osculate after Jupiter's pull (q = 1.352 au).
    const r = 1.35657 * AU;
    const m = mag.M1 + 5 * Math.log10(2.31178) + mag.K1 * Math.log10(r / AU);
    expect(m).toBeCloseTo(11.14, 2);
    expect(activeHeadKm(mag, r)).not.toBeNull();
    expect(activeHeadKm(mag, 4.5 * AU)).toBeNull();
  });
});
