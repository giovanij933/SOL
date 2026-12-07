/**
 * Bodies are drawn where the simulation says they are: the bright point of each planet in the
 * rendered frame sits on the float64 projection of its ephemeris position. True scale, so the
 * planets are unresolved points (a resolved disk at a phase angle has its light off-centre).
 */

import { expect, test } from '@playwright/test';
import { clearScreen, decode, expectNoProblems, openApp, projectBody, waitFrames } from './helpers';

const VIEW = { width: 1200, height: 800 };
test.use({ viewport: VIEW, deviceScaleFactor: 1 });

test('planets are drawn at their projected ephemeris positions', async ({ page }) => {
  const app = await openApp(page, '?gl=1&t=2026-12-05T13:00:00Z&focus=sun&scale=true');
  await clearScreen(page, { orbits: false });
  await page.evaluate(() => {
    const a = window.__orrery!;
    // Earth is 45 px from the Sun here, inside its glare (tested on its own in glare.spec.ts):
    // until the exposure has adapted, which takes longer on a slow machine, the glare is brighter
    // than half of Earth's peak and pulls the centroid 3 px towards the Sun.
    a.scene!.glare.enabled = false;
    a.camera.setView({ altitudeKm: 1.5e9, elDeg: 35, azDeg: -100 });
  });
  await waitFrames(page, 8);
  const png = await page.screenshot();
  await test.info().attach('view', { body: png, contentType: 'image/png' });
  const box = 8;
  for (const id of ['sun', 'jupiter', 'saturn', 'mars', 'earth']) {
    const p = await projectBody(page, id, VIEW);
    expect(p.depth, `${id} in front of the camera`).toBeGreaterThan(0);
    expect(
      p.x > box && p.x < VIEW.width - box && p.y > box && p.y < VIEW.height - box,
      `${id} on screen`,
    ).toBe(true);
    const x0 = Math.round(p.x) - box;
    const y0 = Math.round(p.y) - box;
    const img = await decode(page, png, { x: x0, y: y0, w: 2 * box + 1, h: 2 * box + 1 });
    // Centroid of the bright core (above half the peak: moons and stars nearby are fainter).
    const peak = Math.max(...img.value);
    expect(peak, `${id} drawn`).toBeGreaterThan(80);
    let sum = 0;
    let sx = 0;
    let sy = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const w = Math.max(img.value[y * img.width + x]! - peak / 2, 0);
        sum += w;
        sx += w * (x0 + x + 0.5);
        sy += w * (y0 + y + 0.5);
      }
    }
    const cx = sx / sum;
    const cy = sy / sum;
    test.info().annotations.push({
      type: id,
      description: `projected (${p.x.toFixed(1)}, ${p.y.toFixed(1)}), drawn (${cx.toFixed(1)}, ${cy.toFixed(1)})`,
    });
    expect(Math.hypot(cx - p.x, cy - p.y), `${id} drawn where projected`).toBeLessThan(0.75);
  }
  expectNoProblems(app);
});
