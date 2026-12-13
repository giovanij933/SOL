/**
 * The app boots, its controls work, and it survives losing its GPU context.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

const T = 't=2026-12-05T13:00:00Z';

test.use({ viewport: { width: 1280, height: 800 } });

const state = (page: Page) => page.evaluate(() => window.__orrery!.store.getState());

test('boots on WebGL 2 at the requested time, focused on Earth, without errors', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const s = await state(page);
  expect(s.fatal).toBeNull();
  expect(s.renderer).toEqual({ backend: 'webgl2', depth: 'reversed-z' });
  expect(s.focus).toBe('earth');
  await expect(page.locator('.clock-date')).toHaveText('2026-12-05');
  await expect(
    page.getByRole('complementary').getByRole('heading', { name: 'Earth' }),
  ).toBeVisible();
  await expect(page.getByText('WebGL 2 · reversed-Z', { exact: true })).toBeVisible();
  await waitFrames(page, 5);
  // Full resolution, as every test but the dynamic resolution's own (debug=1).
  expect(s.resolution).toBe(1);
  expect(
    await page
      .locator('canvas')
      .first()
      .evaluate((c: HTMLCanvasElement) => c.width),
  ).toBe(1280);
  expectNoProblems(app);
});

test('falls back to logarithmic depth on request', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}&depth=log`);
  expect((await state(page)).renderer).toEqual({ backend: 'webgl2', depth: 'logarithmic' });
  expectNoProblems(app);
});

test('draws fewer pixels while frames are slow', async ({ page }) => {
  // The software renderer draws this window at about 2 frames/s here (0.6 on CI), far
  // below the 25 at which the resolution steps down: it goes down to half the pixels each
  // way. Every other test draws at full resolution (debug=1 without res=auto).
  const app = await openApp(page, `?gl=1&${T}&res=auto`);
  await expect.poll(async () => (await state(page)).resolution, { timeout: 120_000 }).toBe(0.5);
  const canvas = page.locator('canvas').first();
  await expect
    .poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth))
    .toBeCloseTo(0.5, 2);
  await expect(page.getByText('WebGL 2 · reversed-Z · 50 % resolution')).toBeVisible();
  expectNoProblems(app);
});

test('a fixed resolution holds', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}&res=0.8`);
  await waitFrames(page, 12);
  expect((await state(page)).resolution).toBe(0.8);
  const canvas = page.locator('canvas').first();
  expect(await canvas.evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth)).toBeCloseTo(
    0.8,
    2,
  );
  await expect(page.getByText('WebGL 2 · reversed-Z · 80 % resolution')).toBeVisible();
  expectNoProblems(app);
});

test('URL options set the focus, camera mode and scale', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}&focus=saturn&mode=track&scale=true`);
  const s = await state(page);
  expect(s.focus).toBe('saturn');
  expect((s as unknown as { cameraMode: string }).cameraMode).toBe('track');
  expect((s as unknown as { scaleMode: string }).scaleMode).toBe('true');
  expectNoProblems(app);
});

test('Ctrl+K search flies to a body', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search bodies' });
  await expect(dialog).toBeVisible();
  await page.keyboard.type('sat');
  await expect(dialog.getByRole('option').first()).toContainText('Saturn');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await state(page)).focus).toBe('saturn');
  await expect.poll(async () => (await state(page)).flying).toBe(false);
  await expect(
    page.getByRole('complementary').getByRole('heading', { name: 'Saturn' }),
  ).toBeVisible();
  // Framed at its true size, spanning 40 % of the view height. Framed by the size readable
  // scale gave it from Earth, the camera stopped where Saturn is a few pixels across.
  await waitFrames(page, 3);
  const framed = await page.evaluate(() => {
    const a = window.__orrery!;
    const b = a.world.get('saturn');
    const pose = a.camera.pose!;
    return {
      S: a.scale.radiusScale[b.index],
      angle: Math.asin(b.meanRadiusKm / pose.targetDistanceKm) / (0.2 * pose.fovY),
    };
  });
  expect(framed.S).toBe(1);
  expect(framed.angle).toBeCloseTo(1, 3);
  expectNoProblems(app);
});

test('search finds moons by their planet and comets by designation', async ({ page }) => {
  await openApp(page, `?gl=1&${T}`);
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search bodies' });
  await page.keyboard.type('jupiter');
  await expect(dialog.getByRole('option').filter({ hasText: 'Europa' })).toBeVisible();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('C/2020 F3');
  await expect(dialog.getByRole('option').first()).toContainText('NEOWISE');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('clicking a label flies there', async ({ page }) => {
  await openApp(page, `?gl=1&${T}`);
  const label = page.locator('.body-label.is-visible', { hasText: 'Jupiter' });
  await expect(label).toBeVisible();
  await label.click();
  await expect.poll(async () => (await state(page)).focus).toBe('jupiter');
});

test.describe('time controls', () => {
  // A series of clicks and keys, each delivered in step with the frames: in a smaller window
  // they come quicker. GitHub's runners took 2.4 minutes over it at 1280 × 800, and more
  // than the default 3 on a slower one.
  test.use({ viewport: { width: 800, height: 500 } });

  test('pause, faster, jump to a date, back to now', async ({ page }) => {
    test.slow();
    const app = await openApp(page, `?gl=1&${T}`);
    const bar = page.getByRole('region', { name: 'Time controls' });
    await bar.getByRole('button', { name: 'Pause' }).click();
    await expect.poll(async () => (await state(page)).clock.paused).toBe(true);
    await expect(bar.getByText('Paused')).toBeVisible();
    await bar.getByRole('button', { name: 'Play' }).click();
    await bar.getByRole('button', { name: 'Faster' }).click();
    await expect.poll(async () => (await state(page)).clock.rate).toBeGreaterThan(1);

    // The button's name is the date it shows (label in name); its title says what it does.
    await bar.getByTitle('Jump to a date').click();
    const input = bar.getByLabel('Jump to date and time (UTC)');
    await input.fill('2024-04-08 18:17:00');
    await input.press('Enter');
    await expect(page.locator('.clock-date')).toHaveText('2024-04-08');
    expect((await state(page)).clock.live).toBe(false);

    await bar.getByTitle('Jump to a date').click();
    await bar.getByLabel('Jump to date and time (UTC)').fill('1492-10-12 00:00:00');
    await bar.getByLabel('Jump to date and time (UTC)').press('Enter');
    await expect(bar.getByRole('alert')).toHaveText('Choose a date between 1600 and 2400.');
    await bar.getByLabel('Jump to date and time (UTC)').press('Escape');

    await bar.getByRole('button', { name: 'Now' }).click();
    await expect.poll(async () => (await state(page)).clock.live).toBe(true);
    expectNoProblems(app);
  });
});

test('keyboard: camera modes, scale, help', async ({ page }) => {
  await openApp(page, `?gl=1&${T}`);
  await page.keyboard.press('3');
  await expect
    .poll(async () => ((await state(page)) as unknown as { cameraMode: string }).cameraMode)
    .toBe('lock');
  await page.keyboard.press('s');
  await expect
    .poll(async () => ((await state(page)) as unknown as { scaleMode: string }).scaleMode)
    .toBe('true');
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Controls' });
  await expect(help).toBeVisible();
  await expect(help.getByRole('heading', { name: 'Data and credits' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('rebuilds the renderer after the GPU context is lost', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}`);
  const lost = await page.evaluate(() => {
    const canvas = document.querySelector('canvas.scene-canvas') as HTMLCanvasElement;
    const gl = canvas.getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_lose_context');
    ext?.loseContext();
    return !!ext;
  });
  expect(lost).toBe(true);
  // A new engine on a new canvas, drawing again, no fatal message.
  await expect.poll(() => page.locator('canvas.scene-canvas').count()).toBe(1);
  await waitFrames(page, 10);
  const s = await state(page);
  expect(s.fatal).toBeNull();
  expect(s.renderer?.backend).toBe('webgl2');
  expect(await page.evaluate(() => window.__orrery!.engine?.lost)).toBe(false);
  // The loss itself is reported as a warning; nothing else may go wrong.
  const other = app.problems.filter((p) => !/Graphics device lost/.test(p));
  expect(other, other.join('\n')).toEqual([]);
  expect(app.problems.some((p) => /Graphics device lost/.test(p))).toBe(true);
});
