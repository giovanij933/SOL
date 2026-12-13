/**
 * The WebGPU path (WGSL shaders, reversed-Z with a float depth buffer). Tagged @webgpu: runs
 * only in the `webgpu` project, whose browser can present a WebGPU canvas under SwiftShader.
 */

import { expect, test } from '@playwright/test';
import {
  clearScreen,
  decode,
  expectNoProblems,
  horizonRow,
  openApp,
  standOnSurface,
  waitFrames,
} from './helpers';

const VIEW = { width: 960, height: 640 };
test.use({ viewport: VIEW, deviceScaleFactor: 1 });

test('@webgpu boots on WebGPU and draws Earth', async ({ page }) => {
  const app = await openApp(page, '?t=2026-12-05T13:00:00Z', 2);
  const s = await page.evaluate(() => window.__orrery!.store.getState());
  expect(s.fatal).toBeNull();
  expect(s.renderer).toEqual({ backend: 'webgpu', depth: 'reversed-z' });
  await clearScreen(page);
  await waitFrames(page, 2);
  const png = await page.screenshot();
  await test.info().attach('earth', { body: png, contentType: 'image/png' });
  // Earth's sunlit disk fills the centre of the default view.
  const img = await decode(page, png, {
    x: VIEW.width / 2 - 20,
    y: VIEW.height / 2 - 20,
    w: 40,
    h: 40,
  });
  const lit = img.value.filter((v) => v > 30).length / img.value.length;
  expect(lit).toBeGreaterThan(0.9);
  expectNoProblems(app);
});

test('@webgpu 1 m above Earth: the horizon holds still', async ({ page }) => {
  // The sky fills the view and is ray-marched per pixel: on WebGPU under SwiftShader this
  // takes about three minutes, the default budget, so it gets the slow one (as in
  // precision.spec.ts).
  test.slow();
  const app = await openApp(page, '?t=2026-12-05T13:00:00Z', 2);
  await clearScreen(page);
  await standOnSurface(page, 'earth');
  await waitFrames(page, 3);
  const region = { x: 240, y: 250, w: 480, h: 140 };
  const rows: number[] = [];
  for (let i = 0; i < 3; i++) {
    await waitFrames(page, 2);
    const h = horizonRow(await decode(page, await page.screenshot(), region), 110);
    expect(h.columns).toBeGreaterThan(120);
    rows.push(region.y + h.mean);
  }
  test.info().annotations.push({
    type: 'horizon rows (px)',
    description: rows.map((r) => r.toFixed(4)).join(', '),
  });
  expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(0.1);
  expect(Math.abs(rows[0]! - VIEW.height / 2)).toBeLessThan(4);
  expectNoProblems(app);
});
