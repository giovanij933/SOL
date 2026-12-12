/**
 * The Sun's glare (render/glare.ts, sim/glare.ts): drawn where the Sun is, with the model's
 * profile and energy, dimmed by what hides the Sun and coloured by the air in the way.
 *
 * Every comparison holds the exposure, turns tone mapping and the dither off and takes two
 * frames, with and without the glare: their difference, decoded to linear display values,
 * is the glare alone. It is compared pixel by pixel with the profile the model predicts from
 * the Sun's magnitude, the exposure and the light that gets through, where it is neither
 * clipped (above 1) nor lost in the 8-bit steps (below a few hundredths).
 */

import { expect, test, type Page } from '@playwright/test';
import { ellipsoidVisibleFraction, sunVisibleFraction } from '@/core/optics/eclipse';
import { pointMagnitudeShift } from '@/sim/exposure';
import { GLARE, glareEnergy, glareStrength } from '@/sim/glare';
import type { GlareState } from '../../src/render/glare';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  settleExposure,
  waitFrames,
} from './helpers';

const VIEW = { width: 1200, height: 800 };
const T = 't=2026-12-05T13:00:00Z';
const LUMA = [0.2126, 0.7152, 0.0722] as const;

test.use({ viewport: VIEW, deviceScaleFactor: 1 });

/** sRGB code value (0–255) → linear. */
const decodeSrgb = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

interface GlareShot {
  state: GlareState;
  /** Sun's apparent magnitude from the camera, the exposure and the dark-sky exposure. */
  sunMag: number;
  exposure: number;
  eDark: number;
  /** The Sun's catalogue colour (CSS). */
  sunColor: string;
  /** Linear display values of the glare (with − without) and the raw codes with it. */
  diff: number[];
  raw: number[];
  region: { x: number; y: number; w: number; h: number };
}

/**
 * Hold the exposure at `exposure` (or the settled one), switch tone mapping and the dither
 * off, and photograph the glare: the frame with it minus the frame without.
 */
async function shootGlare(page: Page, exposure?: number): Promise<GlareShot> {
  await page.evaluate((e) => {
    const a = window.__orrery!;
    const h = a.engine!.hdr;
    h.fixedExposure = e ?? h.state.exposure;
    h.dither = false;
    a.engine!.toneMapped = false;
    a.scene!.glare.enabled = true;
  }, exposure ?? null);
  await waitFrames(page, 3);
  const info = await page.evaluate(() => {
    const a = window.__orrery!;
    const sun = a.world.get('sun');
    return {
      state: structuredClone(a.scene!.glare.state),
      sunMag: a.scene!.points.magnitude[sun.index]!,
      exposure: a.engine!.hdr.state.exposure,
      eDark: a.engine!.hdr.state.eDark,
      sunColor: sun.body.render.color,
    };
  });
  const s = info.state;
  const cx = ((s.centreNdc[0] + 1) / 2) * VIEW.width;
  const cy = ((1 - s.centreNdc[1]) / 2) * VIEW.height;
  const half = Math.ceil(s.diskPx + 70);
  const x0 = Math.max(0, Math.floor(cx - half));
  const y0 = Math.max(0, Math.floor(cy - half));
  const region = {
    x: x0,
    y: y0,
    w: Math.min(VIEW.width, Math.ceil(cx + half)) - x0,
    h: Math.min(VIEW.height, Math.ceil(cy + half)) - y0,
  };
  const withPng = await page.screenshot();
  await test.info().attach('with the glare', { body: withPng, contentType: 'image/png' });
  await page.evaluate(() => {
    window.__orrery!.scene!.glare.enabled = false;
  });
  await waitFrames(page, 3);
  const withoutPng = await page.screenshot();
  await page.evaluate(() => {
    window.__orrery!.scene!.glare.enabled = true;
  });
  const a = await decode(page, withPng, region);
  const b = await decode(page, withoutPng, region);
  const diff = a.rgb.map((v, i) => decodeSrgb(v) - decodeSrgb(b.rgb[i]!));
  return { ...info, diff, raw: a.rgb, region };
}

/** The model's glare (display value per channel) at CSS pixel (x, y) of the frame. */
function modelGlare(shot: GlareShot, peak: number, x: number, y: number): number[] {
  const s = shot.state;
  const cx = ((s.centreNdc[0] + 1) / 2) * VIEW.width;
  const cy = ((1 - s.centreNdc[1]) / 2) * VIEW.height;
  const rho = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
  if (rho >= s.diskPx + s.extentPx) return [0, 0, 0];
  const u = Math.max(rho - s.diskPx, 0) / GLARE.coreRadiusPx;
  const g = peak * (1 + u * u) ** -1.5;
  return s.color.map((c) => c * g);
}

/**
 * Compare the photographed glare with the model's: the energy from the Sun's magnitude,
 * the exposure and the light let through (visible fraction × transmittance), the profile
 * of sim/glare.ts about the Sun's projected centre, in the state's colour. Returns the
 * least-squares scale of the photograph against the model per channel, the relative rms
 * residual, and the offset of the glare's centroid from the model's (px).
 */
function compare(shot: GlareShot) {
  const s = shot.state;
  const tLum =
    LUMA[0] * s.transmittance[0] + LUMA[1] * s.transmittance[1] + LUMA[2] * s.transmittance[2];
  const shift = pointMagnitudeShift(shot.exposure, shot.eDark);
  const energy = glareEnergy(glareStrength(shot.sunMag, shift, s.visible * tLum));
  const peak = energy / (2 * Math.PI * GLARE.coreRadiusPx ** 2);
  const { x: x0, y: y0, w, h } = shot.region;
  const cx = ((s.centreNdc[0] + 1) / 2) * VIEW.width;
  const cy = ((1 - s.centreNdc[1]) / 2) * VIEW.height;
  const me = [0, 0, 0];
  const ee = [0, 0, 0];
  let res = 0;
  let norm = 0;
  // Centroids of the photograph and of the model over the same pixels: pixels left out
  // (clipped where the glare meets a bright limb) bias both alike.
  const centroid = { mx: 0, my: 0, m0: 0, ex: 0, ey: 0, e0: 0 };
  let used = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = 3 * (j * w + i);
      const e = modelGlare(shot, peak, x0 + i, y0 + j);
      const lum = LUMA[0] * e[0]! + LUMA[1] * e[1]! + LUMA[2] * e[2]!;
      // Unclipped, and well above the 8-bit steps.
      if (lum < 0.02 || lum > 0.6) continue;
      if (shot.raw[k]! >= 250 || shot.raw[k + 1]! >= 250 || shot.raw[k + 2]! >= 250) continue;
      used++;
      let mLum = 0;
      for (let c = 0; c < 3; c++) {
        const m = shot.diff[k + c]!;
        me[c] = me[c]! + m * e[c]!;
        ee[c] = ee[c]! + e[c]! * e[c]!;
        res += (m - e[c]!) ** 2;
        norm += e[c]! ** 2;
        mLum += LUMA[c]! * m;
      }
      centroid.mx += mLum * (x0 + i + 0.5 - cx);
      centroid.my += mLum * (y0 + j + 0.5 - cy);
      centroid.m0 += mLum;
      centroid.ex += lum * (x0 + i + 0.5 - cx);
      centroid.ey += lum * (y0 + j + 0.5 - cy);
      centroid.e0 += lum;
    }
  }
  return {
    energy,
    used,
    scale: me.map((v, c) => v / ee[c]!),
    rms: Math.sqrt(res / norm),
    offsetPx: Math.hypot(
      centroid.mx / centroid.m0 - centroid.ex / centroid.e0,
      centroid.my / centroid.m0 - centroid.ey / centroid.e0,
    ),
  };
}

/** The Sun's catalogue colour, linear, at unit luminance, times a transmittance. */
function expectedColor(css: string, t: readonly number[]): number[] {
  const srgb = [1, 3, 5].map((k) => decodeSrgb(parseInt(css.slice(k, k + 2), 16)));
  const lum = LUMA[0] * srgb[0]! + LUMA[1] * srgb[1]! + LUMA[2] * srgb[2]!;
  const tLum = LUMA[0] * t[0]! + LUMA[1] * t[1]! + LUMA[2] * t[2]!;
  return srgb.map((c, k) => (c / lum) * (t[k]! / tLum));
}

function report(label: string, shot: GlareShot, r: ReturnType<typeof compare>): void {
  const s = shot.state;
  test.info().annotations.push({
    type: label,
    description:
      `visible ${s.visible.toFixed(4)}, transmittance ${s.transmittance.map((t) => t.toFixed(3)).join('/')}, ` +
      `energy ${s.energy.toPrecision(5)} (model ${r.energy.toPrecision(5)}), ${r.used} px compared: ` +
      `scale ${r.scale.map((k) => k.toFixed(4)).join('/')}, rms ${r.rms.toFixed(4)}, centroid off by ${r.offsetPx.toFixed(3)} px`,
  });
}

function expectMatch(shot: GlareShot, r: ReturnType<typeof compare>): void {
  expect(shot.state.drawn, 'the glare is drawn').toBe(true);
  expect(r.used, 'enough pixels in range to compare').toBeGreaterThan(2000);
  expect(Math.abs(shot.state.energy / r.energy - 1), 'its energy is the model’s').toBeLessThan(
    1e-9,
  );
  // Measured on both back ends: scales within 3·10⁻⁴ of 1, rms 0.005 (8-bit rounding),
  // centroids 0.002 px apart. Over the annulus compared, where the profile falls about as
  // ρ⁻³, moving the glare by δ moves its centroid by about 1.5·δ: 0.1 px catches a
  // misplacement of 0.07 px (a half-pixel slip gives 0.75 px).
  for (const k of r.scale) {
    expect(Math.abs(k - 1), 'the photographed glare has the model’s brightness').toBeLessThan(0.01);
  }
  expect(r.rms, 'and its shape').toBeLessThan(0.02);
  expect(r.offsetPx, 'centred on the Sun').toBeLessThan(0.1);
  const want = expectedColor(shot.sunColor, shot.state.transmittance);
  for (let c = 0; c < 3; c++) {
    expect(Math.abs(shot.state.color[c]! / want[c]! - 1), 'in the Sun’s colour').toBeLessThan(1e-4);
  }
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}the glare is centred on the Sun with the model’s profile and energy`, async ({
    page,
  }) => {
    if (backend === 'webgpu') test.slow();
    const app = await openApp(page, `?${gl}${T}&focus=earth`);
    await clearScreen(page, { orbits: false, stars: false });
    await hideInterface(page);
    // Behind Earth, 20° from the Sun and 4° above the ecliptic: the Sun beside a crescent,
    // off both of the frame's centre lines (a flipped axis would show).
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      a.camera.frameSunlit(160, 4);
      a.camera.setView({ altitudeKm: 30_000 });
    });
    if (backend === 'webgl2') await settleExposure(page);
    const shot = await shootGlare(page, backend === 'webgpu' ? 6 : undefined);
    const r = compare(shot);
    report('beside Earth', shot, r);
    expect(Math.abs(shot.state.centreNdc[1]), 'off the horizontal centre line').toBeGreaterThan(
      0.03,
    );
    expect(shot.state.visible).toBe(1);
    expect(shot.state.transmittance).toEqual([1, 1, 1]);
    expectMatch(shot, r);

    if (backend === 'webgl2') {
      // Setting behind the limb: half the disk is hidden, and its light crosses the upper
      // air, dimmed and reddened (the mean over the part seen, core/optics/eclipse.ts). Red
      // gets through best; green need not beat blue: ozone's Chappuis band absorbs 550 nm 27
      // times more than 440 nm, and the grazing path crosses the stratosphere's ozone.
      // Measured 0.837/0.766/0.776 (R > B > G) once ozone was added; 0.889/0.837/0.778 before.
      await page.evaluate(() => {
        const a = window.__orrery!;
        a.engine!.hdr.fixedExposure = null;
        a.engine!.toneMapped = true;
        a.camera.frameSunlit(169.9, 0);
        a.camera.setView({ altitudeKm: 30_000 });
      });
      await settleExposure(page);
      const limb = await shootGlare(page);
      const rl = compare(limb);
      report('at Earth’s limb', limb, rl);
      const t = limb.state.transmittance;
      expect(limb.state.visible).toBeGreaterThan(0.2);
      expect(limb.state.visible).toBeLessThan(0.8);
      expect(t[0], 'reddened').toBeGreaterThan(t[1]);
      expect(t[0], 'reddened').toBeGreaterThan(t[2]);
      expect(Math.min(...t)).toBeGreaterThan(0.3);
      expectMatch(limb, rl);
    }
    expectNoProblems(app);
  });
}

test('the glare dims with the part of the Sun the Moon hides, and goes when it is all hidden', async ({
  page,
}) => {
  const app = await openApp(page, `?gl=1&${T}&focus=moon&scale=true`);
  await clearScreen(page, { orbits: false, stars: false });
  await hideInterface(page);
  /** From 20 000 km above the Moon, the Sun `dDeg` from the Moon's centre (seen from it). */
  const place = (dDeg: number) =>
    page.evaluate((dDeg) => {
      const a = window.__orrery!;
      a.clock.pause();
      const b = a.world.get('moon');
      const s = a.world.get('sun');
      const d = [0, 1, 2].map((i) => s.state[i]! - b.state[i]!);
      const R = a.camera.modeFrame(b);
      const l = [0, 1, 2].map(
        (r) => R[3 * r]! * d[0]! + R[3 * r + 1]! * d[1]! + R[3 * r + 2]! * d[2]!,
      );
      const n = Math.hypot(l[0]!, l[1]!, l[2]!);
      const lon = (Math.atan2(l[1]!, l[0]!) * 180) / Math.PI;
      const lat = (Math.asin(l[2]! / n) * 180) / Math.PI;
      a.camera.setView({ altitudeKm: 20_000, azDeg: lon + 180, elDeg: -lat + dDeg, tiltDeg: 0 });
    }, dDeg);
  /** The Sun and the Moon seen from the camera, in float64 (display positions and radii). */
  const geometry = () =>
    page.evaluate(() => {
      const a = window.__orrery!;
      const c = a.camera.pose!.position;
      const at = (id: string) => {
        const b = a.world.get(id);
        const rel = [0, 1, 2].map((k) => a.scale.displayPos[3 * b.index + k]! - c[k]!);
        const dist = Math.hypot(rel[0]!, rel[1]!, rel[2]!);
        return {
          rel,
          dist,
          dir: rel.map((x) => x / dist),
          radius: b.meanRadiusKm * a.scale.radiusScale[b.index]!,
          radii: b.radiiKm!.map((r) => r * a.scale.radiusScale[b.index]!),
          icrfToBody: b.icrfToBody,
        };
      };
      return { sun: at('sun'), moon: at('moon') };
    });

  // Moon's angular radius from 20 000 km: the Sun's centre on its limb.
  const bDeg = (Math.asin(1737.4 / (1737.4 + 20_000)) * 180) / Math.PI;
  await place(bDeg);
  await waitFrames(page, 2);
  const g = await geometry();
  const a = Math.asin(g.sun.radius / g.sun.dist);
  const b = Math.asin(g.moon.radius / g.moon.dist);
  const cos = g.sun.dir.reduce((acc, v, k) => acc + v * g.moon.dir[k]!, 0);
  const sphere = sunVisibleFraction(a, b, Math.acos(Math.min(cos, 1)));
  // The same with the Moon's ellipsoid in its own frame, as the app does it.
  const m = g.moon.icrfToBody!;
  const toBody = (v: number[]) =>
    [0, 1, 2].map((r) => m[3 * r]! * v[0]! + m[3 * r + 1]! * v[1]! + m[3 * r + 2]! * v[2]!);
  const ellipsoid = ellipsoidVisibleFraction(
    toBody(g.moon.rel.map((x) => -x)) as [number, number, number],
    toBody(g.sun.dir) as [number, number, number],
    a,
    g.moon.radii as [number, number, number],
  );

  const partial = await shootGlare(page, 100);
  const r = compare(partial);
  report('half behind the Moon', partial, r);
  test.info().annotations.push({
    type: 'visible fraction',
    description: `app ${partial.state.visible.toFixed(5)}, sphere ${sphere.toFixed(5)}, ellipsoid ${ellipsoid.toFixed(5)}`,
  });
  expect(sphere).toBeGreaterThan(0.3);
  expect(sphere).toBeLessThan(0.7);
  expect(
    Math.abs(partial.state.visible - sphere),
    'as for a sphere of the mean radius',
  ).toBeLessThan(0.015);
  expect(Math.abs(partial.state.visible - ellipsoid), 'exactly as for the ellipsoid').toBeLessThan(
    1e-6,
  );
  expectMatch(partial, r);

  // Wholly hidden: nothing.
  await place(0);
  await waitFrames(page, 2);
  const hidden = await shootGlare(page, 100);
  expect(hidden.state.visible).toBe(0);
  expect(hidden.state.drawn).toBe(false);
  const most = hidden.diff.reduce((acc, v) => Math.max(acc, Math.abs(v)), 0);
  expect(most, 'not a pixel changes').toBe(0);
  expectNoProblems(app);
});
