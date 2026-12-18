/**
 * The night sky's diffuse light, shader against twin: the zodiacal light and the Milky Way
 * (render/diffuseSky.ts against core/optics/zodiacal.ts and core/optics/milkyWay.ts), as
 * tests/e2e/night.spec.ts holds the air's light to its twin. Through the air, it is checked
 * there.
 *
 * With tone mapping and dither off and the exposure held, a pixel of empty sky near Earth is
 * the twin's light along the pixel's ray, times the exposure, as 8-bit sRGB. The stars are
 * turned off alone (`stars.enabled`), the bodies hidden and the Sun's glare off; what else is
 * drawn (the planets' points) is found in a second frame without the diffuse light and left
 * out.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { apply, multiply, transpose } from '../../src/core/math/mat3';
import { ICRS_TO_GALACTIC } from '../../src/core/frames/galactic';
import { milkyWayRgb, parseMilkyWay } from '../../src/core/optics/milkyWay';
import { AU_KM } from '../../src/core/units/constants';
import { zodiacalGrid, zodiacalRgb, zodiacalWeight } from '../../src/core/optics/zodiacal';
import { ICRF_TO_RENDER } from '../../src/render/frame';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  waitFrames,
} from './helpers';
import { cross, norm, srgb, subPoint, type V3 } from './skyTwin';

const VIEW = { width: 960, height: 640 };
const NEW_MOON = 't=2026-12-09T00:52:00Z';
/** Largest difference allowed per channel, in 8-bit sRGB levels (night.spec.ts). */
const TOLERANCE = 2;
/** Linear display value the brightest compared pixels are exposed to. */
const PEAK = 0.8;

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

const MILKY_WAY = parseMilkyWay(
  new Uint8Array(
    gunzipSync(readFileSync(new URL('../../public/data/milky-way.bin', import.meta.url))),
  ),
);
const RENDER_TO_GALACTIC = multiply(ICRS_TO_GALACTIC, transpose(ICRF_TO_RENDER));

/** The camera and the Sun as the frame was drawn (ICRF km, SSB-relative). */
interface View {
  position: V3;
  forward: V3;
  up: V3;
  fovY: number;
  sun: V3;
  exposure: number;
  unixMs: number;
}

async function view(page: Page): Promise<View> {
  return page.evaluate((): View => {
    const a = window.__orrery!;
    const p = a.camera.pose!;
    const s = a.world.get('sun').state;
    const v = (q: ArrayLike<number>): [number, number, number] => [q[0]!, q[1]!, q[2]!];
    return {
      position: v(p.position),
      forward: v(p.forward),
      up: v(p.up),
      fovY: p.fovY,
      sun: v(s),
      exposure: a.engine!.hdr.state.exposure,
      unixMs: a.clock.instant.toUnixMs(),
    };
  });
}

interface Sample {
  x: number;
  y: number;
  want: V3;
  /** The Milky Way's share of the light (luminance). */
  milky: number;
}

/** The twin's light (linear, before the exposure) through every `step`th pixel. */
function twin(v: View, step: number): Sample[] {
  const R = ICRF_TO_RENDER;
  const rel: V3 = [v.sun[0] - v.position[0], v.sun[1] - v.position[1], v.sun[2] - v.position[2]];
  const sunR = apply(R, rel) as V3;
  const w = zodiacalWeight([-sunR[0] / AU_KM, -sunR[1] / AU_KM, -sunR[2] / AU_KM]);
  const sun = norm(sunR);
  const f = norm(apply(R, v.forward) as V3);
  const r = norm(cross(f, apply(R, v.up) as V3));
  const u = cross(r, f);
  const k = VIEW.height / 2 / Math.tan(v.fovY / 2);
  const g = zodiacalGrid();
  const out: Sample[] = [];
  const luma = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  for (let y = 1; y < VIEW.height; y += step) {
    for (let x = 1; x < VIEW.width; x += step) {
      const sx = (x + 0.5 - VIEW.width / 2) / k;
      const sy = (VIEW.height / 2 - (y + 0.5)) / k;
      const d = norm([
        f[0] + r[0] * sx + u[0] * sy,
        f[1] + r[1] * sx + u[1] * sy,
        f[2] + r[2] * sx + u[2] * sy,
      ]);
      const z = zodiacalRgb(g, d, sun);
      const m = milkyWayRgb(MILKY_WAY, apply(RENDER_TO_GALACTIC, d));
      const want: V3 = [z[0] * w + m[0], z[1] * w + m[1], z[2] * w + m[2]];
      out.push({ x, y, want, milky: luma(m) / luma(want) });
    }
  }
  return out;
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the zodiacal light near Earth matches its twin`, async ({ page }) => {
    // A million km above the point 120° east of the one under the Sun, looking down
    // through Earth (hidden): the view's centre 60° from the Sun, which is out of the frame,
    // its edges from 25° to 95° from it: the zodiacal light's steep fall along the ecliptic
    // and above it, its colour turning from the inner light's to the outer's.
    const r = await compare(page, gl, 'zodiacal light', (sun) => ({ lon: sun.lon + 120, lat: 0 }));
    expect(r.bright, 'the bright inner light is in view').toBeGreaterThan(5_000);
  });

  test(`${tag}the Milky Way near Earth matches its twin`, async ({ page }) => {
    // Looking towards Carina (RA 10h 45m, Dec −59.5°), 95° from the Sun: from above the
    // point opposite the one under it. Under the Sun lies RA☉ (17h 05m here, Dec −22.9°).
    const r = await compare(page, gl, 'Milky Way', (sun) => ({
      lon: sun.lon + (161.25 - 256.3) + 180,
      lat: 59.5,
    }));
    expect(r.milky, 'the Milky Way is most of the light over much of the frame').toBeGreaterThan(
      50_000,
    );
    expect(r.bright, 'its bright clouds are in view').toBeGreaterThan(2_000);
  });
}

/**
 * Hold the frame's exposure so that its brightest twin pixel shows at `PEAK`, and compare
 * every other pixel of empty sky with the twin; then check the layer is not drawn by day.
 */
async function compare(
  page: Page,
  gl: string,
  name: string,
  where: (sun: { lon: number; lat: number }) => { lon: number; lat: number },
): Promise<{ bright: number; milky: number }> {
  {
    const app = await openApp(page, `?${gl}${NEW_MOON}&focus=earth&mode=lock`);
    await clearScreen(page, { orbits: false, diffuse: true });
    await page.waitForFunction(() => window.__orrery!.scene!.diffuse.hasMilkyWay, null, {
      timeout: 60_000,
    });
    const sun = await subPoint(page, 'sun');
    await page.evaluate(({ lon, lat }) => {
      const a = window.__orrery!;
      a.clock.pause();
      a.setCameraMode('lock');
      a.camera.setView({ altitudeKm: 1e6, azDeg: lon, elDeg: lat, tiltDeg: 0 });
      a.engine!.toneMapped = false;
      a.engine!.hdr.dither = false;
      const s = a.scene!;
      s.glare.enabled = false;
      s.stars.enabled = false;
      s.bodies.group.visible = false;
      s.atmospheres.group.visible = false;
    }, where(sun));
    await hideInterface(page);
    await waitFrames(page, 3);
    const first = await view(page);
    const peak = Math.max(...twin(first, 16).map((s) => Math.max(...s.want)));
    const exposure = PEAK / peak;
    await page.evaluate((e) => (window.__orrery!.engine!.hdr.fixedExposure = e), exposure);
    await waitFrames(page, 3);
    expect(
      await page.evaluate(() => window.__orrery!.scene!.diffuse.mesh.visible),
      'drawn near Earth at this exposure',
    ).toBe(true);
    const png = await page.screenshot();
    const v = await view(page);
    expect(v.unixMs).toBe(first.unixMs);
    expect(v.forward).toEqual(first.forward);
    expect(v.exposure).toBe(exposure);
    // The same frame without the diffuse light: whatever it still draws is left out.
    await page.evaluate(() => (window.__orrery!.scene!.diffuse.enabled = false));
    await waitFrames(page, 3);
    const bare = await decode(page, await page.screenshot(), {
      x: 0,
      y: 0,
      w: VIEW.width,
      h: VIEW.height,
    });
    await test.info().attach(name, { body: png, contentType: 'image/png' });
    const img = await decode(page, png, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
    let worst = { err: 0, x: 0, y: 0, got: [0, 0, 0], want: [0, 0, 0] };
    let n = 0;
    let bright = 0;
    let milky = 0;
    let skipped = 0;
    for (const s of twin(v, 2)) {
      const i = s.y * VIEW.width + s.x;
      if (bare.value[i]! > 0) {
        skipped++;
        continue;
      }
      const want = s.want.map((c) => srgb(Math.min(c * exposure, 1)));
      const got = [img.rgb[3 * i]!, img.rgb[3 * i + 1]!, img.rgb[3 * i + 2]!];
      const err = Math.max(...want.map((c, k) => Math.abs(c - got[k]!)));
      n++;
      if (Math.max(...want) > 128) bright++;
      if (s.milky > 0.5) milky++;
      if (err > worst.err)
        worst = { err, x: s.x, y: s.y, got, want: want.map((c) => +c.toFixed(2)) };
    }
    test.info().annotations.push({
      type: `${name} vs twin`,
      description: `${n} pixels (${bright} bright, ${milky} mostly Milky Way, ${skipped} left out), exposure ${exposure.toExponential(3)}, worst ${worst.err.toFixed(2)} levels at (${worst.x}, ${worst.y}): got ${worst.got.join(',')} want ${worst.want.join(',')}`,
    });
    expect(n, 'most of the frame is empty sky').toBeGreaterThan(100_000);
    expect(worst.err, JSON.stringify(worst)).toBeLessThanOrEqual(TOLERANCE);

    // By day's exposure even the brightest diffuse light could not show: not drawn.
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.scene!.diffuse.enabled = true;
      a.engine!.hdr.fixedExposure = 1;
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.__orrery!.scene!.diffuse.mesh.visible)).toBe(false);
    expectNoProblems(app);
    return { bright, milky };
  }
}
