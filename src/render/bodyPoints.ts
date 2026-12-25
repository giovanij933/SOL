/**
 * Bodies as point sources: every body is drawn as a PSF sprite whose brightness follows its
 * apparent magnitude *from the camera*, so far-away planets read like the bright "stars" they
 * are. The sprite fades out once the ray-traced disk is a few pixels across. A body in
 * another's shadow is dimmed by the light reaching its centre (sim/shadows.ts): a moon in
 * eclipse goes out. In explore mode a floor keeps every body findable; the HUD and labels
 * say what is physical.
 */

import { Color, Vector3 } from 'three';
import type { CameraPose } from '@/sim/camera';
import { pointStyle } from '@/sim/exposure';
import { apparentMagnitude } from '@/sim/photometry';
import type { ScaleModel } from '@/sim/scale';
import type { ShadowPlan } from '@/sim/shadows';
import type { BodyRuntime, World } from '@/sim/world';
import type { DepthMode } from './bodyMaterial';
import { icrfToRender } from './frame';
import { SpriteBatch } from './sprites';

export class BodyPointLayer {
  readonly batch: SpriteBatch;
  private readonly bodies: BodyRuntime[];
  private readonly colors: Color[];
  private readonly sun: BodyRuntime | null;
  /** Per-body disk radius in CSS px, for labels and picking. */
  readonly diskPx: Float64Array;
  /**
   * Per-body apparent magnitude from the camera, dimmed by any shadow it is in (NaN when
   * unknown, +∞ when no sunlight reaches it).
   */
  readonly magnitude: Float64Array;
  private readonly tmp = new Vector3();

  constructor(
    world: World,
    private readonly scale: ScaleModel,
    depth: DepthMode,
    private readonly shadows: ShadowPlan,
  ) {
    this.bodies = world.bodies.filter((b) => b.renderable);
    this.colors = this.bodies.map((b) => new Color(b.body.render.color));
    this.sun = world.has('sun') ? world.get('sun') : null;
    this.batch = new SpriteBatch(this.bodies.length, depth, {
      dynamic: true,
      name: 'body-points',
      mask: 'clear',
    });
    this.batch.mesh.renderOrder = 5;
    this.diskPx = new Float64Array(world.bodies.length);
    this.magnitude = new Float64Array(world.bodies.length).fill(NaN);
  }

  /**
   * @param magnitudeShift how much fainter than their magnitudes the points are drawn (the
   *   exposure's, sim/exposure.ts); the findability floor holds regardless
   */
  update(pose: CameraPose, viewportHeightCss: number, magnitudeShift = 0): void {
    const cam = pose.position;
    const pxPerRad = viewportHeightCss / pose.fovY;
    const disp = this.scale.displayPos;
    const { positions, styles } = this.batch;
    let n = 0;
    for (let k = 0; k < this.bodies.length; k++) {
      const b = this.bodies[k]!;
      const i = b.index;
      if (!b.available) {
        this.diskPx[i] = 0;
        continue;
      }
      const o = 3 * i;
      const rx = disp[o]! - cam[0];
      const ry = disp[o + 1]! - cam[1];
      const rz = disp[o + 2]! - cam[2];
      const dist = Math.hypot(rx, ry, rz);
      const R = this.scale.displayRadius(i);
      const diskPx = R > 0 && dist > R ? Math.asin(R / dist) * pxPerRad : R > 0 ? 1e9 : 0;
      this.diskPx[i] = diskPx;
      // Sunlight past the occulters, and in Earth's umbra what its air bends in (ADR-0020).
      const light = this.shadows.centreLight[i]!;
      const bent = this.shadows.centreRefractedLuminance(i);
      const total = light + bent;
      const m0 = this.sun ? apparentMagnitude(b, this.sun, cam) : NaN;
      const m = total < 1 ? m0 - 2.5 * Math.log10(total) : m0;
      this.magnitude[i] = m;
      // Fade the point as the disk takes over (fully gone at 4 px radius).
      const fade = 1 - smoothstep(1.2, 4, diskPx);
      if (fade <= 0) continue;
      // Place the sprite on the near surface so the body's own disk does not hide it.
      const pull = dist > 0 ? Math.max(0, 1 - (R * 1.001) / dist) : 1;
      icrfToRender([rx * pull, ry * pull, rz * pull], this.tmp);
      positions[3 * n] = this.tmp.x;
      positions[3 * n + 1] = this.tmp.y;
      positions[3 * n + 2] = this.tmp.z;
      // Unknown magnitude: a faint star's style; no sunlight at all: nothing but the floor.
      const style = pointStyle(Number.isNaN(m) ? 8 : Math.min(m, 99), magnitudeShift);
      const isSun = b === this.sun;
      // Findability floor in explore mode: never fainter than a 4th-magnitude star.
      const gain = Math.max(style.gain, isSun ? 1 : 0.45) * fade;
      const radius = isSun ? Math.max(style.radiusPx, 3) : Math.max(style.radiusPx, 1.1);
      const c = this.colors[k]!;
      // The bent light's colour, weighted with the direct light's, at the same luminance.
      const cr = this.shadows.centreRefracted(i);
      const tint = bent > 0 ? 1 / total : 0;
      styles[4 * n] = c.r * gain * (tint > 0 ? (light + cr[0]!) * tint : 1);
      styles[4 * n + 1] = c.g * gain * (tint > 0 ? (light + cr[1]!) * tint : 1);
      styles[4 * n + 2] = c.b * gain * (tint > 0 ? (light + cr[2]!) * tint : 1);
      styles[4 * n + 3] = radius;
      n++;
    }
    this.batch.count = n;
    this.batch.markDirty();
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}
