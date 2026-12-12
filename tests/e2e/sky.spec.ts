/**
 * The sky view: the camera stands at the observer's place and looks at the sky.
 *
 * Checked against independent computations: where the eye stands, from Earth's rotation as
 * the world reports it (geodetic latitude, longitude and height on the IAU ellipsoid the app
 * draws); where the Sun and Saturn are, from astronomy-engine (topocentric and airless: the
 * sky view does not refract yet). The frame's own math is checked to 0.1″ in
 * src/sim/sky.test.ts; here it is the whole app: URL, clock, world, view, projection,
 * readout and controls.
 *
 * For the guessed Paris (48.853° N, 2.349° E) at 12:00 UTC on 11 December 2026,
 * astronomy-engine puts the Sun 18.035° up at azimuth 183.905° (a quarter of an hour past
 * noon); at 19:00 UTC, Saturn 41.955° up at 179.425°, with the Moon, Venus, Mars and
 * Jupiter below the horizon.
 */

import * as Astronomy from 'astronomy-engine';
import { expect, test, type Page } from '@playwright/test';
import { expectNoProblems, openApp, waitFrames } from './helpers';

const NOON = 't=2026-12-11T12:00:00Z';
const EVENING = 't=2026-12-11T19:00:00Z';
const PARIS = { latDeg: 48.853, lonDeg: 2.349 };

// From the ground the atmosphere and the lit ground fill the screen, each about as costly to
// draw on the software GPU as a whole frame in space: a small window keeps these tests
// within their time on CI.
const W = 800;
const H = 500;
test.use({ viewport: { width: W, height: H }, timezoneId: 'Europe/Paris' });
// GitHub's runners draw about five times slower still.
test.describe.configure({ timeout: 360_000 });

/**
 * Hide the atmosphere and the bodies' disks. The tests that call this check where the view
 * is and how the controls move it, not its light (the first test draws everything); from
 * the ground the atmosphere and the ground each cost about a whole space frame on the
 * software GPU (0.35 frames/s at 1280 × 800 with both, 9 without).
 */
async function geometryOnly(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scene = window.__orrery!.scene!;
    scene.atmospheres.group.visible = false;
    scene.bodies.group.visible = false;
  });
}

const DEG = Math.PI / 180;

/** Topocentric, airless altitude and azimuth from astronomy-engine. */
function expected(body: Astronomy.Body, iso: string) {
  const observer = new Astronomy.Observer(PARIS.latDeg, PARIS.lonDeg, 0);
  const time = Astronomy.MakeTime(new Date(iso));
  const eq = Astronomy.Equator(body, time, observer, true, false);
  const h = Astronomy.Horizon(time, observer, eq.ra, eq.dec);
  return { azDeg: h.azimuth, altDeg: h.altitude };
}

/** Geodetic latitude, longitude (degrees) and height (km) of an Earth-fixed point. */
function geodetic([x, y, z]: number[], aKm: number, cKm: number) {
  const e2 = 1 - (cKm * cKm) / (aKm * aKm);
  const p = Math.hypot(x!, y!);
  let lat = Math.atan2(z!, p * (1 - e2));
  let h = 0;
  for (let i = 0; i < 6; i++) {
    const n = aKm / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z!, p * (1 - (e2 * n) / (n + h)));
  }
  return { latDeg: lat / DEG, lonDeg: Math.atan2(y!, x!) / DEG, heightKm: h };
}

/**
 * Where the camera is, in Earth's frame as the world turns it (the eye in the sky view, the
 * space camera otherwise), with what the readouts and the store say.
 */
async function where(page: Page) {
  const s = await page.evaluate(() => {
    const a = window.__orrery!;
    const st = a.store.getState();
    const pose = a.inSky ? a.sky.pose! : a.camera.pose!;
    const earth = a.world.get('earth');
    const o = 3 * earth.index;
    const d = a.scale.displayPos;
    return {
      mode: st.cameraMode,
      scaleMode: st.scaleMode,
      inSky: a.inSky,
      focus: st.focus,
      rel: [0, 1, 2].map((k) => pose.position[k]! - d[o + k]!),
      at: a.clock.instant.toIsoUtc(),
      R: Array.from(earth.icrfToBody!),
      radii: earth.radiiKm!,
      altitudeKm: pose.altitudeKm,
      look: a.sky.getLook(),
      magnified: {
        earth: a.scale.radiusScale[earth.index]!,
        jupiter: a.scale.radiusScale[a.world.get('jupiter').index]!,
      },
    };
  });
  const { R, rel } = s;
  const fixed = [0, 1, 2].map(
    (i) => R[3 * i]! * rel[0]! + R[3 * i + 1]! * rel[1]! + R[3 * i + 2]! * rel[2]!,
  );
  // Angle between the camera's direction from Earth's centre and the place's zenith.
  const lat = PARIS.latDeg * DEG;
  const lon = PARIS.lonDeg * DEG;
  const n = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const cross = [
    fixed[1]! * n[2]! - fixed[2]! * n[1]!,
    fixed[2]! * n[0]! - fixed[0]! * n[2]!,
    fixed[0]! * n[1]! - fixed[1]! * n[0]!,
  ];
  const offZenithRad = Math.atan2(
    Math.hypot(...cross),
    fixed[0]! * n[0]! + fixed[1]! * n[1]! + fixed[2]! * n[2]!,
  );
  return { ...s, place: geodetic(fixed, s.radii[0], s.radii[2]), offZenithRad };
}

/** Rounded to a millionth of a degree, for comparing looks. */
const rounded = (look: { azDeg: number; altDeg: number; fovDeg: number }) => ({
  azDeg: Math.round(look.azDeg * 1e6) / 1e6,
  altDeg: Math.round(look.altDeg * 1e6) / 1e6,
  fovDeg: Math.round(look.fovDeg * 1e6) / 1e6,
});

/** Names of the labels on screen. */
const labels = (page: Page) =>
  page.locator('.body-label.is-visible').evaluateAll((els) => els.map((e) => e.textContent));

test('stands at the place, true to scale, looking at the Sun', async ({ page }) => {
  const app = await openApp(page, `?gl=1&mode=sky&${NOON}`);
  await waitFrames(page, 3);
  const s = await where(page);
  expect(s).toMatchObject({ mode: 'sky', scaleMode: 'true', inSky: true, focus: 'earth' });
  // The eye: 1.7 m above the drawn ellipsoid at the place (1 cm is 10⁻⁷°).
  expect(Math.abs(s.place.latDeg - PARIS.latDeg)).toBeLessThan(1e-7);
  expect(Math.abs(s.place.lonDeg - PARIS.lonDeg)).toBeLessThan(1e-7);
  expect(Math.abs(s.place.heightKm - 0.0017)).toBeLessThan(1e-6);
  expect(s.magnified).toEqual({ earth: 1, jupiter: 1 });

  // It starts looking at the Sun, which is where astronomy-engine puts it (to 7″: the two
  // agree to about 1″, the rest is margin) and in the middle of the screen. The look was
  // set at start-up, at 12:00:00; the Sun has since moved by 14″ a second (0.05 px), so
  // the screen allows 1 px.
  await page.evaluate(() => window.__orrery!.clock.pause());
  const sun = expected(Astronomy.Body.Sun, '2026-12-11T12:00:00Z');
  expect(Math.abs(s.look.azDeg - sun.azDeg)).toBeLessThan(0.002);
  expect(Math.abs(s.look.altDeg - sun.altDeg)).toBeLessThan(0.002);
  expect(s.look.fovDeg).toBe(70);
  const onScreen = await page.evaluate(() => {
    const a = window.__orrery!;
    return a.scene!.labels.projected[a.world.get('sun').index]!;
  });
  expect(Math.abs(onScreen.x - W / 2)).toBeLessThan(1);
  expect(Math.abs(onScreen.y - H / 2)).toBeLessThan(1);

  // Readouts and controls.
  const hud = page.getByRole('region', { name: 'Sky view telemetry' });
  await expect(hud).toContainText('Sky from Paris');
  await expect(page.getByTestId('sky-look')).toHaveText('S 184° · 18° up');
  // Earth is the ground: no row for it.
  await expect(page.getByTestId('sky-focus')).toHaveCount(0);
  const modes = page.getByRole('radiogroup', { name: 'Camera mode' });
  await expect(modes.getByRole('radio', { name: 'Sky' })).toHaveAttribute('aria-checked', 'true');
  for (const r of await page.getByRole('radiogroup', { name: 'Scale' }).getByRole('radio').all())
    await expect(r).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Orbits' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Belts' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Labels' })).toBeEnabled();
  // With no body chosen, the panel shows what is up today.
  await expect(page.getByRole('tab', { name: 'Today' })).toHaveAttribute('aria-selected', 'true');
  expect(await labels(page)).toContain('Sun');
  expectNoProblems(app);
});

test('turns to a body chosen from the ground; only what is up is labelled', async ({ page }) => {
  const app = await openApp(page, `?gl=1&mode=sky&${EVENING}`);
  await geometryOnly(page);
  await page.evaluate(() => window.__orrery!.clock.pause());
  // Night: the view starts towards the south, 30° up, where Saturn is.
  expect(rounded((await where(page)).look)).toEqual({ azDeg: 180, altDeg: 30, fovDeg: 70 });
  await expect.poll(() => labels(page)).toContain('Saturn');
  const shown = await labels(page);
  for (const below of ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Earth'])
    expect(shown, `${below} is below the horizon`).not.toContain(below);

  // Chosen from the Today tab, Saturn is centred; the view stays on the ground.
  await expect(page.getByTestId('today-planet-saturn')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('today-planet-saturn').click();
  await expect.poll(async () => (await where(page)).focus).toBe('saturn');
  const saturn = expected(Astronomy.Body.Saturn, (await where(page)).at);
  // To 36″: the view aims at Saturn's geometric place; light time (and aberration, both
  // still to come) move it by about 10″.
  await expect
    .poll(async () => {
      const { look } = await where(page);
      return Math.max(Math.abs(look.azDeg - saturn.azDeg), Math.abs(look.altDeg - saturn.altDeg));
    })
    .toBeLessThan(0.01);
  const s = await where(page);
  expect(s).toMatchObject({ mode: 'sky', inSky: true, altitudeKm: 0.0017 });
  await expect(page.getByRole('tab', { name: 'Saturn' })).toBeVisible();
  // The readout gives Saturn's altitude and azimuth to a tenth of a degree.
  await expect(page.getByTestId('sky-focus')).toHaveText(/^[\d.]+° up · S [\d.]+°$/);
  const text = (await page.getByTestId('sky-focus').textContent())!;
  const [alt, az] = [...text.matchAll(/[\d.]+/g)].map((m) => Number(m[0]));
  expect(Math.abs(alt! - saturn.altDeg)).toBeLessThan(0.06);
  expect(Math.abs(az! - saturn.azDeg)).toBeLessThan(0.06);
  expectNoProblems(app);
});

test('from space to the ground and back: the Sky button, G and 4', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${NOON}`);
  await geometryOnly(page);
  // Earth stands still, so the camera's place above it can be measured exactly.
  await page.evaluate(() => window.__orrery!.clock.pause());
  const before = await where(page);
  expect(before).toMatchObject({ mode: 'orbit', scaleMode: 'readable', inSky: false });
  expect(before.magnified.jupiter).toBeGreaterThan(10);

  // Reduced motion: no flight, the view is on the ground at once.
  const modes = page.getByRole('radiogroup', { name: 'Camera mode' });
  await modes.getByRole('radio', { name: 'Sky' }).click();
  await expect.poll(async () => (await where(page)).mode).toBe('sky');
  await waitFrames(page, 2);
  const down = await where(page);
  expect(down).toMatchObject({ inSky: true, scaleMode: 'true', altitudeKm: 0.0017 });
  expect(down.magnified).toEqual({ earth: 1, jupiter: 1 });
  expect(Math.abs(down.place.latDeg - PARIS.latDeg)).toBeLessThan(1e-7);

  // G: back to space, above the place, in the mode the sky was entered from, and the
  // scale the view had.
  await page.keyboard.press('g');
  await expect.poll(async () => (await where(page)).inSky).toBe(false);
  await waitFrames(page, 2);
  const up = await where(page);
  expect(up).toMatchObject({ mode: 'orbit', scaleMode: 'readable', focus: 'earth' });
  expect(up.magnified.jupiter).toBeGreaterThan(10);
  // Straight above the place, on its zenith seen from Earth's centre.
  expect(up.offZenithRad).toBeLessThan(1e-9);
  expect(up.place.heightKm).toBeGreaterThan(10_000);
  await expect(page.getByRole('button', { name: 'Orbits' })).toBeEnabled();

  // 4 goes down again; another camera mode leaves.
  await page.keyboard.press('4');
  await expect.poll(async () => (await where(page)).inSky).toBe(true);
  await modes.getByRole('radio', { name: 'Track' }).click();
  await expect.poll(async () => (await where(page)).mode).toBe('track');
  expect((await where(page)).inSky).toBe(false);
  expectNoProblems(app);
});

test('dragging moves the sky with the pointer; the wheel zooms; Home resets', async ({ page }) => {
  const app = await openApp(page, `?gl=1&mode=sky&${EVENING}`);
  await geometryOnly(page);
  expect(rounded((await where(page)).look)).toEqual({ azDeg: 180, altDeg: 30, fovDeg: 70 });
  // One CSS pixel is 2·tan(35°)/H rad across the middle of the screen; along the azimuth,
  // 1/cos(30°) more at 30° up. (Clear of the panels: the left half, between clock and HUD.)
  const perPx = (2 * Math.tan(35 * DEG)) / H / DEG;
  const drag = async (dx: number, dy: number) => {
    await page.mouse.move(250, 200);
    await page.mouse.down();
    await page.mouse.move(250 + dx, 200 + dy);
    await page.mouse.up();
    await waitFrames(page, 2);
  };
  // Right: the sky follows the pointer, so the view turns left, towards the east.
  await drag(100, 0);
  let look = (await where(page)).look;
  expect(look.azDeg - 180).toBeCloseTo((-100 * perPx) / Math.cos(30 * DEG), 0);
  expect(look.altDeg).toBeCloseTo(30, 6);
  // Down: the view rises.
  await drag(0, 100);
  look = (await where(page)).look;
  expect(look.altDeg - 30).toBeCloseTo(100 * perPx, 0);

  await page.mouse.move(300, 250);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await where(page)).look.fovDeg).toBeLessThan(60);

  await page.keyboard.press('Home');
  await expect
    .poll(async () => rounded((await where(page)).look))
    .toEqual({ azDeg: 180, altDeg: 30, fovDeg: 70 });
  expectNoProblems(app);
});
