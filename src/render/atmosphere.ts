/**
 * Atmosphere layer: one ray-traced scattering shell per body whose catalogue entry describes
 * an atmosphere (`render.atmosphere`).
 *
 * Every frame, in float64: the planet's displayed centre relative to the camera, the camera
 * in the body frame and in the unit-sphere spaces of the planet and of the atmosphere's top,
 * with their constant terms c = |o|² − 1, and the atmosphere scaled with the planet
 * (readable scale multiplies its lengths and divides its coefficients, so every optical
 * depth and colour is unchanged). The Sun's direction and size come from true positions, and
 * so does the Moon's light (render/moonlight.ts). The airglow's shells (airglowOptics.ts) are
 * scaled with the planet too. The proxy box is placed like the bodies' (see bodies.ts,
 * PROXY_DISTANCE_KM) and holds the air and the shells.
 */

import { BoxGeometry, Group, Mesh, Vector3 } from 'three';
import type { AtmosphereSpec } from '@/catalog/schema';
import type { Mat3 } from '@/core/math/mat3';
import { type AirglowLayer, airglowTopKm } from '@/core/optics/airglow';
import {
  type Atmosphere,
  makeAtmosphere,
  scaleAtmosphere,
  type SkyTable,
  withSkyTable,
} from '@/core/optics/atmosphere';
import { airglowOf } from '@/sim/airglowSpec';
import type { CameraPose } from '@/sim/camera';
import type { ScaleModel } from '@/sim/scale';
import { atmosphereInputsOf } from '@/sim/atmosphereSpec';
import type { ShadowPlan } from '@/sim/shadows';
import type { BodyRuntime, World } from '@/sim/world';
import { setAirglow } from './airglowOptics';
import { createAtmosphereMaterials, type AtmosphereMaterials } from './atmosphereMaterial';
import { setAtmosphere } from './atmosphereOptics';
import { PROXY_DISTANCE_KM } from './bodies';
import type { DepthMode } from './bodyMaterial';
import { setEclipse } from './eclipseOptics';
import { bodyToRenderQuaternion, icrfToRender, viewToBody } from './frame';
import { type MoonlightPlan, setMoonlight } from './moonlight';
import { sunFromBody, sunlightOn } from './sunlight';
import type { TextureStore } from './textures';

/** The catalogue's atmosphere as optical coefficients (true size), without its sky table. */
export function atmosphereOf(spec: AtmosphereSpec): Atmosphere {
  return makeAtmosphere(atmosphereInputsOf(spec));
}

/**
 * An atmosphere at the display scale S, recomputed only when S changes (readable scale
 * animates it; otherwise it is constant) or its sky table arrives.
 */
export class ScaledAtmosphere {
  private s = NaN;
  private base: Atmosphere;
  private scaled: Atmosphere;

  constructor(atmosphere: Atmosphere) {
    this.base = atmosphere;
    this.scaled = atmosphere;
  }

  /** At true size. */
  get atmosphere(): Atmosphere {
    return this.base;
  }

  setTable(table: SkyTable | null): void {
    this.base = withSkyTable(this.base, table);
    this.s = NaN;
  }

  at(s: number): Atmosphere {
    if (s !== this.s) {
      this.s = s;
      this.scaled = scaleAtmosphere(this.base, s);
    }
    return this.scaled;
  }
}

/**
 * Every body's atmosphere, shared by the layers that draw with it (the shell and its clouds,
 * the lit surface, the Sun's glare), so a sky table, once loaded, reaches them all.
 */
export class Airs {
  private readonly byId = new Map<string, ScaledAtmosphere>();
  private readonly glowById = new Map<string, AirglowLayer[]>();

  constructor(world: World) {
    for (const rt of world.bodies) {
      const spec = rt.body.render.atmosphere;
      if (!spec) continue;
      this.byId.set(rt.id, new ScaledAtmosphere(atmosphereOf(spec)));
      this.glowById.set(rt.id, airglowOf(spec));
    }
  }

  get(id: string): ScaledAtmosphere | null {
    return this.byId.get(id) ?? null;
  }

  /** Body `id`'s airglow (true size; none without an atmosphere or a catalogued glow). */
  airglow(id: string): readonly AirglowLayer[] {
    return this.glowById.get(id) ?? [];
  }

  ids(): string[] {
    return [...this.byId.keys()];
  }

  /** Give body `id` its sky table: multiple scattering, and ozone on sunlight's path. */
  setTable(id: string, table: SkyTable | null): void {
    this.byId.get(id)?.setTable(table);
  }
}

interface AtmosphereItem {
  readonly rt: BodyRuntime;
  readonly multiply: Mesh;
  readonly add: Mesh;
  readonly mats: AtmosphereMaterials;
  readonly atmosphere: ScaledAtmosphere;
  /** The cloud deck, if the body has one and its map exists. */
  readonly clouds: { readonly texture: string; readonly altitudeKm: number } | null;
  /** The airglow's shells (true size). */
  readonly airglow: readonly AirglowLayer[];
}

/** Atmospheres whose planet is smaller than this (disk radius, device px) are not drawn. */
const MIN_RADIUS_PX = 0.5;
/** Cloud maps are loaded once the disk is this large (device px), as surface maps are. */
const MIN_TEXTURED_RADIUS_PX = 4;
/**
 * The proxy box's half-size per axis: the top's semi-axis × BOX_MARGIN, plus BOX_TOPS × the
 * top's height. The extra room keeps the box's faces beyond the near plane (half the
 * camera's altitude, scene.ts) for every ray that can reach the atmosphere, even for a thick
 * atmosphere on a small body (the faces must not be clipped while the camera is in or just
 * above the atmosphere).
 */
const BOX_MARGIN = 1.01;
const BOX_TOPS = 2;

export class AtmosphereLayer {
  readonly group = new Group();
  private readonly items: AtmosphereItem[] = [];
  private readonly sun: BodyRuntime | null;
  private readonly sunDir = new Vector3();

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
    depth: DepthMode,
    private readonly textures: TextureStore,
    private readonly shadows: ShadowPlan,
    airs: Airs,
    private readonly moonlight: MoonlightPlan,
  ) {
    this.group.name = 'atmospheres';
    this.sun = world.has('sun') ? world.get('sun') : null;
    const box = new BoxGeometry(2, 2, 2);
    for (const rt of world.bodies) {
      const atmosphere = airs.get(rt.id);
      if (!atmosphere || !rt.renderable || !rt.radiiKm) continue;
      const deck = rt.body.render.clouds;
      const clouds =
        deck && textures.has(deck.texture)
          ? { texture: deck.texture, altitudeKm: deck.altitudeKm.value }
          : null;
      const airglow = airs.airglow(rt.id);
      const mats = createAtmosphereMaterials({
        depth,
        clouds: !!clouds,
        airglowLayers: airglow.length,
      });
      if (deck && clouds) {
        mats.uniforms.cloudAlbedo.value = deck.albedo.value;
        textures.subscribe(clouds.texture, (t) => mats.setCloudMap(t));
      }
      const multiply = new Mesh(box, mats.multiply);
      const add = new Mesh(box, mats.add);
      multiply.name = `${rt.id}-atmosphere-transmittance`;
      add.name = `${rt.id}-atmosphere-scattering`;
      // Transparent passes, after the opaque bodies and the stars (−10), before the rings
      // (0): the transmittance first, then the scattered light. The cloud deck is drawn by
      // these passes (atmosphereMaterial.ts), not by a layer of its own.
      multiply.renderOrder = -2;
      add.renderOrder = -1;
      multiply.visible = add.visible = false;
      this.group.add(multiply, add);
      this.items.push({
        rt,
        multiply,
        add,
        mats,
        atmosphere,
        clouds,
        airglow,
      });
    }
  }

  /** The atmosphere (true size) of body `id`, if it has one. */
  atmosphereOf(id: string): Atmosphere | null {
    return this.items.find((x) => x.rt.id === id)?.atmosphere.atmosphere ?? null;
  }

  /**
   * @param diskPx displayed disk radius per body, CSS px (body points layer)
   * @param pixelRatio device pixels per CSS px
   */
  update(pose: CameraPose, diskPx: Float64Array, pixelRatio: number): void {
    const cam = pose.position;
    const disp = this.scale.displayPos;
    for (const item of this.items) {
      const { rt, multiply, add, mats } = item;
      const i = rt.index;
      const R: Mat3 | null = rt.icrfToBody;
      const angularRadius = R ? sunFromBody(rt, this.sun, R, this.sunDir) : NaN;
      if (
        !rt.available ||
        !R ||
        !(diskPx[i]! * pixelRatio >= MIN_RADIUS_PX) ||
        !(angularRadius >= 0)
      ) {
        multiply.visible = add.visible = false;
        continue;
      }
      multiply.visible = add.visible = true;

      const S = this.scale.radiusScale[i]!;
      const atm = item.atmosphere.at(S);
      const radii = rt.radiiKm!;
      const ra = radii[0] * S;
      const rb = radii[1] * S;
      const rc = radii[2] * S;
      // The box holds the air and the airglow's shells above it.
      const top = Math.max(atm.topKm, airglowTopKm(item.airglow) * S);
      const o = 3 * i;
      // Camera → planet centre (float64, ICRF).
      const rx = disp[o]! - cam[0];
      const ry = disp[o + 1]! - cam[1];
      const rz = disp[o + 2]! - cam[2];
      const dist = Math.hypot(rx, ry, rz);
      const k = dist > PROXY_DISTANCE_KM ? PROXY_DISTANCE_KM / dist : 1;
      const pad = BOX_TOPS * top;
      for (const mesh of [multiply, add]) {
        icrfToRender([rx * k, ry * k, rz * k], mesh.position);
        bodyToRenderQuaternion(R, mesh.quaternion);
        mesh.scale.set(
          ((ra + top) * BOX_MARGIN + pad) * k,
          ((rb + top) * BOX_MARGIN + pad) * k,
          ((rc + top) * BOX_MARGIN + pad) * k,
        );
      }

      const u = mats.uniforms;
      viewToBody(R, pose.forward, pose.up, u.viewToBody.value);
      const bx = -(R[0] * rx + R[1] * ry + R[2] * rz);
      const by = -(R[3] * rx + R[4] * ry + R[5] * rz);
      const bz = -(R[6] * rx + R[7] * ry + R[8] * rz);
      u.camBody.value.set(bx, by, bz);
      // The camera in each ellipsoid's unit-sphere space, and the cancellation-prone
      // constant terms, in float64.
      const airTop = atm.topKm;
      const tx = bx / (ra + airTop);
      const ty = by / (rb + airTop);
      const tz = bz / (rc + airTop);
      u.topUnit.value.set(tx, ty, tz);
      u.cTop.value = tx * tx + ty * ty + tz * tz - 1;
      u.invTopRadii.value.set(1 / (ra + airTop), 1 / (rb + airTop), 1 / (rc + airTop));
      setAirglow(u.airglow, item.airglow, S, [ra, rb, rc], [bx, by, bz]);
      const px = bx / ra;
      const py = by / rb;
      const pz = bz / rc;
      u.camUnit.value.set(px, py, pz);
      u.c.value = px * px + py * py + pz * pz - 1;

      // The cloud deck (without one: a shell 1 km underground, which no ray reaches first).
      const deck = item.clouds ? item.clouds.altitudeKm * S : -1;
      if (item.clouds) {
        // One texel per pixel at the disk centre, as for the surface (bodies.ts).
        const rPx = diskPx[i]! * pixelRatio;
        if (rPx >= MIN_TEXTURED_RADIUS_PX)
          this.textures.want(item.clouds.texture, 2 * Math.PI * rPx);
      }
      const cx = bx / (ra + deck);
      const cy = by / (rb + deck);
      const cz = bz / (rc + deck);
      u.cloudUnit.value.set(cx, cy, cz);
      u.cCloud.value = cx * cx + cy * cy + cz * cz - 1;
      u.invCloudRadii.value.set(1 / (ra + deck), 1 / (rb + deck), 1 / (rc + deck));

      const a = u.atmosphere;
      setAtmosphere(a, atm);
      a.invRadii.value.set(1 / ra, 1 / rb, 1 / rc);
      a.sunDir.value.copy(this.sunDir);
      a.sunAngularRadius.value = angularRadius;
      setMoonlight(a, this.moonlight.of(rt), R, S);
      u.light.value = sunlightOn(rt, this.sun);
      setEclipse(u.eclipse, this.shadows, this.world, rt, S);
    }
  }
}
