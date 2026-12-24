/**
 * Pointing the phone at the sky (app/pointing.ts), with the sensors' events dispatched by
 * the test: the view faces where the phone's back camera does, from true north (the
 * compass's magnetic north turned by the World Magnetic Model's declination), tilting with
 * the phone; a sideways drag lines it up; stopping, or leaving the sky, levels it.
 */

import { expect, test, type Page } from '@playwright/test';
import { decimalYear, magneticField } from '../../src/core/geomag/wmm';
import { deviceView, trueAlpha } from '../../src/core/orientation/device';
import { expectNoProblems, openApp, waitFrames } from './helpers';

// A touch screen: the Point button shows only where sensors may be.
test.use({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 1, hasTouch: true });

// Chromium answers DeviceOrientationEvent.requestPermission from these three (a phone grants
// them by default); refused, the app says so and does not listen.
test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
});

const LONDON = { latDeg: 51.5074, lonDeg: -0.1278 };
const URL = `?gl=1&mode=sky&t=2026-12-24T21:00:00Z&paused=1&at=${LONDON.latDeg},${LONDON.lonDeg}&tz=Europe/London`;

/** The sky's ground and air cost seconds a frame on the software GPU: not needed here. */
async function geometryOnly(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scene = window.__orrery!.scene!;
    scene.atmospheres.group.visible = false;
    scene.bodies.group.visible = false;
  });
}

async function orient(page: Page, alpha: number, beta: number, gamma: number): Promise<void> {
  await page.evaluate(
    ({ alpha, beta, gamma }) =>
      window.dispatchEvent(
        Object.assign(new Event('deviceorientationabsolute'), {
          alpha,
          beta,
          gamma,
          absolute: true,
        }),
      ),
    { alpha, beta, gamma },
  );
}

/** The look once the view has caught up with the phone (smoothing ~0.1 s). */
async function settledLook(page: Page) {
  await waitFrames(page, 3);
  await page.waitForFunction(
    () => {
      const a = window.__orrery!;
      const p = a.sky.pose;
      if (!p) return false;
      const w = window as unknown as { __last?: number[] };
      const f = [...p.forward, ...p.up];
      const moved = w.__last ? Math.max(...f.map((x, i) => Math.abs(x - w.__last![i]!))) : 1;
      w.__last = f;
      return moved < 1e-7;
    },
    null,
    { polling: 250, timeout: 60_000 },
  );
  return page.evaluate(() => {
    const a = window.__orrery!;
    const p = a.sky.pose!;
    const ctx = (a as unknown as PointingDebug).skyFrameNow();
    const enu = (v: readonly number[]) =>
      [ctx.east, ctx.north, ctx.up].map((b) => b[0]! * v[0]! + b[1]! * v[1]! + b[2]! * v[2]!);
    return { look: a.sky.getLook(), forward: enu(p.forward), up: enu(p.up) };
  });
}

/** What these tests use of the app beyond `DebugApp` (tests/e2e/helpers.ts). */
interface PointingDebug {
  skyFrameNow(): { eye: number[]; east: number[]; north: number[]; up: number[] };
  sky: { lookBy(dAz: number, dAlt: number): void };
  store: {
    getState(): {
      pointing: { status: string; north: string; note: string | null; declinationDeg: number };
    };
  };
}

const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

test('the sky view follows the phone, from true north', async ({ page }) => {
  test.slow();
  const app = await openApp(page, URL);
  await geometryOnly(page);
  const point = page.getByRole('button', { name: 'Point' });
  await expect(point).toBeVisible();
  await point.click();
  await expect(point).toHaveAttribute('aria-pressed', 'true');

  const decl = magneticField(LONDON.latDeg, LONDON.lonDeg, 0, decimalYear(Date.now())).declDeg;
  test.info().annotations.push({ type: 'declination', description: `${decl.toFixed(3)}°` });

  // Upright, the top of the phone at magnetic north: the view faces the declination's
  // azimuth, on the horizon, level.
  await orient(page, 0, 90, 0);
  let s = await settledLook(page);
  expect(Math.abs(wrap(s.look.azDeg - decl))).toBeLessThan(0.01);
  expect(Math.abs(s.look.altDeg)).toBeLessThan(0.01);
  expect(s.up[2]).toBeGreaterThan(0.9999);
  const state = await page.evaluate(
    () => (window.__orrery as unknown as PointingDebug).store.getState().pointing,
  );
  expect(state).toMatchObject({ status: 'on', north: 'true', note: null });
  expect(state.declinationDeg).toBeCloseTo(decl, 6);

  // Turned towards magnetic west (α = 90°), tipped back 30°, rolled 15°: the view looks up
  // towards the west, where the device model (unit-tested on its own) points the camera,
  // and its horizon tilts.
  await orient(page, 90, 120, 15);
  s = await settledLook(page);
  const f = deviceView({ alphaDeg: trueAlpha(90, decl), betaDeg: 120, gammaDeg: 15 }, 0).forward;
  const az = ((Math.atan2(f[0], f[1]) * 180) / Math.PI + 360) % 360;
  const alt = (Math.asin(f[2]) * 180) / Math.PI;
  test.info().annotations.push({
    type: 'tipped',
    description: `az ${az.toFixed(3)}°, alt ${alt.toFixed(3)}°`,
  });
  expect(Math.abs(wrap(s.look.azDeg - az))).toBeLessThan(0.01);
  expect(Math.abs(s.look.altDeg - alt)).toBeLessThan(0.01);
  expect(Math.abs(wrap(az - 270 - decl))).toBeLessThan(20);
  expect(alt).toBeGreaterThan(20);
  // The screen's up is no longer in the vertical plane through the view's centre.
  const level = {
    e: -Math.sin((s.look.azDeg * Math.PI) / 180),
    n: Math.cos((s.look.azDeg * Math.PI) / 180),
  };
  const sideways = Math.abs(s.up[0]! * -level.n + s.up[1]! * level.e);
  expect(sideways).toBeGreaterThan(0.1);

  // A sideways drag lines the compass up: the view turns, and keeps following the phone.
  await orient(page, 0, 90, 0);
  s = await settledLook(page);
  const before = s.look.azDeg;
  await page.evaluate(() =>
    (window.__orrery as unknown as PointingDebug).sky.lookBy((5 * Math.PI) / 180, 0),
  );
  s = await settledLook(page);
  expect(wrap(s.look.azDeg - before)).toBeCloseTo(5, 2);

  // Align: aim 8° east of the Moon (as a compass 8° off would), tap Align, and the Moon is
  // in the middle; the phone still steers.
  const moon = await page.evaluate(() => {
    const a = window.__orrery!;
    const f = (a as unknown as PointingDebug).skyFrameNow();
    const o = 3 * a.world.get('moon').index;
    const d = [0, 1, 2].map((i) => a.scale.displayPos[o + i]! - f.eye[i]!);
    const [e, n, u] = [f.east, f.north, f.up].map(
      (b) => b[0]! * d[0]! + b[1]! * d[1]! + b[2]! * d[2]!,
    );
    return {
      azDeg: ((Math.atan2(e!, n!) * 180) / Math.PI + 360) % 360,
      altDeg: (Math.atan2(u!, Math.hypot(e!, n!)) * 180) / Math.PI,
    };
  });
  test.info().annotations.push({ type: 'moon', description: JSON.stringify(moon) });
  // The drag above still turns the view 5° east of where the phone faces.
  await orient(page, 360 - (moon.azDeg + 8 - 5) + decl, 90 + moon.altDeg, 0);
  s = await settledLook(page);
  expect(Math.abs(wrap(s.look.azDeg - moon.azDeg - 8))).toBeLessThan(0.05);
  await page.getByRole('button', { name: 'Align' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Lined up' })).toHaveText(
    /Lined up on the Moon\./,
  );
  s = await settledLook(page);
  expect(Math.abs(wrap(s.look.azDeg - moon.azDeg))).toBeLessThan(0.05);
  expect(Math.abs(s.look.altDeg - moon.altDeg)).toBeLessThan(0.05);
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // Off: the view levels where it faces and the button lets go.
  await point.click();
  await expect(point).toHaveAttribute('aria-pressed', 'false');
  s = await settledLook(page);
  // Level: the screen's up lies in the vertical plane through the view's centre, on the
  // zenith's side; the view still faces the Moon.
  const [fe, fn] = [s.forward[0]!, s.forward[1]!];
  expect(Math.abs((s.up[0]! * fn - s.up[1]! * fe) / Math.hypot(fe, fn))).toBeLessThan(1e-4);
  expect(s.up[2]).toBeGreaterThan(0);
  expect(Math.abs(wrap(s.look.azDeg - moon.azDeg))).toBeLessThan(0.05);
  expect(Math.abs(s.look.altDeg - moon.altDeg)).toBeLessThan(0.05);
  // Readings no longer move it.
  await orient(page, 180, 90, 0);
  const after = await settledLook(page);
  expect(Math.abs(wrap(after.look.azDeg - s.look.azDeg))).toBeLessThan(1e-6);
  expectNoProblems(app);
});

test('pointing stops on leaving the sky; a device without sensors says so', async ({ page }) => {
  test.slow();
  const app = await openApp(page, URL);
  await geometryOnly(page);
  const point = page.getByRole('button', { name: 'Point' });
  await point.click();
  // No readings: after a few seconds it gives up and says why.
  await expect(page.getByRole('status').filter({ hasText: 'does not report' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(point).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'does not report' })).toHaveCount(0);

  await point.click();
  await orient(page, 0, 90, 0);
  await expect(point).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__orrery!.setCameraMode('orbit'));
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__orrery as unknown as PointingDebug).store.getState().pointing.status,
      ),
    )
    .toBe('off');
  // In space there is no Point button.
  await expect(point).toHaveCount(0);
  expectNoProblems(app);
});
