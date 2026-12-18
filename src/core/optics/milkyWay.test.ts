import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { LUMA, S10_LUMINANCE } from './colour';
import {
  bvKelvin,
  galacticLonLat,
  isGzip,
  mapTexels,
  milkyWayRgb,
  milkyWayS10,
  parseMilkyWay,
  starlightRgb,
} from './milkyWay';

const DEG = Math.PI / 180;
const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
const at = (lDeg: number, bDeg: number): Vec3 => [
  Math.cos(bDeg * DEG) * Math.cos(lDeg * DEG),
  Math.cos(bDeg * DEG) * Math.sin(lDeg * DEG),
  Math.sin(bDeg * DEG),
];

/** A file as the pipeline writes it (decompressed), from codes laid out row by row. */
function file(
  w: number,
  h: number,
  lo: number,
  step: number,
  codes: number[],
  wc: number,
  hc: number,
  bv0: number,
  bvStep: number,
  bvCodes: number[],
): Uint8Array {
  const out = new Uint8Array(40 + w * h + wc * hc);
  const dv = new DataView(out.buffer);
  out.set([0x4f, 0x52, 0x4d, 0x57]); // "ORMW"
  dv.setUint16(4, 1, true);
  dv.setUint32(8, w, true);
  dv.setUint32(12, h, true);
  dv.setFloat32(16, lo, true);
  dv.setFloat32(20, step, true);
  dv.setUint32(24, wc, true);
  dv.setUint32(28, hc, true);
  dv.setFloat32(32, bv0, true);
  dv.setFloat32(36, bvStep, true);
  const put = (off: number, width: number, c: number[]) =>
    c.forEach((v, k) => {
      const prev = k % width === 0 ? 0 : c[k - 1]!;
      out[off + k] = (v - prev + 256) % 256;
    });
  put(40, w, codes);
  put(40 + w * h, wc, bvCodes);
  return out;
}

describe('the Milky Way map file', () => {
  const codes = [10, 250, 3, 7, 200, 0, 128, 255];
  const m = parseMilkyWay(file(4, 2, 0, 0.01, codes, 2, 2, 0, 0.01, [65, 65, 65, 65]));

  it('undoes the row-wise differences', () => {
    expect(Array.from(m.log10, (v) => Math.round(v * 100))).toEqual(codes);
    expect(Array.from(m.bv, (v) => +v.toFixed(2))).toEqual([0.65, 0.65, 0.65, 0.65]);
  });

  it('refuses what is not a map', () => {
    const bad = file(4, 2, 0, 0.01, codes, 2, 2, 0, 0.01, [0, 0, 0, 0]);
    bad[0] = 0x58;
    expect(() => parseMilkyWay(bad)).toThrow(/not a Milky Way/);
    expect(() => parseMilkyWay(bad.subarray(0, 44))).toThrow();
    expect(isGzip(new Uint8Array([0x1f, 0x8b, 8]))).toBe(true);
    expect(isGzip(bad)).toBe(false);
  });
});

describe('sampling the map', () => {
  it('reads a pixel centre exactly, and wraps in longitude between the last and first', () => {
    const w = 8;
    const h = 4;
    const codes = Array.from({ length: w * h }, (_, k) => k * 7);
    const m = parseMilkyWay(file(w, h, -1, 0.01, codes, 2, 2, 0, 0.01, [65, 65, 65, 65]));
    // Pixel (i, j) centre: l = (i + ½)·45°, b = 90° − (j + ½)·45°.
    const centre = (i: number, j: number) => at((i + 0.5) * 45, 90 - (j + 0.5) * 45);
    expect(Math.log10(milkyWayS10(m, centre(3, 1)))).toBeCloseTo(-1 + 0.01 * codes[11]!, 5);
    // l = 0 lies halfway between the last column's centre and the first's.
    const t = mapTexels(w, h, 0, 90 - 1.5 * 45);
    expect(t).toMatchObject({ i0: 7, i1: 0, j0: 1, j1: 2 });
    expect(t.fx).toBeCloseTo(0.5, 12);
    const want = -1 + 0.01 * ((codes[8 + 7]! + codes[8]!) / 2);
    expect(Math.log10(milkyWayS10(m, at(0, 90 - 1.5 * 45)))).toBeCloseTo(want, 5);
    expect(Math.log10(milkyWayS10(m, at(359.999, 90 - 1.5 * 45)))).toBeCloseTo(want, 4);
    // Past the first and last rows' centres it holds their values.
    expect(Math.log10(milkyWayS10(m, at(0.5 * 45, 89.9)))).toBeCloseTo(-1 + 0.01 * codes[0]!, 5);
    expect(Math.log10(milkyWayS10(m, at(0.5 * 45, -89.9)))).toBeCloseTo(-1 + 0.01 * codes[24]!, 5);
  });

  it('gives galactic longitude in [0, 360) and latitude', () => {
    expect(galacticLonLat(at(-90, 30)).l).toBeCloseTo(270, 9);
    expect(galacticLonLat(at(10, -45)).b).toBeCloseTo(-45, 9);
  });
});

describe("the starlight's colour", () => {
  it('is sunlight at 1 S10☉ for the Sun’s own colour', () => {
    // B−V 0.65 is about 5770 K by Ballesteros' formula: the Sun's colour, and V-for-V
    // the Sun's luminance (normalised at 550 nm, near V's centre).
    expect(bvKelvin(0.65)).toBeGreaterThan(5650);
    expect(bvKelvin(0.65)).toBeLessThan(5900);
    const c = starlightRgb(0.65);
    expect(lum(c) / S10_LUMINANCE).toBeCloseTo(1, 1);
    expect(c[2] / c[0]).toBeCloseTo(1, 1);
  });

  it('is bluer for blue starlight and redder for red', () => {
    const blue = starlightRgb(0.45);
    const red = starlightRgb(1.0);
    expect(blue[2] / blue[0]).toBeGreaterThan(1.05);
    expect(red[2] / red[0]).toBeLessThan(0.85);
  });

  it('scales the colour by the brightness', () => {
    const m = parseMilkyWay(
      file(4, 2, 1, 0, new Array<number>(8).fill(0), 2, 2, 0, 0.01, [80, 80, 80, 80]),
    );
    const c = milkyWayRgb(m, at(100, 20));
    const s = starlightRgb(0.8);
    c.forEach((v, k) => expect(v / (10 * s[k]!)).toBeCloseTo(1, 5));
  });
});
