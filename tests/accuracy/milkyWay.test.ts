/**
 * The Milky Way as the app draws it (public/data/milky-way.bin, read as the app reads it),
 * against what Pioneer 10 measured, and against the stars the app draws one by one.
 *
 * 1. Each cell of Leinert et al. (1998)'s Table 35 (Pioneer 10's starlight at 440 nm, its
 *    12 457 brightest stars taken out) must hold, in V, the map's light plus that of the
 *    drawn stars Pioneer kept (fainter than the 12 457th): Pioneer's value times
 *    10^(0.4·(B−V − 0.65)), B−V the map's colour over the cell. The two cells the Magellanic
 *    Clouds lie in are set by the Clouds' own photometry instead (HyperLeda, via OpenNGC;
 *    orrery_pipeline/data/milkyway.py): the Small Cloud's must still land near Pioneer's
 *    value; the Large Cloud's holds two-thirds of it (Pioneer's cell holds twice the light
 *    HyperLeda gives the Cloud), which the test pins so that it cannot drift unseen.
 * 2. No star is counted twice: were the drawn stars' light also in the map, it would stand
 *    above its surroundings where they are. The map at each drawn star over the mean on a
 *    ring 3° around it, averaged over the stars, is compared with the same at places 7° away
 *    in longitude (the same latitudes: the plane's own shape cancels), and with what the stars
 *    would add if they were in it.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ICRS_TO_GALACTIC } from '@/core/frames/galactic';
import { apply } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';
import {
  galacticLonLat,
  milkyWayS10,
  parseMilkyWay,
  type MilkyWayMap,
} from '@/core/optics/milkyWay';
import { decodeStars, type StarRecord } from '@/render/stars';
import { TOL } from './tolerances';

const DEG = Math.PI / 180;
const ROOT = new URL('../../', import.meta.url);
const map = parseMilkyWay(
  new Uint8Array(gunzipSync(readFileSync(new URL('public/data/milky-way.bin', ROOT)))),
);
const pioneer = JSON.parse(
  readFileSync(new URL('tests/fixtures/leinert1998.json', ROOT), 'utf8'),
) as {
  brightStarsRemoved: number;
  starlight: { latDeg: number[]; lonDeg: number[]; s10: (number | null)[][] };
};
const drawn: StarRecord[] = [0, 1].flatMap((tier) => {
  const b = readFileSync(new URL(`public/data/stars-${tier}.bin`, ROOT));
  return decodeStars(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 2000);
});
const report = process.env.ACCURACY_REPORT === '1';

function galactic(ra: number, dec: number): Vec3 {
  return apply(ICRS_TO_GALACTIC, [
    Math.cos(dec) * Math.cos(ra),
    Math.cos(dec) * Math.sin(ra),
    Math.sin(dec),
  ]);
}

function fromLonLat(lDeg: number, bDeg: number): Vec3 {
  const l = lDeg * DEG;
  const b = bDeg * DEG;
  return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
}

/** Pioneer's grid: a cell's row and column (edges halfway between its rows, as the pipeline). */
const lat = pioneer.starlight.latDeg;
const edges = [-90, ...lat.slice(1).map((b, k) => (b + lat[k]!) / 2), 90];
function cellOf(l: number, b: number): [number, number] {
  let row = 0;
  while (row < lat.length - 1 && b >= edges[row + 1]!) row++;
  return [row, Math.floor(((l + 5) % 360) / 10) % 36];
}
const cellArea = (row: number) =>
  (10 * (Math.sin(edges[row + 1]! * DEG) - Math.sin(edges[row]! * DEG))) / DEG;

/** Area-weighted mean over each cell of a map of w × h pixels (pixel centres decide). */
function cellMeans(w: number, h: number, value: (k: number) => number): number[][] {
  const num = lat.map(() => new Array<number>(36).fill(0));
  const den = lat.map(() => new Array<number>(36).fill(0));
  for (let j = 0; j < h; j++) {
    const b = 90 - ((j + 0.5) * 180) / h;
    const a = Math.cos(b * DEG);
    for (let i = 0; i < w; i++) {
      const [r, c] = cellOf(((i + 0.5) * 360) / w, b);
      num[r]![c]! += a * value(j * w + i);
      den[r]![c]! += a;
    }
  }
  return num.map((row, r) => row.map((v, c) => v / den[r]![c]!));
}

describe('the Milky Way against Pioneer 10 (Leinert et al. 1998, Table 35)', () => {
  const light = cellMeans(map.width, map.height, (k) => Math.pow(10, map.log10[k]!));
  const colour = cellMeans(map.colourWidth, map.colourHeight, (k) => map.bv[k]!);
  // The drawn stars Pioneer kept: fainter than its 12 457th brightest.
  const v = drawn.map((s) => s.vmag).sort((a, b) => a - b);
  const cut = v[pioneer.brightStarsRemoved - 1]!;
  const kept = lat.map(() => new Array<number>(36).fill(0));
  for (const s of drawn) {
    if (s.vmag <= cut) continue;
    const { l, b } = galacticLonLat(galactic(s.ra, s.dec));
    const [r, c] = cellOf(l, b);
    kept[r]![c]! += Math.pow(10, -0.4 * (s.vmag - 10)) / cellArea(r);
  }
  const ratio = (r: number, c: number) => {
    const p = pioneer.starlight.s10[r]![c]!;
    return (light[r]![c]! + kept[r]![c]!) / (p * Math.pow(10, 0.4 * (colour[r]![c]! - 0.65)));
  };
  const clouds = [
    { name: 'Large Magellanic Cloud', l: 280.47, b: -32.89 },
    { name: 'Small Magellanic Cloud', l: 302.8, b: -44.3 },
  ].map((c) => ({ ...c, cell: cellOf(c.l, c.b) }));
  const isCloud = (r: number, c: number) => clouds.some((x) => x.cell[0] === r && x.cell[1] === c);

  it('holds what Pioneer measured in every cell it mapped', () => {
    let worst = { err: 0, b: 0, l: 0 };
    let n = 0;
    let sum = 0;
    for (let r = 0; r < lat.length; r++) {
      for (let c = 0; c < 36; c++) {
        if (pioneer.starlight.s10[r]![c] === null || isCloud(r, c)) continue;
        const err = ratio(r, c) - 1;
        n++;
        sum += Math.abs(err);
        if (Math.abs(err) > Math.abs(worst.err)) worst = { err, b: lat[r]!, l: c * 10 };
      }
    }
    if (report)
      console.info(`Pioneer cells: n=${n} mean |err| ${(sum / n).toExponential(2)} worst`, worst);
    expect(n).toBe(36 * 25 - 28 - 2);
    expect(Math.abs(worst.err), JSON.stringify(worst)).toBeLessThan(TOL.milkyWay.pioneerCellRel);
  });

  it("sets the Clouds' cells by their photometry: the Small Cloud's near Pioneer, the Large's at two-thirds", () => {
    const [lmc, smc] = clouds.map((x) => ratio(...x.cell));
    if (report)
      console.info(`Cloud cells, map over Pioneer: LMC ${lmc!.toFixed(3)}, SMC ${smc!.toFixed(3)}`);
    expect(Math.abs(smc! - 1)).toBeLessThan(TOL.milkyWay.smcCellRel);
    expect(lmc!).toBeGreaterThan(TOL.milkyWay.lmcCellRatio[0]);
    expect(lmc!).toBeLessThan(TOL.milkyWay.lmcCellRatio[1]);
  });
});

describe('no star counted twice', () => {
  /** The map's smoothing at a latitude (orrery_pipeline/data/milkyway.py `sigma_at`), deg. */
  const sigmaAt = (b: number) => {
    const t = Math.min(Math.max((Math.abs(b) - 10) / 35, 0), 1);
    return 0.4 + 1.1 * t * t * (3 - 2 * t);
  };

  /**
   * For each star: how far the map stands above a ring 3° around it at the star, less the
   * same at a place 7° away in longitude (`excess`), and how far it would stand were the
   * star's light in it, spread by the map's own smoothing (`would`). Counted twice, the
   * excess would follow `would` star by star (slope 1); the faint stars' own clustering where
   * the bright ones are lifts it a little whatever their brightness. The least-squares slope
   * of excess on would tells them apart.
   */
  function slope(m: MilkyWayMap, stars: readonly StarRecord[]) {
    const ringAt = (g: Vec3, rDeg: number): number => {
      const z: Vec3 = Math.abs(g[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const e = norm(cross(z, g));
      const n = cross(g, e);
      const c = Math.cos(rDeg * DEG);
      const q = Math.sin(rDeg * DEG);
      let s = 0;
      for (let k = 0; k < 24; k++) {
        const t = (k / 24) * 2 * Math.PI;
        const u = Math.cos(t);
        const v = Math.sin(t);
        s += milkyWayS10(
          m,
          norm([
            g[0] * c + q * (u * e[0] + v * n[0]),
            g[1] * c + q * (u * e[1] + v * n[1]),
            g[2] * c + q * (u * e[2] + v * n[2]),
          ]),
        );
      }
      return s / 24;
    };
    let ew = 0;
    let ww = 0;
    let sumExcess = 0;
    let sumWould = 0;
    let n = 0;
    for (const s of stars) {
      const g = galactic(s.ra, s.dec);
      const { l, b } = galacticLonLat(g);
      if (Math.abs(b) > 80) continue; // where the ring would cross the pole's easing
      const there = fromLonLat(l + 7, b);
      const ring = ringAt(g, 3);
      const excess = milkyWayS10(m, g) / ring - milkyWayS10(m, there) / ringAt(there, 3);
      const sigma = sigmaAt(b);
      const would = Math.pow(10, -0.4 * (s.vmag - 10)) / (2 * Math.PI * sigma * sigma) / ring;
      ew += excess * would;
      ww += would * would;
      sumExcess += excess;
      sumWould += would;
      n++;
    }
    return { slope: ew / ww, n, meanExcess: sumExcess / n, meanWould: sumWould / n };
  }

  /** The map with these stars' light added, each spread as the map spreads light. */
  function withStars(stars: readonly StarRecord[]): MilkyWayMap {
    const { width: w, height: h } = map;
    const lin = Float64Array.from(map.log10, (x) => Math.pow(10, x));
    for (const s of stars) {
      const g = galactic(s.ra, s.dec);
      const { l, b } = galacticLonLat(g);
      const sigma = sigmaAt(b);
      const flux = Math.pow(10, -0.4 * (s.vmag - 10)) / (2 * Math.PI * sigma * sigma);
      const reach = 4 * sigma;
      const j0 = Math.max(0, Math.floor(((90 - b - reach) / 180) * h));
      const j1 = Math.min(h - 1, Math.ceil(((90 - b + reach) / 180) * h));
      for (let j = j0; j <= j1; j++) {
        const pb = 90 - ((j + 0.5) * 180) / h;
        const span = Math.min(180, reach / Math.max(Math.cos(pb * DEG), 1e-3));
        const i0 = Math.floor(((l - span) / 360) * w);
        const i1 = Math.ceil(((l + span) / 360) * w);
        for (let ii = i0; ii <= i1; ii++) {
          const i = ((ii % w) + w) % w;
          const p = fromLonLat(((i + 0.5) * 360) / w, pb);
          const d = Math.acos(Math.min(1, p[0] * g[0] + p[1] * g[1] + p[2] * g[2])) / DEG;
          if (d < reach) lin[j * w + i]! += flux * Math.exp((-0.5 * d * d) / (sigma * sigma));
        }
      }
    }
    return { ...map, log10: Float32Array.from(lin, (x) => Math.log10(x)) };
  }

  it('the map does not stand out where the drawn stars are', () => {
    const r = slope(map, drawn);
    // The control: the brightest drawn stars counted twice on purpose.
    const bright = drawn.filter((s) => s.vmag < 4.5);
    const twice = slope(withStars(bright), bright);
    if (report) {
      console.info(
        `drawn stars n=${r.n}: mean excess ${r.meanExcess.toExponential(2)}, mean bump were they counted twice ${r.meanWould.toFixed(3)}, slope ${r.slope.toExponential(2)}; control (V < 4.5 counted twice, n=${twice.n}): slope ${twice.slope.toFixed(3)}`,
      );
    }
    expect(twice.slope, 'the test sees stars counted twice').toBeGreaterThan(0.5);
    expect(Math.abs(r.slope)).toBeLessThan(TOL.milkyWay.doubleCountSlope);
  });
});

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
}
