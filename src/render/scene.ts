/**
 * SceneRenderer: owns the render layers and runs one frame from the simulation's state.
 *
 * Order per frame: eclipse shadows (sim/shadows.ts) → exposure (postprocess.ts) → body
 * points (photometry, disk sizes) → bodies, rings and atmospheres (ray-traced) → orbits →
 * belts → comets' comae and tails → labels (DOM) → camera matrices → the Sun's place for
 * the meter → draw.
 * Everything positional is camera-relative.
 */

import { Quaternion, Vector3 } from 'three';
import type { CameraPose } from '@/sim/camera';
import type { OrbitSampler } from '@/sim/orbits';
import type { ScaleModel } from '@/sim/scale';
import { ShadowPlan } from '@/sim/shadows';
import type { Settings } from '@/sim/store';
import type { BodyRuntime, World } from '@/sim/world';
import type { Vec3 } from '@/core/math/vec3';
import type { Instant } from '@/core/time';
import { darkExposure, pointMagnitudeShift } from '@/sim/exposure';
import { decodeBelt } from '@/core/belts';
import { AtmosphereLayer } from './atmosphere';
import { BeltLayer, beltFade } from './belts';
import { BodyLayer } from './bodies';
import { BodyPointLayer } from './bodyPoints';
import { CometLayer } from './comets';
import type { Engine } from './engine';
import { cameraQuaternion, icrfToRender } from './frame';
import { LabelLayer } from './labels';
import { OrbitLayer } from './orbits';
import { RingLayer } from './rings';
import { SkyOptics } from './skyOptics';
import { decodeStars, StarLayer } from './stars';
import { GlareLayer } from './glare';
import { MAX_MAGNIFIED, type MagnifiedDisk } from './postprocess';
import { TextureStore } from './textures';

/** What the sky view needs from the scene; null in space. */
export interface SkyContext {
  /** The observer's zenith (ICRF unit vector). */
  readonly zenith: Vec3;
  /** Field of view across the screen's shorter side (degrees): narrower shows fainter. */
  readonly fovDeg: number;
  /** The body the observer stands on: never labelled, never refracted. */
  readonly groundId: string;
  /** The air at the eye relative to the ground's: refraction's scale (sim/apparent.ts). */
  readonly k: number;
  /** The eye's barycentric velocity over c (ICRF): the stars' aberration. */
  readonly beta: Vec3;
  /**
   * Each body's place before refraction (SSB-relative ICRF km, indexed like `displayPos`,
   * which holds where it appears): its shader un-refracts every ray and meets it here.
   */
  readonly airless: Float64Array;
}

/**
 * Sky view: the faintest body labelled, by field of view. Naked-eye bodies (6.5) across
 * the default 70° field, about a magnitude fainter for each factor of 1.8 narrower, as
 * binoculars and telescopes reach: 13.9 at 1°.
 */
export function skyLabelMagnitude(fovDeg: number): number {
  return 6.5 + 4 * Math.log10(70 / Math.max(fovDeg, 0.1));
}

export interface SceneDeps {
  readonly engine: Engine;
  readonly world: World;
  readonly scale: ScaleModel;
  readonly sampler: OrbitSampler;
  readonly labelContainer: HTMLElement;
  readonly baseUrl: string;
  readonly onPick: (id: string) => void;
}

/** Closest the near plane may be (km): 1 mm. */
const NEAR_MIN_KM = 1e-6;
/** Bodies magnified more than this are weighed down by the meter (postprocess.ts). */
const METER_MAGNIFIED_MIN = 1.1;

export class SceneRenderer {
  readonly bodies: BodyLayer;
  readonly rings: RingLayer;
  readonly atmospheres: AtmosphereLayer;
  readonly points: BodyPointLayer;
  readonly orbits: OrbitLayer;
  /** The minor-planet belts, loaded the first time they are shown. */
  readonly belts: BeltLayer;
  /** Comets' comae and tails: physical light. */
  readonly comets: CometLayer;
  readonly stars: StarLayer;
  readonly labels: LabelLayer;
  readonly glare: GlareLayer;
  /** Which bodies' shadows fall on which, this frame (sim/shadows.ts). */
  readonly shadows: ShadowPlan;
  /** The sky view's refraction and aberration, shared by the shaders. */
  readonly optics = new SkyOptics();
  readonly textures: TextureStore;
  private cssWidth = 1;
  private cssHeight = 1;
  private beltsRequested = false;
  private readonly sunView = new Vector3();
  private readonly inverseView = new Quaternion();
  private readonly magnifiedDirs = Array.from({ length: MAX_MAGNIFIED }, () => new Vector3());

  private constructor(
    private readonly d: SceneDeps,
    textures: TextureStore,
  ) {
    const depth = d.engine.info.depth;
    this.textures = textures;
    this.shadows = new ShadowPlan(d.world);
    this.bodies = new BodyLayer(d.world, d.scale, depth, textures, this.shadows, this.optics);
    this.rings = new RingLayer(d.world, d.scale, depth, textures, this.optics);
    this.atmospheres = new AtmosphereLayer(d.world, d.scale, depth, textures, this.shadows);
    this.points = new BodyPointLayer(d.world, d.scale, depth, this.shadows);
    this.orbits = new OrbitLayer(d.sampler, d.scale);
    this.belts = new BeltLayer(depth);
    this.comets = new CometLayer(d.world, d.scale, depth);
    this.stars = new StarLayer(45_000, depth, this.optics);
    this.labels = new LabelLayer(d.labelContainer, d.world, d.scale, d.onPick);
    this.glare = new GlareLayer(d.world, d.scale);
    const scene = d.engine.scene;
    scene.add(
      this.stars.batch.mesh,
      this.bodies.group,
      this.atmospheres.group,
      this.rings.group,
      this.orbits.group,
      this.belts.group,
      this.comets.batch.mesh,
      this.points.batch.mesh,
    );
    d.engine.hdr.setOverlay(this.glare.node);
  }

  static async create(d: SceneDeps): Promise<SceneRenderer> {
    const textures = new TextureStore(d.baseUrl);
    await textures.init();
    return new SceneRenderer(d, textures);
  }

  /** Load star tiers in order; the naked-eye tier first so it lands with the first frames. */
  async loadStars(epochYear: number): Promise<void> {
    for (const tier of [0, 1]) {
      try {
        const res = await fetch(`${this.d.baseUrl}data/stars-${tier}.bin`);
        if (!res.ok) continue;
        this.stars.add(decodeStars(await res.arrayBuffer(), epochYear));
      } catch {
        // Offline before the first cache fill: the sky stays empty, nothing else breaks.
      }
    }
  }

  /** Load the belt tiers in order, the brightest orbits first. */
  async loadBelts(): Promise<void> {
    for (const tier of [0, 1]) {
      try {
        const res = await fetch(`${this.d.baseUrl}data/belts-${tier}.bin`);
        if (!res.ok) continue;
        this.belts.add(decodeBelt(await res.arrayBuffer()));
      } catch {
        // Offline before the first cache fill: no belts, nothing else breaks.
      }
    }
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.d.engine.setSize(cssWidth, cssHeight, dpr);
    this.points.batch.setViewport(cssWidth, cssHeight);
    this.stars.batch.setViewport(cssWidth, cssHeight);
    this.belts.setViewport(cssWidth, cssHeight);
    this.glare.setViewport(cssWidth, cssHeight);
    this.labels.setViewport(cssWidth, cssHeight);
  }

  frame(
    pose: CameraPose,
    instant: Instant,
    settings: Settings,
    focusId: string,
    sky: SkyContext | null = null,
  ): void {
    const { engine, world, scale } = this.d;
    // Shadows first: the points and the shaders read them.
    this.shadows.update();
    // Then the exposure: it decides how faint the point sources are drawn.
    const eDark = darkExposure(pose.fovY, this.cssHeight);
    const shift = pointMagnitudeShift(engine.hdr.beginFrame(eDark), eDark);
    this.stars.magnitudeShift = shift;
    this.points.update(pose, this.cssHeight, shift);
    const sun = world.has('sun') ? world.get('sun') : null;
    this.glare.update(pose, sun ? this.points.magnitude[sun.index]! : NaN, shift);
    // In the sky view each body is drawn where it appears, its rays bent back (skyOptics.ts).
    this.optics.update(sky, pose.forward, pose.up);
    const pixelRatio = this.d.engine.size.pixelRatio;
    this.bodies.update(pose, this.points.diskPx, pixelRatio, sky);
    this.rings.update(pose, this.points.diskPx, pixelRatio, sky);
    this.atmospheres.update(pose, this.points.diskPx, this.d.engine.size.pixelRatio);
    this.orbits.focusId = focusId;
    // From the ground, orbits and the belts' dots would only clutter the sky.
    this.orbits.update(pose, instant, this.cssHeight, settings.showOrbits && !sky);
    const showBelts = settings.showBelts && !sky;
    // Fetched once they would show (2.4 MB): most visits never leave a planet's side.
    if (showBelts && !this.beltsRequested && beltFade(pose.targetDistanceKm) > 0) {
      this.beltsRequested = true;
      void this.loadBelts();
    }
    this.belts.update(pose, instant.tt, sun?.available ? position(sun.state) : null, showBelts);
    this.comets.update(pose, instant.tt, this.cssWidth, this.cssHeight);
    this.stars.batch.mesh.visible = settings.showStars;
    this.labels.project(pose, this.points.diskPx);
    this.labels.update(
      focusId,
      settings.showLabels,
      sky ? { allow: this.skyLabels(pose, sky, focusId), groundId: sky.groundId } : null,
    );

    // Camera: at the origin, oriented in the render frame; near plane follows the nearest
    // displayed surface so a camera 1 m above the ground still sees it.
    const cam = engine.camera;
    cameraQuaternion(pose.forward, pose.up, cam.quaternion);
    cam.position.set(0, 0, 0);
    cam.fov = (pose.fovY * 180) / Math.PI;
    // The camera's own target: its exact altitude above the ellipsoid. Others: conservative
    // (largest semi-axis).
    let nearest = pose.altitudeKm;
    for (const b of world.bodies) {
      if (!b.available || !b.renderable || b.id === focusId) continue;
      const o = 3 * b.index;
      const d =
        Math.hypot(
          scale.displayPos[o]! - pose.position[0],
          scale.displayPos[o + 1]! - pose.position[1],
          scale.displayPos[o + 2]! - pose.position[2],
        ) - (b.radiiKm ? Math.max(...b.radiiKm) * scale.radiusScale[b.index]! : 0);
      if (d < nearest) nearest = d;
    }
    // Rings are surfaces too: a camera just above them must not clip them away.
    nearest = Math.min(nearest, this.rings.nearestKm);
    cam.near = Math.min(Math.max(0.5 * Math.max(nearest, 0), NEAR_MIN_KM), 1e6);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.placeSun(pose);
    this.placeMagnified(pose, focusId);
    engine.render();
  }

  /** Sky view: label the focus, and other bodies above the horizon bright enough to see. */
  private skyLabels(
    pose: CameraPose,
    sky: SkyContext,
    focusId: string,
  ): (b: BodyRuntime) => boolean {
    const disp = this.d.scale.displayPos;
    const c = pose.position;
    const z = sky.zenith;
    const faintest = skyLabelMagnitude(sky.fovDeg);
    const mag = this.points.magnitude;
    return (b) => {
      if (b.id === sky.groundId) return false;
      if (b.id === focusId) return true;
      const o = 3 * b.index;
      const up =
        (disp[o]! - c[0]) * z[0] + (disp[o + 1]! - c[1]) * z[1] + (disp[o + 2]! - c[2]) * z[2];
      return up > 0 && mag[b.index]! <= faintest;
    };
  }

  /**
   * Bodies drawn magnified (readable scale), other than the one in focus, for the meter: in
   * view, and not wholly behind a nearer body. The largest first.
   */
  private placeMagnified(pose: CameraPose, focusId: string): void {
    const { engine, world, scale } = this.d;
    const disp = scale.displayPos;
    const c = pose.position;
    const f = pose.forward;
    // Every displayed body: direction, distance, angular radius.
    const seen: { i: number; u: Vec3; dist: number; a: number }[] = [];
    for (const b of world.bodies) {
      if (!b.available || !b.renderable) continue;
      const o = 3 * b.index;
      const rel: Vec3 = [disp[o]! - c[0], disp[o + 1]! - c[1], disp[o + 2]! - c[2]];
      const dist = Math.hypot(...rel);
      const R = scale.displayRadius(b.index);
      if (!(dist > R)) continue;
      const u: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist];
      seen.push({ i: b.index, u, dist, a: Math.asin(R / dist) });
    }
    const half = Math.hypot(1, engine.camera.aspect) * Math.tan(pose.fovY / 2);
    const candidates = seen.filter(({ i, u, a }) => {
      const b = world.bodies[i]!;
      if (b.id === focusId || b.body.kind === 'star') return false;
      if (!(scale.radiusScale[i]! > METER_MAGNIFIED_MIN)) return false;
      // In front of the camera and near enough the view (a cone about the frame's corners).
      const ahead = u[0] * f[0] + u[1] * f[1] + u[2] * f[2];
      return ahead > 0 && Math.acos(Math.min(ahead, 1)) < Math.atan(half) + a;
    });
    const angle = (p: Vec3, q: Vec3) =>
      Math.acos(Math.min(Math.max(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1), 1));
    const shown = candidates
      .filter((m) => !seen.some((o) => o.dist < m.dist && angle(m.u, o.u) + m.a < o.a))
      .sort((p, q) => q.a - p.a)
      .slice(0, MAX_MAGNIFIED);
    this.inverseView.copy(engine.camera.quaternion).invert();
    const disks: MagnifiedDisk[] = shown.map((m, k) => {
      const dir = icrfToRender(m.u, this.magnifiedDirs[k]!).applyQuaternion(this.inverseView);
      return { dir, angularRadius: m.a, weight: 1 / scale.radiusScale[m.i]! ** 2 };
    });
    engine.hdr.setMagnified(disks);
  }

  /** The Sun's displayed disk in view space, for the meter (postprocess.ts). */
  private placeSun(pose: CameraPose): void {
    const { engine, world, scale } = this.d;
    const sun = world.has('sun') ? world.get('sun') : null;
    if (!sun || !sun.available) {
      engine.hdr.setSun(null, NaN);
      return;
    }
    const o = 3 * sun.index;
    const rel = [
      scale.displayPos[o]! - pose.position[0],
      scale.displayPos[o + 1]! - pose.position[1],
      scale.displayPos[o + 2]! - pose.position[2],
    ];
    const dist = Math.hypot(rel[0]!, rel[1]!, rel[2]!);
    const R = scale.displayRadius(sun.index);
    if (!(dist > R)) {
      // Inside the Sun: it is everywhere.
      engine.hdr.setSun(this.sunView.set(0, 0, -1), Math.PI);
      return;
    }
    icrfToRender(rel, this.sunView).normalize();
    this.sunView.applyQuaternion(this.inverseView.copy(engine.camera.quaternion).invert());
    engine.hdr.setSun(this.sunView, Math.asin(R / dist));
  }

  pick(x: number, y: number): string | null {
    return this.labels.pick(x, y);
  }

  /**
   * Detach from the engine and remove the DOM labels, before the engine is rebuilt after a
   * device loss. GPU memory goes with the engine's own dispose (or is gone already).
   */
  dispose(): void {
    this.d.engine.scene.remove(
      this.stars.batch.mesh,
      this.bodies.group,
      this.atmospheres.group,
      this.rings.group,
      this.orbits.group,
      this.belts.group,
      this.comets.batch.mesh,
      this.points.batch.mesh,
    );
    this.d.engine.hdr.setOverlay(null);
    this.labels.dispose();
    this.textures.dispose();
  }
}

function position(state: Float64Array): Vec3 {
  return [state[0]!, state[1]!, state[2]!];
}
