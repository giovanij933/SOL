/**
 * Body layer: one ray-traced ellipsoid per body with a known shape.
 *
 * Every frame, in float64: the body's displayed centre relative to the camera, its
 * orientation, the camera position in the body's unit-sphere space and c = |o|² − 1 (see
 * bodyMaterial.ts). Only then are values rounded to float32 for the GPU.
 */

import { BoxGeometry, Color, Group, Mesh } from 'three';
import { IDENTITY, type Mat3 } from '@/core/math/mat3';
import type { CameraPose } from '@/sim/camera';
import { REFRACTOR_ID, type ShadowPlan } from '@/sim/shadows';
import { SUN_CENTRE_LUMINANCE } from '@/sim/exposure';
import { lambertAlbedo } from '@/sim/photometry';
import { planetshineOn } from '@/sim/planetshine';
import type { ScaleModel } from '@/sim/scale';
import type { BodyRuntime, World } from '@/sim/world';
import type { Airs, ScaledAtmosphere } from './atmosphere';
import { setAtmosphere } from './atmosphereOptics';
import {
  createBodyMaterial,
  nightLightsGain,
  type BodyMaterial,
  type DepthMode,
} from './bodyMaterial';
import { setEclipse } from './eclipseOptics';
import { bodyToRenderQuaternion, icrfToRender, viewToBody } from './frame';
import { type MoonlightPlan, setMoonlight } from './moonlight';
import type { SkyOptics } from './skyOptics';
import { sunFromBody, sunlightOn } from './sunlight';
import type { TextureStore } from './textures';

interface BodyItem {
  readonly rt: BodyRuntime;
  readonly mesh: Mesh;
  readonly mat: BodyMaterial;
  readonly radii: readonly [number, number, number];
  /** Texture key, if the body has one. */
  readonly textureKey: string | null;
  /** Ring strip radii (km), if the body has rings that shadow it. */
  readonly ringRadiiKm: readonly [number, number] | null;
  /** The air its sunlight crosses, if it has an atmosphere. */
  readonly atmosphere: ScaledAtmosphere | null;
  /** Further maps (night lights, water mask, clouds), loaded with the surface map. */
  readonly extraKeys: readonly string[];
  /** Height of the cloud deck (km), if it has one. */
  readonly cloudAltitudeKm: number | null;
  /** Self-luminous (the Sun). */
  readonly emissive: boolean;
}

/** Bodies smaller than this (disk radius, device px) are drawn without a texture. */
const MIN_TEXTURED_RADIUS_PX = 4;
/**
 * Below this disk radius (device px) a body is drawn only as a point (bodyPoints.ts): the
 * edge antialiasing assumes a disk at least a pixel across, and on a smaller one would draw
 * a pixel at full surface brightness, far more light than the body sends.
 */
const MIN_DRAWN_RADIUS_PX = 1;

/** Proxy box margin: the box must enclose the ellipsoid with room for float32 rounding. */
const BOX_MARGIN = 1.01;
/**
 * Proxy boxes farther than this are drawn scaled towards the camera along their line of
 * sight. The projection is identical (perspective is scale-invariant) and the shader uses
 * only the direction of the view ray, writing the true hit depth itself; but the rasterizer
 * then never interpolates with w ≫ 10⁷, which tears triangles on software and low-precision
 * GPUs. Must exceed the largest near plane (1e6 km, scene.ts) with margin.
 */
export const PROXY_DISTANCE_KM = 1e7;

/** The sky view's refraction, for the layers that ray-trace bodies. */
export interface Refraction {
  /** Each body's place before refraction (SSB-relative ICRF km, like `displayPos`). */
  readonly airless: Float64Array;
  /** The body the eye stands on: its rays are not bent. */
  readonly groundId: string;
}

export class BodyLayer {
  readonly group = new Group();
  private readonly items: BodyItem[] = [];
  private readonly sunIndex: number;

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
    depth: DepthMode,
    private readonly textures: TextureStore,
    private readonly shadows: ShadowPlan,
    optics: SkyOptics,
    airs: Airs,
    private readonly moonlight: MoonlightPlan,
  ) {
    this.group.name = 'bodies';
    const box = new BoxGeometry(2, 2, 2);
    this.sunIndex = world.has('sun') ? world.get('sun').index : -1;
    for (const rt of world.bodies) {
      if (!rt.renderable || !rt.radiiKm) continue;
      const render = rt.body.render;
      const emissive = rt.body.kind === 'star';
      const ringRadiiKm = render.rings ? textures.radiiKm(render.rings.texture) : null;
      const has = (k: string | undefined): k is string => !!k && textures.has(k);
      const night = has(render.night) ? render.night : null;
      const ocean = render.ocean && has(render.ocean.mask) ? render.ocean : null;
      const clouds = render.clouds && has(render.clouds.texture) ? render.clouds : null;
      const mat = createBodyMaterial({
        depth,
        emissive,
        rings: !!ringRadiiKm,
        atmosphere: !!render.atmosphere,
        night: !!night,
        ocean: !!ocean,
        clouds: !!clouds,
        planetshine: !emissive && orbitsPlanet(world, rt),
        bentLight: !emissive && world.has(REFRACTOR_ID) && rt.body.id !== REFRACTOR_ID,
        optics,
      });
      // Brightness: a Lambert sphere of the catalogue's geometric albedo, so the disk
      // carries the light the body's magnitude says (sim/photometry.ts). Earth's surface
      // map is used as it is: clouds and air add to it, and its albedo is their sum.
      const lambert =
        !emissive && !clouds && render.albedo !== undefined ? lambertAlbedo(render.albedo) : null;
      mat.uniforms.color.value = new Color(render.color);
      if (lambert !== null) {
        const c = mat.uniforms.color.value;
        const y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        if (y > 0) c.multiplyScalar(lambert / y);
      }
      if (emissive) {
        // The emission's colour at unit luminance; its brightness: the photosphere's
        // centre luminance (the map only adds a pattern about its mean).
        const tint = new Color(render.color);
        const y = 0.2126 * tint.r + 0.7152 * tint.g + 0.0722 * tint.b;
        mat.uniforms.tint.value = tint.multiplyScalar(1 / y);
        mat.uniforms.light.value = SUN_CENTRE_LUMINANCE;
      }
      const mesh = new Mesh(box, mat.material);
      mesh.name = rt.id;
      mesh.matrixAutoUpdate = true;
      this.group.add(mesh);
      const key = render.texture && textures.has(render.texture) ? render.texture : null;
      const extraKeys: string[] = [];
      if (night) {
        textures.subscribe(night, (t) => mat.setNightMap(t));
        extraKeys.push(night);
      }
      if (ocean) {
        mat.uniforms.oceanSlopeVariance.value = ocean.slopeVariance.value;
        textures.subscribe(ocean.mask, (t) => mat.setOceanMask(t));
        extraKeys.push(ocean.mask);
      }
      if (clouds) {
        mat.uniforms.cloudAlbedo.value = clouds.albedo.value;
        textures.subscribe(clouds.texture, (t) => mat.setCloudMap(t));
        extraKeys.push(clouds.texture);
      }
      this.items.push({
        rt,
        mesh,
        mat,
        radii: rt.radiiKm,
        textureKey: key,
        ringRadiiKm,
        atmosphere: airs.get(rt.id),
        extraKeys,
        cloudAltitudeKm: clouds ? clouds.altitudeKm.value : null,
        emissive,
      });
      if (ringRadiiKm && render.rings) {
        textures.subscribe(render.rings.texture, (t) => mat.setRingMap(t));
      }
      if (key) {
        // With a texture, the catalogue colour no longer tints the surface; the map's mean
        // brightness (of the file shown: resampling shifts it slightly) is scaled to the
        // body's albedo.
        textures.subscribe(key, (t, width) => {
          const mean = textures.meanLuminance(key, width);
          mat.setMap(t);
          mat.uniforms.color.value.setScalar(lambert !== null && mean ? lambert / mean : 1);
          if (emissive && mean) mat.uniforms.emissionScale.value = 1 / mean;
        });
      }
    }
  }

  /** Start loading `id`'s texture at a useful size ahead of need (e.g. a fly-to target). */
  prefetch(id: string, widthPx = 1024): void {
    const item = this.items.find((x) => x.rt.id === id);
    if (item?.textureKey) this.textures.want(item.textureKey, widthPx);
  }

  /**
   * @param diskPx displayed disk radius per body, CSS px (body points layer)
   * @param pixelRatio device pixels per CSS px
   * @param refraction the sky view's (null in space): each body but the ground is drawn
   *   where it appears (`displayPos`) and its rays meet it where it is (`airless`)
   */
  update(
    pose: CameraPose,
    diskPx: Float64Array,
    pixelRatio: number,
    refraction: Refraction | null = null,
  ): void {
    const cam = pose.position;
    const disp = this.scale.displayPos;
    const sun = this.sunIndex >= 0 ? this.world.bodies[this.sunIndex]! : null;
    for (const item of this.items) {
      const { rt, mesh, mat } = item;
      const i = rt.index;
      const rPx = diskPx[i]! * pixelRatio;
      if (!rt.available || !(rPx >= MIN_DRAWN_RADIUS_PX)) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      if (item.textureKey) {
        // One texel per pixel at the disk centre: the visible half-circumference (π r) maps
        // to half the texture width.
        if (rPx >= MIN_TEXTURED_RADIUS_PX) {
          this.textures.want(item.textureKey, 2 * Math.PI * rPx);
          for (const k of item.extraKeys) this.textures.want(k, 2 * Math.PI * rPx);
        }
      }
      const S = this.scale.radiusScale[i]!;
      const ra = item.radii[0] * S;
      const rb = item.radii[1] * S;
      const rc = item.radii[2] * S;
      const o = 3 * i;
      // Camera → body centre (float64, ICRF): where it appears, for the proxy box…
      const px = disp[o]! - cam[0];
      const py = disp[o + 1]! - cam[1];
      const pz = disp[o + 2]! - cam[2];
      const dist = Math.hypot(px, py, pz);
      const k = dist > PROXY_DISTANCE_KM ? PROXY_DISTANCE_KM / dist : 1;
      icrfToRender([px * k, py * k, pz * k], mesh.position);
      const R: Mat3 = rt.icrfToBody ?? IDENTITY;
      bodyToRenderQuaternion(R, mesh.quaternion);
      const m = BOX_MARGIN * k;
      mesh.scale.set(ra * m, rb * m, rc * m);
      // …and where the (un-refracted) rays meet it.
      const bent = refraction !== null && rt.id !== refraction.groundId;
      const at = bent ? refraction.airless : disp;
      const rx = at[o]! - cam[0];
      const ry = at[o + 1]! - cam[1];
      const rz = at[o + 2]! - cam[2];

      const u = mat.uniforms;
      u.refracts.value = bent ? 1 : 0;
      viewToBody(R, pose.forward, pose.up, u.viewToBody.value);
      // Camera relative to the centre, body frame, unit-sphere space.
      const bx = -(R[0] * rx + R[1] * ry + R[2] * rz) / ra;
      const by = -(R[3] * rx + R[4] * ry + R[5] * rz) / rb;
      const bz = -(R[6] * rx + R[7] * ry + R[8] * rz) / rc;
      u.camUnit.value.set(bx, by, bz);
      // The one cancellation-prone quantity, in float64.
      u.c.value = bx * bx + by * by + bz * bz - 1;
      // The camera's height above the surface along the line to the centre.
      u.nightGain.value = nightLightsGain(dist * (1 - 1 / Math.sqrt(bx * bx + by * by + bz * bz)));
      u.radii.value.set(ra, rb, rc);
      u.invRadii.value.set(1 / ra, 1 / rb, 1 / rc);
      if (item.ringRadiiKm) {
        u.ringInner.value = item.ringRadiiKm[0] * S;
        u.ringOuter.value = item.ringRadiiKm[1] * S;
      }
      // Lighting uses true (unscaled) positions: phase angles and sunlight are physical.
      const sunRadius = sunFromBody(rt, sun, R, u.sunDir.value);
      if (!item.emissive) {
        u.light.value = sunlightOn(rt, sun);
        setEclipse(u.eclipse, this.shadows, this.world, rt, S);
        const ps = planetshineOn(this.world, rt);
        if (ps) {
          const [x, y, z] = ps.dirIcrf;
          u.shineDir.value.set(
            R[0] * x + R[1] * y + R[2] * z,
            R[3] * x + R[4] * y + R[5] * z,
            R[6] * x + R[7] * y + R[8] * z,
          );
          const l = u.light.value;
          u.shine.value.set(ps.weight[0] * l, ps.weight[1] * l, ps.weight[2] * l);
        } else u.shine.value.set(0, 0, 0);
      }
      if (item.atmosphere) {
        setAtmosphere(u.atmosphere, item.atmosphere.at(S));
        if (sunRadius >= 0) u.atmosphere.sunAngularRadius.value = sunRadius;
        setMoonlight(u.atmosphere, this.moonlight.of(rt), R, S);
      }
      if (item.cloudAltitudeKm !== null) {
        const h = item.cloudAltitudeKm * S;
        u.invCloudRadii.value.set(1 / (ra + h), 1 / (rb + h), 1 / (rc + h));
      }
    }
  }
}

/** A moon of a planet (not of the Sun, not a planet itself): its planet's light reaches it. */
function orbitsPlanet(world: World, rt: BodyRuntime): boolean {
  const p = rt.body.parent;
  return !!p && p !== 'sun' && world.has(p) && world.get(p).body.kind !== 'star';
}
