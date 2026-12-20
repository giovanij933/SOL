/**
 * Accessibility. axe finds nothing in the app's main states (WCAG 2.2 A and AA, and its best
 * practices), on a wide window, in the sky and on a phone; dialogs keep the focus while open
 * and give it back on closing; the scene is described in words; a change to the system's
 * "reduce motion" applies at once; on a touch screen the help starts with the gestures. axe
 * cannot judge text over the scene: contrast.spec.ts measures it from the pixels.
 */

import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

const T = 't=2026-12-05T13:00:00Z';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** axe's violations, one line each: none expected. */
async function axe(page: Page, state: string): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations.map(
    (v) => `${state}: ${v.id} at ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

test.describe('wide window', () => {
  // Wider than a phone (760 px), small enough for the software renderer to keep up.
  test.use({ viewport: { width: 800, height: 500 } });

  test('axe finds nothing: the panels, Today, the chart, the reading and every dialog', async ({
    page,
  }) => {
    test.slow();
    const app = await openApp(page, `?gl=1&${T}`);
    const found = await axe(page, 'Earth, info');
    await page.keyboard.press('t');
    await expect(page.getByRole('tab', { name: 'Today' })).toHaveAttribute('aria-selected', 'true');
    found.push(...(await axe(page, 'Today')));
    await page.keyboard.press('a');
    await expect(page.getByRole('tab', { name: 'Chart' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('chart-sun')).toBeVisible();
    found.push(...(await axe(page, 'Chart')));
    // The birth chart reading, with a reading shown.
    await page.getByRole('button', { name: 'Birth chart reading…' }).click();
    const reading = page.getByRole('dialog', { name: 'Birth chart reading' });
    await reading.getByLabel('Date of birth').fill('1990-07-14');
    await reading.getByLabel('Time of birth').fill('15:30');
    await reading.getByRole('button', { name: 'Read the chart' }).click();
    await expect(reading.getByTestId('reading-summary')).toBeVisible();
    found.push(...(await axe(page, 'dialog Birth chart reading')));
    await page.keyboard.press('Escape');
    await expect(reading).toBeHidden();
    for (const [key, name] of [
      ['/', 'Search bodies'],
      ['?', 'Controls'],
      ['v', 'Views'],
      ['p', /Greenwich/],
    ] as const) {
      await page.keyboard.press(key);
      const dialog = page.getByRole('dialog', { name });
      await expect(dialog).toBeVisible();
      found.push(...(await axe(page, `dialog ${String(name)}`)));
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await page.keyboard.press('i');
    found.push(...(await axe(page, 'no panel')));
    expect(found).toEqual([]);
    expectNoProblems(app);
  });

  test('axe finds nothing in the sky', async ({ page }) => {
    const app = await openApp(page, `?gl=1&mode=sky&${T}`);
    // The labels, compass points and constellations' names are what axe reads; the air and
    // the ground cost seconds a frame on the software renderer.
    await page.evaluate(() => {
      const scene = window.__orrery!.scene!;
      scene.atmospheres.group.visible = false;
      scene.bodies.group.visible = false;
    });
    expect(await axe(page, 'sky')).toEqual([]);
    expectNoProblems(app);
  });

  test('the scene in words follows the body and the camera', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    const main = page.getByRole('main');
    const words = main.getByTestId('scene-description');
    await expect(words).toHaveText(/^Earth, with the camera following it, fixed against the stars/);
    // The canvas itself is a picture: hidden, the words stand for it.
    await expect(main.locator('canvas')).toHaveAttribute('aria-hidden', 'true');
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.flyTo('jupiter');
      a.setCameraMode('lock');
    });
    await expect(words).toHaveText(/^Jupiter, with the camera turning with its surface/);
    await page.evaluate(() => window.__orrery!.setScaleMode('true'));
    await expect(words).toContainText('true to scale');
    expectNoProblems(app);
  });

  test('a change to “reduce motion” applies at once', async ({ page }) => {
    // The tests run with it on (playwright.config.ts): a body is reached in a cut, and the
    // camera stops when let go.
    const app = await openApp(page, `?gl=1&${T}`);
    const motion = () =>
      page.evaluate(() => {
        const a = window.__orrery!;
        return { inertia: a.camera.smoothing, flying: a.store.getState().flying };
      });
    expect(await motion()).toEqual({ inertia: 0, flying: false });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(async () => (await motion()).inertia).toBeGreaterThan(0);
    await page.evaluate(() => window.__orrery!.flyTo('mars'));
    await expect.poll(async () => (await motion()).flying).toBe(true);
    await expect.poll(async () => (await motion()).flying, { timeout: 60_000 }).toBe(false);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(async () => (await motion()).inertia).toBe(0);
    await page.evaluate(() => window.__orrery!.flyTo('jupiter'));
    // A flight lasts seconds: three frames on, one would still be under way.
    await waitFrames(page, 3);
    expect(await motion()).toEqual({ inertia: 0, flying: false });
    expect(await page.evaluate(() => window.__orrery!.store.getState().focus)).toBe('jupiter');
    expectNoProblems(app);
  });

  test('dialogs keep the focus while open and give it back when closed', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    const help = page.getByRole('button', { name: 'Help' });
    await help.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Controls' });
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    // Round its controls and back to the first; Shift+Tab from the first to the last.
    const count = await dialog.locator('a[href], button').count();
    for (let i = 0; i < count; i++) await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('link').last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();

    // The same for search, whose field takes the focus.
    const search = page.getByRole('button', { name: 'Search' });
    await search.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    expectNoProblems(app);
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('axe finds nothing, More open', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    await page.getByRole('button', { name: 'More controls' }).click();
    await expect(page.getByRole('group', { name: 'More controls' })).toBeVisible();
    expect(await axe(page, 'phone, More open')).toEqual([]);
    expectNoProblems(app);
  });

  test('the help starts with the gestures', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    await page.getByRole('button', { name: 'More controls' }).click();
    await page.getByRole('button', { name: 'Help' }).click();
    const dialog = page.getByRole('dialog', { name: 'Controls' });
    const headings = dialog.getByRole('heading', { level: 3 });
    await expect(headings.first()).toHaveText('Touch');
    const touch = dialog.getByRole('definition').first();
    await expect(touch).toHaveText('Orbit the focused body; in the sky view, look around');
    await expect(dialog.getByRole('term').first()).toHaveText('Drag');
    await expect(dialog.getByText('With a keyboard')).toBeVisible();
    expectNoProblems(app);
  });
});
