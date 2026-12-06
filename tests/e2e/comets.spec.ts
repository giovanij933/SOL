/**
 * A comet's coma and tails (render/comets.ts) are drawn where the model puts them
 * (sim/comets.ts), with the light it gives them. The test computes the packets in Node from
 * the frame's own comet state and time, and integrates each packet's Gaussian over cells of
 * CELL px, as the splat shader draws it (render/splats.ts). Two frames, comets on and off,
 * with the exposure held, tone mapping and dither off: their difference is the comet's light,
 * decoded from sRGB to display values, as luminance. Compared outside the head, which
 * saturates the 8-bit frame: the light in all, its centroid, and cell by cell.
 *
 * Hale–Bopp on 1997-04-01, its perihelion, seen broadside from 1.2 × 10⁸ km: the dust fan
 * and the ion tail fill the frame. Measured on SwiftShader, the same with WebGL 2 and WebGPU:
 * outside a head 78 px in radius, 0.46 % less light than the model, the centroid 0.35 px
 * from the model's, and over the 120 cells holding at least 5 % of the brightest one's light
 * a median error of 0.20 %, at worst 0.51 %. The 8-bit frame's quantisation and the head's
 * light that spills past the mask account for the rest. The geometry itself is tested
 * against an independent integrator in sim/comets.test.ts.
 */

import { expect, test, type Page } from '@playwright/test';
import { AU_KM } from '@/core/units/constants';
import {
  betaGrid,
  COMA_PACKETS,
  cometPackets,
  DUST_PACKETS,
  headMagnitude,
  headRadiusKm,
  ION_PACKETS,
  newPackets,
  type Packets,
} from '@/sim/comets';
import {
  MAX_SIGMA_RAD,
  MIN_SIGMA_PX,
  SPLAT_EDGE,
  SPLAT_EXTENT,
  SPLAT_NORM,
  splatProfile,
} from '@/render/splats';
import { clearScreen, expectNoProblems, hideInterface, openApp, waitFrames } from './helpers';

type V3 = [number, number, number];

const VIEW = { width: 1200, height: 800 };
test.use({ viewport: VIEW, deviceScaleFactor: 1 });

/** Cells the light is compared over (px). */
const CELL = 20;
/** Display value per unit relative luminance: the tail reaches about 0.6 outside the head. */
const EXPOSURE = 1.5e6;
const HALE_BOPP = { M1: -2.0, K1: 10 };
const QUERY = 't=1997-04-01T00:00:00Z&focus=hale-bopp&scale=true';

interface FrameState {
  pose: { position: V3; forward: V3; up: V3; fovY: number };
  tDays: number;
  /** Hale–Bopp's heliocentric state (ICRF km, km/s) and displayed position (SSB, km). */
  helio: number[];
  nucleus: V3;
}

async function openComet(page: Page, query: string) {
  const app = await openApp(page, query);
  await clearScreen(page, { orbits: false, stars: false });
  // The bars' translucent, blurred panels would smear the light beneath them.
  await hideInterface(page);
  await page.evaluate((e) => {
    const a = window.__orrery!;
    a.clock.pause();
    a.camera.frameSunlit(90, 10);
    a.camera.setView({ altitudeKm: 1.2e8 });
    a.engine!.hdr.fixedExposure = e;
    a.engine!.hdr.dither = false;
    a.engine!.toneMapped = false;
    // The nucleus's point sprite (a display value) would sit on the head, and the Sun's
    // glare, 90° away, reaches into the frame.
    a.scene!.points.batch.mesh.visible = false;
    a.scene!.glare.enabled = false;
  }, EXPOSURE);
  await waitFrames(page, 4);
  return app;
}

async function frameState(page: Page): Promise<FrameState> {
  return page.evaluate(() => {
    const a = window.__orrery!;
    const p = a.camera.pose!;
    const c = a.world.get('hale-bopp');
    const s = a.world.get('sun').state;
    const tt = a.clock.instant.tt;
    const o = 3 * c.index;
    return {
      pose: { position: p.position, forward: p.forward, up: p.up, fovY: p.fovY },
      tDays: tt.jd1 - 2451545 + tt.jd2,
      helio: [0, 1, 2, 3, 4, 5].map((k) => c.state[k]! - s[k]!),
      nucleus: [a.scale.displayPos[o]!, a.scale.displayPos[o + 1]!, a.scale.displayPos[o + 2]!],
    };
  });
}

async function shoot(page: Page, comets: boolean): Promise<Buffer> {
  await page.evaluate((on) => {
    window.__orrery!.scene!.comets.enabled = on;
  }, comets);
  await waitFrames(page, 3);
  return page.screenshot();
}

/** Luminance of (on − off) per CELL × CELL cell, in display units, and clipped pixels. */
async function measure(page: Page, on: Buffer, off: Buffer) {
  return page.evaluate(
    async ({ a, b, cell }) => {
      const load = async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = cv.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0);
        return {
          w: bmp.width,
          h: bmp.height,
          px: ctx.getImageData(0, 0, bmp.width, bmp.height).data,
        };
      };
      const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const A = await load(a);
      const B = await load(b);
      const cw = Math.floor(A.w / cell);
      const ch = Math.floor(A.h / cell);
      const sums = new Array<number>(cw * ch).fill(0);
      const clipped = new Array<number>(cw * ch).fill(0);
      for (let y = 0; y < ch * cell; y++) {
        for (let x = 0; x < cw * cell; x++) {
          const o = 4 * (y * A.w + x);
          const k = Math.floor(y / cell) * cw + Math.floor(x / cell);
          const yOn =
            0.2126 * lin(A.px[o]!) + 0.7152 * lin(A.px[o + 1]!) + 0.0722 * lin(A.px[o + 2]!);
          const yOff =
            0.2126 * lin(B.px[o]!) + 0.7152 * lin(B.px[o + 1]!) + 0.0722 * lin(B.px[o + 2]!);
          sums[k]! += yOn - yOff;
          if (Math.max(A.px[o]!, A.px[o + 1]!, A.px[o + 2]!) === 255) clipped[k]!++;
        }
      }
      return { cw, ch, sums, clipped };
    },
    { a: on.toString('base64'), b: off.toString('base64'), cell: CELL },
  );
}

/** erf, Abramowitz and Stegun 7.1.26 (|error| < 1.5 × 10⁻⁷). */
function erf(x: number): number {
  const s = Math.sign(x);
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return s * y;
}

/**
 * Add one splat's light to the cells, its profile as the shader draws it (splatProfile): over a
 * cell inside its disc, the Gaussian's share by erf less the window's constant; over a cell
 * across the disc's edge, by 10 × 10 samples. `light` is its total (display units × px²).
 */
function addSplat(
  cells: number[],
  cw: number,
  ch: number,
  x: number,
  y: number,
  sigmaPx: number,
  light: number,
): void {
  const R = SPLAT_EXTENT * sigmaPx;
  const perArea = light / (2 * Math.PI * sigmaPx * sigmaPx);
  const g = Math.SQRT2 * sigmaPx;
  const i0 = Math.max(0, Math.floor((x - R) / CELL));
  const i1 = Math.min(cw - 1, Math.floor((x + R) / CELL));
  const j0 = Math.max(0, Math.floor((y - R) / CELL));
  const j1 = Math.min(ch - 1, Math.floor((y + R) / CELL));
  const SUB = 10;
  for (let j = j0; j <= j1; j++) {
    const ya = j * CELL;
    const dyNear = Math.max(ya - y, 0, y - ya - CELL);
    const dyFar = Math.max(Math.abs(ya - y), Math.abs(ya + CELL - y));
    for (let i = i0; i <= i1; i++) {
      const xa = i * CELL;
      const dxNear = Math.max(xa - x, 0, x - xa - CELL);
      const dxFar = Math.max(Math.abs(xa - x), Math.abs(xa + CELL - x));
      if (Math.hypot(dxNear, dyNear) >= R) continue;
      let sum: number;
      if (Math.hypot(dxFar, dyFar) <= R) {
        const gauss =
          0.25 *
          (erf((xa + CELL - x) / g) - erf((xa - x) / g)) *
          (erf((ya + CELL - y) / g) - erf((ya - y) / g)) *
          (2 * Math.PI * sigmaPx * sigmaPx);
        sum = SPLAT_NORM * (gauss - SPLAT_EDGE * CELL * CELL);
      } else {
        sum = 0;
        const h = CELL / SUB;
        for (let b = 0; b < SUB; b++) {
          for (let a = 0; a < SUB; a++) {
            const r = Math.hypot(xa + (a + 0.5) * h - x, ya + (b + 0.5) * h - y) / sigmaPx;
            sum += splatProfile(r) * h * h;
          }
        }
      }
      cells[j * cw + i]! += perArea * sum;
    }
  }
}

/**
 * The comet's light per cell, as the splat shader draws each packet: centred on its
 * projection, σ_eff = clamp(σ/d, MIN_SIGMA_PX px, MAX_SIGMA_RAD) wide, carrying
 * π·F·(1 au/d)² × exposure display units over the solid angle of a pixel. Also where the
 * nucleus is and how far out the head reaches (px).
 */
function predict(f: FrameState, cw: number, ch: number) {
  const out = {
    coma: newPackets(COMA_PACKETS),
    dust: newPackets(DUST_PACKETS),
    ion: newPackets(ION_PACKETS),
  };
  const helio = Float64Array.from(f.helio);
  cometPackets({ helio, tDays: f.tDays, magnitude: HALE_BOPP }, betaGrid(), out);
  const { position: c, forward: fw, up: u, fovY } = f.pose;
  const r: V3 = [
    fw[1] * u[2] - fw[2] * u[1],
    fw[2] * u[0] - fw[0] * u[2],
    fw[0] * u[1] - fw[1] * u[0],
  ];
  const pxAngle = (2 * Math.tan(fovY / 2)) / VIEW.height;
  const k = VIEW.height / 2 / Math.tan(fovY / 2);
  const cells = new Array<number>(cw * ch).fill(0);
  let total = 0;
  let wide = 0;
  const project = (q: V3) => {
    const vz = q[0] * fw[0] + q[1] * fw[1] + q[2] * fw[2];
    return {
      x: VIEW.width / 2 + ((q[0] * r[0] + q[1] * r[1] + q[2] * r[2]) / vz) * k,
      y: VIEW.height / 2 - ((q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / vz) * k,
      vz,
    };
  };
  const base = [0, 1, 2].map((m) => f.nucleus[m]! - c[m]!) as V3;
  for (const p of [out.coma, out.dust, out.ion] as Packets[]) {
    for (let i = 0; i < p.count; i++) {
      const q: V3 = [0, 1, 2].map((m) => base[m]! + p.offset[3 * i + m]!) as V3;
      const s = project(q);
      if (!(s.vz > 0)) continue;
      const d = Math.hypot(...q);
      const sigmaRad = p.sigma[i]! / d;
      if (sigmaRad > MAX_SIGMA_RAD) wide++;
      const sigmaPx = Math.max(sigmaRad, MIN_SIGMA_PX * pxAngle) / pxAngle;
      const light = (Math.PI * p.flux[i]! * (AU_KM / d) ** 2 * EXPOSURE) / (pxAngle * pxAngle);
      total += light;
      addSplat(cells, cw, ch, s.x, s.y, sigmaPx, light);
    }
  }
  const nucleus = project(base);
  const rKm = Math.hypot(f.helio[0]!, f.helio[1]!, f.helio[2]!);
  const headKm = headRadiusKm(headMagnitude(HALE_BOPP, rKm));
  const headPx = headKm / Math.hypot(...base) / pxAngle;
  return { cells, total, wide, nucleus, headPx, packets: out };
}

test('a comet’s coma and tails carry the light the model gives them, where it puts it', async ({
  page,
}) => {
  const app = await openComet(page, `?gl=1&${QUERY}`);
  await expectLightAsModelled(page, 'Hale–Bopp, WebGL 2');
  expectNoProblems(app);
});

test('@webgpu a comet’s coma and tails carry the modelled light (WGSL)', async ({ page }) => {
  const app = await openComet(page, `?${QUERY}`);
  const s = await page.evaluate(() => window.__orrery!.store.getState().renderer);
  expect(s?.backend).toBe('webgpu');
  await expectLightAsModelled(page, 'Hale–Bopp, WebGPU');
  expectNoProblems(app);
});

async function expectLightAsModelled(page: Page, label: string) {
  const f = await frameState(page);
  const on = await shoot(page, true);
  const off = await shoot(page, false);
  // The frames must show the instant and pose that were read.
  expect(await frameState(page)).toEqual(f);
  await test.info().attach(label, { body: on, contentType: 'image/png' });
  const m = await measure(page, on, off);
  const p = predict(f, m.cw, m.ch);

  // The layer drew the packets the model gives for this instant.
  const drawn = await page.evaluate(() => {
    const q = window.__orrery!.scene!.comets.packets('hale-bopp')!;
    return { dust: Array.from(q.dust.flux.slice(0, q.dust.count)), ion: q.ion.count };
  });
  // Node's and Chromium's maths libraries may differ in the last bit.
  const twin = p.packets.dust;
  expect(drawn.dust.length).toBe(twin.count);
  const worstRel = drawn.dust.reduce(
    (w, v, k) => Math.max(w, Math.abs(v - twin.flux[k]!) / Math.max(twin.flux[k]!, 1e-300)),
    0,
  );
  expect(worstRel, 'packets drawn vs the twin').toBeLessThan(1e-9);
  expect(drawn.ion).toBe(p.packets.ion.count);
  expect(p.wide, 'packets wider than the shader draws them').toBe(0);

  // Outside the head: cells whose centre is beyond the coma's outer Gaussian (3.5 × R_c/2)
  // and a margin.
  const maskPx = 1.75 * p.headPx + 2 * CELL;
  const keep = (i: number) => {
    const x = ((i % m.cw) + 0.5) * CELL;
    const y = (Math.floor(i / m.cw) + 0.5) * CELL;
    return Math.hypot(x - p.nucleus.x, y - p.nucleus.y) > maskPx;
  };
  let measured = 0;
  let predicted = 0;
  let mx = 0;
  let my = 0;
  let px = 0;
  let py = 0;
  let clipped = 0;
  let peak = 0;
  for (let i = 0; i < m.sums.length; i++) {
    if (!keep(i)) continue;
    const x = ((i % m.cw) + 0.5) * CELL;
    const y = (Math.floor(i / m.cw) + 0.5) * CELL;
    measured += m.sums[i]!;
    predicted += p.cells[i]!;
    mx += m.sums[i]! * x;
    my += m.sums[i]! * y;
    px += p.cells[i]! * x;
    py += p.cells[i]! * y;
    clipped += m.clipped[i]!;
    peak = Math.max(peak, p.cells[i]!);
  }
  // Cell by cell, where a cell holds a fair share of the light.
  const errs: number[] = [];
  for (let i = 0; i < m.sums.length; i++) {
    if (!keep(i) || p.cells[i]! < 0.05 * peak) continue;
    errs.push(Math.abs(m.sums[i]! / p.cells[i]! - 1));
  }
  errs.sort((a, b) => a - b);
  const ratio = measured / predicted;
  const centroid = Math.hypot(mx / measured - px / predicted, my / measured - py / predicted);
  test.info().annotations.push({
    type: label,
    description:
      `outside the head (${maskPx.toFixed(0)} px): measured/model ${ratio.toFixed(4)}, ` +
      `centroid ${centroid.toFixed(3)} px apart, ${errs.length} cells: median ` +
      `${(100 * errs[errs.length >> 1]!).toFixed(2)} %, worst ${(100 * errs[errs.length - 1]!).toFixed(2)} %; ` +
      `${clipped} clipped pixels; ${(predicted / p.total).toFixed(3)} of the light in view`,
  });
  expect(clipped, 'saturated pixels outside the head').toBe(0);
  expect(errs.length, 'cells compared').toBeGreaterThan(100);
  // A few times the errors measured (see the header).
  expect(Math.abs(ratio - 1), 'light outside the head').toBeLessThan(0.02);
  expect(centroid, 'centroid, px').toBeLessThan(1);
  expect(errs[errs.length >> 1]!, 'median cell').toBeLessThan(0.01);
  expect(errs[errs.length - 1]!, 'worst cell').toBeLessThan(0.03);
}
