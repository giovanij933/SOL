import { describe, expect, it } from 'vitest';
import {
  ANGLE_STEP,
  beltElements,
  beltMeanAnomaly,
  beltPosition,
  classDensities,
  decodeBelt,
  eccentricAnomaly,
  KEPLER_STEPS,
  mikkolaStart,
  splitDays,
  TIME_SPLIT_DAYS,
  type BeltElements,
} from '.';

interface Rec {
  a: number;
  e: number;
  i: number;
  node: number;
  peri: number;
  m: number;
  hq: number;
  cls: number;
}

/** An ORBL file, written as the pipeline writes it (data/belts.py). */
function orbl(recs: Rec[], epoch = 2456500.5, version = 1): ArrayBuffer {
  const n = recs.length;
  const buf = new ArrayBuffer(24 + 16 * n);
  const dv = new DataView(buf);
  [...'ORBL'].forEach((c, k) => dv.setUint8(k, c.charCodeAt(0)));
  dv.setUint16(4, version, true);
  dv.setUint32(8, n, true);
  dv.setFloat64(16, epoch, true);
  recs.forEach((r, k) => {
    dv.setFloat32(24 + 4 * k, r.a, true);
    const o = 24 + 4 * n + 8 * k;
    [r.e, r.i, r.node, r.peri].forEach((v, j) => dv.setUint16(o + 2 * j, v, true));
    const p = 24 + 12 * n + 4 * k;
    dv.setUint16(p, r.m, true);
    dv.setUint16(p + 2, (r.hq << 8) | r.cls, true);
  });
  return buf;
}

describe('belt files', () => {
  it('decode into views of the buffer, field by field', () => {
    const buf = orbl([
      { a: 2.7675, e: 4983, i: 3860, node: 14684, peri: 13068, m: 0, hq: 43, cls: 0 },
      { a: 39.48, e: 65534, i: 65535, node: 65535, peri: 1, m: 32768, hq: 255, cls: 5 },
    ]);
    const b = decodeBelt(buf);
    expect(b.count).toBe(2);
    expect(b.epoch.jd1 + b.epoch.jd2).toBe(2456500.5);
    expect(b.a.buffer).toBe(buf);
    expect(b.elements.buffer).toBe(buf);
    const c = beltElements(b, 0);
    expect(c.aAu).toBe(Math.fround(2.7675));
    expect(c.e).toBeCloseTo(4983 / 65535, 15);
    expect(c.i).toBeCloseTo((3860 / 65535) * Math.PI, 15);
    expect(c.node).toBeCloseTo(14684 * ANGLE_STEP, 15);
    expect(c.peri).toBeCloseTo(13068 * ANGLE_STEP, 15);
    expect([c.m0, c.h, c.cls]).toEqual([0, 43 / 8 - 2, 0]);
    const p = beltElements(b, 1);
    expect(p.i).toBe(Math.PI);
    expect(p.node).toBeLessThan(2 * Math.PI);
    expect([p.m0, p.h, p.cls]).toEqual([Math.PI, 255 / 8 - 2, 5]);
  });

  it('refuse other files', () => {
    expect(() => decodeBelt(new ArrayBuffer(8))).toThrow();
    const wrongMagic = orbl([]);
    new DataView(wrongMagic).setUint8(3, 'T'.charCodeAt(0));
    expect(() => decodeBelt(wrongMagic)).toThrow(/Not a belt file/);
    expect(() => decodeBelt(orbl([], 2456500.5, 2))).toThrow(/version 2/);
    const short = orbl([]);
    new DataView(short).setUint32(8, 1, true);
    expect(() => decodeBelt(short)).toThrow(/size/);
  });
});

describe('belt propagation (the twin of render/belts.ts)', () => {
  const es = [0, 0.05, 0.1, 0.3, 0.5, 0.7, 0.9, 0.95, 0.98, 0.99, 0.994];
  const Ms: number[] = [];
  for (let k = 0; k <= 4000; k++) Ms.push(-Math.PI + (2 * Math.PI * k) / 4000);
  for (const s of [1e-9, 1e-6, 1e-4, 1e-2]) Ms.push(s, -s);

  it(`solves Kepler's equation in ${KEPLER_STEPS} Newton steps from Mikkola's starter`, () => {
    let start = 0;
    let solved = 0;
    for (const e of es) {
      for (const M of Ms) {
        const E0 = mikkolaStart(M, e);
        let Ex = E0;
        for (let k = 0; k < 40; k++) Ex -= (Ex - e * Math.sin(Ex) - M) / (1 - e * Math.cos(Ex));
        start = Math.max(start, Math.abs(E0 - Ex));
        const E = eccentricAnomaly(M, e);
        solved = Math.max(solved, Math.abs(E - e * Math.sin(E) - M));
      }
    }
    // Mikkola (1987): the starter alone is good to a few 10⁻³ rad up to e = 0.995.
    expect(start).toBeLessThan(0.02);
    expect(solved).toBeLessThan(1e-11);
  });

  it('splits the time so both parts are exact in float32', () => {
    for (const days of [0, 1e-3, 2047.9, 2048, -2048.5, 31_000.123, -41_000.77, 45_000]) {
      const [hi, lo] = splitDays(days);
      expect(Math.abs(hi % TIME_SPLIT_DAYS)).toBe(0);
      expect(Math.fround(hi)).toBe(hi);
      expect(Math.abs(lo)).toBeLessThanOrEqual(TIME_SPLIT_DAYS / 2);
      expect(hi + lo).toBeCloseTo(days, 9);
    }
  });

  it('moves along the orbit at the mean motion and returns after a period', () => {
    const el: BeltElements = {
      aAu: 2.7675,
      e: 0.0758,
      i: 0.185,
      node: 1.4,
      peri: 1.25,
      m0: 0.3,
      h: 3.375,
      cls: 0,
    };
    // Ceres's period, 1681.6 days at a = 2.7675 au.
    const n = 0.01720209895 / Math.pow(el.aAu, 1.5);
    const period = (2 * Math.PI) / n;
    expect(period).toBeCloseTo(1681.6, 0);
    const p0 = beltPosition(el, 0);
    for (const k of [-27, -1, 1, 13]) {
      const p = beltPosition(el, k * period);
      expect(Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2])).toBeLessThan(1e-6);
    }
    // At the epoch: the mean anomaly is m0, at the distance a(1 − e cos E).
    expect(beltMeanAnomaly(el, 0)).toBeCloseTo(0.3, 14);
    const E = eccentricAnomaly(0.3, el.e);
    expect(Math.hypot(...p0)).toBeCloseTo(el.aAu * (1 - el.e * Math.cos(E)), 12);
  });
});

describe('belt crowding', () => {
  it('spreads the middle 80 % of a class over the annulus its distances span', () => {
    // 101 main-belt dots on circles from 2 to 3 au, 3 Trojans on one circle, one Centaur.
    const recs: Rec[] = [];
    for (let k = 0; k <= 100; k++) {
      recs.push({ a: 2 + k / 100, e: 0, i: 0, node: 0, peri: 0, m: 97 * k, hq: 100, cls: 0 });
    }
    for (const m of [0, 20000, 40000]) {
      recs.push({ a: 5.2, e: 0, i: 0, node: 0, peri: 0, m, hq: 100, cls: 3 });
    }
    recs.push({ a: 12, e: 0, i: 0, node: 0, peri: 0, m: 0, hq: 100, cls: 4 });
    const d = classDensities([
      decodeBelt(orbl(recs.slice(0, 50))),
      decodeBelt(orbl(recs.slice(50))),
    ]);
    // Distances 2.1 to 2.9 au hold 80 % of 101 dots.
    expect(d[0]).toBeCloseTo((0.8 * 101) / (Math.PI * (2.9 ** 2 - 2.1 ** 2)), 3);
    // One circle: no annulus, the floor keeps it finite.
    expect(d[3]).toBeGreaterThan(1e5);
    expect(Number.isFinite(d[3])).toBe(true);
    expect([d[1], d[4], d[5]]).toEqual([0, 0, 0]);
  });

  it('counts eccentric orbits where they are, not at their semi-major axis', () => {
    // e = 0.5 at perihelion and aphelion: dots at 2 and 6 au, none at a = 4.
    const recs: Rec[] = [];
    for (let k = 0; k < 10; k++) {
      recs.push({ a: 4, e: 32768, i: 0, node: 0, peri: 0, m: 0, hq: 100, cls: 2 });
      recs.push({ a: 4, e: 32768, i: 0, node: 0, peri: 0, m: 32768, hq: 100, cls: 2 });
    }
    const d = classDensities([decodeBelt(orbl(recs))]);
    const e = 32768 / 65535;
    const area = Math.PI * ((4 * (1 + e)) ** 2 - (4 * (1 - e)) ** 2);
    expect(d[2]).toBeCloseTo((0.8 * 20) / area, 6);
  });
});
