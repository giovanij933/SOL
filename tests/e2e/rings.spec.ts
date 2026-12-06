/**
 * Saturn's rings are drawn where the geometry puts them: along an arc of the B ring, the
 * edges of the planet's shadow in the rendered frame sit on the edges predicted in float64
 * from the ephemeris, Saturn's orientation and shape, and the twin of the ring shader
 * (core/optics/rings.ts). This checks the ring plane, the ray–plane hit, the shadow ray and
 * the projection together, on both backends (GLSL and WGSL).
 */

import { expect, type Page, test } from '@playwright/test';
import { ellipsoidShadow } from '../../src/core/optics/rings';
import { clearScreen, decode, expectNoProblems, openApp, settleExposure } from './helpers';

const VIEW = { width: 1200, height: 800 };
test.use({ viewport: VIEW, deviceScaleFactor: 1 });

type V3 = [number, number, number];

/** Arc radius: inside the B ring's opaque core, where the ring is bright and even. */
const ARC_KM = 106_000;
const SUN_RADIUS_KM = 695_700;
const DEG = Math.PI / 180;

test('Saturn’s shadow on its rings falls where the geometry puts it', ({ page }) =>
  shadowEdges(page, 'webgl2'));

test('@webgpu Saturn’s shadow on its rings falls where the geometry puts it', ({ page }) =>
  shadowEdges(page, 'webgpu'));

async function shadowEdges(page: Page, backend: 'webgl2' | 'webgpu'): Promise<void> {
  const gl = backend === 'webgl2' ? 'gl=1&' : '';
  const app = await openApp(page, `?${gl}t=2017-05-24T12:00:00Z&focus=saturn&mode=lock&scale=true`);
  const renderer = await page.evaluate(() => window.__orrery!.store.getState().renderer);
  expect(renderer?.backend).toBe(backend);
  await clearScreen(page, { orbits: false });
  await page.evaluate(() => {
    const a = window.__orrery!;
    a.clock.pause();
    // 60° above the lit face, on the side away from the Sun (phase angle about 90°): the
    // shadow lies across the near rings, seen nearly face-on.
    a.camera.frameSunlit(150, 60);
    a.camera.setView({ altitudeKm: 3.2e5 });
  });
  // The brightness thresholds below assume the automatic exposure has settled on this view:
  // where frames are slow it can take more than a few frames to read the scene.
  await settleExposure(page);
  const png = await page.screenshot({ path: test.info().outputPath('view.png') });

  const g = await page.evaluate(() => {
    const a = window.__orrery!;
    const s = a.world.get('saturn');
    const sun = a.world.get('sun');
    const pose = a.camera.pose!;
    return {
      pose: { position: pose.position, forward: pose.forward, up: pose.up, fovY: pose.fovY },
      centre: [0, 1, 2].map((i) => a.scale.displayPos[3 * s.index + i]!),
      sat: [0, 1, 2].map((i) => s.state[i]!),
      sun: [0, 1, 2].map((i) => sun.state[i]!),
      R: s.icrfToBody!,
      radii: s.radiiKm!,
    };
  });
  const R = g.R;
  const toBody = (v: number[]): V3 => [
    R[0]! * v[0]! + R[1]! * v[1]! + R[2]! * v[2]!,
    R[3]! * v[0]! + R[4]! * v[1]! + R[5]! * v[2]!,
    R[6]! * v[0]! + R[7]! * v[1]! + R[8]! * v[2]!,
  ];
  const toIcrf = (v: V3): V3 => [
    R[0]! * v[0] + R[3]! * v[1] + R[6]! * v[2],
    R[1]! * v[0] + R[4]! * v[1] + R[7]! * v[2],
    R[2]! * v[0] + R[5]! * v[1] + R[8]! * v[2],
  ];
  const toSun = g.sun.map((x, i) => x - g.sat[i]!);
  const sunDist = Math.hypot(...toSun);
  const sunDir = toBody(toSun.map((x) => x / sunDist));
  const theta = Math.asin(SUN_RADIUS_KM / sunDist);
  const radii = g.radii;

  const { position: c, forward: f, up: u, fovY } = g.pose;
  const right = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const k = VIEW.height / 2 / Math.tan(fovY / 2);
  const camBody = toBody(c.map((x, i) => x - g.centre[i]!));
  const ringPoint = (phi: number): V3 => [ARC_KM * Math.cos(phi), ARC_KM * Math.sin(phi), 0];
  const project = (p: V3) => {
    const w = toIcrf(p).map((x, i) => x + g.centre[i]! - c[i]!);
    const z = w[0]! * f[0] + w[1]! * f[1] + w[2]! * f[2];
    const x = w[0]! * right[0]! + w[1]! * right[1]! + w[2]! * right[2]!;
    const y = w[0]! * u[0] + w[1]! * u[1] + w[2]! * u[2];
    return { x: VIEW.width / 2 + (x / z) * k, y: VIEW.height / 2 - (y / z) * k, z };
  };
  /** The planet does not hide `p` from the camera (segment test in unit-sphere space). */
  const visible = (p: V3) => {
    const o = camBody.map((x, i) => x / radii[i]!);
    const d = p.map((x, i) => (x - camBody[i]!) / radii[i]!);
    const a = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
    const b = o[0]! * d[0]! + o[1]! * d[1]! + o[2]! * d[2]!;
    const cc = o[0]! ** 2 + o[1]! ** 2 + o[2]! ** 2 - 1;
    const disc = b * b - a * cc;
    if (disc < 0) return true;
    const t = (-b - Math.sqrt(disc)) / a;
    return t < 0 || t > 1;
  };
  const shadow = (phi: number) => ellipsoidShadow(ringPoint(phi), sunDir, radii, theta);

  // Predicted shadow edges on the arc: where the visible solar fraction crosses ½.
  const step = 0.01 * DEG;
  const edges: number[] = [];
  for (let phi = 0; phi < 2 * Math.PI; phi += step) {
    const s0 = shadow(phi) - 0.5;
    const s1 = shadow(phi + step) - 0.5;
    if (s0 * s1 <= 0 && s0 !== s1) edges.push(phi + (step * s0) / (s0 - s1));
  }
  expect(edges.length, 'the shadow crosses the arc twice').toBe(2);

  // Arcs to measure: across each predicted edge whose surroundings are in view and not
  // behind the planet.
  const span = 8 * DEG;
  const n = 320;
  const arcs = edges
    .map((edge) => ({
      edge,
      samples: Array.from({ length: n + 1 }, (_, i) => {
        const phi = edge - span + (2 * span * i) / n;
        return { phi, ...project(ringPoint(phi)) };
      }),
    }))
    .filter(
      ({ edge, samples }) =>
        samples.every(
          (s) => s.z > 0 && s.x > 4 && s.x < VIEW.width - 4 && s.y > 4 && s.y < VIEW.height - 4,
        ) && [-span, 0, span].every((d) => visible(ringPoint(edge + d))),
    );
  expect(arcs.length, 'at least one shadow edge in view').toBeGreaterThanOrEqual(1);

  // The rendered frame around them, as brightness (max of R, G, B), sampled bilinearly.
  const all = arcs.flatMap((a) => a.samples);
  const x0 = Math.floor(Math.min(...all.map((s) => s.x))) - 2;
  const y0 = Math.floor(Math.min(...all.map((s) => s.y))) - 2;
  const x1 = Math.ceil(Math.max(...all.map((s) => s.x))) + 2;
  const y1 = Math.ceil(Math.max(...all.map((s) => s.y))) + 2;
  const img = await decode(page, png, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  const sample = (x: number, y: number) => {
    const fx0 = x - 0.5 - x0;
    const fy0 = y - 0.5 - y0;
    const i0 = Math.floor(fx0);
    const j0 = Math.floor(fy0);
    const fx = fx0 - i0;
    const fy = fy0 - j0;
    const v = (i: number, j: number) => img.value[(j0 + j) * img.width + i0 + i]!;
    return (
      v(0, 0) * (1 - fx) * (1 - fy) +
      v(1, 0) * fx * (1 - fy) +
      v(0, 1) * (1 - fx) * fy +
      v(1, 1) * fx * fy
    );
  };
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

  for (const { edge, samples } of arcs) {
    const prof = samples.map((s) => ({ phi: s.phi, v: sample(s.x, s.y) }));
    // The shadowed side is the one with the smaller visible solar fraction.
    const darkFirst = shadow(edge - span) < shadow(edge + span);
    const before = median(prof.slice(0, n / 4).map((p) => p.v));
    const after = median(prof.slice((3 * n) / 4).map((p) => p.v));
    const [dark, lit] = darkFirst ? [before, after] : [after, before];
    // The arc is on the ring, not the sky (≈ 0–10 here): the B ring at this phase is ≈ 44.
    expect(lit, 'the sunlit ring is drawn').toBeGreaterThan(25);
    expect(dark, 'the shadowed ring is dark').toBeLessThan(0.35 * lit);
    // Measured edge: the crossing of the midpoint nearest the predicted edge.
    const mid = (dark + lit) / 2;
    let best: number | null = null;
    for (let i = 0; i < n; i++) {
      const a = prof[i]!;
      const b = prof[i + 1]!;
      if ((a.v - mid) * (b.v - mid) > 0 || a.v === b.v) continue;
      const phi = a.phi + ((b.phi - a.phi) * (a.v - mid)) / (a.v - b.v);
      if (best === null || Math.abs(phi - edge) < Math.abs(best - edge)) best = phi;
    }
    expect(best, 'an edge in the image').not.toBeNull();
    const want = project(ringPoint(edge));
    const got = project(ringPoint(best!));
    const offPx = Math.hypot(got.x - want.x, got.y - want.y);
    test.info().annotations.push({
      type: 'shadow edge',
      description:
        `predicted (${want.x.toFixed(1)}, ${want.y.toFixed(1)}), drawn ` +
        `(${got.x.toFixed(1)}, ${got.y.toFixed(1)}): ${offPx.toFixed(2)} px; ` +
        `lit ${lit.toFixed(0)}, shadow ${dark.toFixed(0)}`,
    });
    expect(offPx, 'shadow edge drawn where predicted').toBeLessThan(1.5);
  }
  expectNoProblems(app);
}
