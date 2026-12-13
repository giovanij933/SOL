/**
 * Draws the app's icons (public/icons/*.png) from their SVG sources, with the browser the
 * end-to-end tests use. Run it after changing an SVG: `node scripts/make-icons.ts`.
 *
 * - icon.svg (rounded): the 192 and 512 px icons ("any") and the favicon, used as it is.
 * - icon-maskable.svg (full bleed, everything within the central 80 % circle): the
 *   maskable 512 px icon, and the 180 px icon iOS rounds itself.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = fileURLToPath(new URL('../public/icons/', import.meta.url));

const JOBS: readonly (readonly [source: string, out: string, size: number])[] = [
  ['icon.svg', 'icon-192.png', 192],
  ['icon.svg', 'icon-512.png', 512],
  ['icon-maskable.svg', 'icon-maskable-512.png', 512],
  ['icon-maskable.svg', 'apple-touch-icon.png', 180],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [source, out, size] of JOBS) {
  const svg = readFileSync(dir + source, 'utf8');
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  await page.screenshot({ path: dir + out, omitBackground: true });
  console.log(`${out}: ${size} × ${size}`);
}
await browser.close();
