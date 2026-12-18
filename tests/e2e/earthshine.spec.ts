/**
 * Earthshine on the Moon, shader against an independent twin: the night side of a young
 * crescent Moon lit by the nearly full Earth (render/bodyMaterial.ts `planetshine`, from
 * sim/planetshine.ts).
 *
 * The twin is written here from the published law, not from the app's code: Earth's V
 * magnitude seen from the Moon, Mallama & Hilton (2018), V = −3.99 + 5 log₁₀(r·Δ) −
 * 1.060·10⁻³ α + 2.054·10⁻⁴ α² (r, Δ in au, α Earth's phase angle in degrees), against the
 * Sun's there (−26.76 + 5 log₁₀ r☾), lighting a Lambert surface of the Moon's catalogue albedo
 * from Earth's centre. The Moon's map is served flat (the albedo is then the same everywhere,
 * 1.5 × 0.12), the exposure held so that the brightest earthlit pixel reads 0.8, tone mapping
 * and dither off. Every pixel of the disk the Sun does not reach, away from the limb, must be
 * the twin's within two levels of 8-bit sRGB. Earth's light there (about 10⁻⁴ of sunlight) is
 * the published law's: the shader's Earth comes from the catalogue (src/catalog/data/earth.json).
 */

import { expect, test, type Page } from '@playwright/test';
import { AU_KM, SUN_APPARENT_MAG_V } from '../../src/core/units/constants';
import {
  clearScreen,
  decode,
  expectNoProblems,
  hideInterface,
  openApp,
  uniformMaps,
  waitFrames,
} from './helpers';
import { cross, norm, srgb, type V3 } from './skyTwin';

const VIEW = { width: 800, height: 600 };
/** Two days after the new Moon of 8 March 2027: a crescent 25° from the Sun, Earth nearly full. */
const T = 't=2027-03-10T12:00:00Z';
const TOLERANCE = 2;
const PEAK = 0.8;
/** The Moon's Lambert albedo on a flat map: 1.5 × its geometric albedo (sim/photometry.ts). */
const ALBEDO = 1.5 * 0.12;
const AMBIENT = 1e-8;

test.use({ viewport: VIEW, deviceScaleFactor: 1, serviceWorkers: 'block' });

interface Scene {
  cam: V3;
  forward: V3;
  up: V3;
  fovY: number;
  moon: V3;
  earth: V3;
  sun: V3;
  radii: V3;
  icrfToBody: number[];
  exposure: number;
}

async function scene(page: Page): Promise<Scene> {
  return page.evaluate((): Scene => {
    const a = window.__orrery!;
    const p = a.camera.pose!;
    const v = (q: ArrayLike<number>): [number, number, number] => [q[0]!, q[1]!, q[2]!];
    const m = a.world.get('moon');
    return {
      cam: v(p.position),
      forward: v(p.forward),
      up: v(p.up),
      fovY: p.fovY,
      moon: v(m.state),
      earth: v(a.world.get('earth').state),
      sun: v(a.world.get('sun').state),
      radii: v(m.radiiKm!),
      icrfToBody: [...m.icrfToBody!],
      exposure: a.engine!.hdr.state.exposure,
    };
  });
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** Earth's light on the Moon relative to full sunlight at 1 au (Mallama & Hilton 2018). */
function earthshine(s: Scene): number {
  const toSunFromEarth = sub(s.sun, s.earth);
  const toMoonFromEarth = sub(s.moon, s.earth);
  const r = len(toSunFromEarth) / AU_KM;
  const delta = len(toMoonFromEarth) / AU_KM;
  const alpha =
    (Math.acos(
      dot(toSunFromEarth, toMoonFromEarth) / (len(toSunFromEarth) * len(toMoonFromEarth)),
    ) *
      180) /
    Math.PI;
  const v = -3.99 + 5 * Math.log10(r * delta) - 1.06e-3 * alpha + 2.054e-4 * alpha * alpha;
  const rMoon = len(sub(s.sun, s.moon)) / AU_KM;
  const sunAtMoon = SUN_APPARENT_MAG_V + 5 * Math.log10(rMoon);
  // Relative to the Sun's light on the Moon, times that light relative to 1 au.
  return Math.pow(10, -0.4 * (v - sunAtMoon)) / (rMoon * rMoon);
}

interface Sample {
  x: number;
  y: number;
  want: number;
}

/** The twin's luminance for every `step`th pixel on the Moon's night side, off the limb. */
function twin(s: Scene, step: number): { samples: Sample[]; shine: number; earthAlpha: number } {
  const shine = earthshine(s);
  const f = norm(s.forward);
  const r = norm(cross(f, s.up));
  const u = cross(r, f);
  const k = VIEW.height / 2 / Math.tan(s.fovY / 2);
  const o = sub(s.cam, s.moon);
  const toEarth = norm(sub(s.earth, s.moon));
  const toSun = norm(sub(s.sun, s.moon));
  const R = s.icrfToBody;
  const body = (v: V3): V3 => [
    R[0]! * v[0] + R[1]! * v[1] + R[2]! * v[2],
    R[3]! * v[0] + R[4]! * v[1] + R[5]! * v[2],
    R[6]! * v[0] + R[7]! * v[1] + R[8]! * v[2],
  ];
  // In the body frame, scaled to the unit sphere (the shader's ellipsoid).
  const ob = body(o);
  const ou: V3 = [ob[0] / s.radii[0], ob[1] / s.radii[1], ob[2] / s.radii[2]];
  const samples: Sample[] = [];
  for (let y = 1; y < VIEW.height; y += step) {
    for (let x = 1; x < VIEW.width; x += step) {
      const sx = (x + 0.5 - VIEW.width / 2) / k;
      const sy = (VIEW.height / 2 - (y + 0.5)) / k;
      const d = body(
        norm([
          f[0] + r[0] * sx + u[0] * sy,
          f[1] + r[1] * sx + u[1] * sy,
          f[2] + r[2] * sx + u[2] * sy,
        ]),
      );
      const du: V3 = [d[0] / s.radii[0], d[1] / s.radii[1], d[2] / s.radii[2]];
      const a = dot(du, du);
      const b = dot(ou, du);
      const c = dot(ou, ou) - 1;
      const disc = b * b - a * c;
      // Away from the limb, whose antialiased edge is a pixel wide: the ray meets the
      // surface at least 12° from grazing (some 10 pixels in from the edge here).
      if (!(disc > 0)) continue;
      const t = (-b - Math.sqrt(disc)) / a;
      const pu: V3 = [ou[0] + t * du[0], ou[1] + t * du[1], ou[2] + t * du[2]];
      const n = norm([pu[0] / s.radii[0], pu[1] / s.radii[1], pu[2] / s.radii[2]]);
      if (-dot(n, norm(d)) < Math.sin((12 * Math.PI) / 180)) continue;
      // Out of the sunlight (a margin for the terminator's antialiasing).
      if (dot(n, body(toSun)) > -0.02) continue;
      const ne = Math.max(dot(n, body(toEarth)), 0);
      samples.push({ x, y, want: ALBEDO * (shine * ne + AMBIENT) });
    }
  }
  const e = norm(sub(s.sun, s.earth));
  const m = norm(sub(s.moon, s.earth));
  return { samples, shine, earthAlpha: (Math.acos(dot(e, m)) * 180) / Math.PI };
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  const tag = backend === 'webgpu' ? '@webgpu ' : '';
  const gl = backend === 'webgl2' ? 'gl=1&' : '';

  test(`${tag}earthshine lights the Moon's night side as Earth's phase law says`, async ({
    page,
  }) => {
    const maps = await uniformMaps(page, ['moon']);
    const app = await openApp(page, `?${gl}${T}&focus=moon&mode=lock&scale=true`);
    await clearScreen(page, { orbits: false, stars: false });
    // Above the point under Earth, three radii up: the near side, nearly all of it dark.
    await page.evaluate(() => {
      const a = window.__orrery!;
      a.clock.pause();
      const m = a.world.get('moon');
      const e = a.world.get('earth');
      const d = [0, 1, 2].map((k) => e.state[k]! - m.state[k]!);
      const R = a.camera.modeFrame(m);
      const l = [0, 1, 2].map(
        (r) => R[3 * r]! * d[0]! + R[3 * r + 1]! * d[1]! + R[3 * r + 2]! * d[2]!,
      );
      a.camera.setView({
        altitudeKm: 2 * m.meanRadiusKm,
        azDeg: (Math.atan2(l[1]!, l[0]!) * 180) / Math.PI,
        elDeg: (Math.asin(l[2]! / Math.hypot(l[0]!, l[1]!, l[2]!)) * 180) / Math.PI,
        tiltDeg: 0,
      });
      a.engine!.toneMapped = false;
      a.engine!.hdr.dither = false;
      a.scene!.glare.enabled = false;
    });
    await page.waitForFunction(() => window.__orrery!.scene!.textures.loadedWidth('moon') > 0);
    await hideInterface(page);
    await waitFrames(page, 3);
    const first = await scene(page);
    const coarse = twin(first, 8);
    const peak = Math.max(...coarse.samples.map((s) => s.want));
    const exposure = PEAK / peak;
    await page.evaluate((e) => (window.__orrery!.engine!.hdr.fixedExposure = e), exposure);
    await waitFrames(page, 3);
    const png = await page.screenshot();
    await test.info().attach('earthshine', { body: png, contentType: 'image/png' });
    const s = await scene(page);
    expect(s.exposure).toBe(exposure);
    expect(s.cam).toEqual(first.cam);
    const img = await decode(page, png, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
    const { samples, shine, earthAlpha } = twin(s, 2);
    let worst = { err: 0, x: 0, y: 0, got: 0, want: 0 };
    let lit = 0;
    for (const p of samples) {
      const i = p.y * VIEW.width + p.x;
      const want = srgb(Math.min(p.want * exposure, 1));
      if (want > 64) lit++;
      // Grey surface, grey light: every channel the same.
      for (let c = 0; c < 3; c++) {
        const got = img.rgb[3 * i + c]!;
        const err = Math.abs(got - want);
        if (err > worst.err) worst = { err, x: p.x, y: p.y, got, want: +want.toFixed(2) };
      }
    }
    test.info().annotations.push({
      type: 'earthshine vs twin',
      description: `Earth's phase ${earthAlpha.toFixed(1)}°, its light on the Moon ${shine.toExponential(3)} of sunlight at 1 au; ${samples.length} pixels (${lit} well lit), exposure ${exposure.toExponential(3)}, worst ${worst.err.toFixed(2)} levels at (${worst.x}, ${worst.y}): got ${worst.got} want ${worst.want}`,
    });
    expect(
      samples.length,
      'most of the disk is dark (every second pixel each way)',
    ).toBeGreaterThan(30_000);
    expect(lit, 'the earthlit side is in view').toBeGreaterThan(20_000);
    expect(worst.err, JSON.stringify(worst)).toBeLessThanOrEqual(TOLERANCE);
    expect(maps.served, 'the flat map was drawn').toBeGreaterThan(0);
    expectNoProblems(app);
  });
}
