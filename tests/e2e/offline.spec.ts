/**
 * Installable, and offline after the first visit. The service worker (vite.config.ts)
 * keeps the code, the data, every body's first map and DE440's chunk for the present decade
 * at install, and larger maps and other decades as they are used; with the network gone a
 * reload boots and draws, finds a city, computes the Today report and places today's Moon
 * from DE440 and Ceres from JPL Horizons (the small bodies' present decade is kept at install
 * too). JPL's moons for the decade the first visit used are kept once the worker is ready
 * (app/pwa.ts), and serve the reload.
 */

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

// DE440's chunks kept at install: the one that holds the build's date (the build is made just
// before the tests), and its neighbour within 2 % of an edge (vite.config.ts).
const de440 = JSON.parse(
  readFileSync(new URL('../../public/data/de440/manifest.json', import.meta.url), 'utf8'),
) as { spanDays: number; chunks: { file: string; startJd: number; endJd: number }[] };
const jdNow = Date.now() / 86_400_000 + 2440587.5;
// Likewise the small bodies' (data/smallbodies/, the same layout of decades).
const sb = JSON.parse(
  readFileSync(new URL('../../public/data/smallbodies/manifest.json', import.meta.url), 'utf8'),
) as typeof de440;
const presentSb = sb.chunks
  .filter((c) => c.startJd <= jdNow + 0.02 * sb.spanDays)
  .filter((c) => jdNow - 0.02 * sb.spanDays < c.endJd)
  .map((c) => `/data/smallbodies/${c.file}`);
const presentChunks = de440.chunks
  .filter((c) => c.startJd <= jdNow + 0.02 * de440.spanDays)
  .filter((c) => jdNow - 0.02 * de440.spanDays < c.endJd)
  .map((c) => `/data/de440/${c.file}`);

// The other specs block the worker (playwright.config.ts).
test.use({
  serviceWorkers: 'allow',
  viewport: { width: 1024, height: 640 },
  timezoneId: 'Europe/Paris',
});

interface Manifest {
  name: string;
  display: string;
  start_url: string;
  icons: { src: string; sizes: string; purpose: string }[];
}

test('installable; after the first visit it works offline', async ({ page, context }) => {
  const app = await openApp(page, '?gl=1&t=2026-12-13T21:00:00Z');

  // The worker stores what it keeps before it activates, then takes the page over.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 60_000,
  });
  const storedPaths = () =>
    page.evaluate(async () => {
      const paths: string[] = [];
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        for (const r of await cache.keys()) paths.push(`${key} ${new URL(r.url).pathname}`);
      }
      return paths;
    });
  const stored = (await storedPaths()).map((p) => p.split(' ')[1]);
  expect(stored).toEqual(
    expect.arrayContaining([
      '/index.html',
      '/manifest.webmanifest',
      '/icons/icon.svg',
      '/data/stars-0.bin',
      '/data/sky-earth.bin',
      '/data/cities.json',
      '/textures/manifest.json',
      '/textures/earth-1024.jpg',
      '/textures/saturn-1024.jpg',
      '/textures/saturn-rings-2048.png',
      '/data/de440/manifest.json',
    ]),
  );
  // DE440: the present decade, and no other, at install.
  expect([...new Set(stored.filter((p) => /^\/data\/de440\/de440-\d+\.bin$/.test(p!)))]).toEqual(
    presentChunks,
  );
  // The asteroids' and comets' chunk for the present decade, and no other, at install.
  expect([...new Set(stored.filter((p) => /^\/data\/smallbodies\/sb-\d+\.bin$/.test(p!)))]).toEqual(
    presentSb,
  );
  // The interface's own fonts.
  expect(
    stored.filter((p) => /^\/assets\/ibm-plex-sans-latin-wght-.*\.woff2$/.test(p!)),
  ).toHaveLength(1);
  // The moons' chunk the first visit loaded (2026: chunk 17), fetched before the worker took
  // the page over, is put in the moons' cache when the worker is ready: none other.
  await expect
    .poll(async () => (await storedPaths()).filter((p) => p.includes('/data/moons/moons-')))
    .toEqual([expect.stringMatching(/^orrery-moons-[0-9a-f]{12} \/data\/moons\/moons-17\.bin$/)]);
  // Likewise the small bodies' (app/pwa.ts), though the install keeps the present decade's:
  // a first visit through a link to another decade keeps that one.
  await expect
    .poll(async () => (await storedPaths()).filter((p) => p.startsWith('orrery-sb-')))
    .toEqual([expect.stringMatching(/^orrery-sb-[0-9a-f]{12} \/data\/smallbodies\/sb-17\.bin$/)]);
  // Larger maps only once they are used: then they are kept, in a cache named after the maps.
  expect(stored).not.toContain('/textures/mercury-2048.jpg');
  expect(await page.evaluate(() => fetch('/textures/mercury-2048.jpg').then((r) => r.ok))).toBe(
    true,
  );
  await expect
    .poll(storedPaths)
    .toContainEqual(
      expect.stringMatching(/^orrery-maps-[0-9a-f]{12} \/textures\/mercury-2048\.jpg$/),
    );

  // What Chrome checks before it offers to install. A Playwright context is like an
  // incognito window, which Chrome never installs from: that is the one complaint allowed.
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
    installabilityErrors: { errorId: string }[];
  };
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual(
    [],
  );
  const { errors } = (await cdp.send('Page.getAppManifest')) as { errors: unknown[] };
  expect(errors).toEqual([]);
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    return (await (await fetch(link!.href)).json()) as Manifest;
  });
  expect(manifest).toMatchObject({ name: 'Orrery', display: 'standalone', start_url: '.' });
  expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual([
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
  ]);

  // Offline, truly: what the worker did not keep cannot be fetched; what it kept can.
  await context.setOffline(true);
  const fetches = (url: string) =>
    page.evaluate(
      (u) =>
        fetch(u).then(
          (r) => r.ok,
          () => false,
        ),
      url,
    );
  expect(await fetches(`/not-kept-${Date.now()}`)).toBe(false);
  expect(await fetches('/textures/mercury-2048.jpg')).toBe(true);

  // A reload: the page, the code and the data come from the worker.
  await page.reload();
  await waitFrames(page, 3, 90_000);
  await page.waitForFunction(() => window.__orrery?.scene?.skyTablesSettled === true, null, {
    timeout: 60_000,
  });
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await expect
    .poll(() => page.evaluate(() => window.__orrery!.scene!.textures.loadedWidth('earth')))
    .toBeGreaterThanOrEqual(1024);

  // The city list, from the worker's store.
  await page.getByTestId('clock-place').click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('combobox', { name: 'Search cities' }).fill('wien');
  await expect(picker.getByRole('option').first()).toContainText('Vienna');
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();

  // The Today report, from the events worker the service worker kept.
  await page.keyboard.press('t');
  await expect(page.getByTestId('today-planet-saturn')).toBeVisible({ timeout: 60_000 });
  // Today's Moon from DE440: the present decade's chunk came with the install.
  await page.evaluate(() => {
    const a = window.__orrery!;
    a.jumpTo(a.clock.instant.plusSeconds((Date.now() - a.clock.instant.toUnixMs()) / 1000));
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const a = window.__orrery!;
        return a.world.ephemeris.sourceOf('moon', a.clock.instant.tdb).provider;
      }),
    )
    .toBe('de440');
  // Ceres from JPL Horizons today: the present decade's chunk came with the install.
  expect(
    await page.evaluate(() => {
      const a = window.__orrery!;
      return a.world.ephemeris.sourceOf('ceres', a.clock.instant.tdb).provider;
    }),
  ).toBe('jpl-small-bodies');
  // Titan from JPL's ephemerides, from the chunk the first visit kept (the view's date).
  await page.evaluate(() => {
    const a = window.__orrery!;
    a.jumpTo(a.clock.instant.plusSeconds(-86_400 * 7));
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const a = window.__orrery!;
        return a.world.ephemeris.sourceOf('titan', a.clock.instant.tdb).provider;
      }),
    )
    .toBe('jpl-moons');
  // The failed loads allowed: the test's own, of a file never kept, and maps wider than
  // those kept at install (1024 px), which the app asks for when a body is large on screen
  // and, offline, never had (render/textures.ts falls back to the widest it holds; the
  // browser still logs the failed fetch). How large Earth is drawn here follows the date:
  // readable scale sizes it by where the Moon is (ADR-0008), so on some days it wants them.
  const neverKept = /\/not-kept-|\/textures\/[a-z-]+-(2048|4096|8192)\.jpg/;
  expectNoProblems({ problems: app.problems.filter((p) => !neverKept.test(p)) });
});
