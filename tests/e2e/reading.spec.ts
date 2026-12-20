/**
 * The birth chart reading (ui/ReadingPanel.tsx): a birth date, time and city typed in as a
 * user would, read in the city's time zone, and the reading's big three (Sun, Moon, rising
 * sign) checked against astronomy-engine. Then the unknown time (no rising sign or houses),
 * the privacy promise (nothing stored, nothing in the address bar) and "Show this sky".
 */

import * as Astronomy from 'astronomy-engine';
import { expect, test } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const SIGNS = [
  'Aries',
  'Taurus',
  'Gemini',
  'Cancer',
  'Leo',
  'Virgo',
  'Libra',
  'Scorpio',
  'Sagittarius',
  'Capricorn',
  'Aquarius',
  'Pisces',
];
const DEG = Math.PI / 180;
const LONDON = { latDeg: 51.50853, lonDeg: -0.12574 };

// The scene keeps drawing behind the dialog, and every step waits on frames: a small window,
// and the slow budget (GitHub's runners draw about five times slower than the build sandbox).
test.use({ viewport: { width: 800, height: 500 } });

/** The sign of a longitude, refusing one too near a cusp to test against another engine. */
function sign(lonDeg: number): string {
  const l = ((lonDeg % 360) + 360) % 360;
  const into = l % 30;
  expect(Math.min(into, 30 - into), `${l.toFixed(3)}° is near a cusp`).toBeGreaterThan(0.2);
  return SIGNS[Math.floor(l / 30)]!;
}

test('a reading for a birth typed in: the big three match astronomy-engine; nothing is kept', async ({
  page,
}) => {
  test.slow();
  const app = await openApp(page, '?gl=1&paused=1&t=2026-12-11T19:00:00Z');
  await page.keyboard.press('a');
  await page.getByRole('button', { name: 'Birth chart reading…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Birth chart reading' });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Date of birth').fill('1990-07-14');
  await dialog.getByLabel('Time of birth').fill('15:30');
  await dialog.getByRole('combobox', { name: 'Place of birth' }).fill('London');
  await expect(dialog.getByRole('option').first()).toContainText('London');
  await dialog.getByRole('combobox', { name: 'Place of birth' }).press('Enter');
  await expect(dialog.getByTestId('reading-place')).toContainText('London');
  await expect(dialog.getByTestId('reading-place')).toContainText('United Kingdom');
  await dialog.getByRole('button', { name: 'Read the chart' }).click();

  // London kept British Summer Time on 14 July 1990: 15:30 BST is 14:30 UTC.
  await expect(dialog.getByTestId('reading-when')).toContainText(
    '1990-07-14 15:30 (UTC+1) = 14:30 UTC',
  );
  const time = Astronomy.MakeTime(new Date('1990-07-14T14:30:00Z'));
  const lonOf = (b: Astronomy.Body) => Astronomy.Ecliptic(Astronomy.GeoVector(b, time, true)).elon;
  const ramc = (Astronomy.SiderealTime(time) * 15 + LONDON.lonDeg) * DEG;
  const eps = Astronomy.e_tilt(time).tobl * DEG;
  const asc =
    Math.atan2(
      Math.cos(ramc),
      -(Math.sin(ramc) * Math.cos(eps) + Math.tan(LONDON.latDeg * DEG) * Math.sin(eps)),
    ) / DEG;
  const expected = `Sun in ${sign(lonOf(Astronomy.Body.Sun))} · Moon in ${sign(lonOf(Astronomy.Body.Moon))} · ${sign(asc)} rising`;
  await expect(dialog.getByTestId('reading-summary')).toHaveText(expected);
  test.info().annotations.push({ type: 'reading', description: expected });

  // Every part of the reading, with a planet's sign and house in its own section.
  for (const id of [
    'overview',
    'sun',
    'moon',
    'ascendant',
    'mercury',
    'venus',
    'mars',
    'jupiter',
    'saturn',
    'generation',
    'direction',
    'aspects',
    'about',
  ])
    await expect(dialog.getByTestId(`reading-${id}`), id).toBeVisible();
  await expect(dialog.getByTestId('reading-venus')).toContainText(
    `Venus in ${sign(lonOf(Astronomy.Body.Venus))}`,
  );
  await expect(dialog.getByTestId('reading-venus')).toContainText(
    /Venus in the \d+(st|nd|rd|th) house/,
  );
  await expect(dialog.getByTestId('reading-about')).toContainText('not a science');

  // Nothing of the birth is stored or put in the address bar.
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + location.href);
  expect(kept).not.toContain('1990');

  // Without the time: no rising sign, no houses, a chart for noon.
  await dialog.getByLabel('Time unknown').check();
  await dialog.getByRole('button', { name: 'Read the chart' }).click();
  await expect(dialog.getByTestId('reading-when')).toContainText('time unknown');
  await expect(dialog.getByTestId('reading-summary')).not.toContainText('rising');
  await expect(dialog.getByTestId('reading-ascendant')).toHaveCount(0);
  await expect(dialog.getByTestId('reading')).not.toContainText(/in the \d+(st|nd|rd|th) house/);

  // Show this sky: the app goes to the birth's noon (11:00 UTC under BST) in London, in the sky view.
  await dialog.getByRole('button', { name: 'Show this sky' }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => new URL(location.href).searchParams.get('t')))
    .toBe('1990-07-14T11:00:00Z');
  await expect(page.getByTestId('clock-place')).toHaveText('London');
  expect(await page.evaluate(() => localStorage.getItem('orrery.place.v1') ?? '')).not.toContain(
    'London',
  );
  expectNoProblems(app);
});

test('a time the clocks skipped is refused; a time they repeated can be either', async ({
  page,
}) => {
  test.slow();
  await openApp(page, '?gl=1&paused=1&t=2026-12-11T19:00:00Z');
  await page.keyboard.press('a');
  await page.getByRole('button', { name: 'Birth chart reading…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Birth chart reading' });
  await dialog.getByRole('combobox', { name: 'Place of birth' }).fill('New York');
  await expect(dialog.getByRole('option').first()).toContainText('New York');
  await dialog.getByRole('combobox', { name: 'Place of birth' }).press('Enter');

  // 10 March 2024, 02:30: New York's clocks went from 02:00 straight to 03:00.
  await dialog.getByLabel('Date of birth').fill('2024-03-10');
  await dialog.getByLabel('Time of birth').fill('02:30');
  await dialog.getByRole('button', { name: 'Read the chart' }).click();
  await expect(dialog.getByRole('alert')).toContainText('skipped');
  // With the offset given, it reads.
  await dialog.getByLabel('UTC offset').fill('-5');
  await dialog.getByRole('button', { name: 'Read the chart' }).click();
  await expect(dialog.getByTestId('reading-when')).toContainText('(UTC−5) = 07:30 UTC');

  // 3 November 2024, 01:30 happened twice (EDT, then EST).
  await dialog.getByLabel('UTC offset').fill('');
  await dialog.getByLabel('Date of birth').fill('2024-11-03');
  await dialog.getByLabel('Time of birth').fill('01:30');
  await dialog.getByRole('button', { name: 'Read the chart' }).click();
  await expect(dialog.getByTestId('reading-when')).toContainText('(UTC−4) = 05:30 UTC');
  await dialog.getByLabel(/happened twice/).check();
  await expect(dialog.getByTestId('reading-when')).toContainText('(UTC−5) = 06:30 UTC');

  // Escape closes the dialog.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
