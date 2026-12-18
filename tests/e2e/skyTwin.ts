/**
 * Shared by the e2e tests that hold the sky shader to its float64 twin
 * (core/optics/atmosphere.ts, core/optics/airglow.ts): the scene as the renderer saw it,
 * in Earth's body frame, and the ray through each pixel.
 */

import type { Page } from '@playwright/test';
import type { AtmosphereSpec } from '../../src/catalog/schema';

export type V3 = [number, number, number];

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: V3): V3 => {
  const n = Math.sqrt(dot(a, a));
  return [a[0] / n, a[1] / n, a[2] / n];
};
/** The sRGB transfer function, as the renderer's output pass applies it. */
export const srgb = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** The scene as the renderer saw it, in Earth's body frame (km). */
export interface Probe {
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
  /** The moonlight the shaders were given (render/moonlight.ts), null where it was off. */
  moon: { position: V3; angularRadius: number; weight: V3 } | null;
  /** The frame's exposure. */
  exposure: number;
  /** The simulated instant (Unix ms) and the frame count when probed. */
  unixMs: number;
  frames: number;
  /** ICRF → Earth's body frame (row-major): the rows are the body's axes. */
  icrfToBody: number[];
}

export async function probe(page: Page): Promise<Probe> {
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
    const ml = a.scene!.moonlight.of(e);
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
      moon: ml
        ? {
            position: rot(ml.offsetIcrf),
            angularRadius: ml.angularRadius,
            weight: [...ml.weight] as [number, number, number],
          }
        : null,
      exposure: a.engine!.hdr.state.exposure,
      unixMs: a.clock.instant.toUnixMs(),
      frames: a.frames,
      icrfToBody: [...R],
    };
  });
}

/** The unit ray through pixel (x, y) of a `width` × `height` view (body frame). */
export function pixelRay(p: Probe, width: number, height: number) {
  const k = height / 2 / Math.tan(p.fovY / 2);
  const f = norm(p.forward);
  const r = norm(cross(f, p.up));
  const u = cross(r, f);
  return (x: number, y: number): V3 => {
    const sx = (x + 0.5 - width / 2) / k;
    const sy = (height / 2 - (y + 0.5)) / k;
    return norm([
      f[0] + r[0] * sx + u[0] * sy,
      f[1] + r[1] * sx + u[1] * sy,
      f[2] + r[2] * sx + u[2] * sy,
    ]);
  };
}

/**
 * Longitude and latitude (degrees, in the lock mode's frame) of the point under a body:
 * where it stands at the zenith.
 */
export async function subPoint(page: Page, id: string): Promise<{ lon: number; lat: number }> {
  return page.evaluate((id) => {
    const a = window.__orrery!;
    const e = a.world.get('earth');
    const b = a.world.get(id);
    const d = [0, 1, 2].map((k) => b.state[k]! - e.state[k]!);
    const R = a.camera.modeFrame(e);
    const l = [0, 1, 2].map(
      (r) => R[3 * r]! * d[0]! + R[3 * r + 1]! * d[1]! + R[3 * r + 2]! * d[2]!,
    );
    return {
      lon: (Math.atan2(l[1]!, l[0]!) * 180) / Math.PI,
      lat: (Math.asin(l[2]! / Math.hypot(l[0]!, l[1]!, l[2]!)) * 180) / Math.PI,
    };
  }, id);
}
