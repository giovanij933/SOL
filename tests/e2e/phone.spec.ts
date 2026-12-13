/**
 * The phone layout: on a narrow window the toolbar keeps search, views and the camera modes
 * in view and puts the rest (scale, layers, units, info, help) behind a "More" button,
 * in two rows at most.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp } from './helpers';

const T = 't=2026-12-05T13:00:00Z';

const state = (page: Page) => page.evaluate(() => window.__orrery!.store.getState());

/**
 * What is wrong with the layout at the window's present size: a toolbar control over the
 * clock's text, a press between the toolbar's controls that does not reach the scene, a
 * time-bar control outside the bar.
 */
const layoutProblems = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    type Box = { l: number; t: number; r: number; b: number };
    const box = (r: DOMRect): Box => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    const meets = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const shown = (e: Element) => e.getClientRects().length > 0;
    const nav = document.querySelector('nav.toolbar')!;
    const controls = [...nav.children].filter(shown);
    // The clock's text, measured as text: its lines' boxes run as wide as the longest.
    for (const line of document.querySelectorAll('.clock p, .clock .clock-place')) {
      if (!shown(line)) continue;
      const range = document.createRange();
      range.selectNodeContents(line);
      const text = box(range.getBoundingClientRect());
      if (text.r <= text.l) continue;
      for (const c of controls)
        if (meets(box(c.getBoundingClientRect()), text))
          problems.push(
            `${c.getAttribute('aria-label') ?? c.textContent} covers ${line.className}`,
          );
    }
    // Between the controls (a pixel's margin round each), the scene.
    const n = box(nav.getBoundingClientRect());
    const near = (c: Element, x: number, y: number) =>
      meets(box(c.getBoundingClientRect()), { l: x - 1, t: y - 1, r: x + 1, b: y + 1 });
    for (let y = n.t + 2; y < n.b; y += 8)
      for (let x = n.l + 2; x < n.r; x += 8) {
        if (controls.some((c) => near(c, x, y))) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && nav.contains(hit)) problems.push(`the toolbar catches a press at ${x}, ${y}`);
      }
    // The time bar's controls inside the bar.
    const bar = document.querySelector('.timebar')!;
    const inner = box(bar.getBoundingClientRect());
    for (const c of [...bar.children].filter(shown)) {
      const b = box(c.getBoundingClientRect());
      if (b.l < inner.l || b.r > inner.r)
        problems.push(`${c.textContent || c.className} outside the time bar`);
    }
    return problems;
  });

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the toolbar fits in two rows; the rest is behind More', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    const toolbar = page.getByRole('navigation', { name: 'View' });
    const more = toolbar.getByRole('button', { name: 'More controls' });

    // In view: search, views, more and the camera modes.
    await expect(toolbar.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Views' })).toBeVisible();
    await expect(more).toBeVisible();
    await expect(toolbar.getByRole('radiogroup', { name: 'Camera mode' })).toBeVisible();
    await expect(toolbar.getByRole('radiogroup', { name: 'Scale' })).toBeHidden();
    await expect(toolbar.getByRole('group', { name: 'Layers' })).toBeHidden();
    // Two rows (buttons 34 px tall, the camera modes 36) with 8 px between, clear of the
    // clock; the time bar fits.
    expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(34 + 8 + 36);
    expect(await layoutProblems(page)).toEqual([]);

    // More opens the rest; a toggle in it works and leaves it open.
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByRole('group', { name: 'More controls' });
    await expect(panel.getByRole('radiogroup', { name: 'Scale' })).toBeVisible();
    await expect(panel.getByRole('group', { name: 'Units' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Help' })).toBeVisible();
    const labels = panel.getByRole('button', { name: 'Labels' });
    await expect(labels).toHaveAttribute('aria-pressed', 'true');
    await labels.click();
    await expect(labels).toHaveAttribute('aria-pressed', 'false');
    expect((await state(page)).settings.showLabels).toBe(false);
    await expect(panel).toBeVisible();
    await test.info().attach('more open', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // Escape closes it and gives the focus back to More.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    // A tap elsewhere closes it too, and goes on to what was tapped.
    await more.click();
    await expect(panel).toBeVisible();
    await page.getByRole('button', { name: 'Views' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Views' })).toBeVisible();
    expectNoProblems(app);
  });

  test('the narrowest phones: everything fits', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}`);
    const bar = page.getByRole('region', { name: 'Time controls' });
    // 375 px (a small iPhone), 360 (most Android phones), 320 (an Android phone set to a
    // large display size): the clock and the camera modes apart, the time bar whole.
    for (const width of [375, 360, 320]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(() => layoutProblems(page), { message: `${width} px` }).toEqual([]);
      await expect(bar.getByRole('button', { name: 'Now' })).toBeInViewport({ ratio: 1 });
    }
    // The date has given way to a calendar: the button still names the date and opens the
    // jump to a date.
    const jump = bar.getByTitle('Jump to a date');
    await expect(jump).toHaveAccessibleName('2026-12-05');
    await jump.click();
    await expect(bar.getByLabel('Jump to date and time (UTC)')).toBeFocused();
    await test.info().attach('320 px', { body: await page.screenshot(), contentType: 'image/png' });
    expectNoProblems(app);
  });
});

test('a wide window keeps every control in the toolbar, without More', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const app = await openApp(page, `?gl=1&${T}`);
  const toolbar = page.getByRole('navigation', { name: 'View' });
  await expect(toolbar.getByRole('radiogroup', { name: 'Scale' })).toBeVisible();
  await expect(toolbar.getByRole('group', { name: 'Layers' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'More controls' })).toHaveCount(0);
  expectNoProblems(app);
});
