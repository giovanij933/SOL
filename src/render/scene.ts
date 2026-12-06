/**
 * SceneRenderer: owns the render layers and runs one frame from the simulation's state.
 *
 * Order per frame: body points (photometry, disk sizes) → bodies, rings and atmospheres
 * (ray-traced) → orbits → labels (DOM) → camera matrices → draw. Everything positional is camera-relative.
 */

import type { Mesh } from 'three';
import type { CameraPose } from '@/sim/camera';
import type { OrbitSampler } from '@/sim/orbits';
import type { ScaleModel } from '@/sim/scale';
import type { Settings } from '@/sim/store';
import type { World } from '@/sim/world';
import type { Instant } from '@/core/time';
import { createAlphaFill } from './alphaFill';
import { AtmosphereLayer } from './atmosphere';
import { BodyLayer } from './bodies';
import { BodyPointLayer } from './bodyPoints';
import type { Engine } from './engine';
import { cameraQuaternion } from './frame';
import { LabelLayer } from './labels';
import { OrbitLayer } from './orbits';
import { RingLayer } from './rings';
import { decodeStars, StarLayer } from './stars';
import { TextureStore } from './textures';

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

export class SceneRenderer {
  readonly bodies: BodyLayer;
  readonly rings: RingLayer;
  readonly atmospheres: AtmosphereLayer;
  readonly points: BodyPointLayer;
  readonly orbits: OrbitLayer;
  readonly stars: StarLayer;
  readonly labels: LabelLayer;
  readonly textures: TextureStore;
  private readonly alphaFill: Mesh = createAlphaFill();
  private cssHeight = 1;

  private constructor(
    private readonly d: SceneDeps,
    textures: TextureStore,
  ) {
    const depth = d.engine.info.depth;
    this.textures = textures;
    this.bodies = new BodyLayer(d.world, d.scale, depth, textures);
    this.rings = new RingLayer(d.world, d.scale, depth, textures);
    this.atmospheres = new AtmosphereLayer(d.world, d.scale, depth, textures);
    this.points = new BodyPointLayer(d.world, d.scale, depth);
    this.orbits = new OrbitLayer(d.sampler, d.scale);
    this.stars = new StarLayer(45_000, depth);
    this.labels = new LabelLayer(d.labelContainer, d.world, d.scale, d.onPick);
    const scene = d.engine.scene;
    scene.add(
      this.stars.batch.mesh,
      this.bodies.group,
      this.atmospheres.group,
      this.rings.group,
      this.orbits.group,
      this.points.batch.mesh,
      this.alphaFill,
    );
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

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.cssHeight = cssHeight;
    this.d.engine.setSize(cssWidth, cssHeight, dpr);
    this.points.batch.setViewport(cssWidth, cssHeight);
    this.stars.batch.setViewport(cssWidth, cssHeight);
    this.labels.setViewport(cssWidth, cssHeight);
  }

  frame(pose: CameraPose, instant: Instant, settings: Settings, focusId: string): void {
    const { engine, world, scale } = this.d;
    this.points.update(pose, this.cssHeight);
    this.bodies.update(pose, this.points.diskPx, this.d.engine.size.pixelRatio);
    this.rings.update(pose, this.points.diskPx, this.d.engine.size.pixelRatio);
    this.atmospheres.update(pose, this.points.diskPx, this.d.engine.size.pixelRatio);
    this.orbits.focusId = focusId;
    this.orbits.update(pose, instant, this.cssHeight, settings.showOrbits);
    this.stars.batch.mesh.visible = settings.showStars;
    this.labels.project(pose, this.points.diskPx);
    this.labels.update(focusId, settings.showLabels);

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
    engine.render();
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
      this.points.batch.mesh,
      this.alphaFill,
    );
    this.labels.dispose();
    this.textures.dispose();
  }
}
