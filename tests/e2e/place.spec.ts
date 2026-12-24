/**
 * The observer's place: a first guess from the device's time zone, a city from the offline
 * list, the device's own position, or coordinates typed in; kept across visits, and the
 * clock's local time follows it.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const T = 't=2026-12-11T19:00:00Z';

test.use({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Paris' });

const place = (page: Page) => page.evaluate(() => window.__orrery!.store.getState().place);

async function openPicker(page: Page) {
  await page.getByTestId('clock-place').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('guesses the place from the time zone and keeps local time there', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  await expect(page.getByTestId('clock-place')).toHaveText('Paris');
  await expect(page.getByText('· set your place')).toBeVisible();
  // 19:00 UTC is 20:00 in Paris in December.
  await expect(page.locator('.clock-local')).toContainText(/2026-12-11 20:0\d/);
  expect(await place(page)).toMatchObject({ source: 'zone', timeZone: 'Europe/Paris' });
  expectNoProblems(app);
});

test('a city from the list, found by another name, kept after a reload', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const dialog = await openPicker(page);
  await dialog.getByRole('combobox', { name: 'Search cities' }).fill('wien');
  const first = dialog.getByRole('option').first();
  await expect(first).toContainText('Vienna');
  await expect(first).toContainText('“Wien”');
  await expect(first).toContainText('Austria');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('clock-place')).toHaveText('Vienna');
  await expect(page.getByText('· set your place')).toBeHidden();
  expect(await place(page)).toMatchObject({
    name: 'Vienna',
    detail: 'Austria',
    timeZone: 'Europe/Vienna',
    source: 'city',
  });

  await page.reload();
  await page.waitForFunction(() => (window.__orrery?.frames ?? 0) > 2, null, { timeout: 90_000 });
  await expect(page.getByTestId('clock-place')).toHaveText('Vienna');
  expectNoProblems(app);
});

test('narrows a search by US state', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const dialog = await openPicker(page);
  await dialog.getByRole('combobox', { name: 'Search cities' }).fill('springfield, mo');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await dialog.getByRole('option').click();
  expect(await place(page)).toMatchObject({
    name: 'Springfield',
    detail: 'Missouri, United States',
    timeZone: 'America/Chicago',
  });
  // 19:00 UTC is 13:00 in Missouri in December.
  await expect(page.locator('.clock-local')).toContainText(/2026-12-11 13:0\d/);
  expectNoProblems(app);
});

test.describe('the device’s position', () => {
  test.use({ timezoneId: 'Atlantic/Reykjavik' });

  test('is rounded to about a kilometre and named after the nearest city', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 64.146582, longitude: -21.942635 });
    const app = await openApp(page, `?gl=1&${T}`);
    await page.keyboard.press('p');
    await page.getByRole('button', { name: 'Use my location' }).click();
    await expect(page.getByTestId('clock-place')).toHaveText('My location');
    expect(await place(page)).toMatchObject({
      latDeg: 64.15,
      lonDeg: -21.94,
      detail: 'near Reykjavík, Iceland',
      timeZone: 'Atlantic/Reykjavik',
      source: 'device',
    });
    expectNoProblems(app);
  });

  test('says what to do when location access is refused', async ({ page, context }) => {
    await context.clearPermissions();
    const app = await openApp(page, `?gl=1&${T}`);
    const dialog = await openPicker(page);
    await dialog.getByRole('button', { name: 'Use my location' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Location access is off');
    expect((await place(page)).source).toBe('zone');
    expectNoProblems(app);
  });
});

test('coordinates typed in take the nearest city’s time zone', async ({ page }) => {
  // Five fields typed into while the scene draws behind the dialog: 2.8 of its 3 minutes on
  // a slow GitHub runner (2026-12-24).
  test.slow();
  const app = await openApp(page, `?gl=1&${T}`);
  const dialog = await openPicker(page);
  await dialog.getByRole('button', { name: 'Enter coordinates' }).click();
  const submit = dialog.getByRole('button', { name: 'Use these coordinates' });
  await expect(submit).toBeDisabled();

  await dialog.getByLabel('Latitude').fill('95');
  await expect(dialog.getByLabel('Latitude')).toHaveAttribute('aria-invalid', 'true');

  // A pair pasted as map sites copy it fills both fields.
  await dialog.getByLabel('Latitude').fill('-33.8568, 151.2153');
  await expect(dialog.getByLabel('Latitude')).toHaveValue('-33.8568');
  await expect(dialog.getByLabel('Longitude')).toHaveValue('151.2153');
  await expect(dialog.getByLabel('Time zone')).toHaveValue('Australia/Sydney');
  await dialog.getByLabel('Height (m)').fill('5');
  await dialog.getByLabel('Name').fill('Sydney Opera House');
  await submit.click();

  await expect(page.getByTestId('clock-place')).toHaveText('Sydney Opera House');
  expect(await place(page)).toMatchObject({
    latDeg: -33.8568,
    lonDeg: 151.2153,
    heightM: 5,
    timeZone: 'Australia/Sydney',
    source: 'manual',
  });
  expect((await place(page)).detail).toMatch(/^near Sydney/);
  // 19:00 UTC on 11 December is 06:00 on the 12th in Sydney (UTC+11 in summer).
  await expect(page.locator('.clock-local')).toContainText(/2026-12-12 06:0\d/);
  expectNoProblems(app);
});
