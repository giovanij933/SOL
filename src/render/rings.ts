/**
 * Ring layer: one ray-traced annulus per body whose catalogue entry has rings (Saturn).
 *
 * Every frame, in float64: the planet's displayed centre relative to the camera, the camera
 * in the planet's body frame, the displayed ring radii (readable scale magnifies the rings
 * with their planet) and the Sun's direction and angular size from true positions. The
 * proxy box is placed and scaled like the bodies' (see bodies.ts, PROXY_DISTANCE_KM).
 *
 * The layer also reports how close the camera is to any ring, so the near plane can stay in
 * front of a ring seen from just above it.
 */

import { BoxGeometry, Group, Mesh } from 'three';
import type { Vec3 } from '@/core/math/vec3';
import { distanceToAnnulus } from '@/core/optics/rings';
import type { CameraPose } from '@/sim/camera';
import type { ScaleModel } from '@/sim/scale';
import type { BodyRuntime, World } from '@/sim/world';
import { PROXY_DISTANCE_KM, type Refraction } from './bodies';
import type { DepthMode } from './bodyMaterial';
import { bodyToRenderQuaternion, icrfToRender, viewToBody } from './frame';
import { createRingMaterial, type RingMaterial } from './ringMaterial';
import type { SkyOptics } from './skyOptics';
import { sunFromBody, sunlightOn } from './sunlight';
import type { TextureStore } from './textures';

interface RingItem {
  readonly rt: BodyRuntime;
  readonly mesh: Mesh;
  readonly mat: RingMaterial;
  readonly textureKey: string;
  /** Radii (km) the strip spans, from the texture manifest. */
  readonly radiiKm: readonly [number, number];
}

/** Proxy box half-thickness, as a fraction of the outer radius (any value > 0 works). */
const BOX_THICKNESS = 0.02;
const BOX_MARGIN = 1.01;
/** Rings smaller than this (outer radius, device px) are not drawn. */
const MIN_RADIUS_PX = 0.75;

export class RingLayer {
  readonly group = new Group();
  private readonly items: RingItem[] = [];
  /** Distance (km) from the camera to the nearest drawn ring this frame (∞ if none). */
  nearestKm = Infinity;

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
    depth: DepthMode,
    private readonly textures: TextureStore,
    optics: SkyOptics,
  ) {
    this.group.name = 'rings';
    const box = new BoxGeometry(2, 2, 2);
    for (const rt of world.bodies) {
      const spec = rt.body.render.rings;
      if (!spec || !rt.renderable || !rt.radiiKm) continue;
      const radiiKm = textures.radiiKm(spec.texture);
      if (!radiiKm) continue;
      const mat = createRingMaterial({ depth, optics });
      const mesh = new Mesh(box, mat.material);
      mesh.name = `${rt.id}-rings`;
      // Transparent pass: after the stars (−10), before orbit lines (1) and points (5).
      mesh.renderOrder = 0;
      mesh.visible = false;
      this.group.add(mesh);
      this.items.push({ rt, mesh, mat, textureKey: spec.texture, radiiKm });
      textures.subscribe(spec.texture, (t) => mat.setMap(t));
    }
  }

  /**
   * @param diskPx displayed disk radius per body, CSS px (body points layer)
   * @param pixelRatio device pixels per CSS px
   * @param refraction the sky view's (null in space), as for bodies
   */
  update(
    pose: CameraPose,
    diskPx: Float64Array,
    pixelRatio: number,
    refraction: Refraction | null = null,
  ): void {
    const cam = pose.position;
    const disp = this.scale.displayPos;
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    this.nearestKm = Infinity;
    for (const item of this.items) {
      const { rt, mesh, mat, radiiKm } = item;
      const i = rt.index;
      const radii = rt.radiiKm!;
      const outerPx = diskPx[i]! * (radiiKm[1] / rt.meanRadiusKm) * pixelRatio;
      if (!rt.available || !rt.icrfToBody || !(outerPx >= MIN_RADIUS_PX)) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      this.textures.want(item.textureKey, 1);

      const S = this.scale.radiusScale[i]!;
      const inner = radiiKm[0] * S;
      const outer = radiiKm[1] * S;
      const o = 3 * i;
      // Camera → planet centre (float64, ICRF): where it appears, for the box…
      const px = disp[o]! - cam[0];
      const py = disp[o + 1]! - cam[1];
      const pz = disp[o + 2]! - cam[2];
      const dist = Math.hypot(px, py, pz);
      const k = dist > PROXY_DISTANCE_KM ? PROXY_DISTANCE_KM / dist : 1;
      icrfToRender([px * k, py * k, pz * k], mesh.position);
      const R = rt.icrfToBody;
      bodyToRenderQuaternion(R, mesh.quaternion);
      const m = BOX_MARGIN * k;
      mesh.scale.set(outer * m, outer * m, BOX_THICKNESS * outer * m);
      // …and where the (un-refracted) rays meet the rings.
      const bent = refraction !== null && rt.id !== refraction.groundId;
      const at = bent ? refraction.airless : disp;
      const rx = at[o]! - cam[0];
      const ry = at[o + 1]! - cam[1];
      const rz = at[o + 2]! - cam[2];

      const u = mat.uniforms;
      u.refracts.value = bent ? 1 : 0;
      viewToBody(R, pose.forward, pose.up, u.viewToBody.value);
      const camBody: Vec3 = [
        -(R[0] * rx + R[1] * ry + R[2] * rz),
        -(R[3] * rx + R[4] * ry + R[5] * rz),
        -(R[6] * rx + R[7] * ry + R[8] * rz),
      ];
      u.camBody.value.set(camBody[0], camBody[1], camBody[2]);
      u.inner.value = inner;
      u.outer.value = outer;
      u.planetInvRadii.value.set(1 / (radii[0] * S), 1 / (radii[1] * S), 1 / (radii[2] * S));
      this.nearestKm = Math.min(this.nearestKm, distanceToAnnulus(camBody, inner, outer));

      // True (unscaled) positions: the Sun's direction and size are physical.
      const sunRadius = sunFromBody(rt, sun, R, u.sunDir.value);
      if (sunRadius >= 0) u.sunAngularRadius.value = sunRadius;
      u.light.value = sunlightOn(rt, sun);
    }
  }
}
