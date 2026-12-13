/**
 * Body maps are filtered when magnified, on both back-ends. A coarse checkerboard stands in
 * for Mercury's map (as exposure.spec.ts substitutes flat maps), seen so close that each
 * square spans about a hundred pixels. Filtered, neighbouring pixels differ by a few levels;
 * point-sampled, the squares' edges are steps of a hundred levels and more. WebGPU drew every
 * map that replaced a 1 × 1 placeholder that way until the placeholders took the maps'
 * sampler settings (render/textures.ts, `mapPlaceholder`).
 */

import { expect, test, type Page } from '@playwright/test';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  settleExposure,
  waitFrames,
} from './helpers';

const T = 't=2026-12-13T12:00:00Z';
const VIEW = { width: 960, height: 640 };
/** The squares' two shades (sRGB) and the map's size in texels. */
const DARK = 60;
const LIGHT = 190;
const MAP = { width: 64, height: 32 };
/**
 * Largest step allowed between neighbouring pixels (8-bit levels). Filtered, a square's edge
 * is spread over about a hundred pixels (some 3 levels each at the dark end); point-sampled,
 * it is one step of some 100 levels.
 */
const MAX_STEP = 30;

test.use({ viewport: VIEW, deviceScaleFactor: 1, serviceWorkers: 'block' });

const decodeSrgb = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Serve the checkerboard for every file of Mercury's map, and a manifest that says so. */
async function checkerMap(page: Page): Promise<{ served: number }> {
  await page.goto('about:blank');
  const png = await page.evaluate(
    ({ map, dark, light }) => {
      const c = document.createElement('canvas');
      c.width = map.width;
      c.height = map.height;
      const g = c.getContext('2d')!;
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const v = (x + y) % 2 === 0 ? dark : light;
          g.fillStyle = `rgb(${v}, ${v}, ${v})`;
          g.fillRect(x, y, 1, 1);
        }
      }
      return c.toDataURL('image/png').split(',')[1]!;
    },
    { map: MAP, dark: DARK, light: LIGHT },
  );
  const body = Buffer.from(png, 'base64');
  const count = { served: 0 };
  await page.route('**/textures/mercury-*.jpg', async (route) => {
    count.served++;
    await route.fulfill({ body, contentType: 'image/png' });
  });
  await page.route('**/textures/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as {
      textures: Record<string, { files: { meanLuminance?: number }[] }>;
    };
    const mean = (decodeSrgb(DARK) + decodeSrgb(LIGHT)) / 2;
    for (const file of manifest.textures.mercury!.files) file.meanLuminance = mean;
    await route.fulfill({ response, json: manifest });
  });
  return count;
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}a magnified map is filtered, not point-sampled`, async ({ page }) => {
    const map = await checkerMap(page);
    const app = await openApp(page, `?${gl}${T}&focus=mercury&scale=true`);
    await clearScreen(page, { orbits: false, stars: false });
    await hideInterface(page);
    // 1500 km above the sunlit side: a square (240 km) spans about 120 pixels below.
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      a.camera.frameSunlit(10, 0);
      a.camera.setView({ altitudeKm: 1500 });
      a.engine!.hdr.dither = false;
    });
    await page.waitForFunction(() => window.__orrery!.scene!.textures.loadedWidth('mercury') > 0);
    await waitFrames(page, 3);
    await settleExposure(page);
    expect(map.served, 'the checkerboard was served').toBeGreaterThan(0);
    const png = await page.screenshot();
    await test.info().attach('map', { body: png, contentType: 'image/png' });
    // The middle of the view: all surface, clear of the limb.
    const box = { x: 280, y: 170, w: 400, h: 300 };
    const img = await decode(page, png, box);
    let step = 0;
    let lo = 255;
    let hi = 0;
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const at = 3 * (y * box.w + x);
        const v = img.rgb[at + 1]!;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        if (x > 0) step = Math.max(step, Math.abs(v - img.rgb[at - 3 + 1]!));
        if (y > 0) step = Math.max(step, Math.abs(v - img.rgb[at - 3 * box.w + 1]!));
      }
    }
    test.info().annotations.push({
      type: 'map filtering',
      description: `largest step ${step} levels across a range of ${lo}–${hi}`,
    });
    expect(hi - lo, 'the squares are in view').toBeGreaterThan(60);
    expect(step).toBeLessThanOrEqual(MAX_STEP);
    expectNoProblems(app);
  });

  // A body without a map is drawn with the white placeholder for good, times its catalogue
  // colour. With a mipmapped filter, a texture lacking mipmaps would sample black on WebGL 2;
  // a 1 × 1 one has none to lack.
  test(`${tag}a body without a map is drawn in its catalogue colour`, async ({ page }) => {
    const app = await openApp(page, `?${gl}${T}&focus=ceres&scale=true`);
    await clearScreen(page, { orbits: false, stars: false });
    await hideInterface(page);
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      a.camera.frameSunlit(10, 0);
      a.camera.setView({ altitudeKm: a.world.get('ceres').meanRadiusKm * 3 });
      a.engine!.hdr.dither = false;
    });
    await waitFrames(page, 3);
    await settleExposure(page);
    const png = await page.screenshot();
    await test.info().attach('ceres', { body: png, contentType: 'image/png' });
    const box = { x: VIEW.width / 2 - 50, y: VIEW.height / 2 - 50, w: 100, h: 100 };
    const img = await decode(page, png, box);
    const mean = [0, 1, 2].map((c) => {
      let sum = 0;
      for (let i = c; i < img.rgb.length; i += 3) sum += img.rgb[i]!;
      return sum / (img.rgb.length / 3);
    });
    test.info().annotations.push({
      type: 'Ceres',
      description: `mean ${mean.map((v) => v.toFixed(1)).join(', ')}`,
    });
    expect(Math.min(...mean), 'the disk is lit, not black').toBeGreaterThan(40);
    expectNoProblems(app);
  });
}
