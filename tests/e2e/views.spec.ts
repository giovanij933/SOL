/**
 * Views: a link holds what is on screen (sim/viewState.ts) and the address bar follows it;
 * views are saved on the device; curated moments open with their own place, which never
 * replaces the user's, and the user's own place never goes into the address bar.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

// Europe/Paris: the user's place is a guess from it until they choose one.
test.use({ viewport: { width: 1024, height: 640 }, timezoneId: 'Europe/Paris' });

/** Saturn from 250,000 km in its own frame, the clock stopped, the orbits hidden. */
const SATURN = {
  t: '2026-12-13T12:00:00Z',
  paused: '1',
  focus: 'saturn',
  mode: 'lock',
  scale: 'true',
  view: '30,20,250000',
  hide: 'orbits',
};

const query = (p: Record<string, string>) =>
  Object.entries(p)
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

const search = (page: Page) => page.evaluate(() => location.search);

/** What is on screen, as the tests compare it. */
function state(page: Page) {
  return page.evaluate(() => {
    const a = window.__orrery!;
    const s = a.store.getState();
    return {
      time: a.clock.instant.toIsoUtc(),
      paused: s.clock.paused,
      live: s.clock.live,
      focus: s.focus,
      mode: s.cameraMode,
      scale: s.scaleMode,
      orbits: s.settings.showOrbits,
      labels: s.settings.showLabels,
      look: a.inSky ? a.sky.getLook() : null,
      view: a.inSky ? null : a.camera.getView('goal'),
    };
  });
}

const place = (page: Page) => page.evaluate(() => window.__orrery!.store.getState().place);

async function reloadApp(page: Page, url?: string) {
  if (url) await page.goto(url);
  else await page.reload();
  await page.waitForFunction(() => (window.__orrery?.frames ?? 0) > 2, null, { timeout: 90_000 });
}

async function openViews(page: Page) {
  await page.keyboard.press('v');
  const dialog = page.getByRole('dialog', { name: 'Views' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('a link opens the view it holds; the address bar keeps it across a reload', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${query(SATURN)}`);
  const opened = await state(page);
  expect(opened).toMatchObject({
    time: '2026-12-13T12:00:00.000Z',
    paused: true,
    live: false,
    focus: 'saturn',
    mode: 'lock',
    scale: 'true',
    orbits: false,
    labels: true,
  });
  expect(opened.view!.azDeg).toBeCloseTo(30, 9);
  expect(opened.view!.elDeg).toBeCloseTo(20, 9);
  expect(opened.view!.altitudeKm / 250_000).toBeCloseTo(1, 9);

  // The address bar is rewritten from the view, in the link's own order, readable, and
  // with the renderer switches kept after it.
  await expect.poll(() => search(page)).toBe(`?${query(SATURN)}&gl=1&debug=1`);

  // Turned and zoomed, the view is followed; a reload comes back to it.
  await page.evaluate(() =>
    window.__orrery!.camera.setView({ azDeg: 75.5, elDeg: -12.25, altitudeKm: 400_000 }),
  );
  await expect.poll(() => search(page)).toContain('view=75.5,-12.25,400000');
  const turned = await state(page);
  await reloadApp(page);
  expect(await state(page)).toEqual(turned);
  expectNoProblems(app);
});

test('the share box: the time when it is not the present, never the user’s position', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${query(SATURN)}`);
  const dialog = await openViews(page);
  const time = dialog.getByRole('checkbox', { name: /^the time, 2026-12-13 12:00 UTC/ });
  const where = dialog.getByRole('checkbox', { name: /^the place, Paris/ });
  await expect(time).toBeChecked();
  // Out in space the place does not matter to the view: left out.
  await expect(where).not.toBeChecked();
  const link = dialog.getByTestId('share-link');
  // The link to this page holds the view and nothing else: no renderer switch, no debug.
  const base = new URL('/', page.url()).href;
  await expect(link).toHaveValue(`${base}?${query(SATURN)}`);

  // Without the time, the link shows its reader's present; with the place, it says where.
  await time.uncheck();
  await where.check();
  const { t: _, hide, ...timeless } = SATURN;
  await expect(link).toHaveValue(
    `${base}?${query({ ...timeless, at: '48.853,2.349', tz: 'Europe/Paris', hide })}`,
  );
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog.getByRole('status')).not.toBeEmpty();
  expectNoProblems(app);
});

test('a view saved on this device opens again after a reload, until deleted', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${query(SATURN)}`);
  const saved = await state(page);
  let dialog = await openViews(page);
  await expect(dialog.getByText('Views you save are kept here')).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'Name for the saved view' });
  await expect(name).toHaveValue('Saturn · lock · 2026-12-13 12:00 UTC');
  await name.fill('Saturn, rings open');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Saved.');
  await expect(dialog.getByTestId('saved-views')).toContainText('Saturn, rings open');
  // Escape closes the panel from its fields too.
  await name.press('Escape');
  await expect(dialog).toBeHidden();

  // Another day, another view: the saved one is still there, and opens as it was.
  await reloadApp(page, '/?gl=1&debug=1');
  expect(await state(page)).toMatchObject({ live: true });
  dialog = await openViews(page);
  const list = dialog.getByTestId('saved-views');
  await expect(list).toContainText('Saturn, rings open');
  await expect(list).toContainText('Saturn · lock · 2026-12-13 12:00 UTC');
  await list.getByRole('button', { name: /^Saturn, rings open/ }).click();
  await expect(dialog).toBeHidden();
  expect(await state(page)).toEqual(saved);

  dialog = await openViews(page);
  await dialog.getByRole('button', { name: 'Delete Saturn, rings open' }).click();
  await expect(dialog.getByText('Views you save are kept here')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('orrery.views.v1'))).toBe('[]');
  expectNoProblems(app);
});

test('a moment opens with its own place; the user’s stays theirs', async ({ page }) => {
  // The eclipse moment draws Earth up close, among the heaviest frames, behind dialogs whose
  // every step waits on frames: on GitHub's runners 2.2 to 2.8 minutes, and over 3 on a slow
  // one (2026-12-24).
  test.slow();
  const app = await openApp(page, '?gl=1&t=2026-12-13T12:00:00Z');
  // The user's place: Vienna, chosen from the list.
  await page.getByTestId('clock-place').click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('combobox', { name: 'Search cities' }).fill('wien');
  await expect(picker.getByRole('option').first()).toContainText('Vienna');
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  const stored = await page.evaluate(() => localStorage.getItem('orrery.place.v1'));
  expect(stored).toContain('Vienna');

  const dialog = await openViews(page);
  await dialog
    .getByTestId('moments')
    .getByRole('button', { name: /^Total solar eclipse/ })
    .click();
  await expect(dialog).toBeHidden();
  expect(await state(page)).toMatchObject({
    time: '2024-04-08T19:12:35.000Z',
    paused: true,
    focus: 'earth',
    mode: 'lock',
    scale: 'readable',
  });
  expect(await place(page)).toMatchObject({
    name: 'Findlay',
    detail: 'Ohio, United States',
    timeZone: 'America/New_York',
    source: 'link',
  });
  await expect(page.getByTestId('clock-place')).toHaveText('Findlay');
  await expect(page.getByText('· for this view')).toBeVisible();
  // 19:12:35 UTC is 15:12 in Ohio (EDT, UTC−4).
  await expect(page.locator('.clock-local')).toContainText('2024-04-08 15:12');
  // The user's own place is kept; the address bar carries the moment's, which a link
  // brought, so that a reload comes back to the same view.
  expect(await page.evaluate(() => localStorage.getItem('orrery.place.v1'))).toBe(stored);
  await expect.poll(() => search(page)).toContain('&at=41.0341,-83.6523&tz=America/New_York');

  // The place panel says where the place came from, and goes back to the user's.
  await page.getByTestId('clock-place').click();
  await expect(picker).toContainText('This place came with the view you opened');
  await picker.getByRole('button', { name: 'Back to Vienna' }).click();
  expect(await place(page)).toMatchObject({ name: 'Vienna', source: 'city' });
  await expect.poll(() => search(page)).not.toContain('at=');
  expectNoProblems(app);
});

test.describe('in the sky view', () => {
  // From the ground every frame costs several in space on the software GPU: a small
  // window, and only the geometry drawn (the labels give the bodies' places).
  test.use({ viewport: { width: 800, height: 500 } });

  async function geometryOnly(page: Page) {
    await page.evaluate(() => {
      const scene = window.__orrery!.scene!;
      scene.atmospheres.group.visible = false;
      scene.bodies.group.visible = false;
    });
  }

  test('a moment puts the eye on the ground, looking at it', async ({ page }) => {
    const app = await openApp(page, '?gl=1&t=2026-12-13T12:00:00Z');
    await geometryOnly(page);
    const dialog = await openViews(page);
    await dialog
      .getByTestId('moments')
      .getByRole('button', { name: /^Jupiter and Saturn/ })
      .click();
    await expect(dialog).toBeHidden();
    const opened = await state(page);
    expect(opened).toMatchObject({
      time: '2020-12-21T16:30:00.000Z',
      paused: true,
      focus: 'jupiter',
      mode: 'sky',
    });
    expect(opened.look!.azDeg).toBeCloseTo(225.65, 9);
    expect(opened.look!.altDeg).toBeCloseTo(13.6, 9);
    expect(opened.look!.fovDeg).toBeCloseTo(1.5, 9);
    expect(await place(page)).toMatchObject({ name: 'Rome', source: 'link' });
    // The two planets in the middle of a 1.5° field (333 px a degree), 6′ apart: 33 px.
    await waitFrames(page, 2);
    const [jupiter, saturn] = await page.evaluate(() => {
      const a = window.__orrery!;
      return ['jupiter', 'saturn'].map((id) => a.scene!.labels.projected[a.world.get(id).index]!);
    });
    for (const p of [jupiter!, saturn!]) {
      expect(p.onScreen).toBe(true);
      expect(Math.hypot(p.x - 400, p.y - 250)).toBeLessThan(40);
    }
    const apart = Math.hypot(jupiter!.x - saturn!.x, jupiter!.y - saturn!.y);
    expect(apart).toBeGreaterThan(30);
    expect(apart).toBeLessThan(37);
    // The address bar: the look and the moment's place, which came with it.
    await expect
      .poll(() => search(page))
      .toContain('&look=225.65,13.6,1.5&at=41.8933,12.4829&tz=Europe/Rome');
    expectNoProblems(app);
  });

  test('the address bar never holds the user’s own place', async ({ page }) => {
    const app = await openApp(page, '?gl=1&mode=sky&t=2026-12-13T21:00:00Z');
    await geometryOnly(page);
    expect(await place(page)).toMatchObject({ name: 'Paris', source: 'zone' });
    await expect.poll(() => search(page)).toContain('mode=sky&scale=readable&look=');
    expect(await search(page)).not.toContain('at=');
    // Shared on purpose, it goes into the link only.
    const dialog = await openViews(page);
    const where = dialog.getByRole('checkbox', { name: /^the place, Paris/ });
    // A guess from the time zone (or a city) goes with a view of the sky; the device's
    // own position would not, unless ticked.
    await expect(where).toBeChecked();
    await expect(dialog.getByTestId('share-link')).toHaveValue(
      /&at=48\.853,2\.349&tz=Europe\/Paris/,
    );
    expect(await search(page)).not.toContain('at=');
    expectNoProblems(app);
  });
});
