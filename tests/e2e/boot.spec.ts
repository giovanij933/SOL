/**
 * The start-up screen (index.html): it gives way to the interface, and it turns the failures
 * that would otherwise leave a blank page into a message.
 */

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const T = 't=2026-12-05T13:00:00Z';

test.use({ viewport: { width: 1000, height: 700 } });

const boot = (page: Page) => page.locator('#boot');

test('gives way to the interface once it is up', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  await expect(boot(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
  expectNoProblems(app);
});

test('explains a host that serves the source files instead of the build', async ({ page }) => {
  // What GitHub Pages publishes when its source is the branch: index.html as it is in the
  // repository, whose entry point (/src/main.tsx) only exists in the dev server.
  const source = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  await page.route(
    (url) => url.pathname === '/',
    (route) => route.fulfill({ body: source, contentType: 'text/html' }),
  );
  await page.route('**/src/main.tsx', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await expect(boot(page)).toBeVisible();
  await expect(page.locator('#boot-msg')).toHaveText(
    'This address serves Orrery’s source files, not the built app.',
  );
  await expect(page.locator('#boot-fix')).toContainText('set Source to “GitHub Actions”');
  await expect(page.locator('#boot-env')).toContainText('Build none (source files)');
});

test('reports an error that stops the start', async ({ page }) => {
  await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
    const response = await route.fetch();
    const body = `throw new Error('Simulated start-up failure');\n${await response.text()}`;
    await route.fulfill({ response, body });
  });
  await page.goto(`/?gl=1&${T}`);
  await expect(page.locator('#boot-msg')).toHaveText('Orrery stopped while starting.');
  await expect(page.locator('#boot-detail')).toContainText('Simulated start-up failure');
  await expect(page.locator('#boot-env')).toContainText(/Build \d+\.\d+\.\d+/);
});

test('reports an error that unmounts the interface', async ({ page }) => {
  await openApp(page, `?gl=1&${T}`);
  await expect(boot(page)).toBeHidden();
  // A store state the interface cannot render: React unmounts the whole tree.
  await page.evaluate(() => window.__orrery!.store.setState({ panels: null }));
  await expect(page.locator('#boot-msg')).toHaveText('Orrery stopped with an error.');
  await expect(page.locator('#boot-detail')).toContainText('TypeError');
});
