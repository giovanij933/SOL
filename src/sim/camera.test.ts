import { beforeAll, describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { norm, sub, dot } from '@/core/math/vec3';
import { CameraController, MIN_ALTITUDE_KM, vanWijkNuij } from './camera';
import { ScaleModel } from './scale';
import { World } from './world';

function setup(beta = 0) {
  const catalog = getCatalog();
  const world = new World(catalog, createEphemeris(catalog));
  world.update(Instant.fromIso('2024-04-08T18:18:00Z'));
  const scale = new ScaleModel(world);
  scale.beta = beta;
  const earth = world.get('earth');
  scale.update([earth.state[0]! + 1e5, earth.state[1]!, earth.state[2]!]);
  const cam = new CameraController(world, scale, earth);
  cam.smoothing = 0;
  return { world, scale, cam };
}

/** Run frames until the flight ends (or a cap), re-updating the scale from the camera. */
function run(cam: CameraController, scale: ScaleModel, seconds: number, dt = 1 / 60) {
  let pose = cam.update(dt);
  for (let t = 0; t < seconds; t += dt) {
    scale.update(pose.position);
    pose = cam.update(dt);
  }
  return pose;
}

describe('van Wijk–Nuij path', () => {
  const cases: [number, number, number][] = [
    [3e4, 1e4, 3.8e5], // Earth → Moon
    [3e4, 1.2e5, 4.5e9], // Earth → Neptune
    [1e-3, 5e6, 1.5e8], // from 1 m above Earth to the Sun
    [1e11, 2e3, 1e10], // from 670 AU into Pluto
    [10, 10, 5], // short hop
  ];
  it.each(cases)(
    'starts at w0 and ends at w1 after a full pan (w0=%f, w1=%f, d=%f)',
    (w0, w1, d) => {
      const rho = 1.3;
      const p = vanWijkNuij(w0, w1, d, rho);
      expect(Number.isFinite(p.S) && p.S > 0).toBe(true);
      const width = (s: number) => (w0 * Math.cosh(p.r0)) / Math.cosh(rho * s + p.r0);
      const pan = (s: number) =>
        (w0 / (rho * rho * d)) * (Math.sinh(rho * s) / Math.cosh(rho * s + p.r0));
      expect(width(0) / w0).toBeCloseTo(1, 12);
      expect(pan(0)).toBe(0);
      expect(width(p.S) / w1).toBeCloseTo(1, 9);
      expect(pan(p.S)).toBeCloseTo(1, 9);
    },
  );

  it('degenerates to a pure zoom when the pan is zero', () => {
    const p = vanWijkNuij(1e3, 1e6, 0, 1.3);
    expect(p.pureZoom).toBe(true);
    expect(p.S).toBeCloseTo(Math.log(1e3) / 1.3, 12);
  });
});

describe('CameraController', () => {
  let ctx: ReturnType<typeof setup>;
  beforeAll(() => {
    ctx = setup();
  });

  it('never goes below 1 m above the ellipsoid, at any latitude', () => {
    const { cam, scale, world } = ctx;
    cam.retarget(world.get('earth'));
    for (const el of [0, 0.7, 1.5]) {
      cam.orbitBy(0, el - 0);
      for (let i = 0; i < 80; i++) cam.zoomBy(0.5);
      const pose = run(cam, scale, 0.1);
      expect(pose.altitudeKm).toBeGreaterThanOrEqual(MIN_ALTITUDE_KM * (1 - 1e-9));
      expect(pose.altitudeKm).toBeLessThan(MIN_ALTITUDE_KM * 1.01);
      // Check against the ellipsoid directly: (x/a)² + (y/b)² + (z/c)² > 1.
      const e = world.get('earth');
      const rel = sub(pose.position, [e.state[0]!, e.state[1]!, e.state[2]!]);
      const m = e.icrfToBody!;
      const bx = m[0] * rel[0] + m[1] * rel[1] + m[2] * rel[2];
      const by = m[3] * rel[0] + m[4] * rel[1] + m[5] * rel[2];
      const bz = m[6] * rel[0] + m[7] * rel[1] + m[8] * rel[2];
      const [a, b, c] = e.radiiKm!;
      expect((bx / a) ** 2 + (by / b) ** 2 + (bz / c) ** 2).toBeGreaterThan(1);
      cam.resetView();
    }
  });

  it('switching camera mode keeps the camera where it is', () => {
    const { cam, scale } = ctx;
    const before = run(cam, scale, 0.05);
    for (const mode of ['track', 'lock', 'orbit'] as const) {
      cam.setMode(mode);
      const after = cam.update(0);
      expect(norm(sub(after.position, before.position))).toBeLessThan(1e-6);
      expect(dot(after.forward, before.forward)).toBeGreaterThan(1 - 1e-9);
    }
  });

  it('flies to a new target and ends framed on it', () => {
    const { cam, scale, world } = ctx;
    const moon = world.get('moon');
    cam.flyTo(moon);
    expect(cam.flying).toBe(true);
    const pose = run(cam, scale, 8);
    expect(cam.flying).toBe(false);
    expect(cam.target.id).toBe('moon');
    const framing = cam.framingDistance(moon);
    expect(pose.targetDistanceKm / framing).toBeCloseTo(1, 3);
    // Looking at the Moon's centre.
    const c = cam.targetPos(moon);
    const toMoon = sub(c, pose.position);
    expect(dot(toMoon, pose.forward) / norm(toMoon)).toBeGreaterThan(1 - 1e-9);
  });

  it('flies across the solar system without NaNs and pulls back mid-flight', () => {
    const { cam, scale, world } = ctx;
    cam.retarget(world.get('earth'));
    cam.resetView();
    run(cam, scale, 0.1);
    cam.flyTo(world.get('neptune'));
    let maxDist = 0;
    let pose = cam.update(1 / 60);
    for (let t = 0; t < 8 && cam.flying; t += 1 / 30) {
      scale.update(pose.position);
      pose = cam.update(1 / 30);
      expect(Number.isFinite(pose.position[0])).toBe(true);
      maxDist = Math.max(maxDist, pose.targetDistanceKm);
    }
    expect(cam.target.id).toBe('neptune');
    // At some point the camera was at least ~1 AU from Neptune's centre: it zoomed out.
    expect(maxDist).toBeGreaterThan(1e8);
  });
});
