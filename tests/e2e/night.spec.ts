/**
 * The night sky's own light, shader against twin, as tests/e2e/atmosphere.spec.ts does for
 * sunlight: the Moon's light in the air (core/optics/atmosphere.ts with a `SecondLight`, the
 * shipped sky table) and the airglow (core/optics/airglow.ts, from the catalogue).
 *
 * With tone mapping and dither off and the exposure held, a pixel of night sky is the Moon's
 * light scattered towards the camera (I/F as if it were the Sun, times its weight and the
 * sunlight at Earth), plus the airglow's own light, times the exposure, as 8-bit sRGB. The
 * test takes the moonlight the scene used this frame (render/moonlight.ts; its value is
 * checked against the Moon's phase law by src/sim/moonlight.test.ts) and traces each pixel's
 * ray through the twin. Stars, orbits and the interface are hidden.
 *
 * One test keeps the sky's diffuse light behind the air (render/diffuseSky.ts) and hides only
 * the stars: there the twin adds the zodiacal light (core/optics/zodiacal.ts) and the Milky
 * Way's (core/optics/milkyWay.ts) along each ray times the air's transmittance, as the air's
 * multiply pass dims them.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { airglowAlong } from '../../src/core/optics/airglow';
import {
  atmosphereSegment,
  integrateSegment,
  makeAtmosphere,
  rayEllipsoid,
  STEPS,
  withSkyTable,
} from '../../src/core/optics/atmosphere';
import { parseSkyTable } from '../../src/core/optics/skyTable';
import { zodiacalGrid, zodiacalRgb } from '../../src/core/optics/zodiacal';
import { ICRS_TO_GALACTIC } from '../../src/core/frames/galactic';
import { apply } from '../../src/core/math/mat3';
import { milkyWayRgb, parseMilkyWay } from '../../src/core/optics/milkyWay';
import { ICRF_TO_RENDER } from '../../src/render/frame';
import { airglowOf } from '../../src/sim/airglowSpec';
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
import { dot, pixelRay, probe, type Probe, srgb, subPoint, type V3 } from './skyTwin';

const VIEW = { width: 960, height: 640 };
/** Full Moon, ten weeks from the nearest lunar eclipse. */
const FULL_MOON = 't=2026-12-24T01:28:00Z';
/** New Moon: no moonlight, only the airglow. */
const NEW_MOON = 't=2026-12-09T00:52:00Z';
/** New Moon near the March equinox: the Sun near the equator. */
const SPRING_NEW_MOON = 't=2027-03-08T09:30:00Z';
/** Rays must pass at least this high above the surface: clear of the deck (5 km) and the limb. */
const CLEARANCE_KM = 8;
/**
 * Largest difference allowed per channel, in 8-bit sRGB levels, as for sunlight
 * (atmosphere.spec.ts): 8-bit rounding alone accounts for 0.5. A real disagreement (the Moon
 * from the wrong place, a missed weight or channel, the shells at the wrong heights, the far
 * glow not dimmed) shows as tens of levels.
 */
const TOLERANCE = 2;
/** Linear display value the brightest compared pixels are exposed to. */
const PEAK = 0.8;
/**
 * Pixels this close to the silhouette of a shell's surface are not compared. There the glow
 * goes from nothing to most of its brightness within a pixel (the path through a shell grows
 * as the square root of the depth below its edge), so the hundredth of a pixel by which the
 * shader's rays and the twin's differ (measured: 0 to 0.02 px) moves a pixel that the edge
 * barely touches by tens of levels.
 */
const EDGE_PX = 2;

const milkyWay = parseMilkyWay(
  new Uint8Array(
    gunzipSync(readFileSync(new URL('../../public/data/milky-way.bin', import.meta.url))),
  ),
);
const tableBytes = readFileSync(new URL('../../public/data/sky-earth.bin', import.meta.url));
const skyTable = parseSkyTable(
  tableBytes.buffer.slice(tableBytes.byteOffset, tableBytes.byteOffset + tableBytes.length),
).table;

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

/** Camera `altitudeKm` above (lon, lat), `tiltDeg` from straight down (tilting looks north). */
async function placeCamera(
  page: Page,
  at: { lon: number; lat: number },
  altitudeKm: number,
  tiltDeg: number,
) {
  await page.evaluate(
    ({ at, altitudeKm, tiltDeg }) => {
      const a = window.__orrery!;
      a.clock.pause();
      a.setCameraMode('lock');
      a.camera.setView({ altitudeKm, azDeg: at.lon, elDeg: at.lat, tiltDeg });
      a.engine!.toneMapped = false;
      a.engine!.hdr.dither = false;
    },
    { at, altitudeKm, tiltDeg },
  );
}

/** One pixel's ray and what the twin says it shows (linear, before the exposure). */
interface Sample {
  x: number;
  y: number;
  want: V3;
}

/**
 * The twin's light for every `step`th pixel of sky whose ray stays clear of the ground and the
 * clouds, and of the shells' edges (and, with the Moon, more than 3° from its disk).
 */
function twinSky(p: Probe, step: number, zodiacal = false): Sample[] {
  const single = makeAtmosphere(atmosphereInputsOf(p.atmosphere));
  // Body frame → render frame (ecliptic axes), where the zodiacal light is looked up. The
  // layer takes the Sun from the camera, the probe from Earth's centre: 4 × 10⁻⁵ rad apart
  // from 20 km up, far below what moves a level.
  const R = p.icrfToBody;
  const toIcrf = (v: V3): V3 =>
    [0, 1, 2].map((k) => R[k]! * v[0] + R[3 + k]! * v[1] + R[6 + k]! * v[2]) as V3;
  const toRender = (v: V3): V3 => {
    const icrf = toIcrf(v);
    const m = ICRF_TO_RENDER;
    return [0, 1, 2].map(
      (r) => m[3 * r]! * icrf[0] + m[3 * r + 1]! * icrf[1] + m[3 * r + 2]! * icrf[2],
    ) as V3;
  };
  const grid = zodiacal ? zodiacalGrid() : null;
  const sunRender = toRender(p.sunDir);
  const atm = withSkyTable(single, skyTable);
  const layers = airglowOf(p.atmosphere);
  const light = sunlightAt(p.sunDistKm);
  const ray = pixelRay(p, VIEW.width, VIEW.height);
  const grow = (h: number): V3 => [p.radii[0] + h, p.radii[1] + h, p.radii[2] + h];
  const clear = grow(CLEARANCE_KM);
  const surfaces = layers.flatMap((l) => [grow(l.bottomKm), grow(l.topKm)]);
  const meets = (d: V3, r: V3) => (rayEllipsoid(p.o, d, r)?.[1] ?? -1) > 0;
  // Near a shell's edge if a ray EDGE_PX away meets one of its surfaces and this one does
  // not, or the other way round.
  const nearEdge = (x: number, y: number, d: V3) => {
    const around = [
      ray(x - EDGE_PX, y),
      ray(x + EDGE_PX, y),
      ray(x, y - EDGE_PX),
      ray(x, y + EDGE_PX),
    ];
    return surfaces.some((r) => {
      const m = meets(d, r);
      return around.some((e) => meets(e, r) !== m);
    });
  };
  const moon = p.moon ? { dir: [0, 0, 1] as V3, ...p.moon } : null;
  const toMoon = p.moon
    ? (() => {
        const q = p.moon.position;
        const v: V3 = [q[0] - p.o[0], q[1] - p.o[1], q[2] - p.o[2]];
        const n = Math.hypot(...v);
        return [v[0] / n, v[1] / n, v[2] / n] as V3;
      })()
    : null;
  const out: Sample[] = [];
  for (let y = 1; y < VIEW.height; y += step) {
    for (let x = 1; x < VIEW.width; x += step) {
      const d = ray(x, y);
      if (toMoon && dot(d, toMoon) > Math.cos((3 * Math.PI) / 180)) continue;
      if (meets(d, clear)) continue;
      const seg = atmosphereSegment(p.o, d, p.radii, atm.topKm);
      if (seg?.ground) continue;
      if (nearEdge(x, y, d)) continue;
      let L: V3 = [0, 0, 0];
      let T: V3 = [1, 1, 1];
      if (seg) {
        const r = integrateSegment(
          atm,
          p.radii,
          p.sunDir,
          p.sunAngularRadius,
          p.o,
          d,
          seg.t0,
          seg.t1,
          STEPS,
          [],
          moon,
        );
        L = [r.inScatter[0] * light, r.inScatter[1] * light, r.inScatter[2] * light];
        T = [...r.transmittance];
      }
      const g = airglowAlong(layers, p.radii, p.o, d, T, false);
      const z: number[] = grid ? [...zodiacalRgb(grid, toRender(d), sunRender)] : [0, 0, 0];
      if (grid) {
        const m = milkyWayRgb(milkyWay, apply(ICRS_TO_GALACTIC, toIcrf(d)));
        for (let k = 0; k < 3; k++) z[k] = z[k]! + m[k]!;
      }
      out.push({
        x,
        y,
        want: [L[0] + g[0] + T[0] * z[0]!, L[1] + g[1] + T[1] * z[1]!, L[2] + g[2] + T[2] * z[2]!],
      });
    }
  }
  return out;
}

/** Hold the exposure so the brightest samples read `PEAK`; compare the frame with the twin. */
async function compareNight(page: Page, zodiacal = false) {
  if (zodiacal) {
    // The stars alone are hidden: the diffuse light behind them stays (it follows the
    // stars' setting). So are the planets' points, and the Sun's glare, below the horizon
    // here, is off.
    await clearScreen(page, { orbits: false, diffuse: true });
    await page.evaluate(() => {
      const s = window.__orrery!.scene!;
      s.stars.enabled = false;
      s.points.batch.mesh.visible = false;
      s.glare.enabled = false;
    });
    await page.waitForFunction(() => window.__orrery!.scene!.diffuse.hasMilkyWay, null, {
      timeout: 60_000,
    });
  } else await clearScreen(page, { orbits: false, stars: false });
  await hideInterface(page);
  await waitFrames(page, 3);
  const first = await probe(page);
  expect(first.scale, 'true scale: the atmosphere is drawn at its real size').toBe(1);
  expect(first.table, 'the page has loaded the sky table').toBe(true);
  // The exposure, from a coarse pass of the twin: the 99th percentile of the brightest
  // channel among lit samples (black space aside), so that a few pixels may clip, in both.
  const peaks = twinSky(first, 8, zodiacal)
    .map((s) => Math.max(...s.want))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const exposure = PEAK / peaks[Math.floor(peaks.length * 0.99)]!;
  await page.evaluate((e) => (window.__orrery!.engine!.hdr.fixedExposure = e), exposure);
  await waitFrames(page, 3);
  const before = await probe(page);
  const png = await page.screenshot();
  const p = await probe(page);
  // The clock, the camera and the moonlight must not have moved while the screenshot was
  // taken. The twin traces the scene as drawn: whether the Moon's light shows depends on the
  // exposure (render/moonlight.ts), which changed since the first probe.
  expect(p.unixMs, `frames ${first.frames} → ${p.frames}`).toBe(first.unixMs);
  expect(p.o).toEqual(before.o);
  expect(p.forward).toEqual(before.forward);
  expect(p.moon).toEqual(before.moon);
  expect(p.exposure).toBe(exposure);
  const samples = twinSky(p, 2, zodiacal);
  await test.info().attach('night', { body: png, contentType: 'image/png' });
  const img = await decode(page, png, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
  let worst = { err: 0, x: 0, y: 0, got: [0, 0, 0], want: [0, 0, 0] };
  let bright = 0;
  for (const s of samples) {
    const want = s.want.map((v) => srgb(Math.min(v * exposure, 1)));
    const at = 3 * (s.y * VIEW.width + s.x);
    const got = [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
    const err = Math.max(...want.map((w, c) => Math.abs(w - got[c]!)));
    if (Math.max(...want) > 40) bright++;
    if (err > worst.err) worst = { err, x: s.x, y: s.y, got, want: want.map((w) => +w.toFixed(2)) };
  }
  test.info().annotations.push({
    type: 'night sky vs twin',
    description: `${samples.length} pixels (${bright} bright), exposure ${exposure.toExponential(3)}, worst ${worst.err.toFixed(2)} levels at (${worst.x}, ${worst.y}): got ${worst.got.join(',')} want ${worst.want.join(',')}`,
  });
  return { n: samples.length, bright, worst, probe: p };
}

test('the moonlit sky matches the scattering model, from inside the atmosphere', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${FULL_MOON}&focus=earth&mode=lock&scale=true`);
  // 20 km up, above the clouds, 50° south of the point under the Moon, looking north 5°
  // above the horizontal: the Moon some 40° up, just above the view, with the sky from 10°
  // to beyond 90° from it in view; the Sun, opposite, some 40° below the horizon.
  const sub = await subPoint(page, 'moon');
  await placeCamera(page, { lon: sub.lon, lat: sub.lat - 50 }, 20, 95);
  const s = await compareNight(page);
  const m = s.probe.moon;
  expect(m, 'the Moon lights the air').not.toBeNull();
  // Full Moon: 2.5 × 10⁻⁶ of the Sun's light (sim/moonlight.test.ts checks its phase law).
  const y = 0.2126 * m!.weight[0] + 0.7152 * m!.weight[1] + 0.0722 * m!.weight[2];
  expect(y).toBeGreaterThan(1.8e-6);
  expect(y).toBeLessThan(3.2e-6);
  // The Sun is far below: this sky is the Moon's (and the glow's) alone.
  expect(dot(s.probe.sunDir, s.probe.o) / Math.hypot(...s.probe.o)).toBeLessThan(-0.5);
  expect(s.bright, 'enough moonlit sky is in view to test').toBeGreaterThan(5000);
  expect(s.worst.err, JSON.stringify(s.worst)).toBeLessThanOrEqual(TOLERANCE);
  expectNoProblems(app);
});

test('the zodiacal light and the Milky Way show through the air, dimmed by it', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${SPRING_NEW_MOON}&focus=earth&mode=lock&scale=true`);
  // 20 km up, 115° from the point under the Sun, over the pole (69° north, in March),
  // looking 5° above the horizontal towards where the Sun is, 25° below the horizon: the
  // zodiacal light from 30° to some 90° from the Sun, as bright as the airglow behind it
  // and brighter, seen through the air near the horizon, where the air dims it most.
  const sun = await subPoint(page, 'sun');
  await placeCamera(page, { lon: sun.lon + 180, lat: 65 - sun.lat }, 20, 95);
  const s = await compareNight(page, true);
  expect(s.worst.err, JSON.stringify(s.worst)).toBeLessThanOrEqual(TOLERANCE);
  // The diffuse light (mostly the zodiacal light here) is a large share of the light
  // compared, not a trace beneath it.
  const all = twinSky(s.probe, 8, true);
  const air = twinSky(s.probe, 8, false);
  const share = all.filter((a, i) => {
    const b = air[i]!;
    return a.want[1] > 1.5 * b.want[1];
  }).length;
  test.info().annotations.push({
    type: 'diffuse share',
    description: `${share} of ${all.length} coarse samples are a third or more diffuse light`,
  });
  expect(share / all.length).toBeGreaterThan(0.3);
  expectNoProblems(app);
});

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the airglow over the night limb matches the model, from low orbit`, async ({
    page,
  }) => {
    const app = await openApp(page, `?${gl}${NEW_MOON}&focus=earth&mode=lock&scale=true`);
    // 400 km above the point opposite the Sun, looking at the horizon: the limb, deep in
    // the night, with the glowing shells seen edge-on above it and black space beyond.
    const sun = await subPoint(page, 'sun');
    await placeCamera(page, { lon: sun.lon + 180, lat: -sun.lat }, 400, 70);
    // At new Moon the phase law still gives the Moon a little light (10⁻⁹ of the Sun's),
    // which a night this dark can show: it is below the horizon here, and the twin
    // includes it as the shaders do.
    const s = await compareNight(page);
    expect(s.bright, 'enough of the glow is in view to test').toBeGreaterThan(300);
    expect(s.worst.err, JSON.stringify(s.worst)).toBeLessThanOrEqual(TOLERANCE);
    expectNoProblems(app);
  });
}
