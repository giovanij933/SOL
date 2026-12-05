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
  standOnSurface,
  waitFrames,
} from './helpers';

const VIEW = { width: 1200, height: 800 };
const T = 't=2026-12-05T13:00:00Z';

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

/** Horizon row (CSS px from the top) in 4 frames, with time running. */
async function horizonOverFrames(page: Page): Promise<number[]> {
  const region = { x: 300, y: 330, w: 600, h: 160 };
  const rows: number[] = [];
  for (let i = 0; i < 4; i++) {
    await waitFrames(page, 3);
    const png = await page.screenshot();
    if (i === 0) await test.info().attach('view', { body: png, contentType: 'image/png' });
    const h = horizonRow(await decode(page, png, region), 130);
    expect(h.columns, 'horizon found in most sampled columns').toBeGreaterThan(150);
    rows.push(region.y + h.mean);
  }
  test
    .info()
    .annotations.push({
      type: 'horizon rows (px)',
      description: rows.map((r) => r.toFixed(4)).join(', '),
    });
  return rows;
}

for (const depth of ['reversed-z', 'logarithmic'] as const) {
  const depthQuery = depth === 'logarithmic' ? '&depth=log' : '';

  test.describe(`precision, ${depth} depth`, () => {
    test('1 m above Earth: the horizon holds still while Earth moves 30 km/s', async ({ page }) => {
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
      expectNoProblems(app);
    });

    test('100 AU out: orbits and planets are drawn and stay still', async ({ page }) => {
      const app = await openApp(page, `?gl=1&${T}&focus=sun${depthQuery}`);
      await clearScreen(page, { orbits: true });
      await page.evaluate(() =>
        window.__orrery!.camera.setView({ altitudeKm: 1.496e10, elDeg: 30, azDeg: -100 }),
      );
      await waitFrames(page, 8);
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
