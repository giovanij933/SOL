/**
 * Precision: nothing jitters from a metre above a surface to 100 AU away (ADR-0002).
 *
 * Time runs at its real rate during each test, so every frame moves the camera thousands of
 * kilometres through the ICRF (Earth orbits at 30 km/s) while it stays locked 1 m above the
 * ground. Any float32 rounding of world positions (Earth's centre is 6371 km from the camera:
 * a float32 step there is ~0.5 m) would make the horizon jump by pixels; the float64
 * floating origin keeps it still to a small fraction of a pixel. Runs in both depth modes.
 */

import { expect, test, type Page } from '@playwright/test';
import {
  clearScreen,
  decode,
  expectNoProblems,
  horizonRow,
  openApp,
  settleExposure,
  standOnSurface,
  waitFrames,
} from './helpers';

const VIEW = { width: 1200, height: 800 };
const T = 't=2026-12-05T13:00:00Z';

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

const REGION = { x: 300, y: 330, w: 600, h: 160 };

/** Horizon row (CSS px from the top) in the next frame. */
async function horizonNow(page: Page, attach = false): Promise<number> {
  const png = await page.screenshot();
  if (attach) await test.info().attach('view', { body: png, contentType: 'image/png' });
  const h = horizonRow(await decode(page, png, REGION), 130);
  expect(h.columns, 'horizon found in most sampled columns').toBeGreaterThan(150);
  return REGION.y + h.mean;
}

/** Horizon row in 4 frames, with time running. */
async function horizonOverFrames(page: Page): Promise<number[]> {
  const rows: number[] = [];
  for (let i = 0; i < 4; i++) {
    await waitFrames(page, 3);
    rows.push(await horizonNow(page, i === 0));
  }
  test.info().annotations.push({
    type: 'horizon rows (px)',
    description: rows.map((r) => r.toFixed(4)).join(', '),
  });
  return rows;
}

/**
 * Positive control: the measurement must see a sub-pixel move, or "holds still" means
 * nothing. Tilting the view 0.04° further down raises the horizon by 0.64 px (50° over
 * 800 px). A level horizon is antialiased in quarter-pixel steps (4× MSAA), so the reading
 * resolves about a third of a pixel. Measured: 0.04° reads 0.63 px above Earth (the sky's
 * own antialiasing is continuous) and 0.82 px above Eris (airless: quarter steps only);
 * 0.02° (0.32 px) reads 0.15 px above Earth.
 */
async function expectSeesSubpixelMove(page: Page, still: number): Promise<void> {
  await page.evaluate(() => window.__orrery!.camera.setView({ tiltDeg: 89.96 }));
  await waitFrames(page, 3);
  const moved = still - (await horizonNow(page));
  test
    .info()
    .annotations.push({ type: 'control: 0.64 px move reads (px)', description: moved.toFixed(4) });
  expect(moved).toBeGreaterThan(0.3);
  expect(moved).toBeLessThan(1);
}

for (const depth of ['reversed-z', 'logarithmic'] as const) {
  const depthQuery = depth === 'logarithmic' ? '&depth=log' : '';

  test.describe(`precision, ${depth} depth`, () => {
    test('1 m above Earth: the horizon holds still while Earth moves 30 km/s', async ({ page }) => {
      // The sky fills the view and is ray-marched per pixel: about 2.4 s a frame on the
      // software renderer CI uses (about 1.2 s without it), so this test gets the slow budget.
      test.slow();
      const app = await openApp(page, `?gl=1&${T}&focus=earth${depthQuery}`);
      expect(await page.evaluate(() => window.__orrery!.store.getState().renderer?.depth)).toBe(
        depth,
      );
      await clearScreen(page);
      await standOnSurface(page, 'earth');
      await waitFrames(page, 6);
      const rows = await horizonOverFrames(page);
      const spread = Math.max(...rows) - Math.min(...rows);
      expect(spread, `horizon rows ${rows.map((r) => r.toFixed(3)).join(', ')}`).toBeLessThan(0.1);
      // At 1 m the horizon dips 0.03° below level (≈ 0.5 px); the geocentric "up" of the
      // camera differs from the geodetic normal by up to 0.19°. Either way: near the centre.
      expect(Math.abs(rows[0]! - VIEW.height / 2)).toBeLessThan(4);
      await expectSeesSubpixelMove(page, rows[3]!);
      expectNoProblems(app);
    });

    test('1 m above Eris, 96 AU from the Sun: the horizon holds still', async ({ page }) => {
      const app = await openApp(page, `?gl=1&${T}&focus=eris${depthQuery}`);
      await clearScreen(page);
      await standOnSurface(page, 'eris');
      await waitFrames(page, 6);
      const rows = await horizonOverFrames(page);
      const spread = Math.max(...rows) - Math.min(...rows);
      expect(spread, `horizon rows ${rows.map((r) => r.toFixed(3)).join(', ')}`).toBeLessThan(0.1);
      expect(Math.abs(rows[0]! - VIEW.height / 2)).toBeLessThan(4);
      await expectSeesSubpixelMove(page, rows[3]!);
      expectNoProblems(app);
    });

    test('100 AU out: orbits and planets are drawn and stay still', async ({ page }) => {
      const app = await openApp(page, `?gl=1&${T}&focus=sun${depthQuery}`);
      await clearScreen(page, { orbits: true });
      await page.evaluate(() =>
        window.__orrery!.camera.setView({ altitudeKm: 1.496e10, elDeg: 30, azDeg: -100 }),
      );
      // Coming from Earth, the exposure brightens the stars for a second or two: let it.
      await settleExposure(page);
      await waitFrames(page, 4);
      const region = { x: 200, y: 150, w: 800, h: 500 };
      const frames = [];
      for (let i = 0; i < 3; i++) {
        await waitFrames(page, 3);
        frames.push(await decode(page, await page.screenshot(), region));
      }
      // Something is drawn (the orbits of the planets), so the comparison is not vacuous.
      const lit = frames[0]!.value.filter((v) => v > 40).length;
      expect(lit).toBeGreaterThan(2000);
      // And it does not move: almost no pixel changes between frames.
      for (let i = 1; i < frames.length; i++) {
        let changed = 0;
        const a = frames[i - 1]!.value;
        const b = frames[i]!.value;
        for (let k = 0; k < a.length; k++) if (Math.abs(a[k]! - b[k]!) > 24) changed++;
        expect(changed / a.length).toBeLessThan(0.0005);
      }
      expectNoProblems(app);
    });
  });
}
