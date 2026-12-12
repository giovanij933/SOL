/**
 * The Today tab: the Sun, the Moon and the planets for the observer's place and day,
 * computed in the events worker; events that move the clock; planets that fly the view.
 *
 * The times are the events engine's, which tests/accuracy/events.test.ts checks against the
 * US Naval Observatory; here they show that the tab gives them for the right place, day and
 * zone, rounded to the minute as almanacs round. For the guessed Paris (48.853° N, 2.349° E)
 * on 11 December 2026 the engine puts sunrise at 07:33:46 UTC and sunset at 15:53:44 UTC:
 * 08:34 and 16:54 in Paris.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const T = 't=2026-12-11T19:00:00Z';

test.use({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Paris' });

const state = (page: Page) =>
  page.evaluate(() => {
    const app = window.__orrery!;
    const s = app.store.getState();
    return {
      focus: s.focus,
      tab: s.infoTab,
      info: s.panels.info,
      at: app.clock.instant.toIsoUtc(),
    };
  });

async function openToday(page: Page) {
  await page.keyboard.press('t');
  const panel = page.getByRole('tabpanel');
  await expect(page.getByRole('tab', { name: 'Today' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByTestId('today-date')).toBeVisible({ timeout: 30_000 });
  return panel;
}

test('the day at the place: Sun, Moon, and which planets can be seen tonight', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const panel = await openToday(page);
  await expect(panel.getByTestId('today-date')).toHaveText('Friday 11 December 2026');
  await expect(panel.getByText('Times in Europe/Paris · UTC+1')).toBeVisible();
  await expect(panel.getByTestId('today-sun-riseset')).toHaveText('08:34 · 16:54');
  await expect(panel.getByTestId('today-moon-phase')).toHaveText('Waxing crescent');
  await expect(panel.getByRole('heading', { name: 'Tonight · 17:31 to 07:58' })).toBeVisible();
  // Mercury is 11° from the Sun; Venus is the morning star; Saturn sets after midnight.
  await expect(panel.getByTestId('today-planet-mercury')).toContainText('Too close to the Sun');
  await expect(panel.getByTestId('today-planet-venus')).toContainText('From 05:06 until dawn');
  await expect(panel.getByTestId('today-planet-saturn')).toContainText('From dusk until 01:35');
  await expect(panel.getByTestId('today-planet-uranus')).toContainText('binoculars');
  expectNoProblems(app);
});

test('an event moves the clock to it and shows its body', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const panel = await openToday(page);
  const fullMoon = panel.getByRole('button', { name: /Full Moon/ });
  await expect(fullMoon).toContainText('Thu 24 Dec');
  await fullMoon.click();
  // Full Moon: 24 December 2026, 01:28 UTC (USNO).
  await expect.poll(async () => (await state(page)).focus).toBe('moon');
  const s = await state(page);
  expect(Math.abs(Date.parse(s.at) - Date.parse('2026-12-24T01:28:00Z'))).toBeLessThan(90_000);
  await expect(panel.getByTestId('today-date')).toHaveText('Thursday 24 December 2026', {
    timeout: 30_000,
  });
  await expect(panel.getByTestId('today-moon-phase')).toHaveText('Full Moon');
  // The tab stays on Today; the other tab now names the Moon.
  expect(s.tab).toBe('today');
  await expect(page.getByRole('tab', { name: 'Moon' })).toBeVisible();
  expectNoProblems(app);
});

test('a planet flies the view to it; the tabs switch by click, arrows and keys, and stay', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const panel = await openToday(page);
  await panel.getByTestId('today-planet-jupiter').click();
  await expect.poll(async () => (await state(page)).focus).toBe('jupiter');
  await page.getByRole('tab', { name: 'Jupiter' }).click();
  await expect(
    page.getByRole('complementary').getByRole('heading', { name: 'Jupiter' }),
  ).toBeVisible();
  // Arrow keys move between the tabs (and do not turn the camera).
  await page.getByRole('tab', { name: 'Jupiter' }).press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Today' })).toBeFocused();
  expect((await state(page)).tab).toBe('today');
  // T closes the panel while it shows Today, and opens it on Today again.
  await page.keyboard.press('t');
  expect((await state(page)).info).toBe(false);
  await page.keyboard.press('t');
  expect(await state(page)).toMatchObject({ info: true, tab: 'today' });
  // The tab chosen is the one the next visit opens on.
  await page.reload();
  await page.waitForFunction(() => (window.__orrery?.frames ?? 0) > 2, null, { timeout: 90_000 });
  await expect(page.getByRole('tab', { name: 'Today' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('today-date')).toBeVisible({ timeout: 30_000 });
  expectNoProblems(app);
});

test('follows the place: another city, another day and zone', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const panel = await openToday(page);
  await panel.getByRole('button', { name: 'Paris' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Search cities' }).fill('sydney');
  await expect(dialog.getByRole('option').first()).toContainText('Australia');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  // 19:00 UTC on 11 December is 06:00 on the 12th in Sydney (UTC+11 in summer).
  await expect(panel.getByTestId('today-date')).toHaveText('Saturday 12 December 2026', {
    timeout: 30_000,
  });
  await expect(panel.getByText('Times in Australia/Sydney · UTC+11')).toBeVisible();
  // Two days from the southern solstice: the longest day of the year there.
  await expect(panel.getByRole('button', { name: /December solstice/ })).toContainText(
    'Longest day of the year',
  );
  expectNoProblems(app);
});
