/**
 * The astrological chart tab (ui/ChartPanel.tsx, sim/chart.ts), opened from a link, against
 * astronomy-engine: each body's sign and degree from its true ecliptic longitude of date
 * (Ecliptic of GeoVector, with aberration), the ascendant and midheaven from its sidereal
 * time and true obliquity by the textbook formulas. The panel shows whole arcminutes,
 * truncated; astronomy-engine's planets are up to 21.5″ from DE440's, so a reading is
 * allowed one arcminute either side. Then the controls: the zodiac and house system change
 * the chart and the link, and the Sun's constellation is named beside its sign.
 */

import * as Astronomy from 'astronomy-engine';
import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const ISO = '2026-12-11T19:00:00Z';
const PARIS = { latDeg: 48.853, lonDeg: 2.349 };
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

test.use({ viewport: { width: 1100, height: 800 } });

/** "14°22′ Leo" → 134.367 (degrees of longitude). */
function parseSign(text: string): number {
  const m = /^(\d+)°(\d+)′ ([A-Za-z]+)/.exec(text.trim());
  if (!m) throw new Error(`not a sign position: ${text}`);
  return SIGNS.indexOf(m[3]!) * 30 + Number(m[1]) + Number(m[2]) / 60;
}

/** Difference of two longitudes, degrees, in (−180, 180]. */
const diff = (a: number, b: number) => ((a - b + 540) % 360) - 180;

async function cell(page: Page, id: string, col: number): Promise<string> {
  return (await page.getByTestId(`chart-${id}`).locator('td').nth(col).textContent()) ?? '';
}

test('the chart from a link matches astronomy-engine; zodiac and houses switch', async ({
  page,
}) => {
  const app = await openApp(
    page,
    `?gl=1&paused=1&t=${ISO}&at=${PARIS.latDeg},${PARIS.lonDeg}&tz=Europe/Paris&chart=tropical,placidus`,
  );
  await expect(page.getByRole('tab', { name: 'Chart' })).toHaveAttribute('aria-selected', 'true');
  const time = Astronomy.MakeTime(new Date(ISO));

  // Bodies: sign and degree, to the minute (truncated) and the B tier's arcseconds.
  const bodies: [string, Astronomy.Body][] = [
    ['sun', Astronomy.Body.Sun],
    ['moon', Astronomy.Body.Moon],
    ['mercury', Astronomy.Body.Mercury],
    ['venus', Astronomy.Body.Venus],
    ['mars', Astronomy.Body.Mars],
    ['jupiter', Astronomy.Body.Jupiter],
    ['saturn', Astronomy.Body.Saturn],
  ];
  const measured: string[] = [];
  for (const [id, body] of bodies) {
    const lon = Astronomy.Ecliptic(Astronomy.GeoVector(body, time, true)).elon;
    const shown = parseSign(await cell(page, id, 0));
    const d = diff(shown, lon) * 60;
    measured.push(`${id} ${d.toFixed(2)}′`);
    // Truncation puts the shown value up to 1′ below; the tiers' difference, 0.4′ either way.
    expect(d, id).toBeGreaterThan(-1.4);
    expect(d, id).toBeLessThan(0.4);
  }

  // Ascendant and midheaven from astronomy-engine's sidereal time and obliquity.
  const ramc = (Astronomy.SiderealTime(time) * 15 + PARIS.lonDeg) * DEG;
  const eps = Astronomy.e_tilt(time).tobl * DEG;
  const lat = PARIS.latDeg * DEG;
  const mc = (Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(eps)) / DEG + 360) % 360;
  const asc =
    (Math.atan2(Math.cos(ramc), -(Math.sin(ramc) * Math.cos(eps) + Math.tan(lat) * Math.sin(eps))) /
      DEG +
      360) %
    360;
  for (const [name, want] of [
    ['asc', asc],
    ['mc', mc],
  ] as const) {
    const d =
      diff(parseSign((await page.getByTestId(`chart-${name}`).textContent()) ?? ''), want) * 60;
    measured.push(`${name} ${d.toFixed(2)}′`);
    expect(d, name).toBeGreaterThan(-1.4);
    expect(d, name).toBeLessThan(0.4);
  }
  test.info().annotations.push({ type: 'measured', description: measured.join('; ') });

  // The Sun is in Sagittarius by sign, in Ophiuchus in the sky.
  expect(await cell(page, 'sun', 0)).toContain('Sagittarius');
  await expect(page.getByTestId('chart-sun').locator('td').nth(2)).toHaveText('Ophiuchus');
  // Twelve Placidus cusps, and some aspects.
  await expect(page.locator('.chart-cusps > div')).toHaveCount(12);
  await expect(page.getByTestId('chart-aspects').locator('li').first()).toBeVisible();

  // Sidereal: every body moves back by the ayanamsa (24.2° in 2026) and the nutation; the
  // link says so.
  const tropicalSun = parseSign(await cell(page, 'sun', 0));
  await page.getByRole('button', { name: 'Sidereal' }).click();
  await expect
    .poll(async () => diff(tropicalSun, parseSign(await cell(page, 'sun', 0))))
    .toBeCloseTo(24.2, 0);
  await page.getByRole('combobox', { name: 'Houses' }).selectOption('whole-sign');
  await expect(page.locator('.chart-cusps dd').first()).toHaveText(/^0°00′ /);
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toMatch(/chart=sidereal(,|%2C)whole-sign/);

  // A closes the tab's panel and opens it again.
  await page.keyboard.press('a');
  await expect(page.getByRole('tab', { name: 'Chart' })).toBeHidden();
  await page.keyboard.press('a');
  await expect(page.getByRole('tab', { name: 'Chart' })).toHaveAttribute('aria-selected', 'true');
  expectNoProblems(app);
});
