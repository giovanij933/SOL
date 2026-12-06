/**
 * Labels (render/labels.ts): a body far behind the focused system is not labelled where it
 * falls among the system's moons on screen, and is labelled again once it is clear of them.
 *
 * The README's view of Jupiter's system on 2026-12-05, from 3.2 million km (azimuth −70°,
 * elevation 18°, 1280 × 760): Halley's Comet, some 30 AU beyond, lies on screen between
 * Io's and Europa's orbits.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

test.use({ viewport: { width: 1280, height: 760 } });

const QUERY = '?gl=1&t=2026-12-05T13:00:00Z&focus=jupiter';
const MOONS = ['Io', 'Europa', 'Ganymede', 'Callisto'];

/** The README's direction of view, from `altitudeKm`. */
async function view(page: Page, altitudeKm: number) {
  const v = { altitudeKm, azDeg: -70, elDeg: 18 };
  await page.evaluate((v) => window.__orrery!.camera.setView(v), v);
  await waitFrames(page, 8);
  return page.evaluate(() => {
    const a = window.__orrery!;
    const at = (id: string) => {
      const p = a.scene!.labels.projected[a.world.get(id).index]!;
      return { x: p.x, y: p.y, depth: p.depth, onScreen: p.onScreen };
    };
    return {
      jupiter: at('jupiter'),
      halley: at('halley'),
      moons: ['io', 'europa', 'ganymede', 'callisto'].map(at),
    };
  });
}

const shown = (page: Page) => page.locator('.body-label.is-visible').allTextContents();

test('a far body is not labelled among the focused system’s moons', async ({ page }) => {
  const app = await openApp(page, QUERY);
  await page.evaluate(() => window.__orrery!.clock.pause());

  const near = await view(page, 3.2e6);
  // Halley is on screen, far behind the system, and closer on screen to Jupiter than the
  // outermost moon: the case the rule is for.
  const sep = (p: { x: number; y: number }) =>
    Math.hypot(p.x - near.jupiter.x, p.y - near.jupiter.y);
  expect(near.halley.onScreen).toBe(true);
  expect(near.halley.depth).toBeGreaterThan(100 * near.jupiter.depth);
  expect(sep(near.halley)).toBeLessThan(Math.max(...near.moons.map(sep)));
  const labels = await shown(page);
  for (const moon of MOONS) expect(labels).toContain(moon);
  expect(labels.some((t) => t.startsWith('Halley'))).toBe(false);

  // From 0.5 AU the system is a dot, its moons unlabelled: Halley's label comes back.
  const far = await view(page, 7.5e7);
  expect(far.halley.onScreen).toBe(true);
  await expect.poll(async () => (await shown(page)).some((t) => t.startsWith('Halley'))).toBe(true);
  expectNoProblems(app);
});
