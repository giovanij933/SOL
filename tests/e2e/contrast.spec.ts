/**
 * Contrast. Every line of the interface's text keeps WCAG AA contrast against what is drawn
 * behind it, over the brightest scenes: the Moon filling the view and Earth's limb behind
 * the clock, on a wide window and on a phone. axe cannot judge text on translucent panels
 * over a canvas, so this reads the pixels. It waits for the automatic exposure and draws the
 * Moon over the whole window: part of the local rendering suite (`pnpm test:e2e`), not of
 * CI's functional list.
 */

import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, settleExposure } from './helpers';

const T = 't=2026-12-05T13:00:00Z';
const MOON = 'focus=moon&view=180,10,900';

interface Contrast {
  text: string;
  ratio: number;
  need: number;
  behind: number[];
  /** Where the run is, CSS px: x, y, width, height. */
  box: number[];
}

/**
 * Every run of the interface's text against the brightest of what lies behind it. axe
 * cannot judge text on translucent panels over a canvas, so this measures: the page again
 * with all text transparent, and in each run's box the brightest pixel (the brightest 2%
 * aside: a star, an edge) against the run's own colour. WCAG AA asks 4.5:1, 3:1 for large
 * text (24 px, or 18.66 px bold).
 */
async function contrasts(page: Page): Promise<Contrast[]> {
  const runs = await page.evaluate(() => {
    const out: {
      text: string;
      color: string;
      large: boolean;
      x: number;
      y: number;
      w: number;
      h: number;
    }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = n.textContent?.trim();
      if (!el || !text || !el.closest('[data-chrome], [role=dialog]')) continue;
      if (el.closest('.sr-only, [aria-hidden="true"], [hidden]')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const b = range.getBoundingClientRect();
      if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight) continue;
      // Wholly in view: a line half scrolled out of its panel has the panel's edge, and what
      // lies beyond, in its box.
      let clipped = false;
      for (let a = el.parentElement; a && !clipped; a = a.parentElement) {
        if (getComputedStyle(a).overflow === 'visible') continue;
        const r = a.getBoundingClientRect();
        clipped = b.left < r.left || b.right > r.right || b.top < r.top || b.bottom > r.bottom;
      }
      const cs = getComputedStyle(el);
      if (clipped || cs.visibility === 'hidden') continue;
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (Number(cs.fontWeight) >= 700 && size >= 18.66);
      out.push({
        text: text.slice(0, 32),
        color: cs.color,
        large,
        x: b.x,
        y: b.y,
        w: b.width,
        h: b.height,
      });
    }
    return out;
  });
  const hide = await page.addStyleTag({
    content: '* { color: transparent !important; text-shadow: none !important; }',
  });
  const shot = await page.screenshot();
  await hide.evaluate((s) => (s as HTMLStyleElement).remove());
  await test.info().attach('behind the text', { body: shot, contentType: 'image/png' });
  const png = shot.toString('base64');
  return page.evaluate(
    async ({ png, runs }) => {
      const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
      const bmp = await createImageBitmap(blob);
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', {
        willReadFrequently: true,
      })!;
      ctx.drawImage(bmp, 0, 0);
      const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const lum = (r: number, g: number, b: number) =>
        0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      return runs.map((run) => {
        const x = Math.max(0, Math.floor(run.x));
        const y = Math.max(0, Math.floor(run.y));
        const w = Math.max(1, Math.min(bmp.width - x, Math.ceil(run.w)));
        const h = Math.max(1, Math.min(bmp.height - y, Math.ceil(run.h)));
        const d = ctx.getImageData(x, y, w, h).data;
        const px: number[][] = [];
        for (let i = 0; i < d.length; i += 4)
          px.push([lum(d[i]!, d[i + 1]!, d[i + 2]!), d[i]!, d[i + 1]!, d[i + 2]!]);
        px.sort((a, b) => a[0]! - b[0]!);
        const bg = px[Math.floor(px.length * 0.98)]!;
        const [r, g, b, a = 1] = run.color.match(/[\d.]+/g)!.map(Number);
        const fg = [r!, g!, b!].map((c, k) => a * c + (1 - a) * bg[k + 1]!) as [
          number,
          number,
          number,
        ];
        const lf = lum(...fg);
        const lb = bg[0]!;
        const ratio = (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
        return {
          text: run.text,
          ratio,
          need: run.large ? 3 : 4.5,
          behind: bg.slice(1),
          box: [run.x, run.y, run.w, run.h].map(Math.round),
        };
      });
    },
    { png, runs },
  );
}

/** The run nearest the limit, for the report. */
function note(cs: Contrast[], view: string): void {
  const low = cs.reduce((a, c) => (c.ratio / c.need < a.ratio / a.need ? c : a));
  test.info().annotations.push({
    type: 'lowest contrast',
    description: `${view}: ${cs.length} runs; lowest "${low.text}" ${low.ratio.toFixed(2)}:1 (needs ${low.need})`,
  });
}

const tooLow = (cs: Contrast[]) =>
  cs
    .filter((c) => c.ratio < c.need)
    .map(
      (c) =>
        `"${c.text}" ${c.ratio.toFixed(2)}:1 on rgb(${c.behind.join(' ')}) at ${c.box.join(' ')}`,
    );

test('the text keeps 4.5:1 over the Moon’s lit side and Earth’s limb', async ({ page }) => {
  test.slow();
  for (const [view, q] of [
    ['the Moon filling the view', MOON],
    ['Earth’s bright limb behind the clock', 'focus=earth&view=-20,10,2500'],
  ] as const) {
    const app = await openApp(page, `?gl=1&${T}&${q}`);
    await settleExposure(page);
    const cs = await contrasts(page);
    note(cs, view);
    expect(cs.length, view).toBeGreaterThan(40);
    expect(tooLow(cs), view).toEqual([]);
    expectNoProblems(app);
  }
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the text keeps 4.5:1 over the Moon, More open', async ({ page }) => {
    const app = await openApp(page, `?gl=1&${T}&${MOON}`);
    await page.getByRole('button', { name: 'More controls' }).click();
    await expect(page.getByRole('group', { name: 'More controls' })).toBeVisible();
    await settleExposure(page);
    const cs = await contrasts(page);
    note(cs, 'the Moon on a phone');
    expect(cs.length).toBeGreaterThan(20);
    expect(tooLow(cs)).toEqual([]);
    expectNoProblems(app);
  });
});
