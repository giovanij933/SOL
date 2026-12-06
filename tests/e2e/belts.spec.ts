/**
 * The belts' dots (render/belts.ts) are drawn where the twin of their GPU propagation
 * (core/belts) puts them. The GPU moves 150 000 orbits in float32 from the shipped files; the
 * test moves the same orbits in float64 and projects them with the camera pose. Two frames,
 * belts on and off, with the exposure held and tone mapping off: their difference is the
 * dots alone. Every isolated dot (no other within ISOLATION_PX) bright enough to measure must
 * have its centroid on its projection.
 *
 * Two views: the whole belt from 9 au, where a pixel spans 1.6 million km, and from inside it,
 * 0.3 au from Ceres, with measured dots from 0.05 au away (a pixel spans 9 000 km there). The
 * interface is hidden: its translucent, blurred bars smear the dots beneath them. Measured on
 * SwiftShader, the same with WebGL 2 and WebGPU: mean 0.015 px, max 0.048 px from 9 au; mean
 * 0.016 px, max 0.044 px inside the belt, over 500 and 830 dots. Before the shader's sines and
 * cosines were polynomials (render/tslMath.ts), SwiftShader's own put dots 0.5 px off on
 * average inside the belt, up to 2 px.
 *
 * The accuracy tests compare the twin itself with JPL (tests/accuracy/belts.test.ts).
 */

import { expect, test, type Page } from '@playwright/test';
import { beltElements, beltPosition, type BeltOrbits } from '@/core/belts';
import { eclipticToIcrf } from '@/core/frames/ecliptic';
import { AU_KM } from '@/core/units/constants';
import { shippedTier } from '../helpers/belts';
import { clearScreen, expectNoProblems, hideInterface, openApp, waitFrames } from './helpers';

type V3 = [number, number, number];

const VIEW = { width: 1200, height: 800 };
test.use({ viewport: VIEW, deviceScaleFactor: 1 });

/** A dot counts as isolated with no other predicted dot this close (CSS px). */
const ISOLATION_PX = 7;
/** Half-size of the box a centroid is taken over (px): the sprite reaches 2.1 px. */
const BOX = 3;
/** Dimmer dots (peak difference, 8-bit) are too quantised to centroid. */
const MIN_PEAK = 40;

const TIERS: BeltOrbits[] = [shippedTier(0), shippedTier(1)];

interface FrameState {
  pose: { position: V3; forward: V3; up: V3; fovY: number };
  tt: { jd1: number; jd2: number };
  /** The Sun's SSB-relative ICRF position, km (the belts hang from it). */
  sun: V3;
}

type View = { altitudeKm: number; elDeg: number; azDeg: number };

/** Open a view with the clock stopped, the belts loaded, exposure held, tone mapping off. */
async function openBelts(page: Page, query: string, view: View) {
  const app = await openApp(page, query);
  await clearScreen(page, { orbits: false, stars: false, belts: true });
  // The bars' translucent, blurred panels would smear the dots beneath them.
  await hideInterface(page);
  await page.evaluate((v) => {
    const a = window.__orrery!;
    a.clock.pause();
    a.camera.setView(v);
    a.engine!.hdr.fixedExposure = 1;
    a.engine!.hdr.dither = false;
    a.engine!.toneMapped = false;
  }, view);
  // The belts are fetched once a view would show them.
  await page.waitForFunction(() => window.__orrery!.scene!.belts.count === 150_000, null, {
    timeout: 60_000,
  });
  await waitFrames(page, 4);
  return app;
}

async function frameState(page: Page): Promise<FrameState> {
  return page.evaluate(() => {
    const a = window.__orrery!;
    const p = a.camera.pose!;
    const s = a.world.get('sun').state;
    return {
      pose: { position: p.position, forward: p.forward, up: p.up, fovY: p.fovY },
      tt: { jd1: a.clock.instant.tt.jd1, jd2: a.clock.instant.tt.jd2 },
      sun: [s[0]!, s[1]!, s[2]!] as V3,
    };
  });
}

async function shoot(page: Page, belts: boolean): Promise<Buffer> {
  await page.evaluate((on) => {
    const a = window.__orrery!;
    const s = a.store.getState();
    a.store.setState({ settings: { ...s.settings, showBelts: on } });
  }, belts);
  await waitFrames(page, 3);
  return page.screenshot();
}

/** Screen x, y (CSS px) and depth (km) of every dot, by the float64 twin. */
function project(f: FrameState): Float64Array {
  const { position: c, forward: fw, up: u, fovY } = f.pose;
  const r: V3 = [
    fw[1] * u[2] - fw[2] * u[1],
    fw[2] * u[0] - fw[0] * u[2],
    fw[0] * u[1] - fw[1] * u[0],
  ];
  const k = VIEW.height / 2 / Math.tan(fovY / 2);
  const n = TIERS.reduce((s, t) => s + t.count, 0);
  const out = new Float64Array(3 * n);
  let j = 0;
  for (const tier of TIERS) {
    const days = f.tt.jd1 - tier.epoch.jd1 + (f.tt.jd2 - tier.epoch.jd2);
    for (let i = 0; i < tier.count; i++, j++) {
      const h = beltPosition(beltElements(tier, i), days);
      const q = eclipticToIcrf([h[0] * AU_KM, h[1] * AU_KM, h[2] * AU_KM]);
      const d = [0, 1, 2].map((m) => q[m]! + f.sun[m]! - c[m]!) as V3;
      const vz = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
      const vx = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
      const vy = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
      out[3 * j] = VIEW.width / 2 + (vx / vz) * k;
      out[3 * j + 1] = VIEW.height / 2 - (vy / vz) * k;
      out[3 * j + 2] = vz;
    }
  }
  return out;
}

/** Dots in front of the camera, on screen, with no other dot within ISOLATION_PX. */
function isolated(p: Float64Array, avoid: { x: number; y: number; r: number }[]) {
  const cell = ISOLATION_PX;
  const grid = new Map<string, number[]>();
  const n = p.length / 3;
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (let i = 0; i < n; i++) {
    if (!(p[3 * i + 2]! > 0)) continue;
    const k = key(p[3 * i]!, p[3 * i + 1]!);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const margin = BOX + ISOLATION_PX;
  const out: { i: number; x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const x = p[3 * i]!;
    const y = p[3 * i + 1]!;
    if (!(p[3 * i + 2]! > 0)) continue;
    if (x < margin || y < margin || x > VIEW.width - margin || y > VIEW.height - margin) continue;
    if (avoid.some((a) => Math.hypot(x - a.x, y - a.y) < a.r)) continue;
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    let alone = true;
    for (let gx = cx - 1; gx <= cx + 1 && alone; gx++) {
      for (let gy = cy - 1; gy <= cy + 1 && alone; gy++) {
        for (const j of grid.get(`${gx},${gy}`) ?? []) {
          if (j !== i && Math.hypot(p[3 * j]! - x, p[3 * j + 1]! - y) < ISOLATION_PX) {
            alone = false;
            break;
          }
        }
      }
    }
    if (alone) out.push({ i, x, y });
  }
  return out;
}

/** Centroid and peak of (on − off) in a box about each point, measured in the page. */
async function measure(page: Page, on: Buffer, off: Buffer, pts: { x: number; y: number }[]) {
  return page.evaluate(
    async ({ a, b, pts, half }) => {
      const load = async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = cv.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0);
        return { w: bmp.width, px: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
      };
      const A = await load(a);
      const B = await load(b);
      return pts.map(({ x, y }) => {
        const x0 = Math.floor(x) - half;
        const y0 = Math.floor(y) - half;
        let sum = 0;
        let sx = 0;
        let sy = 0;
        let peak = 0;
        for (let j = 0; j <= 2 * half; j++) {
          for (let i = 0; i <= 2 * half; i++) {
            const o = 4 * ((y0 + j) * A.w + x0 + i);
            const d = Math.max(
              A.px[o]! - B.px[o]!,
              A.px[o + 1]! - B.px[o + 1]!,
              A.px[o + 2]! - B.px[o + 2]!,
              0,
            );
            peak = Math.max(peak, d);
            sum += d;
            sx += d * (x0 + i + 0.5);
            sy += d * (y0 + j + 0.5);
          }
        }
        return { cx: sx / sum, cy: sy / sum, peak };
      });
    },
    { a: on.toString('base64'), b: off.toString('base64'), pts, half: BOX },
  );
}

/** The frame's isolated, measurable dots: their offsets from prediction, px. */
async function placementErrors(page: Page, label: string) {
  const f = await frameState(page);
  const on = await shoot(page, true);
  const off = await shoot(page, false);
  // The frames must show the instant and pose that were read.
  expect(await frameState(page)).toEqual(f);
  await test.info().attach(label, { body: on, contentType: 'image/png' });
  const p = project(f);
  // The Sun and its glow: the frames saturate there.
  const sunPx = projectPoint(f, f.sun);
  const pts = isolated(p, sunPx ? [{ ...sunPx, r: 60 }] : []);
  const m = await measure(page, on, off, pts);
  const rows = m.map((r, k) => ({ ...r, ...pts[k]! }));
  const errs = rows
    .filter((r) => r.peak >= MIN_PEAK)
    .map((r) => Math.hypot(r.cx - r.x, r.cy - r.y));
  errs.sort((a, b) => a - b);
  const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
  test.info().annotations.push({
    type: label,
    description:
      `${pts.length} isolated dots, ${errs.length} measured: ` +
      `mean ${mean.toFixed(3)} px, median ${errs[errs.length >> 1]?.toFixed(3)} px, ` +
      `max ${errs[errs.length - 1]?.toFixed(3)} px`,
  });
  return { errs, mean, isolated: pts.length };
}

function projectPoint(f: FrameState, q: V3): { x: number; y: number } | null {
  const { position: c, forward: fw, up: u, fovY } = f.pose;
  const r: V3 = [
    fw[1] * u[2] - fw[2] * u[1],
    fw[2] * u[0] - fw[0] * u[2],
    fw[0] * u[1] - fw[1] * u[0],
  ];
  const d = [0, 1, 2].map((m) => q[m]! - c[m]!) as V3;
  const vz = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
  if (vz <= 0) return null;
  const k = VIEW.height / 2 / Math.tan(fovY / 2);
  return {
    x: VIEW.width / 2 + ((d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / vz) * k,
    y: VIEW.height / 2 - ((d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / vz) * k,
  };
}

/** The bounds: a few times the measured errors (see the header). */
function expectPlaced(r: { errs: number[]; mean: number }): void {
  expect(r.errs.length, 'isolated dots measured').toBeGreaterThan(200);
  expect(r.mean, 'mean offset, px').toBeLessThan(0.05);
  expect(r.errs[r.errs.length - 1], 'largest offset, px').toBeLessThan(0.15);
}

const FROM_9_AU: View = { altitudeKm: 1.35e9, elDeg: 35, azDeg: -100 };

test('belt dots are drawn where the float64 twin puts them: the whole belt from 9 au', async ({
  page,
}) => {
  const app = await openBelts(page, '?gl=1&t=2026-12-06T00:00:00Z&focus=sun&scale=true', FROM_9_AU);
  expectPlaced(await placementErrors(page, 'from 9 au'));
  expectNoProblems(app);
});

test('belt dots are drawn where the float64 twin puts them: inside the belt', async ({ page }) => {
  const app = await openBelts(page, '?gl=1&t=2026-12-06T00:00:00Z&focus=ceres&scale=true', {
    altitudeKm: 4.5e7,
    elDeg: 10,
    azDeg: 40,
  });
  expectPlaced(await placementErrors(page, 'from inside the belt'));
  expectNoProblems(app);
});

test('@webgpu belt dots are drawn where the float64 twin puts them (WGSL)', async ({ page }) => {
  const app = await openBelts(page, '?t=2026-12-06T00:00:00Z&focus=sun&scale=true', FROM_9_AU);
  const s = await page.evaluate(() => window.__orrery!.store.getState().renderer);
  expect(s?.backend).toBe('webgpu');
  expectPlaced(await placementErrors(page, 'from 9 au, WebGPU'));
  expectNoProblems(app);
});

test('the belts are not fetched while the view stays near a body', async ({ page }) => {
  const app = await openApp(page, '?gl=1&t=2026-12-06T00:00:00Z');
  await waitFrames(page, 10);
  const s = await page.evaluate(() => {
    const a = window.__orrery!;
    return { count: a.scene!.belts.count, visible: a.scene!.belts.group.visible };
  });
  expect(s).toEqual({ count: 0, visible: false });
  const fetched = await page.evaluate(() =>
    performance.getEntriesByType('resource').some((r) => r.name.includes('belts-')),
  );
  expect(fetched).toBe(false);
  expectNoProblems(app);
});
