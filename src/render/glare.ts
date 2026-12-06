/**
 * The Sun's glare (sim/glare.ts, ADR-0010): light scattered in the camera about the Sun's
 * disk. It lies over everything in the frame, so it is added in the output pass, after the
 * scene and after metering (postprocess.ts): its energy is compressed, not physical, and the
 * meter must not see it. It is dimmed instead by what hides the Sun:
 * - the visible fraction of the limb-darkened disk behind every displayed ellipsoid
 *   (core/optics/eclipse.ts; several occulters multiply, which is exact while they do not
 *   overlap in front of the Sun);
 * - the transmittance of the air in the way, averaged over the part of the disk seen
 *   (`sunPastAtmosphere`, spherical at the local radius), which also colours it at sunset.
 * Rings are not counted as occulters.
 */

import { Color, Vector2 } from 'three';
import type { Node } from 'three/webgpu';
import { Fn, length, max, pow, screenUV, select, uniform } from 'three/tsl';
import type { Mat3 } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';
import { localRadius } from '@/core/optics/atmosphere';
import { ellipsoidVisibleFraction, sunPastAtmosphere } from '@/core/optics/eclipse';
import type { CameraPose } from '@/sim/camera';
import { GLARE, glareEnergy, glareExtentPx, glareStrength } from '@/sim/glare';
import type { ScaleModel } from '@/sim/scale';
import type { BodyRuntime, World } from '@/sim/world';
import { atmosphereOf, ScaledAtmosphere } from './atmosphere';

/** What the glare did in the last frame (for tests and debugging). */
export interface GlareState {
  /** Drawn at all. */
  drawn: boolean;
  /** Fraction of the Sun's light seen past the bodies in front of it. */
  visible: number;
  /** Mean transmittance of the air over the part of the disk seen, per channel (R, G, B). */
  transmittance: Vec3;
  /** Strength (sim/glare.ts) and energy (display value × CSS px²). */
  strength: number;
  energy: number;
  /** The Sun's centre in normalised device coordinates, its radius and the glare's reach. */
  centreNdc: [number, number];
  diskPx: number;
  extentPx: number;
  /** Display value at the disk's edge, and the colour it is multiplied by (luminance 1). */
  peak: number;
  color: Vec3;
}

const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];
const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export class GlareLayer {
  /** Display values to add in the output pass (postprocess.ts `setOverlay`). */
  readonly node: Node<'vec3'>;
  /** Switched off, nothing is drawn (tests compare frames with and without it). */
  enabled = true;
  readonly state: GlareState = {
    drawn: false,
    visible: 1,
    transmittance: [1, 1, 1],
    strength: 0,
    energy: 0,
    centreNdc: [0, 0],
    diskPx: 0,
    extentPx: 0,
    peak: 0,
    color: [1, 1, 1],
  };

  /** The Sun's centre, CSS px from the top-left corner. */
  private readonly centre = uniform(new Vector2());
  private readonly reachPx = uniform(0);
  private readonly diskPx = uniform(0);
  private readonly peak = uniform(0);
  private readonly color = uniform(new Color(1, 1, 1));
  private readonly viewport = uniform(new Vector2(1, 1));
  private readonly sun: BodyRuntime | null;
  /** The Sun's colour at unit luminance. */
  private readonly tint = new Color(1, 1, 1);
  private readonly airs = new Map<number, ScaledAtmosphere>();
  private viewportCss = { width: 1, height: 1 };

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
  ) {
    this.sun = world.has('sun') ? world.get('sun') : null;
    if (this.sun) {
      this.tint.set(this.sun.body.render.color);
      const y = LUMA[0] * this.tint.r + LUMA[1] * this.tint.g + LUMA[2] * this.tint.b;
      if (y > 0) this.tint.multiplyScalar(1 / y);
    }
    for (const b of world.bodies) {
      const spec = b.body.render.atmosphere;
      if (spec) this.airs.set(b.index, new ScaledAtmosphere(atmosphereOf(spec)));
    }
    this.node = Fn(() => {
      // Distance from the Sun's centre and outside its disk, CSS px (screenUV runs from the
      // top-left corner).
      const r = length(screenUV.mul(this.viewport).sub(this.centre));
      const u = max(r.sub(this.diskPx), 0).div(GLARE.coreRadiusPx);
      const g = this.peak.mul(pow(u.mul(u).add(1), -1.5));
      return this.color.mul(select(r.lessThan(this.reachPx), g, 0));
    })();
  }

  setViewport(width: number, height: number): void {
    this.viewportCss = { width, height };
    this.viewport.value.set(width, height);
  }

  /**
   * Place the glare for this frame. `sunMag` is the Sun's apparent magnitude from the
   * camera, `shift` the frame's point shift (sim/exposure.ts).
   */
  update(pose: CameraPose, sunMag: number, shift: number): void {
    const s = this.state;
    s.drawn = false;
    s.peak = 0;
    this.peak.value = 0;
    const sun = this.sun;
    if (!this.enabled || !sun || !sun.available || !Number.isFinite(sunMag)) return;
    const disp = this.scale.displayPos;
    const cam = pose.position;
    const o = 3 * sun.index;
    const rel: Vec3 = [disp[o]! - cam[0], disp[o + 1]! - cam[1], disp[o + 2]! - cam[2]];
    const dist = Math.hypot(...rel);
    const R = this.scale.displayRadius(sun.index);
    if (!(dist > R)) return;
    const d: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist];
    const a = Math.asin(R / dist);

    // On screen: view-space coordinates from the camera's axes (right = forward × up).
    const f = pose.forward;
    const up = pose.up;
    const ahead = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    if (!(ahead > 0)) return;
    const right: Vec3 = [
      f[1] * up[2] - f[2] * up[1],
      f[2] * up[0] - f[0] * up[2],
      f[0] * up[1] - f[1] * up[0],
    ];
    const tanY = Math.tan(pose.fovY / 2);
    const { width, height } = this.viewportCss;
    const tanX = (tanY * width) / height;
    const cx = (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / ahead / tanX;
    const cy = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / ahead / tanY;

    // What reaches the camera.
    const air = this.lineOfSight(cam, d, dist, a);
    const tLum = LUMA[0] * air.t[0] + LUMA[1] * air.t[1] + LUMA[2] * air.t[2];
    const strength = glareStrength(sunMag, shift, air.visible * tLum);
    const energy = glareEnergy(strength);
    const diskPx = (a * height) / pose.fovY;
    const extentPx = glareExtentPx(energy);
    s.visible = air.visible;
    s.transmittance = air.t;
    s.strength = strength;
    s.energy = energy;
    s.centreNdc = [cx, cy];
    s.diskPx = diskPx;
    s.extentPx = extentPx;
    if (!(extentPx > 0)) return;
    // Off screen entirely: nothing to draw.
    const half = diskPx + extentPx;
    if (Math.abs(cx) - (2 * half) / width > 1 || Math.abs(cy) - (2 * half) / height > 1) return;

    this.centre.value.set(((cx + 1) / 2) * width, ((1 - cy) / 2) * height);
    this.reachPx.value = half;
    this.diskPx.value = diskPx;
    this.peak.value = energy / (2 * Math.PI * GLARE.coreRadiusPx ** 2);
    const k = tLum > 0 ? 1 / tLum : 0;
    this.color.value.setRGB(
      this.tint.r * air.t[0] * k,
      this.tint.g * air.t[1] * k,
      this.tint.b * air.t[2] * k,
    );
    s.peak = this.peak.value;
    s.color = [this.color.value.r, this.color.value.g, this.color.value.b];
    s.drawn = true;
  }

  /**
   * The Sun's light along the line of sight from `cam` (direction `d`, distance `dist`,
   * angular radius `a`): the fraction seen past the bodies in front, and the mean
   * transmittance of their air over what is seen.
   */
  private lineOfSight(cam: Vec3, d: Vec3, dist: number, a: number) {
    const disp = this.scale.displayPos;
    let visible = 1;
    let tR = 1;
    let tG = 1;
    let tB = 1;
    for (const b of this.world.bodies) {
      if (b === this.sun || !b.available || !b.renderable || !b.radiiKm) continue;
      const S = this.scale.radiusScale[b.index]!;
      const radii: Vec3 = [b.radiiKm[0] * S, b.radiiKm[1] * S, b.radiiKm[2] * S];
      const air = this.airs.get(b.index)?.at(S) ?? null;
      // Reach: the body, or the top of its air.
      const reach = Math.max(...radii) + (air ? air.topKm : 0);
      const o = 3 * b.index;
      const rx = disp[o]! - cam[0];
      const ry = disp[o + 1]! - cam[1];
      const rz = disp[o + 2]! - cam[2];
      const bd = Math.hypot(rx, ry, rz);
      // Beyond the Sun, or clear of the line of sight.
      if (bd - reach > dist) continue;
      if (bd > reach) {
        const sep = Math.acos(Math.min(Math.max((rx * d[0] + ry * d[1] + rz * d[2]) / bd, -1), 1));
        if (sep > a + Math.asin(reach / bd)) continue;
      }
      // In the body's frame: the camera relative to its centre, and the Sun's direction.
      const m = b.icrfToBody ?? IDENTITY;
      const ob = mul(m, [-rx, -ry, -rz]);
      const db = mul(m, d);
      visible *= ellipsoidVisibleFraction(ob, db, a, radii);
      if (visible === 0) break;
      if (air) {
        const r = Math.hypot(...ob);
        const mu = (ob[0] * db[0] + ob[1] * db[1] + ob[2] * db[2]) / r;
        // The surface's radius under the tangent point ahead, or under the camera.
        const s = mu < 0 ? -mu * r : 0;
        const p: Vec3 = [ob[0] + s * db[0], ob[1] + s * db[1], ob[2] + s * db[2]];
        const surface = localRadius(p, [1 / radii[0], 1 / radii[1], 1 / radii[2]]);
        // The Sun's centre seen from the body's centre direction (−ob).
        const sep = Math.acos(Math.min(Math.max(-mu, -1), 1));
        const through = sunPastAtmosphere(air, r, surface, a, sep).transmittance;
        tR *= through[0];
        tG *= through[1];
        tB *= through[2];
      }
    }
    const t: Vec3 = [tR, tG, tB];
    return { visible, t };
  }
}

function mul(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
