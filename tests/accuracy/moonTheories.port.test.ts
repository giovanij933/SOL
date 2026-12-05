/**
 * The TypeScript ports of TASS 1.7, GUST86 and MarsSat must reproduce the original C code
 * (compiled by the pipeline) to floating-point rounding. This verifies the *port*; the
 * theories' accuracy against JPL is tested in satellites.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { tass17Elements, tass17StateFromElements, TASS17_MOONS } from '@/ephemeris/moons/tass17';
import { gust86ElementsAt, gust86StateFromElements, GUST86_MOONS } from '@/ephemeris/moons/gust86';
import { marssatElements, marssatState, MARSSAT_MOONS } from '@/ephemeris/moons/marssat';
import { ErrorStats, loadFixture, type FixtureMeta } from '../helpers/fixtures';
import { TOL } from './tolerances';

type Row = number[]; // [jd, el×6, xyz×6]
interface Ref {
  meta: FixtureMeta;
  tass17: Record<string, Row[]>;
  gust86: Record<string, Row[]>;
  marssat: Record<string, Row[]>;
}
const ref = loadFixture<Ref>('moons/cReference.json');
const AU_KM = 149597870.7;
const TWO_PI = 2 * Math.PI;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function compare(
  rows: Row[],
  elementsAt: (jd: number) => Float64Array,
  stateAt: (jd: number, out: Float64Array) => void,
): { el: ErrorStats; pos: ErrorStats; vel: ErrorStats } {
  const el = new ErrorStats();
  const pos = new ErrorStats();
  const vel = new ErrorStats();
  const out = new Float64Array(6);
  for (const r of rows) {
    const jd = r[0]!;
    const e = elementsAt(jd);
    for (let i = 0; i < 6; i++) {
      let d = e[i]! - r[1 + i]!;
      if (i === 1) d = (d + Math.PI) % TWO_PI; // λ may differ by whole turns in rounding only
      if (i === 1) d = Math.abs(d) - Math.PI;
      el.add(i === 1 ? d : d / Math.max(1e-300, Math.abs(r[1 + i]!) || 1), jd);
    }
    stateAt(jd, out);
    for (let i = 0; i < 3; i++) pos.add((out[i]! - r[7 + i]!) * AU_KM, jd);
    for (let i = 3; i < 6; i++) vel.add(((out[i]! - r[7 + i]!) * AU_KM) / 86400, jd);
  }
  return { el, pos, vel };
}

describe('satellite theory ports vs original C', () => {
  it('TASS 1.7 (Saturn I–VIII)', () => {
    TASS17_MOONS.forEach((id, index) => {
      const rows = ref.tass17[cap(id)]!;
      expect(rows.length).toBeGreaterThan(40);
      const s = compare(
        rows,
        (jd) => tass17Elements(jd).slice(index * 6, index * 6 + 6),
        (jd, out) => tass17StateFromElements(tass17Elements(jd), index, out),
      );
      expect(s.pos.report(`TASS ${id} position (km)`).max, s.pos.toString()).toBeLessThan(
        TOL.moonPort.positionKm,
      );
      expect(s.vel.max, s.vel.toString()).toBeLessThan(TOL.moonPort.velocityKmS);
    });
  });

  it('GUST86 (Uranus I–V)', () => {
    GUST86_MOONS.forEach((id, index) => {
      const rows = ref.gust86[cap(id)]!;
      const s = compare(
        rows,
        (jd) => gust86ElementsAt(jd).slice(index * 6, index * 6 + 6),
        (jd, out) => gust86StateFromElements(gust86ElementsAt(jd), index, out),
      );
      expect(s.pos.report(`GUST86 ${id} position (km)`).max, s.pos.toString()).toBeLessThan(
        TOL.moonPort.positionKm,
      );
      expect(s.vel.max, s.vel.toString()).toBeLessThan(TOL.moonPort.velocityKmS);
    });
  });

  it('MarsSat (Phobos, Deimos)', () => {
    MARSSAT_MOONS.forEach((id, index) => {
      const rows = ref.marssat[cap(id)]!;
      const s = compare(
        rows,
        (jd) => marssatElements(jd, index),
        (jd, out) => marssatState(jd, index, out),
      );
      expect(s.pos.report(`MarsSat ${id} position (km)`).max, s.pos.toString()).toBeLessThan(
        TOL.moonPort.positionKm,
      );
      expect(s.vel.max, s.vel.toString()).toBeLessThan(TOL.moonPort.velocityKmS);
    });
  });
});
