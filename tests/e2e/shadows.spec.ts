/**
 * Eclipse shadows (sim/shadows.ts, render/eclipseOptics.ts): where one body's shadow falls
 * on another, the light left at each pixel is the model's.
 *
 * Every comparison holds the exposure, turns tone mapping and the dither off and takes two
 * frames, with the shadows and without (`scene.shadows.enabled`). On Jupiter, where the
 * pixel is the lit cloud tops alone, the frame with the shadows is predicted from the one
 * without, pixel by pixel: each pixel's ray is cast in float64 from the camera pose to the
 * ellipsoid, and the light left at that point comes from `ellipsoidVisibleFraction`
 * (core/optics/eclipse.ts), whose geometry the accuracy tests check against NASA's eclipse
 * catalogues (tests/accuracy/eclipses.test.ts). On Earth the air adds light of its own, so
 * the shadow's core is located instead, and sized, against the model's.
 */

import { expect, test, type Page } from '@playwright/test';
import { ellipsoidVisibleFraction } from '@/core/optics/eclipse';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  settleExposure,
  waitFrames,
  type Gray,
} from './helpers';

type V3 = [number, number, number];

const VIEW = { width: 1200, height: 800 };
const LUMA = [0.2126, 0.7152, 0.0722] as const;

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const n = Math.sqrt(dot(a, a));
  return [a[0] / n, a[1] / n, a[2] / n];
};
const mul = (m: readonly number[], v: V3): V3 => [
  m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
  m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2],
  m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2],
];
const mulT = (m: readonly number[], v: V3): V3 => [
  m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
  m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
  m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2],
];
/** sRGB code value (0–255) → linear, and back (as a real number, unrounded). */
const decodeSrgb = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const encodeSrgb = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** A receiver of shadows and what shadows it, this frame (true km, ICRF, from its centre). */
interface ShadowScene {
  /** Camera pose (display km, ICRF). */
  pose: { position: V3; forward: V3; up: V3; fovY: number };
  /** The receiver's display centre and magnification, rotation and semi-axes (true km). */
  centre: V3;
  scale: number;
  R: number[];
  radii: V3;
  /** The Sun's centre, light-time corrected, and its radius. */
  sun: V3;
  sunRadiusKm: number;
  occulters: { id: string; offset: V3; R: number[]; radii: V3 }[];
  /** The camera mode's frame (rows in ICRF), to aim the camera. */
  frame: number[];
}

async function readScene(page: Page, id: string): Promise<ShadowScene> {
  return page.evaluate((id): ShadowScene => {
    const a = window.__orrery!;
    const b = a.world.get(id);
    const plan = a.scene!.shadows;
    const rec = plan.receivers[b.index]!;
    const pose = a.camera.pose!;
    const v3 = (v: ArrayLike<number>): [number, number, number] => [v[0]!, v[1]!, v[2]!];
    return {
      pose: {
        position: v3(pose.position),
        forward: v3(pose.forward),
        up: v3(pose.up),
        fovY: pose.fovY,
      },
      centre: v3(a.scale.displayPos.subarray(3 * b.index, 3 * b.index + 3)),
      scale: a.scale.radiusScale[b.index]!,
      R: [...b.icrfToBody!],
      radii: v3(b.radiiKm!),
      sun: v3(rec.sun),
      sunRadiusKm: plan.sunRadiusKm,
      occulters: rec.occulters.map((k, m) => {
        const o = a.world.bodies[k]!;
        return {
          id: o.body.id,
          offset: v3(rec.offsets[m]!),
          R: [...o.icrfToBody!],
          // Earth's with its air (the light below its top is bent, not blocked).
          radii: v3(plan.occulterRadiiKm(k)),
        };
      }),
      frame: [...a.camera.modeFrame(b)],
    };
  }, id);
}

/** The light left at `p` (true km from the receiver's centre, ICRF): the exact model. */
function lightAt(sc: ShadowScene, p: V3): number {
  const toSun = sub(sc.sun, p);
  const dist = Math.sqrt(dot(toSun, toSun));
  const s: V3 = [toSun[0] / dist, toSun[1] / dist, toSun[2] / dist];
  const a = Math.asin(Math.min(sc.sunRadiusKm / dist, 1));
  let f = 1;
  for (const o of sc.occulters) {
    f *= ellipsoidVisibleFraction(mul(o.R, sub(p, o.offset)), mul(o.R, s), a, o.radii);
  }
  return f;
}

/**
 * Where a line first meets the receiver's ellipsoid: from `o` along `d` (body frame, in the
 * same km as `radii`); null if it misses or the ellipsoid is behind.
 */
function firstHit(o: V3, d: V3, radii: V3): V3 | null {
  const os: V3 = [o[0] / radii[0], o[1] / radii[1], o[2] / radii[2]];
  const ds: V3 = [d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]];
  const qa = dot(ds, ds);
  const qb = dot(os, ds);
  const qc = dot(os, os) - 1;
  const disc = qb * qb - qa * qc;
  if (disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / qa;
  if (t <= 0) return null;
  return [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]];
}

/** Where each occulter's shadow axis (Sun → occulter) meets the receiver (true km, ICRF). */
function axisPoints(sc: ShadowScene): { id: string; p: V3 }[] {
  const out: { id: string; p: V3 }[] = [];
  for (const o of sc.occulters) {
    const u = norm(sub(o.offset, sc.sun));
    const hit = firstHit(mul(sc.R, o.offset), mul(sc.R, u), sc.radii);
    if (hit) out.push({ id: o.id, p: mulT(sc.R, hit) });
  }
  return out;
}

/** Camera rays per pixel, and the surface point each meets (true km, ICRF), in float64. */
function surfaceCaster(sc: ShadowScene) {
  const k = VIEW.height / 2 / Math.tan(sc.pose.fovY / 2);
  const f = norm(sc.pose.forward);
  const r = norm(cross(f, sc.pose.up));
  const u = cross(r, f);
  const o = mul(sc.R, sub(sc.pose.position, sc.centre));
  const displayRadii: V3 = [sc.radii[0] * sc.scale, sc.radii[1] * sc.scale, sc.radii[2] * sc.scale];
  /** At CSS position (x, y) of the frame (pixel centres at half-integers). */
  const at = (x: number, y: number): V3 | null => {
    const sx = (x - VIEW.width / 2) / k;
    const sy = (VIEW.height / 2 - y) / k;
    const d: V3 = [
      f[0] + r[0] * sx + u[0] * sy,
      f[1] + r[1] * sx + u[1] * sy,
      f[2] + r[2] * sx + u[2] * sy,
    ];
    const hit = firstHit(o, mul(sc.R, d), displayRadii);
    if (!hit) return null;
    // Displayed km about the centre → true km (the shaders' 1/S), back to ICRF.
    return mulT(sc.R, [hit[0] / sc.scale, hit[1] / sc.scale, hit[2] / sc.scale]);
  };
  /** Screen position (CSS px) of a point given in true km from the receiver's centre. */
  const project = (p: V3) => {
    const d = sub(
      [
        sc.centre[0] + p[0] * sc.scale,
        sc.centre[1] + p[1] * sc.scale,
        sc.centre[2] + p[2] * sc.scale,
      ],
      sc.pose.position,
    );
    const z = dot(d, f);
    return { x: VIEW.width / 2 + (dot(d, r) / z) * k, y: VIEW.height / 2 - (dot(d, u) / z) * k };
  };
  return { at, project, pxPerRad: k };
}

/** Aim the camera at `p` (true km from the target's centre), `altitudeKm` above the surface. */
async function lookDownAt(page: Page, sc: ShadowScene, p: V3, altitudeKm: number) {
  const l = mul(sc.frame, p);
  const azDeg = (Math.atan2(l[1], l[0]) * 180) / Math.PI;
  const elDeg = (Math.asin(l[2] / Math.sqrt(dot(l, l))) * 180) / Math.PI;
  await page.evaluate((v) => window.__orrery!.camera.setView({ ...v, tiltDeg: 0 }), {
    altitudeKm,
    azDeg,
    elDeg,
  });
}

/**
 * Hold the exposure, switch tone mapping and the dither off, and photograph the frame with
 * the shadows and without.
 */
async function shootShadows(page: Page, exposure: number): Promise<{ with: Gray; without: Gray }> {
  await page.evaluate((e) => {
    const a = window.__orrery!;
    a.engine!.hdr.fixedExposure = e;
    a.engine!.hdr.dither = false;
    a.engine!.toneMapped = false;
    a.scene!.shadows.enabled = true;
  }, exposure);
  await waitFrames(page, 3);
  const withPng = await page.screenshot();
  await test.info().attach('with the shadows', { body: withPng, contentType: 'image/png' });
  await page.evaluate(() => {
    window.__orrery!.scene!.shadows.enabled = false;
  });
  await waitFrames(page, 3);
  const withoutPng = await page.screenshot();
  await test.info().attach('without', { body: withoutPng, contentType: 'image/png' });
  await page.evaluate(() => {
    window.__orrery!.scene!.shadows.enabled = true;
  });
  const region = { x: 0, y: 0, w: VIEW.width, h: VIEW.height };
  return {
    with: await decode(page, withPng, region),
    without: await decode(page, withoutPng, region),
  };
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}Io’s and Europa’s shadows on Jupiter are the model’s, pixel by pixel`, async ({
    page,
  }) => {
    if (backend === 'webgpu') test.slow();
    // A double shadow transit: both shadows on the disk, about a fifth of its radius from
    // the sub-solar point.
    const app = await openApp(page, `?${gl}t=2026-12-22T12:30:00Z&focus=jupiter`);
    await clearScreen(page, { orbits: false, stars: false });
    await hideInterface(page);
    await page.evaluate(() => window.__orrery!.clock.pause());
    await waitFrames(page, 2);
    const first = await readScene(page, 'jupiter');
    expect(first.occulters.map((o) => o.id).sort()).toEqual(['europa', 'io']);
    const axes = axisPoints(first);
    expect(axes.length, 'both shadows on the disk').toBe(2);
    // From above the point midway between them, close enough that each umbra spans many
    // pixels.
    const mid: V3 = [0, 1, 2].map((c) => (axes[0]!.p[c]! + axes[1]!.p[c]!) / 2) as V3;
    await lookDownAt(page, first, mid, 60_000);
    await waitFrames(page, 2);
    if (backend === 'webgl2') await settleExposure(page);
    const exposure =
      backend === 'webgl2'
        ? await page.evaluate(() => 0.6 * window.__orrery!.engine!.hdr.state.exposure)
        : 4;
    const shot = await shootShadows(page, exposure);
    const sc = await readScene(page, 'jupiter');
    const cast = surfaceCaster(sc);

    // Predict each pixel with the shadows from the one without: its linear value times the
    // light left where its ray meets the cloud tops. Pixels the shadows cannot reach (the
    // model's light is 1) are compared too; pixels within two of the limb, too dark to
    // carry the ratio, or clipped are not.
    let n = 0;
    let shaded = 0;
    let sq = 0;
    let sqShaded = 0;
    let worst = { err: 0, x: 0, y: 0, got: 0, want: 0, light: 1 };
    const mass = { got: 0, want: 0, gx: 0, gy: 0, wx: 0, wy: 0 };
    let darkest = 1;
    for (let y = 0; y < VIEW.height; y++) {
      for (let x = 0; x < VIEW.width; x++) {
        const p = cast.at(x + 0.5, y + 0.5);
        if (!p) continue;
        if (!cast.at(x - 1.5, y + 0.5) || !cast.at(x + 2.5, y + 0.5)) continue;
        if (!cast.at(x + 0.5, y - 1.5) || !cast.at(x + 0.5, y + 2.5)) continue;
        const i = 3 * (y * VIEW.width + x);
        const without = [0, 1, 2].map((c) => shot.without.rgb[i + c]!);
        if (Math.max(...without) >= 250 || Math.min(...without) < 30) continue;
        const f = lightAt(sc, p);
        darkest = Math.min(darkest, f);
        if (f < 1) shaded++;
        n++;
        let lumGot = 0;
        let lumWant = 0;
        for (let c = 0; c < 3; c++) {
          const want = encodeSrgb(decodeSrgb(without[c]!) * f);
          const got = shot.with.rgb[i + c]!;
          const err = Math.abs(got - want);
          sq += err * err;
          if (f < 1) sqShaded += err * err;
          if (err > worst.err) worst = { err, x, y, got, want: +want.toFixed(2), light: f };
          lumGot += LUMA[c]! * (decodeSrgb(without[c]!) - decodeSrgb(got));
          lumWant += LUMA[c]! * decodeSrgb(without[c]!) * (1 - f);
        }
        mass.got += lumGot;
        mass.want += lumWant;
        mass.gx += lumGot * (x + 0.5);
        mass.gy += lumGot * (y + 0.5);
        mass.wx += lumWant * (x + 0.5);
        mass.wy += lumWant * (y + 0.5);
      }
    }
    const rms = Math.sqrt(sq / (3 * n));
    const rmsShaded = Math.sqrt(sqShaded / (3 * shaded));
    const offsetPx = Math.hypot(
      mass.gx / mass.got - mass.wx / mass.want,
      mass.gy / mass.got - mass.wy / mass.want,
    );
    // The umbrae's size on the screen: Io's radius against the Sun's, at its distance.
    const kmPerPx = 60_000 / cast.pxPerRad;
    test.info().annotations.push({
      type: 'shadows vs model',
      description:
        `${n} px compared (${shaded} shadowed, darkest ${darkest.toFixed(3)}), ~${kmPerPx.toFixed(0)} km/px; ` +
        `worst ${worst.err.toFixed(2)} levels at (${worst.x}, ${worst.y}): got ${worst.got} want ${worst.want} (light ${worst.light.toFixed(4)}); ` +
        `rms ${rms.toFixed(3)} levels (${rmsShaded.toFixed(3)} where shadowed) at exposure ${exposure.toPrecision(4)}; shadow light ${(mass.got / mass.want).toFixed(5)} of the model's, centroid off by ${offsetPx.toFixed(3)} px`,
    });
    expect(n, 'enough of the disk compared').toBeGreaterThan(100_000);
    expect(shaded, 'enough of it shadowed').toBeGreaterThan(5_000);
    expect(darkest, 'both umbrae in view').toBe(0);
    expect(worst.err, JSON.stringify(worst)).toBeLessThanOrEqual(2);
    // Measured on both back ends: worst 1.05 levels, rms 0.3 where shadowed (8-bit rounding
    // of both frames), the light taken within 1.1·10⁻⁴ of the model's and the centroid 0.02
    // (WebGL 2) and 0.04 px (WebGPU) from it. Shifting the shadows by a tenth of a pixel
    // moves the centroid as much; a wrong size or darkness shows in the light taken.
    expect(rmsShaded).toBeLessThan(0.6);
    expect(
      Math.abs(mass.got / mass.want - 1),
      'as much light taken as the model takes',
    ).toBeLessThan(0.01);
    expect(offsetPx, 'where the model puts it').toBeLessThan(0.1);
    expectNoProblems(app);
  });
}

test('the Moon’s shadow on Earth on 2024-04-08 has the model’s core, through the air', async ({
  page,
}) => {
  // Two full frames of Earth through the air on the software GPU, each layer of the night sky
  // added since (zodiacal light, the Milky Way) a little more per pixel: 2.4 min in December
  // 2026, 3.3 later, past the default limit.
  test.slow();
  // Greatest eclipse, 18:17:20 UTC (NASA: 18:18:29 TD, ΔT 69 s).
  const app = await openApp(page, '?gl=1&t=2024-04-08T18:17:20Z&focus=earth&mode=lock');
  await clearScreen(page, { orbits: false, stars: false });
  await hideInterface(page);
  await page.evaluate(() => {
    const a = window.__orrery!;
    a.clock.pause();
    a.setCameraMode('lock');
  });
  await waitFrames(page, 2);
  const first = await readScene(page, 'earth');
  const axis = axisPoints(first).find((a) => a.id === 'moon');
  expect(axis, 'the axis meets the ground').toBeDefined();
  // 4000 km above where the axis meets the ground.
  await lookDownAt(page, first, axis!.p, 4_000);
  await waitFrames(page, 2);
  await settleExposure(page);
  const exposure = await page.evaluate(() => 0.6 * window.__orrery!.engine!.hdr.state.exposure);
  const shot = await shootShadows(page, exposure);
  const sc = await readScene(page, 'earth');
  const cast = surfaceCaster(sc);
  const centre = cast.project(axis!.p);

  // The core: pixels left with under 2 % of their light (the umbra and the deepest penumbra
  // around it), in the photograph and, for the ground each pixel shows, in the model.
  const lum = (img: Gray, i: number) =>
    LUMA[0] * decodeSrgb(img.rgb[i]!) +
    LUMA[1] * decodeSrgb(img.rgb[i + 1]!) +
    LUMA[2] * decodeSrgb(img.rgb[i + 2]!);
  const got = { n: 0, x: 0, y: 0 };
  const want = { n: 0, x: 0, y: 0 };
  let darkest = 1;
  for (let y = 0; y < VIEW.height; y++) {
    for (let x = 0; x < VIEW.width; x++) {
      const i = 3 * (y * VIEW.width + x);
      const without = lum(shot.without, i);
      if (without < 0.02) continue;
      const ratio = lum(shot.with, i) / without;
      darkest = Math.min(darkest, ratio);
      if (ratio < 0.02) {
        got.n++;
        got.x += x + 0.5;
        got.y += y + 0.5;
      }
      const p = cast.at(x + 0.5, y + 0.5);
      if (p && lightAt(sc, p) < 0.02) {
        want.n++;
        want.x += x + 0.5;
        want.y += y + 0.5;
      }
    }
  }
  const g = { x: got.x / got.n, y: got.y / got.n };
  const w = { x: want.x / want.n, y: want.y / want.n };
  const kmPerPx = 4_000 / cast.pxPerRad;
  test.info().annotations.push({
    type: 'shadow core',
    description:
      `${got.n} px under 2 % (model ${want.n}), ~${kmPerPx.toFixed(2)} km/px; centre (${g.x.toFixed(2)}, ${g.y.toFixed(2)}), ` +
      `model's (${w.x.toFixed(2)}, ${w.y.toFixed(2)}), axis at (${centre.x.toFixed(2)}, ${centre.y.toFixed(2)})`,
  });
  expect(darkest, 'the umbra is black').toBe(0);
  expect(want.n, 'the core spans many pixels').toBeGreaterThan(2_000);
  // Measured: 0.5 % larger than the model's, centred 0.13 px (0.6 km) from it towards the
  // Sun's azimuth. The air over the ground is shadowed too, but along the slanting shadow:
  // on the side away from the Sun the air above a point lies farther out in the penumbra
  // than the point, and the light it scatters lifts the ratio there, moving the edge towards
  // the Sun by about the scattered fraction times the air's height times cot(altitude)
  // (0.37 for the Sun 70° up). The model's own core is 0.8 km off the axis, away from the Sun:
  // the ground curves away from the slanting cone.
  expect(Math.abs(got.n / want.n - 1), 'the model’s size').toBeLessThan(0.03);
  expect(Math.hypot(g.x - w.x, g.y - w.y), 'where the model puts it').toBeLessThan(0.3);
  expect(Math.hypot(w.x - centre.x, w.y - centre.y), 'about the shadow’s axis').toBeLessThan(0.5);
  expectNoProblems(app);
});

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the Moon turns copper in Earth’s umbra, as a disk and as a point (2025-03-14)`, async ({
    page,
  }) => {
    if (backend === 'webgpu') test.slow();
    // Mid-totality, 06:58:43 UTC: the whole Moon in the umbra, lit only by the sunlight
    // Earth's air bends in (core/optics/umbra.ts, ADR-0020).
    const app = await openApp(page, `?${gl}t=2025-03-14T06:58:43Z&focus=moon`);
    await clearScreen(page, { orbits: false, stars: false });
    await hideInterface(page);
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      // On the sunward side, 9000 km up: the near side fills the middle of the frame.
      a.camera.frameSunlit(0, 0);
      a.camera.setView({ altitudeKm: 9_000 });
    });
    await waitFrames(page, 2);
    const region = { x: 500, y: 300, w: 200, h: 200 };
    const shoot = async (exposure: number, shadows: boolean, name: string) => {
      await page.evaluate(
        ({ e, s }) => {
          const a = window.__orrery!;
          a.engine!.hdr.fixedExposure = e;
          a.engine!.hdr.dither = false;
          a.engine!.toneMapped = false;
          a.scene!.shadows.enabled = s;
        },
        { e: exposure, s: shadows },
      );
      await waitFrames(page, 3);
      const png = await page.screenshot();
      await test.info().attach(name, { body: png, contentType: 'image/png' });
      return decode(page, png, region);
    };
    // Without the shadows at an exposure for sunlight; in the umbra at one 2000 times longer.
    const LIT = 5;
    const GAIN = 2000;
    const without = await shoot(LIT, false, 'without the shadows');
    const within = await shoot(LIT * GAIN, true, 'in the umbra');
    await page.evaluate(() => {
      window.__orrery!.scene!.shadows.enabled = true;
    });

    // The model at every fourth pixel: the frame without the shadows times the bent light at
    // the pixel's surface point (the plan's twin of the shader) and the exposures' ratio.
    const sc = await readScene(page, 'moon');
    const cast = surfaceCaster(sc);
    const pixels: { i: number; p: V3 }[] = [];
    for (let y = 0; y < region.h; y += 4) {
      for (let x = 0; x < region.w; x += 4) {
        const p = cast.at(region.x + x + 0.5, region.y + y + 0.5);
        if (p) pixels.push({ i: y * region.w + x, p });
      }
    }
    const bent = await page.evaluate(
      (pts) => {
        const a = window.__orrery!;
        const moon = a.world.get('moon');
        return pts.map((p) => [...a.scene!.shadows.refractedAt(moon.index, p)]);
      },
      pixels.map((q) => q.p),
    );
    const linear = (v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const got = [0, 0, 0];
    const want = [0, 0, 0];
    let used = 0;
    pixels.forEach((q, n) => {
      const w = without.rgb.slice(3 * q.i, 3 * q.i + 3);
      const u = within.rgb.slice(3 * q.i, 3 * q.i + 3);
      // Pixels clipped in either frame, or too dark to measure, say nothing.
      if (Math.max(...w, ...u) >= 250 || Math.min(...w) < 40) return;
      used++;
      for (let c = 0; c < 3; c++) {
        got[c] = got[c]! + linear(u[c]!);
        want[c] = want[c]! + linear(w[c]!) * GAIN * bent[n]![c]!;
      }
    });
    expect(used, 'pixels measured').toBeGreaterThan(1500);
    // Red and green to 3 %; the blue, a hundredth of the red and a few levels of the 8-bit
    // frame, to 15 %.
    expect(Math.abs(got[0]! / want[0]! - 1), 'red').toBeLessThan(0.03);
    expect(Math.abs(got[1]! / want[1]! - 1), 'green').toBeLessThan(0.03);
    expect(Math.abs(got[2]! / want[2]! - 1), 'blue').toBeLessThan(0.15);
    // Copper: red well above green, hardly any blue.
    expect(got[0]! / got[1]!).toBeGreaterThan(4);
    expect(got[2]! / got[1]!).toBeLessThan(0.2);

    // Far away, drawn as a point (30° from the Sun, so Earth is not in front of it): its
    // magnitude from the light at its centre, all of it bent through the air.
    const mags = await page.evaluate(async () => {
      const a = window.__orrery!;
      a.camera.frameSunlit(30, 0);
      a.camera.setView({ altitudeKm: 5e6 });
      const moon = a.world.get('moon');
      const wait = (n: number) =>
        new Promise<void>((r) => {
          const f0 = a.frames;
          const tick = () => (a.frames >= f0 + n ? r() : requestAnimationFrame(tick));
          tick();
        });
      await wait(3);
      const plan = a.scene!.shadows;
      const dark = a.scene!.points.magnitude[moon.index]!;
      const light = plan.centreLight[moon.index]!;
      const bentLight = plan.centreRefractedLuminance(moon.index);
      plan.enabled = false;
      await wait(3);
      const lit = a.scene!.points.magnitude[moon.index]!;
      plan.enabled = true;
      return { dark, lit, light, bentLight };
    });
    expect(mags.light, 'no direct sunlight').toBe(0);
    expect(mags.lit, 'a bright point without the shadow').toBeLessThan(0);
    expect(mags.dark - mags.lit, 'some ten magnitudes fainter').toBeGreaterThan(8.5);
    expect(mags.dark - mags.lit).toBeLessThan(11.5);
    expect(mags.dark - mags.lit).toBeCloseTo(-2.5 * Math.log10(mags.bentLight), 3);

    // The info panel's magnitude from Earth takes the same light (to its one decimal).
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.store.setState({ panels: { ...a.store.getState().panels, info: true }, infoTab: 'body' });
    });
    const panel = page.locator('[data-tm="info-mag-earth"]');
    const panelMag = async () => Number((await panel.textContent())!.replace('\u2212', '-'));
    await expect.poll(panelMag, { timeout: 30_000 }).toBeGreaterThan(-8);
    const eclipsed = await panelMag();
    await page.evaluate(() => (window.__orrery!.scene!.shadows.enabled = false));
    await expect.poll(panelMag, { timeout: 30_000 }).toBeLessThan(-10);
    const full = await panelMag();
    await page.evaluate(() => (window.__orrery!.scene!.shadows.enabled = true));
    expect(Math.abs(eclipsed - full + 2.5 * Math.log10(mags.bentLight))).toBeLessThan(0.1 + 1e-9);
    expectNoProblems(app);
  });
}
