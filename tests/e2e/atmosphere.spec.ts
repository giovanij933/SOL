/**
 * The sky shader against its plain-math twin (src/core/optics/atmosphere.ts), both with the
 * shipped sky table (public/data/sky-earth.bin): ozone, and multiple scattering.
 *
 * With tone mapping and dither off and the exposure held at 1, a pixel of clear sky in front
 * of black space is the light the air scatters towards the camera along that pixel's ray: in
 * I/F, times the sunlight at Earth's distance from the Sun ((1 au / r)², sim/exposure.ts),
 * encoded as 8-bit sRGB. The test traces the same ray in float64 through the twin (same Sun, same planet, same
 * atmosphere from the catalogue) and compares, pixel by pixel. Only rays that stay well above
 * the ground and the cloud deck are compared: what the ground and clouds add is checked by
 * the twin's own unit tests and by eye, not here. Stars, orbits and the interface are hidden.
 */

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { AtmosphereSpec } from '../../src/catalog/schema';
import {
  atmosphereSegment,
  integrateSegment,
  makeAtmosphere,
  rayEllipsoid,
  withSkyTable,
} from '../../src/core/optics/atmosphere';
import { parseSkyTable } from '../../src/core/optics/skyTable';
import { atmosphereInputsOf } from '../../src/sim/atmosphereSpec';
import { sunlightAt } from '../../src/sim/exposure';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  waitFrames,
} from './helpers';

type V3 = [number, number, number];

const VIEW = { width: 960, height: 640 };
const T = 't=2026-12-05T13:00:00Z';
/** Rays must pass at least this high above the surface: clear of the deck (5 km) and the limb. */
const CLEARANCE_KM = 8;
/**
 * Largest difference allowed per channel, in 8-bit sRGB levels. Measured worst, with the sky
 * table: 0.81 (WebGL 2) and 0.88 (WebGPU) from low orbit, 0.53 from inside the air; 8-bit
 * rounding alone accounts for 0.5. A real disagreement (a wrong phase function, a missed
 * factor, a swapped channel, the table not read) shows up as tens of levels: the table alone
 * moves these pixels by up to 30.
 */
const TOLERANCE = 2;

const tableBytes = readFileSync(new URL('../../public/data/sky-earth.bin', import.meta.url));
const skyTable = parseSkyTable(
  tableBytes.buffer.slice(tableBytes.byteOffset, tableBytes.byteOffset + tableBytes.length),
).table;

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const n = Math.sqrt(dot(a, a));
  return [a[0] / n, a[1] / n, a[2] / n];
};
/** The sRGB transfer function, as the renderer's output pass applies it. */
const srgb = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** The scene as the renderer saw it, in Earth's body frame (km). */
interface Probe {
  o: V3;
  forward: V3;
  up: V3;
  fovY: number;
  sunDir: V3;
  sunAngularRadius: number;
  /** Earth's distance from the Sun (km). */
  sunDistKm: number;
  radii: V3;
  scale: number;
  atmosphere: AtmosphereSpec;
  /** The page's atmosphere has its sky table. */
  table: boolean;
}

async function probe(page: Page): Promise<Probe> {
  return page.evaluate((): Probe => {
    const a = window.__orrery!;
    const pose = a.camera.pose!;
    const e = a.world.get('earth');
    const s = a.world.get('sun');
    const R = e.icrfToBody!;
    const rot = (v: ArrayLike<number>): [number, number, number] => [
      R[0]! * v[0]! + R[1]! * v[1]! + R[2]! * v[2]!,
      R[3]! * v[0]! + R[4]! * v[1]! + R[5]! * v[2]!,
      R[6]! * v[0]! + R[7]! * v[1]! + R[8]! * v[2]!,
    ];
    const i = e.index;
    const cam = [0, 1, 2].map((k) => pose.position[k]! - a.scale.displayPos[3 * i + k]!);
    const l = [0, 1, 2].map((k) => s.state[k]! - e.state[k]!);
    const n = Math.hypot(l[0]!, l[1]!, l[2]!);
    const sun = rot(l);
    return {
      o: rot(cam),
      forward: rot(pose.forward),
      up: rot(pose.up),
      fovY: pose.fovY,
      sunDir: [sun[0] / n, sun[1] / n, sun[2] / n],
      sunAngularRadius: Math.asin((s.meanRadiusKm > 0 ? s.meanRadiusKm : 695_700) / n),
      sunDistKm: n,
      radii: e.radiiKm!,
      scale: a.scale.radiusScale[i]!,
      atmosphere: e.body.render.atmosphere!,
      table: !!a.scene?.airs.get('earth')?.atmosphere.table,
    };
  });
}

/** Place the camera `altitudeKm` above the subsolar point, `tiltDeg` from straight down. */
async function overSubsolarPoint(page: Page, altitudeKm: number, tiltDeg: number) {
  await page.evaluate(
    ({ altitudeKm, tiltDeg }) => {
      const a = window.__orrery!;
      a.clock.pause();
      a.setCameraMode('lock');
      const e = a.world.get('earth');
      const s = a.world.get('sun');
      const d = [0, 1, 2].map((k) => s.state[k]! - e.state[k]!);
      const R = a.camera.modeFrame(e);
      const l = [0, 1, 2].map(
        (r) => R[3 * r]! * d[0]! + R[3 * r + 1]! * d[1]! + R[3 * r + 2]! * d[2]!,
      );
      const lon = (Math.atan2(l[1]!, l[0]!) * 180) / Math.PI;
      const lat = (Math.asin(l[2]! / Math.hypot(l[0]!, l[1]!, l[2]!)) * 180) / Math.PI;
      a.camera.setView({ altitudeKm, azDeg: lon, elDeg: lat, tiltDeg });
      a.engine!.toneMapped = false;
      a.engine!.hdr.fixedExposure = 1;
      a.engine!.hdr.dither = false;
    },
    { altitudeKm, tiltDeg },
  );
}

/** Compare every other pixel of clear sky with the twin; returns the statistics. */
async function compareSky(page: Page) {
  await clearScreen(page, { orbits: false, stars: false });
  await hideInterface(page);
  await waitFrames(page, 4);
  const before = await probe(page);
  const png = await page.screenshot();
  const p = await probe(page);
  // The camera must not have moved while the screenshot was taken.
  expect(p.o).toEqual(before.o);
  expect(p.forward).toEqual(before.forward);
  await test.info().attach('sky', { body: png, contentType: 'image/png' });
  expect(p.scale, 'true scale: the atmosphere is drawn at its real size').toBe(1);
  expect(p.table, 'the page has loaded the sky table').toBe(true);

  // As render/atmosphere.ts (atmosphereOf, Airs) turns the catalogue entry into coefficients.
  const single = makeAtmosphere(atmosphereInputsOf(p.atmosphere));
  const atm = withSkyTable(single, skyTable);
  const img = await decode(page, png, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
  // Display value per unit I/F: the sunlight at Earth times the exposure (held at 1).
  const light = sunlightAt(p.sunDistKm);
  const k = VIEW.height / 2 / Math.tan(p.fovY / 2);
  const f = norm(p.forward);
  const r = norm(cross(f, p.up));
  const u = cross(r, f);
  const clear: V3 = [
    p.radii[0] + CLEARANCE_KM,
    p.radii[1] + CLEARANCE_KM,
    p.radii[2] + CLEARANCE_KM,
  ];
  let n = 0;
  let bright = 0;
  // How far the table moves the twin's pixels: what the comparison holds the shader to.
  let tableEffect = 0;
  let worst = { err: 0, x: 0, y: 0, got: [0, 0, 0], want: [0, 0, 0] };
  for (let y = 1; y < VIEW.height; y += 2) {
    for (let x = 1; x < VIEW.width; x += 2) {
      const sx = (x + 0.5 - VIEW.width / 2) / k;
      const sy = (VIEW.height / 2 - (y + 0.5)) / k;
      const d = norm([
        f[0] + r[0] * sx + u[0] * sy,
        f[1] + r[1] * sx + u[1] * sy,
        f[2] + r[2] * sx + u[2] * sy,
      ]);
      const seg = atmosphereSegment(p.o, d, p.radii, atm.topKm);
      if (!seg || seg.ground) continue;
      const low = rayEllipsoid(p.o, d, clear);
      if (low && low[1] > 0) continue;
      const trace = (a: typeof atm) =>
        integrateSegment(a, p.radii, p.sunDir, p.sunAngularRadius, p.o, d, seg.t0, seg.t1)
          .inScatter;
      const want = trace(atm).map((v) => srgb(Math.min(v * light, 1)));
      if ((x & 7) === 1 && (y & 7) === 1) {
        const once = trace(single).map((v) => srgb(Math.min(v * light, 1)));
        tableEffect = Math.max(tableEffect, ...want.map((w, c) => Math.abs(w - once[c]!)));
      }
      const at = 3 * (y * VIEW.width + x);
      const got = [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
      const err = Math.max(...want.map((w, c) => Math.abs(w - got[c]!)));
      n++;
      if (Math.max(...want) > 40) bright++;
      if (err > worst.err) worst = { err, x, y, got, want: want.map((w) => +w.toFixed(2)) };
    }
  }
  test.info().annotations.push({
    type: 'sky vs twin',
    description: `${n} pixels (${bright} bright), worst ${worst.err.toFixed(2)} levels at (${worst.x}, ${worst.y}): got ${worst.got.join(',')} want ${worst.want.join(',')}; the table moves pixels by up to ${tableEffect.toFixed(1)} levels`,
  });
  return { n, bright, worst, tableEffect };
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the sky above the limb matches the scattering model, from low orbit`, async ({
    page,
  }) => {
    const app = await openApp(page, `?${gl}${T}&focus=earth&mode=lock&scale=true`);
    // 400 km up, looking at the horizon: the limb is in the middle of the view, lit by a
    // high Sun, with black space above it.
    await overSubsolarPoint(page, 400, 70);
    const s = await compareSky(page);
    expect(s.bright, 'enough of the glow is in view to test').toBeGreaterThan(300);
    expect(s.tableEffect, 'the table matters here').toBeGreaterThan(5 * TOLERANCE);
    expect(s.worst.err, JSON.stringify(s.worst)).toBeLessThanOrEqual(TOLERANCE);
    expectNoProblems(app);
  });

  if (backend === 'webgl2') {
    test('the sky matches the scattering model from inside the atmosphere', async ({ page }) => {
      const app = await openApp(page, `?${gl}${T}&focus=earth&mode=lock&scale=true`);
      // 20 km up, above the clouds, looking just below the horizontal: the whole upper half
      // of the view is sky seen from within the air.
      await overSubsolarPoint(page, 20, 80);
      const s = await compareSky(page);
      expect(s.bright, 'enough sky is in view to test').toBeGreaterThan(5000);
      expect(s.tableEffect, 'the table matters here').toBeGreaterThan(5 * TOLERANCE);
      expect(s.worst.err, JSON.stringify(s.worst)).toBeLessThanOrEqual(TOLERANCE);
      expectNoProblems(app);
    });
  }
}
