/**
 * Installable, and offline after the first visit. The service worker (vite.config.ts)
 * keeps the code, the data and every body's first map at install, and larger maps as they
 * are used; with the network gone a reload boots and draws, finds a city and computes the
 * Today report.
 */

import { expect, test } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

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
    ]),
  );
  // The interface's own fonts.
  expect(
    stored.filter((p) => /^\/assets\/ibm-plex-sans-latin-wght-.*\.woff2$/.test(p!)),
  ).toHaveLength(1);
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
  // The one failed load is the test's own, of a file never kept.
  expectNoProblems({ problems: app.problems.filter((p) => !p.includes('/not-kept-')) });
});
