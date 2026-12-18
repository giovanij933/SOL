/**
 * The sky view: the camera stands at the observer's place and looks at the sky.
 *
 * Checked against independent computations: where the eye stands, from Earth's rotation as
 * the world reports it (geodetic latitude, longitude and height on the IAU ellipsoid the app
 * draws); where the Sun and Saturn appear, from astronomy-engine (topocentric, with light
 * time, aberration and refraction in the mode JPL Horizons uses), Saturn moved to DE440's
 * place; how the air lifts and flattens the low Sun, from astronomy-engine's airless place
 * and our refraction formula, against the pixels. The frame's own math is checked to 0.1″
 * in src/sim/sky.test.ts, the apparent places to 1″ in src/sim/apparent.test.ts and against
 * Horizons in tests/accuracy/topocentric.test.ts; here it is the whole app: URL, clock,
 * world, view, projection, shaders, readout and controls.
 *
 * The constellation figures, the alt-az grid, the compass points and the constellations'
 * names are checked the same way: the figures against the stars as astronomy-engine sees
 * them, the grid and the compass points against the horizon frame, in pixels.
 *
 * For the guessed Paris (48.853° N, 2.349° E) at 12:00 UTC on 11 December 2026,
 * astronomy-engine puts the Sun 18.035° up at azimuth 183.905° without air (18.084° with
 * it); at 19:00 UTC, Saturn 41.955° up at 179.425° (41.974° with the air), with the Moon,
 * Venus, Mars and Jupiter below the horizon. The app places the planets from DE440, which
 * puts Saturn 10.5″ from astronomy-engine's Saturn then; the Sun, 0.4″.
 */

import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { expect, test, type Page } from '@playwright/test';
import { refractionRad } from '@/core/frames/apparent';
import { AU_KM, C_KM_S } from '@/core/units/constants';
import { createDe440Provider, parseDe440Chunk } from '@/ephemeris/providers/de440';
import { darkExposure, SUN_CENTRE_LUMINANCE } from '@/sim/exposure';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  waitFrames,
  type Gray,
} from './helpers';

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

/**
 * Where astronomy-engine sees a body from the place: topocentric, with light time and
 * aberration, refracted as JPL Horizons refracts (its 'jplhor' mode, which holds the lift
 * below −1° as ours does), or airless.
 */
function expected(body: Astronomy.Body, iso: string, air = true) {
  const observer = new Astronomy.Observer(PARIS.latDeg, PARIS.lonDeg, 1.7);
  const time = Astronomy.MakeTime(new Date(iso));
  const eq = Astronomy.Equator(body, time, observer, true, true);
  const h = Astronomy.Horizon(time, observer, eq.ra, eq.dec, air ? 'jplhor' : undefined);
  return { azDeg: h.azimuth, altDeg: h.altitude, distAu: eq.dist };
}

const DE440 = new URL('../../public/data/de440/', import.meta.url);

/**
 * Where a planet appears, placed as the app places it: from DE440 (M5), which is up to 21.5″
 * from astronomy-engine's planets (Saturn). astronomy-engine's apparent place, turned by
 * the angle from its direction to the planet to DE440's, both from Earth's centre with
 * light time: over that angle aberration and refraction change by under 0.01″, so they
 * apply as astronomy-engine computes them. DE440 is read here in Node, from the chunk the
 * app fetches; the result is independent of the app's own code.
 */
function expectedFromDe440(body: Astronomy.Body, id: string, iso: string) {
  const observer = new Astronomy.Observer(PARIS.latDeg, PARIS.lonDeg, 1.7);
  const time = Astronomy.MakeTime(new Date(iso));
  // As TDB: the two scales differ by 1.7 ms at most, in which no planet moves by 0.001″.
  const jd = 2451545 + time.tt;
  const { chunks } = JSON.parse(readFileSync(new URL('manifest.json', DE440), 'utf8')) as {
    chunks: { file: string; startJd: number; endJd: number }[];
  };
  const chunk = chunks.find((c) => c.startJd <= jd && jd < c.endJd)!;
  const bytes = readFileSync(new URL(chunk.file, DE440));
  const de = createDe440Provider();
  de.add(
    parseDe440Chunk(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
  );
  const s = new Float64Array(6);
  const from = (ids: string[], days: number): number[] => {
    const sum = [0, 0, 0];
    for (const i of ids) {
      de.state(i, { jd1: 2451545, jd2: time.tt - days }, s);
      for (let k = 0; k < 3; k++) sum[k]! += s[k]!;
    }
    return sum;
  };
  // The planet when the light left it, from Earth's centre now.
  const earth = from(['earth', 'emb'], 0);
  let geo = [0, 0, 0];
  for (let i = 0, days = 0; i < 4; i++, days = Math.hypot(...geo) / C_KM_S / 86400) {
    geo = from([id], days).map((v, k) => v - earth[k]!);
  }
  const unit = (v: { x: number; y: number; z: number } | number[]): number[] => {
    const [x, y, z] = Array.isArray(v) ? v : [v.x, v.y, v.z];
    const n = Math.hypot(x!, y!, z!);
    return [x! / n, y! / n, z! / n];
  };
  const [d, a, t] = [
    unit(geo),
    unit(Astronomy.GeoVector(body, time, false)),
    unit(Astronomy.Equator(body, time, observer, false, true).vec),
  ];
  const turned = new Astronomy.Vector(
    t[0]! + d[0]! - a[0]!,
    t[1]! + d[1]! - a[1]!,
    t[2]! + d[2]! - a[2]!,
    time,
  );
  const ofDate = Astronomy.EquatorFromVector(
    Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), turned),
  );
  const h = Astronomy.Horizon(time, observer, ofDate.ra, ofDate.dec, 'jplhor');
  const turnArcsec = (Math.hypot(d[0]! - a[0]!, d[1]! - a[1]!, d[2]! - a[2]!) / DEG) * 3600;
  return { azDeg: h.azimuth, altDeg: h.altitude, turnArcsec };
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

  // It starts looking at the Sun, where it appears (lifted 3′ by the air), which is where
  // astronomy-engine puts it (to 7″: the two agree to about 1″, the rest is margin) and in
  // the middle of the screen. The look was set at start-up, at 12:00:00; the Sun has since
  // moved by 14″ a second (0.05 px), so the screen allows 1 px.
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
  // The toolbar offers the layers the sky view draws: no orbits or belts here.
  const layers = page.getByRole('group', { name: 'Layers' }).getByRole('button');
  await expect(layers).toHaveText(['Labels', 'Constellations', 'Grid', 'Zodiac']);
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
  // The app places Saturn from DE440; astronomy-engine's own is 10.5″ away this evening.
  const saturn = expectedFromDe440(
    Astronomy.Body.Saturn,
    'saturn-barycentre',
    (await where(page)).at,
  );
  expect(saturn.turnArcsec).toBeCloseTo(10.5, 0);
  // To 7″: the view aims at where Saturn appears, lifted 1.1′ by the air; astronomy-engine's
  // light time, aberration and refraction agree with the app's to 1″ (src/sim/apparent.test.ts).
  await expect
    .poll(async () => {
      const { look } = await where(page);
      return Math.max(Math.abs(look.azDeg - saturn.azDeg), Math.abs(look.altDeg - saturn.altDeg));
    })
    .toBeLessThan(0.002);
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
  // The figures and the grid belong to the sky view: off in space, whatever the settings.
  const layers = page.getByRole('group', { name: 'Layers' }).getByRole('button');
  await expect(layers).toHaveText(['Labels', 'Orbits', 'Belts']);
  expect(
    await page.evaluate(() => {
      const a = window.__orrery!;
      return [a.store.getState().settings.showConstellations, a.scene!.figures.lines.visible];
    }),
  ).toEqual([true, false]);

  // 4 goes down again; another camera mode leaves.
  await page.keyboard.press('4');
  await expect.poll(async () => (await where(page)).inSky).toBe(true);
  await expect(layers).toHaveText(['Labels', 'Constellations', 'Grid', 'Zodiac']);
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

/**
 * Where a profile across the Sun's disk (linear light) enters and leaves it, in pixels: the
 * pixel straddling each limb holds light in proportion to how much of it the disk covers,
 * judged against its inner neighbour (limb darkening makes that about 0.15 px short).
 */
function extent(p: number[]): { start: number; end: number } {
  const peak = Math.max(...p);
  const lit = p.map((v) => v > 0.02 * peak);
  const i = lit.indexOf(true);
  const j = lit.lastIndexOf(true);
  const cover = (edge: number, inner: number) => Math.min(Math.max(p[edge]! / p[inner]!, 0), 1);
  return { start: i + 1 - cover(i, i + 1), end: j + cover(j, j - 1) };
}

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

test('the air lifts the low Sun and flattens its disk', async ({ page }) => {
  // Paris, 11 December 2026, 15:45:10 UTC, eight minutes before sunset: the Sun's centre
  // 0.300° up without air (astronomy-engine), 0.742° with it. Its upper limb is lifted
  // 0.41°, its lower 0.48°: the disk is drawn 13 % flatter than it is wide.
  const LOW = '2026-12-11T15:45:10Z';
  const app = await openApp(page, `?gl=1&mode=sky&t=${LOW}`);
  await clearScreen(page, { stars: false });
  await hideInterface(page);
  await page.evaluate(
    ({ iso, exposure }) => {
      const a = window.__orrery!;
      a.clock.pause();
      // Back to the instant exactly: loading took real seconds, the Sun 7″ a second.
      a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
      // The Sun and the dark ground only: no sky light, no glare; light held, linear.
      a.scene!.atmospheres.group.visible = false;
      a.scene!.glare.enabled = false;
      a.engine!.hdr.fixedExposure = exposure;
      a.engine!.hdr.dither = false;
      a.engine!.toneMapped = false;
    },
    // The disk's centre at about half the display's white.
    { iso: LOW, exposure: 0.5 / SUN_CENTRE_LUMINANCE },
  );
  const seen = expected(Astronomy.Body.Sun, LOW);
  const airless = expected(Astronomy.Body.Sun, LOW, false);
  expect(Math.abs(airless.altDeg - 0.3)).toBeLessThan(1e-3);
  // Through a 2° field the Sun spans 135 px. Look exactly where astronomy-engine sees it.
  const FOV = 2;
  await page.evaluate((look) => window.__orrery!.sky.setLook(look), {
    azDeg: seen.azDeg,
    altDeg: seen.altDeg,
    fovDeg: FOV,
  });
  await waitFrames(page, 3);
  const app2 = await page.evaluate(() => {
    const a = window.__orrery!;
    const sun = a.world.get('sun');
    return {
      k: a.apparent.k,
      active: a.apparent.active,
      at: a.scene!.labels.projected[sun.index]!,
    };
  });
  expect(app2).toMatchObject({ active: true, k: 1 });
  // Where the app puts the Sun is where astronomy-engine sees it, to 0.5 px (7″).
  expect(Math.abs(app2.at.x - W / 2)).toBeLessThan(0.5);
  expect(Math.abs(app2.at.y - H / 2)).toBeLessThan(0.5);

  const png = await page.screenshot();
  await test.info().attach('the low Sun', { body: png, contentType: 'image/png' });
  const img = await decode(page, png, { x: 0, y: 0, w: W, h: H });
  const v = (x: number, y: number) => linear(img.value[y * W + x]!);
  // Down the middle (the brightest of the four columns about it) and across the centre row.
  const column = Array.from({ length: H }, (_, y) =>
    Math.max(v(W / 2 - 2, y), v(W / 2 - 1, y), v(W / 2, y), v(W / 2 + 1, y)),
  );
  const row = Array.from({ length: W }, (_, x) => Math.max(v(x, H / 2 - 1), v(x, H / 2)));
  const vertical = extent(column);
  const across = extent(row);

  // The prediction: each limb's true altitude lifted by our refraction (the formula is
  // checked against Horizons' in tests/accuracy), projected about the look.
  const rho = Math.asin(695_700 / (seen.distAu * AU_KM)) / DEG;
  const lifted = (h: number) => h + refractionRad(h * DEG, 1) / DEG;
  const f = H / 2 / Math.tan((FOV / 2) * DEG);
  const rowOf = (altDeg: number) => H / 2 - Math.tan((altDeg - seen.altDeg) * DEG) * f;
  const top = rowOf(lifted(airless.altDeg + rho));
  const bottom = rowOf(lifted(airless.altDeg - rho));
  const halfWidth = Math.tan(rho * DEG) * f;
  test.info().annotations.push({
    type: 'measured',
    description:
      `top ${vertical.start.toFixed(2)} (predicted ${top.toFixed(2)}), ` +
      `bottom ${vertical.end.toFixed(2)} (${bottom.toFixed(2)}), ` +
      `width ${(across.end - across.start).toFixed(2)} (${(2 * halfWidth).toFixed(2)})`,
  });
  expect(Math.abs(vertical.start - top)).toBeLessThan(1);
  expect(Math.abs(vertical.end - bottom)).toBeLessThan(1);
  expect(Math.abs(across.end - across.start - 2 * halfWidth)).toBeLessThan(1.5);
  // Flattened: 13 % shorter than wide (unrefracted it would be round, 18 px taller).
  const flat = (vertical.end - vertical.start) / (across.end - across.start);
  expect(flat).toBeGreaterThan(0.85);
  expect(flat).toBeLessThan(0.89);
  expectNoProblems(app);
});

interface Look {
  azDeg: number;
  altDeg: number;
  fovDeg: number;
}

/**
 * Where a direction seen from the place (azimuth and altitude, degrees) falls on the screen,
 * in CSS pixels from the top left corner: the camera looks along the look with its up
 * towards the zenith, the field of view vertical.
 */
function screenOf(azDeg: number, altDeg: number, look: Look): { x: number; y: number } {
  const a = azDeg * DEG;
  const h = altDeg * DEG;
  const az = look.azDeg * DEG;
  const alt = look.altDeg * DEG;
  const f = H / 2 / Math.tan((look.fovDeg / 2) * DEG);
  // East, north, up.
  const d = [Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h)];
  const ahead = [Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt)];
  const right = [Math.cos(az), -Math.sin(az), 0];
  const up = [-Math.sin(az) * Math.sin(alt), -Math.cos(az) * Math.sin(alt), Math.cos(alt)];
  const dot = (p: number[], q: number[]) => p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
  const z = dot(d, ahead);
  return { x: W / 2 + (f * dot(d, right)) / z, y: H / 2 - (f * dot(d, up)) / z };
}

/** Where `fn` changes sign between `lo` and `hi` (bisection). */
function root(fn: (v: number) => number, lo: number, hi: number): number {
  const below = fn(lo) < 0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (fn(mid) < 0 === below) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The light-weighted centre of the pixels within `half` of the one holding `at`, along a row
 * or a column (`sample(i)`, linear light); pixel i spans [i, i + 1).
 */
function centre(sample: (i: number) => number, at: number, half: number): number {
  let sum = 0;
  let moment = 0;
  for (let i = Math.floor(at) - half; i <= Math.floor(at) + half; i++) {
    const v = sample(i);
    sum += v;
    moment += v * (i + 0.5);
  }
  return sum > 0 ? moment / sum : Number.NaN;
}

/** A star's centre: the light-weighted centre of the 11 × 11 pixels about the brightest one near `at`. */
function spot(img: Gray, at: { x: number; y: number }): { x: number; y: number } {
  const v = (x: number, y: number) => linear(img.value[y * img.width + x]!);
  let best = -1;
  let bx = 0;
  let by = 0;
  for (let y = Math.floor(at.y) - 6; y <= Math.floor(at.y) + 6; y++)
    for (let x = Math.floor(at.x) - 6; x <= Math.floor(at.x) + 6; x++)
      if (v(x, y) > best) [best, bx, by] = [v(x, y), x, y];
  let sum = 0;
  let mx = 0;
  let my = 0;
  for (let y = by - 5; y <= by + 5; y++)
    for (let x = bx - 5; x <= bx + 5; x++) {
      sum += v(x, y);
      mx += v(x, y) * (x + 0.5);
      my += v(x, y) * (y + 0.5);
    }
  return { x: mx / sum, y: my / sum };
}

/**
 * Mean and largest size of a set of residuals (pixels); NaN if a line was not found within
 * the window searched (6 px either side).
 */
function spread(r: number[]): { mean: number; max: number; n: number } {
  return {
    mean: r.reduce((s, v) => s + v, 0) / r.length,
    max: Math.max(...r.map(Math.abs)),
    n: r.length,
  };
}

/** Where astronomy-engine sees a catalogue star (J2000 place) from the place, as `expected`. */
function starSeen(raHours: number, decDeg: number, iso: string) {
  Astronomy.DefineStar(Astronomy.Body.Star1, raHours, decDeg, 1000);
  return expected(Astronomy.Body.Star1, iso);
}

test('the figures meet the stars where they appear; the grid and compass points stand on the horizon', async ({
  page,
}) => {
  // 11 December 2026, 19:00 UTC: Orion rising in the east. Betelgeuse 11.4° up, Bellatrix
  // 15.5°, lifted 4.7′ and 3.4′ by the air: at a 10° field (72″ a pixel) a figure that missed
  // the refraction would miss the stars by 4 and 3 pixels.
  const ISO = '2026-12-11T19:00:00Z';
  const app = await openApp(page, `?gl=1&mode=sky&t=${ISO}`);
  await geometryOnly(page);
  await clearScreen(page);
  await hideInterface(page);
  const LOOK: Look = { azDeg: 95, altDeg: 13.5, fovDeg: 10 };
  await page.evaluate(
    ({ iso, exposure }) => {
      const a = window.__orrery!;
      a.clock.pause();
      // Back to the instant exactly: loading took real seconds, the stars 15″ a second.
      a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
      // The stars as the dark sky draws them, held; no dither.
      a.engine!.hdr.fixedExposure = exposure;
      a.engine!.hdr.dither = false;
    },
    { iso: ISO, exposure: darkExposure(LOOK.fovDeg * DEG, H) },
  );
  const view = async (
    look: Look,
    layers: {
      showStars: boolean;
      showConstellations: boolean;
      showGrid: boolean;
      showLabels: boolean;
    },
  ): Promise<Gray> => {
    await page.evaluate(
      ({ look, layers }) => {
        const a = window.__orrery!;
        a.store.setState({ settings: { ...a.store.getState().settings, ...layers } });
        a.sky.setLook(look);
      },
      { look, layers },
    );
    await waitFrames(page, 3);
    const png = await page.screenshot();
    await test
      .info()
      .attach(JSON.stringify({ look, layers }), { body: png, contentType: 'image/png' });
    return decode(page, png, { x: 0, y: 0, w: W, h: H });
  };
  const at = (img: Gray) => (x: number, y: number) => linear(img.value[y * W + x]!);
  const measured: string[] = [];

  // Hipparcos places (J2000); their proper motions move them under 1″ by 2026.
  const betelgeuse = starSeen(5.9195293, 7.407064, ISO);
  const bellatrix = starSeen(5.4188509, 6.3497032, ISO);
  const a = screenOf(betelgeuse.azDeg, betelgeuse.altDeg, LOOK);
  const b = screenOf(bellatrix.azDeg, bellatrix.altDeg, LOOK);

  // The two stars are drawn where astronomy-engine sees them (measured: 0.01 and 0.03 px,
  // 1″ and 2″).
  const stars = await view(LOOK, {
    showStars: true,
    showConstellations: false,
    showGrid: false,
    showLabels: false,
  });
  for (const [name, p] of [
    ['Betelgeuse', a],
    ['Bellatrix', b],
  ] as const) {
    const m = spot(stars, p);
    measured.push(`${name} off by ${Math.hypot(m.x - p.x, m.y - p.y).toFixed(2)} px`);
    expect(Math.hypot(m.x - p.x, m.y - p.y), name).toBeLessThan(0.5);
  }

  // Orion's shoulders, alone: the figure's line runs straight between where the two stars
  // appear (a great circle is straight in this projection; the air bends it by 0.1 px).
  // Down each column of its middle 60 %, the line's light-weighted centre against the chord:
  // measured 0.08 px off on average, 0.28 px at most. Drawn without the air's lift, the line
  // was 3.5 px off.
  const figure = await view(LOOK, {
    showStars: false,
    showConstellations: true,
    showGrid: false,
    showLabels: false,
  });
  const lit = at(figure);
  const slope = (b.y - a.y) / (b.x - a.x);
  const onLine: number[] = [];
  for (let x = Math.ceil(a.x + 0.2 * (b.x - a.x)); x < a.x + 0.8 * (b.x - a.x); x++) {
    const y = a.y + slope * (x + 0.5 - a.x);
    onLine.push(centre((j) => lit(x, j), y, 6) - y);
  }
  const line = spread(onLine);
  measured.push(
    `shoulders: mean ${line.mean.toFixed(2)}, max ${line.max.toFixed(2)} px over ${line.n}`,
  );
  expect(line.n).toBeGreaterThan(150);
  expect(Math.abs(line.mean)).toBeLessThan(0.2);
  expect(line.max).toBeLessThan(0.75);

  // The grid alone: the 10° circle down each column, the line to the east across each row
  // (measured: −0.03 and 0.01 px on average, 0.25 px at most).
  const grid = await view(LOOK, {
    showStars: false,
    showConstellations: false,
    showGrid: true,
    showLabels: false,
  });
  const g = at(grid);
  const circle: number[] = [];
  for (let x = 200; x < W - 40; x += 4) {
    const az = root((v) => screenOf(v, 10, LOOK).x - (x + 0.5), LOOK.azDeg - 30, LOOK.azDeg + 30);
    const y = screenOf(az, 10, LOOK).y;
    circle.push(centre((j) => g(x, j), y, 6) - y);
  }
  const east: number[] = [];
  for (let y = 20; y < 390; y += 4) {
    const alt = root((v) => screenOf(90, v, LOOK).y - (y + 0.5), 0, 40);
    const x = screenOf(90, alt, LOOK).x;
    east.push(centre((i) => g(i, y), x, 6) - x);
  }
  for (const [name, r] of [
    ['10° circle', spread(circle)],
    ['east line', spread(east)],
  ] as const) {
    measured.push(`${name}: mean ${r.mean.toFixed(2)}, max ${r.max.toFixed(2)} px over ${r.n}`);
    expect(Math.abs(r.mean), name).toBeLessThan(0.2);
    expect(r.max, name).toBeLessThan(0.75);
  }

  // Due east, 2° up: the horizon line (measured 0.12 px high) and the compass point E
  // standing on it.
  const LOW: Look = { azDeg: 90, altDeg: 2, fovDeg: 10 };
  const horizon = await view(LOW, {
    showStars: false,
    showConstellations: false,
    showGrid: true,
    showLabels: true,
  });
  const h = at(horizon);
  const row = screenOf(90, 0, LOW).y;
  const level: number[] = [];
  for (let x = 20; x < W - 20; x += 8)
    if (Math.abs(x - W / 2) > 8) level.push(centre((j) => h(x, j), row, 6) - row);
  const flat = spread(level);
  measured.push(
    `horizon: mean ${flat.mean.toFixed(2)}, max ${flat.max.toFixed(2)} px over ${flat.n}`,
  );
  expect(Math.abs(flat.mean)).toBeLessThan(0.2);
  expect(flat.max).toBeLessThan(0.75);
  const compass = await page.evaluate(() => window.__orrery!.scene!.compass.placed);
  const e = compass.find((p) => p.text === 'E')!;
  expect(e, 'E is placed').toBeTruthy();
  // Centred on azimuth 90°, its foot 4 px above the horizon.
  expect((e.rect[0] + e.rect[2]) / 2).toBeCloseTo(W / 2, 3);
  expect(e.rect[3]).toBeCloseTo(row - 4, 3);
  test.info().annotations.push({ type: 'measured', description: measured.join('; ') });

  // The constellations' names, over a wide view half below the horizon: each one placed sits
  // where its point appears; none whose point has set is shown. Names keep clear of the
  // interface's panels, which take the top of so small a window: out of the layout here
  // (they are measured twice a second).
  const WIDE: Look = { azDeg: 140, altDeg: 0, fovDeg: 90 };
  await page.addStyleTag({ content: '[data-chrome] { display: none !important }' });
  await view(WIDE, {
    showStars: true,
    showConstellations: true,
    showGrid: false,
    showLabels: true,
  });
  await expect
    .poll(() => page.evaluate(() => window.__orrery!.scene!.figureNames.placed.map((p) => p.text)))
    .toEqual(expect.arrayContaining(['Orion', 'Taurus']));
  const doc = JSON.parse(
    readFileSync(new URL('../../public/data/constellations.json', import.meta.url), 'utf8'),
  ) as { constellations: { name: string; labels: [number, number][] }[] };
  const points = doc.constellations.flatMap((c) =>
    c.labels.map(([ra, dec]) => {
      const s = starSeen(ra / 15, dec, ISO);
      return { name: c.name, altDeg: s.altDeg, ...screenOf(s.azDeg, s.altDeg, WIDE) };
    }),
  );
  const inView = (p: { x: number; y: number }) => p.x > 0 && p.x < W && p.y > 0 && p.y < H;
  const set = points.filter((p) => inView(p) && p.altDeg < -0.2);
  expect(set.length, 'names whose points have set, in view').toBeGreaterThan(5);
  const placed = await page.evaluate(() => window.__orrery!.scene!.figureNames.placed);
  for (const { text, rect } of placed) {
    const x = (rect[0] + rect[2]) / 2;
    const y = (rect[1] + rect[3]) / 2;
    const p = points
      .filter((q) => q.name === text)
      .sort((q, r) => Math.hypot(q.x - x, q.y - y) - Math.hypot(r.x - x, r.y - y))[0]!;
    expect(p.altDeg, `${text} is up`).toBeGreaterThan(0);
    // At this field a pixel is 0.18°: the app and astronomy-engine agree far better.
    expect(Math.hypot(p.x - x, p.y - y), text).toBeLessThan(0.5);
  }
  for (const p of set) expect(placed.map((q) => q.text)).not.toContain(p.name);
  const shown = await page
    .locator('.sky-name.is-visible')
    .evaluateAll((els) => els.map((el) => el.textContent));
  expect(shown.sort()).toEqual(placed.map((p) => p.text).sort());

  // C and Z switch the figures (and their names) and the grid; so do the toolbar's buttons.
  const layers = () =>
    page.evaluate(() => {
      const s = window.__orrery!.scene!;
      return [s.figures.lines.visible, s.figureNames.placed.length > 0, s.grid.lines.visible];
    });
  expect(await layers()).toEqual([true, true, false]);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true, includeHidden: true });
  await expect(button('Constellations')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('c');
  await page.keyboard.press('z');
  await waitFrames(page, 2);
  expect(await layers()).toEqual([false, false, true]);
  await expect(button('Constellations')).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Grid')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('c');
  await page.keyboard.press('z');
  await waitFrames(page, 2);
  expect(await layers()).toEqual([true, true, false]);
  expectNoProblems(app);
});

test('the zodiac’s signs lie on the ecliptic of date; Y and the toolbar switch them', async ({
  page,
}) => {
  // 11 December 2026, 19:00 UTC from Paris: the ecliptic arcs across the southern sky, from
  // Pisces in the west to Gemini rising in the east. Each sign's name sits at its middle,
  // 3° north of the ecliptic; each is checked against astronomy-engine's own rotation from
  // the true ecliptic of date to J2000 (Rotation_ECT_EQJ), aberrated and refracted as a
  // star there.
  const ISO = '2026-12-11T19:00:00Z';
  const app = await openApp(page, `?gl=1&mode=sky&t=${ISO}`);
  await geometryOnly(page);
  await clearScreen(page);
  await hideInterface(page);
  await page.addStyleTag({ content: '[data-chrome] { display: none !important }' });
  const WIDE: Look = { azDeg: 180, altDeg: 25, fovDeg: 90 };
  await page.evaluate(
    ({ iso, look }) => {
      const a = window.__orrery!;
      a.clock.pause();
      a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
      a.store.setState({
        settings: {
          ...a.store.getState().settings,
          showZodiac: true,
          showConstellations: false,
          showLabels: true,
        },
      });
      a.sky.setLook(look);
    },
    { iso: ISO, look: WIDE },
  );
  await expect
    .poll(() => page.evaluate(() => window.__orrery!.scene!.zodiacNames.placed.length))
    .toBeGreaterThan(3);
  const time = Astronomy.MakeTime(new Date(ISO));
  const toJ2000 = Astronomy.Rotation_ECT_EQJ(time);
  const SIGN_NAMES = [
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
  const placed = await page.evaluate(() => window.__orrery!.scene!.zodiacNames.placed);
  const offs: string[] = [];
  for (const { text, rect } of placed) {
    const i = SIGN_NAMES.findIndex((n) => text.endsWith(n));
    expect(i, text).toBeGreaterThanOrEqual(0);
    const lon = (i * 30 + 15) * DEG;
    const lat = 3 * DEG;
    const v = Astronomy.RotateVector(
      toJ2000,
      new Astronomy.Vector(
        Math.cos(lat) * Math.cos(lon),
        Math.cos(lat) * Math.sin(lon),
        Math.sin(lat),
        time,
      ),
    );
    const eq = Astronomy.EquatorFromVector(v);
    const seen = starSeen(eq.ra, eq.dec, ISO);
    expect(seen.altDeg, `${text} is up`).toBeGreaterThan(0);
    const p = screenOf(seen.azDeg, seen.altDeg, WIDE);
    const off = Math.hypot(p.x - (rect[0] + rect[2]) / 2, p.y - (rect[1] + rect[3]) / 2);
    offs.push(`${SIGN_NAMES[i]} ${off.toFixed(2)} px`);
    // At this field a pixel is 0.18°.
    expect(off, text).toBeLessThan(0.5);
  }
  test.info().annotations.push({ type: 'measured', description: offs.join('; ') });

  // Y and the toolbar's button switch the band and its names.
  const shown = () =>
    page.evaluate(() => {
      const s = window.__orrery!.scene!;
      return [s.zodiac.lines.visible, s.zodiacNames.placed.length > 0];
    });
  expect(await shown()).toEqual([true, true]);
  await page.keyboard.press('y');
  await waitFrames(page, 2);
  expect(await shown()).toEqual([false, false]);
  const button = page.getByRole('button', { name: 'Zodiac', exact: true, includeHidden: true });
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.dispatchEvent('click');
  await waitFrames(page, 2);
  expect(await shown()).toEqual([true, true]);
  expectNoProblems(app);
});
