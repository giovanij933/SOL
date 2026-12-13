/**
 * Automatic exposure (ADR-0010) in the running app. The meter finds the Sun's disk where it
 * is drawn, on both backends. The exposure it settles on shows what a camera would:
 * - stars at night and in deep space, none by day;
 * - Neptune as bright on screen as Earth, although it gets 900 times less sunlight.
 * A planet's disk carries the light its magnitude says, to the percent.
 * From the ground the Moon is metered apart from the sky: a full Moon high in a 70° view
 * leaves the night exposed for the stars, a Moon in the twilight leaves the twilight's
 * exposure as it was, and zoomed in the exposure keys on the Moon. Lines and markers drawn
 * over the air are never metered as light, their antialiased edges included.
 */

import * as Astronomy from 'astronomy-engine';
import { expect, test, type Page } from '@playwright/test';
import { SUN_APPARENT_MAG_V } from '../../src/core/units/constants';
import {
  COVERAGE_FULL,
  COVERAGE_MIN,
  KEY_VALUE,
  pointMagnitudeShift,
} from '../../src/sim/exposure';
import { nearFieldFactor } from '../../src/sim/photometry';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  settleExposure,
  standOnSurface,
  waitFrames,
} from './helpers';

const VIEW = { width: 1200, height: 800 };
const T = 't=2026-12-05T13:00:00Z';

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const n = Math.sqrt(dot(a, a));
  return [a[0] / n, a[1] / n, a[2] / n];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The meter's taps: 128 × 64 blocks of 4 × 4 (render/postprocess.ts). */
const TAPS_X = 512;
const TAPS_Y = 256;
/** The Sun's disk is widened by this many device pixels for the meter. */
const SUN_MARGIN_PX = 2;

/**
 * Share of the meter's taps that look within the Sun's displayed disk (plus the margin), in
 * float64 from the camera pose. This is the coverage the meter should report.
 */
async function expectedSunCoverage(page: Page): Promise<number> {
  const g = await page.evaluate(() => {
    const a = window.__orrery!;
    const pose = a.camera.pose!;
    const sun = a.world.get('sun');
    return {
      position: pose.position,
      forward: pose.forward,
      up: pose.up,
      fovY: pose.fovY,
      centre: [0, 1, 2].map((i) => a.scale.displayPos[3 * sun.index + i]!),
      radiusKm: sun.meanRadiusKm * a.scale.radiusScale[sun.index]!,
    };
  });
  const f = norm(g.forward);
  const r = norm(cross(f, g.up));
  const u = cross(r, f);
  const rel = g.centre.map((x, i) => x - g.position[i]!) as V3;
  const dist = Math.sqrt(dot(rel, rel));
  const sunDir = norm(rel);
  const tanY = Math.tan(g.fovY / 2);
  const tanX = (tanY * VIEW.width) / VIEW.height;
  const pixel = (2 * tanY) / VIEW.height;
  const cone = Math.cos(Math.asin(g.radiusKm / dist) + SUN_MARGIN_PX * pixel);
  let on = 0;
  for (let j = 0; j < TAPS_Y; j++) {
    const y = (1 - (2 * (j + 0.5)) / TAPS_Y) * tanY;
    for (let i = 0; i < TAPS_X; i++) {
      const x = ((2 * (i + 0.5)) / TAPS_X - 1) * tanX;
      const d = norm([
        f[0] + r[0] * x + u[0] * y,
        f[1] + r[1] * x + u[1] * y,
        f[2] + r[2] * x + u[2] * y,
      ]);
      if (dot(d, sunDir) >= cone) on++;
    }
  }
  return on / (TAPS_X * TAPS_Y);
}

/**
 * The meter's view of the Sun against the geometry. Its coverage must match the disk's,
 * computed independently in float64: that checks the cone's centre and size. No Sun-bright
 * pixel may fall outside the cone: that checks it is where the disk is drawn (a flipped
 * axis would put it in the mirror image).
 */
async function checkSunMetering(page: Page, label: string): Promise<void> {
  const s = await settleExposure(page);
  const want = await expectedSunCoverage(page);
  test.info().annotations.push({
    type: `Sun metering: ${label}`,
    description: `coverage ${s.sunCoverage.toExponential(4)} (geometry ${want.toExponential(4)}), missed ${s.sunMissed}, exposure ${s.exposure.toExponential(3)}`,
  });
  expect(want, 'the Sun is in view').toBeGreaterThan(2e-4);
  expect(Math.abs(s.sunCoverage - want)).toBeLessThanOrEqual(0.01 * want + 4 / (TAPS_X * TAPS_Y));
  expect(s.sunMissed, 'every Sun-bright pixel is inside the cone').toBe(0);
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the meter finds the Sun’s disk where it is drawn`, async ({ page }) => {
    // Software WebGPU draws about a frame a second, and settling takes a few dozen.
    if (backend === 'webgpu') test.slow();
    const app = await openApp(page, `?${gl}${T}&focus=sun&scale=true`);
    await clearScreen(page, { orbits: false, stars: false });

    // Close to the Sun, the view swung 14° away from it: a disk 19° across, low in the
    // frame, filling 7 % of it. The exposure is the Sun's own.
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      a.camera.setView({ altitudeKm: 3.5e6, tiltDeg: 14 });
    });
    await checkSunMetering(page, 'close, below centre');

    // Behind Mercury's night side, 160° from the Sun and 8° above the ecliptic: the Sun
    // shines 20° to one side, above the centre line, a small disk beside a thin crescent.
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.flyTo('mercury');
      a.camera.frameSunlit(160, 8);
      a.camera.setView({ altitudeKm: 12_000 });
    });
    await waitFrames(page, 2);
    await checkSunMetering(page, 'small, to the side');
    expectNoProblems(app);
  });
}

/** Show or hide the stars. */
async function showStars(page: Page, on: boolean): Promise<void> {
  await page.evaluate((on) => {
    const a = window.__orrery!;
    a.store.setState({ settings: { ...a.store.getState().settings, showStars: on } });
  }, on);
}

/**
 * Pixels of `region` the stars add: two frames at the same exposure, with and without them,
 * compared. Nothing else differs between the two (the clock is paused, the dither is fixed).
 */
async function starPixels(
  page: Page,
  region: { x: number; y: number; w: number; h: number },
): Promise<number> {
  await page.evaluate(() => {
    const h = window.__orrery!.engine!.hdr;
    h.fixedExposure = h.state.exposure;
  });
  await showStars(page, true);
  await waitFrames(page, 2);
  const png = await page.screenshot();
  await test.info().attach('with stars', { body: png, contentType: 'image/png' });
  const a = await decode(page, png, region);
  await showStars(page, false);
  await waitFrames(page, 2);
  const b = await decode(page, await page.screenshot(), region);
  await showStars(page, true);
  await page.evaluate(() => {
    window.__orrery!.engine!.hdr.fixedExposure = null;
  });
  let n = 0;
  for (let i = 0; i < a.value.length; i++) if (Math.abs(a.value[i]! - b.value[i]!) > 6) n++;
  return n;
}

test('from the ground: no stars by day, the sky full of them at night', async ({ page }) => {
  // The sky is ray-marched per pixel: seconds a frame on the software renderer.
  test.slow();
  const app = await openApp(page, `?gl=1&${T}&focus=earth`);
  await clearScreen(page, { orbits: false });
  await hideInterface(page);
  await page.evaluate(() => window.__orrery!.clock.pause());
  /** The sky above the horizon (the middle row of the view). */
  const sky = { x: 0, y: 0, w: VIEW.width, h: 360 };

  // Morning, the Sun 20° from the zenith.
  await standOnSurface(page, 'earth');
  const day = await settleExposure(page);
  const dayShift = pointMagnitudeShift(day.exposure, day.eDark);
  const dayStars = await starPixels(page, sky);
  test.info().annotations.push({
    type: 'day',
    description: `exposure ${day.exposure.toPrecision(3)}, stars ${dayShift.toFixed(1)} mag fainter, ${dayStars} star pixels`,
  });
  expect(dayShift, 'a daylight sky exposes for itself').toBeGreaterThan(10);
  expect(dayStars, 'no star shows by day').toBe(0);

  // Night: 160° from the subsolar point, the Sun 70° below the horizon.
  await standOnSurface(page, 'earth', { lonDeg: 160 });
  const night = await settleExposure(page);
  const nightStars = await starPixels(page, sky);
  test.info().annotations.push({
    type: 'night',
    description: `exposure ${night.exposure.toPrecision(3)} (dark sky ${night.eDark.toPrecision(3)}), ${nightStars} star pixels`,
  });
  expect(night.exposure / night.eDark, 'the night rests at the dark-sky exposure').toBeGreaterThan(
    0.95,
  );
  expect(nightStars, 'the stars are out').toBeGreaterThan(300);
  expectNoProblems(app);
});

test('deep space: the exposure rests at the dark-sky value and the stars show', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${T}&focus=sun`);
  await clearScreen(page, { orbits: true });
  await hideInterface(page);
  await page.evaluate(() => {
    const a = window.__orrery!;
    a.clock.pause();
    a.camera.setView({ altitudeKm: 1.2e9, elDeg: 30 });
  });
  const s = await settleExposure(page);
  const stars = await starPixels(page, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
  test.info().annotations.push({
    type: 'deep space',
    description: `exposure ${s.exposure.toPrecision(3)} (dark sky ${s.eDark.toPrecision(3)}), ${stars} star pixels`,
  });
  // The planets drawn magnified in the readable scale are a scatter of small disks: they do
  // not pull the exposure down.
  expect(s.exposure / s.eDark).toBeGreaterThan(0.8);
  expect(stars).toBeGreaterThan(1000);
  expectNoProblems(app);
});

/** Median brightness (max of R, G, B) of the pixels of a body's disk, and the exposure. */
async function diskBrightness(page: Page, id: string) {
  await page.evaluate((id) => {
    const a = window.__orrery!;
    a.flyTo(id);
    // Nearly full (phase 10°), from the plane of the ecliptic, a third of the view high.
    a.camera.frameSunlit(10, 0);
    a.camera.setView({ altitudeKm: a.world.get(id).meanRadiusKm * 4.5 });
  }, id);
  const s = await settleExposure(page);
  const png = await page.screenshot();
  await test.info().attach(id, { body: png, contentType: 'image/png' });
  const img = await decode(page, png, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
  const lit = img.value.filter((v) => v > 12).sort((a, b) => a - b);
  return { exposure: s.exposure, key: s.key, pixels: lit.length, median: lit[lit.length >> 1]! };
}

test('Neptune, 30 au out, is exposed like Earth at 1 au', async ({ page }) => {
  const app = await openApp(page, `?gl=1&${T}&focus=earth&scale=true`);
  await clearScreen(page, { orbits: false, stars: false });
  await hideInterface(page);
  await page.evaluate(() => window.__orrery!.clock.pause());
  const earth = await diskBrightness(page, 'earth');
  const neptune = await diskBrightness(page, 'neptune');
  const ratio = neptune.exposure / earth.exposure;
  test.info().annotations.push({
    type: 'Earth vs Neptune',
    description: `exposures ${earth.exposure.toPrecision(3)} vs ${neptune.exposure.toPrecision(3)} (×${ratio.toFixed(0)}); disk medians ${earth.median} vs ${neptune.median} (${earth.pixels} vs ${neptune.pixels} px)`,
  });
  // Both are the meter's subject: the exposure brings the key (the log-mean of the bright
  // part) to display value 0.15.
  expect(Math.abs((earth.exposure * earth.key) / KEY_VALUE - 1)).toBeLessThan(0.02);
  expect(Math.abs((neptune.exposure * neptune.key) / KEY_VALUE - 1)).toBeLessThan(0.02);
  // Sunlight is 920 times weaker at Neptune (29.9 au today) than at Earth (0.986 au). The
  // keys, as I/F, differ by less than a factor of 4: Earth's is lower than its albedo
  // suggests, its dark oceans pulling the log-mean down; Neptune's disk is even. Without
  // the inverse square the ratio would be about 1, with it twice about 10⁶.
  expect(ratio).toBeGreaterThan(920 / 4);
  expect(ratio).toBeLessThan(920 * 4);
  // Both disks fill the frame alike and read alike on screen.
  expect(neptune.pixels / earth.pixels).toBeGreaterThan(0.7);
  expect(neptune.pixels / earth.pixels).toBeLessThan(1.4);
  expect(neptune.median / earth.median).toBeGreaterThan(0.6);
  expect(neptune.median / earth.median).toBeLessThan(1.6);
  expectNoProblems(app);
});

/**
 * The light of a body's disk in the frame, from the meter's blocks (relative luminance)
 * times their solid angles, summed within its outline, against the flux its apparent
 * magnitude gives (∫ L dΩ = π·F/F☉ in these units). Also the geometry the magnitude's
 * far-field formula leaves out: x = R/Δ and the phase angle.
 */
async function diskFlux(page: Page, id: string) {
  return page.evaluate(
    ({ id, sunMag }) => {
      const a = window.__orrery!;
      const blocks = a.engine!.hdr.state.blocks!;
      const pose = a.camera.pose!;
      const b = a.world.get(id);
      const pos = (i: number) => [0, 1, 2].map((k) => a.scale.displayPos[3 * i + k]!);
      const W = 128;
      const H = blocks.length / W;
      const tanY = Math.tan(pose.fovY / 2);
      const tanX = (tanY * innerWidth) / innerHeight;
      const f = pose.forward;
      const u = pose.up;
      const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
      const body = pos(b.index);
      const d = [0, 1, 2].map((i) => body[i]! - pose.position[i]!);
      const dist = Math.hypot(d[0]!, d[1]!, d[2]!);
      const toBody = d.map((x) => x / dist);
      const x = (b.meanRadiusKm * a.scale.radiusScale[b.index]!) / dist;
      const radius = Math.asin(x);
      let sum = 0;
      for (let j = 0; j < H; j++) {
        const y = ((2 * (j + 0.5)) / H - 1) * tanY;
        for (let i = 0; i < W; i++) {
          const x = ((2 * (i + 0.5)) / W - 1) * tanX;
          const n = Math.hypot(1, x, y);
          const dir = [0, 1, 2].map((k) => (f[k]! + r[k]! * x + u[k]! * y) / n);
          const cos = dir[0]! * toBody[0]! + dir[1]! * toBody[1]! + dir[2]! * toBody[2]!;
          if (Math.acos(Math.min(cos, 1)) > 1.15 * radius) continue;
          // Solid angle of the block: its area in tangent space times cos³ of its angle.
          sum += (blocks[j * W + i]! * ((2 * tanX) / W) * ((2 * tanY) / H)) / n ** 3;
        }
      }
      // Phase angle: Sun–body–camera.
      const sun = pos(a.world.get('sun').index);
      const toSun = [0, 1, 2].map((k) => sun[k]! - body[k]!);
      const cosA =
        -(toSun[0]! * d[0]! + toSun[1]! * d[1]! + toSun[2]! * d[2]!) /
        (Math.hypot(toSun[0]!, toSun[1]!, toSun[2]!) * dist);
      const m = a.scene!.points.magnitude[b.index]!;
      return {
        rendered: sum,
        magnitude: m,
        fromMagnitude: Math.PI * 10 ** (-0.4 * (m - sunMag)),
        x,
        alpha: Math.acos(Math.min(Math.max(cosA, -1), 1)),
      };
    },
    { id, sunMag: SUN_APPARENT_MAG_V },
  );
}

/** sRGB code value (0–255) → linear. */
const decodeSrgb = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * Serve one flat grey (sRGB 128) for every file of these textures, and a manifest that says
 * so: the bodies become uniform Lambert spheres of their catalogue albedo, through the app's
 * own loading and calibration. Call before opening the app.
 */
async function uniformMaps(page: Page, keys: readonly string[]): Promise<{ served: number }> {
  await page.goto('about:blank');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgb(128, 128, 128)';
    g.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  const body = Buffer.from(png, 'base64');
  const count = { served: 0 };
  for (const key of keys) {
    await page.route(`**/textures/${key}-*.jpg`, async (route) => {
      count.served++;
      await route.fulfill({ body, contentType: 'image/png' });
    });
  }
  await page.route('**/textures/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as {
      textures: Record<string, { files: { meanLuminance?: number }[] }>;
    };
    for (const key of keys) {
      for (const file of manifest.textures[key]!.files) file.meanLuminance = decodeSrgb(128);
    }
    await route.fulfill({ response, json: manifest });
  });
  return count;
}

test.describe('photometry', () => {
  // A service worker would answer the texture requests before page.route sees them.
  test.use({ serviceWorkers: 'block' });

  test('a planet’s disk carries the light its magnitude says', async ({ page }) => {
    // The same Lambert sphere of the catalogue's geometric albedo on both sides: the
    // magnitude (sim/photometry.ts) and the rendered disk, its map scaled by A/mean. The
    // real maps are not uniform, and their hemisphere in view can be up to ±40 % off their
    // global mean (Neptune's bright southern band faces the Sun now): a flat map isolates
    // the rendering. Seen nearly full from 5.5 radii, the disk is 14 % brighter than the
    // far-field formula says (nearFieldFactor); that is part of the expectation.
    const bodies = ['neptune', 'mercury'];
    const maps = await uniformMaps(page, bodies);
    const app = await openApp(page, `?gl=1&${T}&focus=neptune&scale=true`);
    await clearScreen(page, { orbits: false, stars: false });
    await page.evaluate(() => window.__orrery!.clock.pause());
    for (const id of bodies) {
      await page.evaluate((id) => {
        const a = window.__orrery!;
        a.flyTo(id);
        a.camera.frameSunlit(10, 0);
        a.camera.setView({ altitudeKm: a.world.get(id).meanRadiusKm * 4.5 });
      }, id);
      await page.waitForFunction((id) => window.__orrery!.scene!.textures.loadedWidth(id) > 0, id);
      await settleExposure(page);
      const f = await diskFlux(page, id);
      const near = nearFieldFactor(f.x, f.alpha);
      const ratio = f.rendered / (f.fromMagnitude * near);
      test.info().annotations.push({
        type: id,
        description: `magnitude ${f.magnitude.toFixed(2)}, R/Δ ${f.x.toFixed(4)}, phase ${((f.alpha * 180) / Math.PI).toFixed(1)}°, near field ×${near.toFixed(4)}: rendered/expected ${ratio.toFixed(4)}`,
      });
      // Measured: Mercury −0.04 %, Neptune −0.56 %: its disk, flattened by 1.7 %, is
      // (1 − f)^⅓ = 0.994 of a sphere's of its mean radius, seen near its equator.
      expect(Math.abs(ratio - 1), id).toBeLessThan(0.015);
    }
    expect(maps.served, 'the flat maps were drawn').toBeGreaterThan(0);
    expectNoProblems(app);
  });
});

test.describe('from the ground, the Moon', () => {
  // The sky view draws the air over the whole screen: a small window keeps it affordable.
  const SKY = { width: 800, height: 500 };
  test.use({ viewport: SKY, timezoneId: 'Europe/Paris' });

  /** Where astronomy-engine sees the Moon from Paris (the place the app guesses here). */
  function moonSeen(iso: string) {
    const observer = new Astronomy.Observer(48.853, 2.349, 1.7);
    const time = Astronomy.MakeTime(new Date(iso));
    const eq = Astronomy.Equator(Astronomy.Body.Moon, time, observer, true, true);
    const h = Astronomy.Horizon(time, observer, eq.ra, eq.dec, 'normal');
    return { azDeg: h.azimuth, altDeg: h.altitude };
  }

  async function look(page: Page, at: { azDeg: number; altDeg: number }, fovDeg: number) {
    await page.evaluate(({ at, fovDeg }) => window.__orrery!.sky.setLook({ ...at, fovDeg }), {
      at,
      fovDeg,
    });
    return settleExposure(page, 4, 300_000);
  }

  /**
   * The exposure the same view settles to with the Moon not drawn: its mesh drawn but
   * writing nothing (it is shown afresh every frame), the point sprites hidden. Its light in
   * the air stays: that comes from where it is (render/moonlight.ts). Both are restored.
   */
  async function withoutTheMoon(page: Page) {
    const show = (on: boolean) =>
      page.evaluate((on) => {
        const a = window.__orrery!;
        const group = a.scene!.bodies.group as unknown as {
          getObjectByName(name: string): { material: { colorWrite: boolean } };
        };
        group.getObjectByName('moon').material.colorWrite = on;
        a.scene!.points.batch.mesh.visible = on;
      }, on);
    await show(false);
    const s = await settleExposure(page, 4, 300_000);
    await show(true);
    return s;
  }

  /**
   * The meter's mask (the scene target's alpha, render/hdr.ts) in a rectangle of the view
   * (CSS px from the top left), read back as drawn.
   */
  async function maskValues(page: Page, r: { x: number; y: number; w: number; h: number }) {
    return page.evaluate(
      async ({ r, height }) => {
        const hdr = window.__orrery!.engine!.hdr as unknown as {
          scenePass: { renderTarget: object };
          renderer: {
            readRenderTargetPixelsAsync(
              t: object,
              x: number,
              y: number,
              w: number,
              h: number,
            ): Promise<ArrayLike<number>>;
          };
        };
        // Read from the bottom-left corner, as the target is stored.
        const buf = await hdr.renderer.readRenderTargetPixelsAsync(
          hdr.scenePass.renderTarget,
          r.x,
          height - r.y - r.h,
          r.w,
          r.h,
        );
        const half = (b: number) => {
          const sign = b & 0x8000 ? -1 : 1;
          const e = (b >> 10) & 0x1f;
          const f = b & 0x3ff;
          return sign * (e === 0 ? f * 2 ** -24 : 2 ** (e - 15) * (1 + f / 1024));
        };
        const out: number[] = [];
        const isHalf = buf instanceof Uint16Array;
        for (let i = 0; i < r.w * r.h; i++) {
          const v = Number(buf[4 * i + 3]);
          out.push(isHalf ? half(v) : v);
        }
        return out;
      },
      { r, height: SKY.height },
    );
  }

  test('a small Moon leaves the night and the twilight as they were; a large one is the subject', async ({
    page,
  }) => {
    // From the ground the air and the lit ground are drawn per pixel: slow on the software
    // renderer.
    test.slow();

    // A full Moon 67° up, the Sun 62° down.
    const NIGHT = '2026-12-23T23:00:00Z';
    const moon = moonSeen(NIGHT);
    const app = await openApp(page, `?gl=1&mode=sky&t=${NIGHT}`);
    await clearScreen(page, { orbits: false });
    await hideInterface(page);
    await page.evaluate(() => window.__orrery!.clock.pause());

    // In a 70° view the full Moon is a few pixels across: the night is exposed for its sky,
    // which the Moon's light makes brighter than a moonless one, so the exposure is shorter
    // than the dark sky's, and the same without the Moon drawn. (Its point sprite once leaked
    // into the meter at its antialiased edge: the exposure fell 445× and the stars went out.)
    const wide = await look(page, moon, 70);
    const wideBare = await withoutTheMoon(page);
    test.info().annotations.push({
      type: 'full Moon, 70°',
      description: `exposure ${wide.exposure.toPrecision(3)}, ${wideBare.exposure.toPrecision(3)} without the Moon drawn (dark sky ${wide.eDark.toPrecision(3)}), Moon's disk ${wide.diskCoverage.toExponential(2)} of the frame`,
    });
    expect(wide.exposure / wide.eDark, 'the moonlit sky is metered').toBeLessThan(0.5);
    expect(Math.abs(Math.log(wide.exposure / wideBare.exposure)), 'the Moon is not').toBeLessThan(
      0.02,
    );
    expect(wide.diskCoverage).toBeGreaterThan(0);
    expect(wide.diskCoverage).toBeLessThan(COVERAGE_MIN);
    // At 30° it is drawn as a disk, 9 px across (its sprite gone): metered with the sky it
    // would be the night's bright part; apart, the night stays as it is.
    const disk = await look(page, moon, 30);
    const diskBare = await withoutTheMoon(page);
    test.info().annotations.push({
      type: 'full Moon, 30°',
      description: `exposure ${disk.exposure.toPrecision(3)}, ${diskBare.exposure.toPrecision(3)} without the Moon drawn (dark sky ${disk.eDark.toPrecision(3)}), Moon's disk ${disk.diskCoverage.toExponential(2)} of the frame, its key ${disk.diskKey.toPrecision(3)}`,
    });
    expect(disk.diskCoverage).toBeLessThan(COVERAGE_MIN);
    expect(disk.diskKey, 'the Moon is drawn as a disk').toBeGreaterThan(1e-3);
    expect(Math.abs(Math.log(disk.exposure / diskBare.exposure))).toBeLessThan(0.02);

    // Lines drawn over the air leave the meter's mask non-physical wherever they touch a
    // pixel, their multisampled edges included: −1024 where covered, −768 to −255 where
    // partly covered, never a value between that and the air's 1.
    await clearScreen(page, { orbits: false, grid: true, constellations: true });
    await waitFrames(page, 2);
    const mask = await maskValues(page, { x: SKY.width / 2 - 4, y: 0, w: 8, h: SKY.height });
    const touched = mask.filter((a) => a <= -200).length;
    const between = mask.filter((a) => a > -200 && a < 0.99);
    test.info().annotations.push({
      type: 'mask',
      description: `${mask.length} pixels: ${touched} under lines or markers, ${between.length} in between`,
    });
    expect(touched, 'the grid crosses the strip').toBeGreaterThan(8);
    expect(between, 'no partly physical pixel').toEqual([]);
    await clearScreen(page, { orbits: false });

    // Zoomed to 1.5°, the Moon fills a good part of the view: the exposure keys on it.
    const close = await look(page, moon, 1.5);
    const png = await page.screenshot();
    await test.info().attach('full Moon, 1.5°', { body: png, contentType: 'image/png' });
    const img = await decode(page, png, { x: 300, y: 150, w: 200, h: 200 });
    const lit = img.value.filter((v) => v > 12).sort((a, b) => a - b);
    const median = lit[lit.length >> 1]!;
    test.info().annotations.push({
      type: 'full Moon, 1.5°',
      description: `exposure ${close.exposure.toPrecision(3)} = KEY/${(KEY_VALUE / close.exposure).toPrecision(3)}, Moon's key ${close.diskKey.toPrecision(3)}, ${(close.diskCoverage * 100).toFixed(1)} % of the frame, median ${median}`,
    });
    expect(close.diskCoverage).toBeGreaterThan(COVERAGE_FULL);
    expect(Math.abs(Math.log((close.exposure * close.diskKey) / KEY_VALUE))).toBeLessThan(0.02);
    expect(median, 'the Moon exposed for itself').toBeGreaterThan(60);
    expect(median).toBeLessThan(220);

    // A waning Moon rising, 0.8° up, at the bottom of a 70° view (the view that showed five
    // stars before the Moon's disk was metered apart: the exposure was 445× too low). Its
    // light, through the air near the horizon, barely lights the sky yet.
    const LATE = '2026-12-29T23:24:00Z';
    await page.evaluate((iso) => {
      const a = window.__orrery!;
      a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
    }, LATE);
    const rising = await look(page, { azDeg: 75, altDeg: 20 }, 70);
    const risingBare = await withoutTheMoon(page);
    test.info().annotations.push({
      type: 'rising Moon, 70°',
      description: `exposure ${rising.exposure.toPrecision(3)}, ${risingBare.exposure.toPrecision(3)} without the Moon drawn (dark sky ${rising.eDark.toPrecision(3)})`,
    });
    expect(Math.abs(Math.log(rising.exposure / risingBare.exposure))).toBeLessThan(0.02);

    // Dusk, the Sun 8° down: a Moon 42° up, two-thirds lit, in a 30° view (a disk 9 px
    // across; wider, it is still mostly its point sprite, which the meter never sees; at 25°
    // it begins to count, as an object 20 px across does). The lit sky is one object around
    // it, and the Moon, many stops brighter, would be its bright part: metered apart, it
    // leaves the exposure where the sky alone puts it (the same frame, the Moon not drawn).
    const DUSK = '2026-12-18T16:45:52Z';
    await page.evaluate((iso) => {
      const a = window.__orrery!;
      a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
    }, DUSK);
    const duskMoon = moonSeen(DUSK);
    const withMoon = await look(page, duskMoon, 30);
    const without = await withoutTheMoon(page);
    test.info().annotations.push({
      type: 'dusk',
      description: `exposure ${withMoon.exposure.toPrecision(4)} with the Moon, ${without.exposure.toPrecision(4)} without (dark sky ${withMoon.eDark.toPrecision(3)}); sky's key ${withMoon.key.toPrecision(3)}, Moon's ${withMoon.diskKey.toPrecision(3)}`,
    });
    expect(withMoon.exposure / withMoon.eDark, 'the twilight sky is metered').toBeLessThan(0.5);
    expect(withMoon.diskCoverage).toBeLessThan(COVERAGE_MIN);
    expect(withMoon.diskKey / withMoon.key, 'the Moon far brighter than the sky').toBeGreaterThan(
      64,
    );
    expect(Math.abs(Math.log(withMoon.exposure / without.exposure))).toBeLessThan(0.02);
    expectNoProblems(app);
  });
});
