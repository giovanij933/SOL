/**
 * OrreryApp: wires catalogue, ephemeris, simulation and renderer, and runs the frame loop.
 *
 * Construction is synchronous and cheap (catalogue, ephemeris, first world state), so React
 * can mount at once; `start()` then brings up the GPU, which is asynchronous and may fail —
 * the app reports that through the store instead of crashing.
 */

import { getCatalog, type Catalog } from '@/catalog';
import { decimalYear, type Instant } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { CameraController, type CameraPose } from '@/sim/camera';
import { inFullAccuracyRange, SimClock, formatRate } from '@/sim/clock';
import type { OrbitJob, OrbitJobResult } from '@/sim/orbitJob';
import { OrbitSampler } from '@/sim/orbits';
import { apparentMagnitude } from '@/sim/photometry';
import { ScaleModel } from '@/sim/scale';
import { createAppStore, type AppStore, type CameraMode, type ScaleMode } from '@/sim/store';
import { World } from '@/sim/world';
import { Engine, type EngineOptions } from '@/render/engine';
import { SceneRenderer } from '@/render/scene';
import {
  formatDateTime,
  formatDistance,
  formatLightTime,
  formatMagnitude,
  formatSpeed,
  sig,
} from '@/ui/format';
import { persistPlace } from './place';
import { persistTab, TodayService } from './today';
import { Telemetry } from './telemetry';

export interface StartOptions extends EngineOptions {
  readonly baseUrl: string;
}

export interface InitialState {
  readonly instant?: Instant;
  readonly focus?: string;
  readonly cameraMode?: CameraMode;
  readonly scaleMode?: ScaleMode;
}

/** Telemetry refresh period (s): numbers change ~10× a second, not every frame. */
const TELEMETRY_PERIOD = 0.1;
/** Display names for ephemeris providers (tiers: see ADR-0003). */
const PROVIDER_NAMES: Record<string, string> = {
  'astronomy-engine': 'astronomy-engine',
  kepler: 'Two-body Kepler',
  tass17: 'TASS 1.7',
  gust86: 'GUST86',
  marssat: 'MarsSat',
  'synchronous-rotation': 'Synchronous rotation',
  'system-barycentre': 'System barycentre',
  definition: 'Definition',
};
/** Accuracy tiers (ADR-0003), as shown under the provider name. */
const TIER_NAMES: Record<string, string> = {
  P: 'Tier P · JPL DE440',
  B: 'Tier B · analytic theory',
  M: 'Tier M · analytic moon theory',
  K: 'Tier K · two-body orbit',
};
/** Orbit resampling budget per frame (ms). */
const ORBIT_BUDGET_MS = 2;

export class OrreryApp {
  readonly catalog: Catalog;
  readonly store: AppStore;
  readonly clock: SimClock;
  readonly world: World;
  readonly scale: ScaleModel;
  readonly camera: CameraController;
  readonly sampler: OrbitSampler;
  readonly telemetry = new Telemetry();
  /** Today panel reports, built in the events worker. */
  readonly today = new TodayService();
  readonly reducedMotion: boolean;
  engine: Engine | null = null;
  scene: SceneRenderer | null = null;
  private orbitWorker: Worker | null = null;

  private lastTime = 0;
  private telemetryClock = 0;
  private chromeClock = 0;
  private scaleFrom = 1;
  private scaleTo = 1;
  private scaleT = 1;
  private viewport: HTMLElement | null = null;
  private labelLayer: HTMLElement | null = null;
  private opts: StartOptions | null = null;
  /** When the current engine was created (ms, performance clock). */
  private engineStartedAt = 0;
  /** Recent device losses (ms), to give up on a device that keeps failing. */
  private losses: number[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private frameListeners = new Set<(pose: CameraPose) => void>();
  /** Frames rendered, for tests and the debug overlay. */
  frames = 0;

  constructor(initial: InitialState = {}) {
    this.reducedMotion =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.catalog = getCatalog();
    const ephemeris = createEphemeris(this.catalog);
    this.world = new World(this.catalog, ephemeris);
    this.clock = new SimClock(initial.instant ? { start: initial.instant } : {});
    this.world.update(this.clock.instant);
    const focus = initial.focus && this.world.has(initial.focus) ? initial.focus : 'earth';
    this.store = createAppStore({
      focus,
      cameraMode: initial.cameraMode ?? 'orbit',
      scaleMode: initial.scaleMode ?? 'readable',
      clock: this.clock.snapshot(),
    });
    this.scale = new ScaleModel(this.world);
    const beta = this.store.getState().scaleMode === 'readable' ? 1 : 0;
    this.scale.beta = this.scaleFrom = this.scaleTo = beta;
    const target = this.world.get(focus);
    // Initial scale estimate from a camera parked at the target's framing distance.
    const s = target.state;
    this.scale.update([s[0]! + 1e5, s[1]!, s[2]! + 1e5]);
    this.camera = new CameraController(this.world, this.scale, target);
    if (this.reducedMotion) this.camera.smoothing = 0;
    this.camera.setMode(this.store.getState().cameraMode);
    this.camera.onFlightChange = (flying) => this.store.setState({ flying });
    this.sampler = new OrbitSampler(this.world, createEphemeris(this.catalog));
    this.sampler.focusId = focus;
    this.clock.subscribe((snap) => this.store.setState({ clock: snap }));
    persistPlace(this.store);
    persistTab(this.store);
  }

  /** Move orbit sampling to a worker; on any failure the sampler stays inline (budgeted). */
  private startOrbitWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../sim/orbitWorker.ts', import.meta.url), {
        type: 'module',
        name: 'orbits',
      });
      worker.onmessage = (e: MessageEvent<OrbitJobResult>) => this.sampler.receive(e.data);
      worker.onerror = (e) => {
        console.warn('Orbit worker failed; sampling on the main thread instead.', e.message);
        worker.terminate();
        this.orbitWorker = null;
        this.sampler.setBackend(null);
      };
      this.sampler.setBackend({ submit: (jobs: OrbitJob[]) => worker.postMessage(jobs) });
      this.orbitWorker = worker;
    } catch (e) {
      console.warn('Orbit worker unavailable; sampling on the main thread.', e);
    }
  }

  private starting: Promise<void> | null = null;

  /** Bring up the renderer inside `viewport` and start the loop (idempotent). */
  start(viewport: HTMLElement, labelLayer: HTMLElement, opts: StartOptions): Promise<void> {
    this.starting ??= this.startOnce(viewport, labelLayer, opts);
    return this.starting;
  }

  private async startOnce(
    viewport: HTMLElement,
    labelLayer: HTMLElement,
    opts: StartOptions,
  ): Promise<void> {
    this.viewport = viewport;
    this.labelLayer = labelLayer;
    this.opts = opts;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(viewport);
    this.startOrbitWorker();
    this.sampler.work(this.clock.instant, ORBIT_BUDGET_MS);
    await this.bringUp(opts.forceWebGL ?? false);
  }

  /** Create the renderer and the scene on it, and start the loop. */
  private async bringUp(forceWebGL: boolean): Promise<void> {
    const opts = this.opts!;
    try {
      const engine = await Engine.create(this.viewport!, { ...opts, forceWebGL });
      this.engine = engine;
      this.engineStartedAt = performance.now();
      engine.onLost = (detail) => void this.recover(engine, detail);
      // The device may already have gone before the handler was attached.
      if (engine.lost) {
        void this.recover(engine, 'lost during start-up');
        return;
      }
      this.store.setState({ renderer: engine.info });
      const scene = await SceneRenderer.create({
        engine,
        world: this.world,
        scale: this.scale,
        sampler: this.sampler,
        labelContainer: this.labelLayer!,
        baseUrl: opts.baseUrl,
        onPick: (id) => this.flyTo(id),
      });
      if (engine.lost) {
        // Lost while the scene was loading: recover() has already moved on.
        scene.dispose();
        return;
      }
      this.scene = scene;
      this.resize();
      void scene.loadStars(decimalYear(this.clock.instant.tt));
      this.lastTime = performance.now();
      engine.setAnimationLoop((t) => this.frame(t));
    } catch (e) {
      console.error(e);
      this.store.setState({
        fatal:
          'Orrery could not start 3D rendering on this device (neither WebGPU nor WebGL 2 is available).',
      });
    }
  }

  /**
   * The GPU device or context was lost: a driver reset, a GPU process crash, a phone
   * reclaiming memory in the background, or a browser that cannot present WebGPU at all.
   * Rebuild the renderer and the scene (the simulation never stopped): on WebGPU again if it
   * had been running for a while, otherwise on WebGL 2. After three losses in a minute, stop
   * and say so.
   */
  private async recover(lost: Engine, detail: string): Promise<void> {
    if (lost !== this.engine) return;
    console.warn(`Graphics device lost (${detail}); rebuilding the renderer.`);
    const now = performance.now();
    this.losses = this.losses.filter((t) => now - t < 60_000);
    this.losses.push(now);
    const retryWebGPU = lost.info.backend === 'webgpu' && now - this.engineStartedAt > 10_000;
    this.scene?.dispose();
    this.scene = null;
    this.engine = null;
    void lost.dispose();
    if (this.losses.length > 3) {
      this.store.setState({
        fatal:
          'The graphics device keeps stopping (driver resets or memory pressure). Reload the page to try again.',
      });
      return;
    }
    // A hidden tab may lose the new device straight away: wait until it is visible.
    if (document.hidden) {
      await new Promise<void>((resolve) => {
        const onVisible = () => {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', onVisible);
          resolve();
        };
        document.addEventListener('visibilitychange', onVisible);
      });
    }
    await this.bringUp(!!this.opts?.forceWebGL || !retryWebGPU);
  }

  /** Stop the loop and release the GPU and the worker (tests, hot reload). */
  dispose(): void {
    this.resizeObserver?.disconnect();
    this.orbitWorker?.terminate();
    this.orbitWorker = null;
    this.sampler.setBackend(null);
    this.today.dispose();
    this.scene?.dispose();
    this.scene = null;
    void this.engine?.dispose();
    this.engine = null;
  }

  onFrame(fn: (pose: CameraPose) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  // ---------------------------------------------------------------------------------------
  // Commands (UI, keyboard, URL)
  // ---------------------------------------------------------------------------------------

  flyTo(id: string): void {
    if (!this.world.has(id)) return;
    const b = this.world.get(id);
    if (!b.renderable) return;
    this.store.setState({ focus: id });
    // The destination fills the screen on arrival: fetch its texture during the flight.
    this.scene?.bodies.prefetch(id);
    this.camera.flyTo(b, { instant: this.reducedMotion });
  }

  setCameraMode(mode: CameraMode): void {
    this.camera.setMode(mode);
    this.store.setState({ cameraMode: mode });
  }

  setScaleMode(mode: ScaleMode): void {
    this.store.setState({ scaleMode: mode });
    this.scaleFrom = this.scale.beta;
    this.scaleTo = mode === 'readable' ? 1 : 0;
    this.scaleT = this.reducedMotion ? 1 : 0;
  }

  toggleScaleMode(): void {
    this.setScaleMode(this.store.getState().scaleMode === 'readable' ? 'true' : 'readable');
  }

  jumpTo(instant: Instant): void {
    this.clock.jumpTo(instant);
  }

  // ---------------------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------------------

  private resize(): void {
    if (!this.viewport || !this.scene) return;
    const r = this.viewport.getBoundingClientRect();
    this.scene.resize(r.width, r.height, window.devicePixelRatio || 1);
  }

  private frame(now: number): void {
    const dt = Math.min(Math.max((now - this.lastTime) / 1000, 0), 0.25);
    this.lastTime = now;
    const instant = this.clock.tick(dt);
    this.world.update(instant);
    // Animate the true ↔ readable blend (log-space, smootherstep over 1.2 s).
    if (this.scaleT < 1) {
      this.scaleT = Math.min(1, this.scaleT + dt / 1.2);
      const e =
        this.scaleT * this.scaleT * this.scaleT * (this.scaleT * (this.scaleT * 6 - 15) + 10);
      this.scale.beta = this.scaleFrom + (this.scaleTo - this.scaleFrom) * e;
    }
    const prev = this.camera.pose;
    const camPos = prev ? prev.position : this.world.positionOf(this.camera.target.id);
    this.scale.update(camPos);
    const pose = this.camera.update(dt);
    const state = this.store.getState();
    this.sampler.focusId = state.focus;
    this.sampler.work(instant, ORBIT_BUDGET_MS);
    this.scene?.frame(pose, instant, state.settings, state.focus);
    this.frames++;
    this.telemetryClock += dt;
    if (this.telemetryClock >= TELEMETRY_PERIOD || this.frames < 3) {
      this.telemetryClock = 0;
      this.updateTelemetry(pose, instant);
    }
    // Interface panels move rarely; re-measure them twice a second for label avoidance.
    this.chromeClock += dt;
    if (this.chromeClock >= 0.5 || this.frames < 3) {
      this.chromeClock = 0;
      this.measureChrome();
    }
    for (const fn of this.frameListeners) fn(pose);
  }

  private measureChrome(): void {
    if (!this.viewport || !this.scene) return;
    const v = this.viewport.getBoundingClientRect();
    const rects: [number, number, number, number][] = [];
    for (const el of document.querySelectorAll('[data-chrome]')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const pad = 4;
      rects.push([
        r.left - v.left - pad,
        r.top - v.top - pad,
        r.right - v.left + pad,
        r.bottom - v.top + pad,
      ]);
    }
    this.scene.labels.obstacles = rects;
  }

  private updateTelemetry(pose: CameraPose, instant: Instant): void {
    const t = this.telemetry;
    const { settings, focus } = this.store.getState();
    const units = settings.unitSystem;
    const ms = instant.toUnixMs();
    const utc = formatDateTime(ms, 'UTC');
    t.set('utc-date', utc.date);
    t.set('utc-time', utc.time);
    const local = formatDateTime(ms, this.store.getState().place.timeZone);
    t.set('local-time', `${local.date} ${local.time} ${local.zone}`);
    t.set('rate', this.clock.paused ? 'Paused' : formatRate(this.clock.rate));
    t.set('accuracy', inFullAccuracyRange(instant) ? '' : 'Outside 1900–2100: reduced accuracy');

    const b = this.world.get(focus);
    // HUD: camera relative to the focus.
    t.set('hud-target', b.body.name);
    t.set('hud-distance', formatDistance(pose.targetDistanceKm, units, settings.distanceUnit));
    t.set('hud-altitude', formatDistance(pose.altitudeKm, units, settings.distanceUnit));
    t.set('hud-light', formatLightTime(pose.targetDistanceKm));
    const parent = b.parent;
    t.set(
      'hud-speed',
      parent && parent.available
        ? formatSpeed(this.world.relativeSpeedKmS(b.id, parent.id), units)
        : '—',
    );
    t.set('hud-speed-ref', parent ? `rel. ${parent.body.name}` : '');
    const S = this.scale.radiusScale[b.index]!;
    t.set('hud-scale', S > 1.0001 ? `×${sig(S, 3)} magnified` : 'true to scale');

    // Info panel: live values for the focus.
    const earth = this.world.has('earth') ? this.world.get('earth') : null;
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    if (earth && b !== earth) {
      const dE = this.world.distanceKm(b.id, 'earth');
      t.set('info-dist-earth', formatDistance(dE, units, settings.distanceUnit));
      t.set(
        'info-dist-earth-alt',
        dE >= 1e7 ? formatDistance(dE, units, 'km') : `${sig(dE / AU_KM, 4)} AU`,
      );
      t.set('info-light-earth', formatLightTime(dE));
      t.set('info-mag-earth', sun ? formatMagnitude(apparentMagnitude(b, sun, earth.state)) : '—');
    } else {
      for (const k of [
        'info-dist-earth',
        'info-dist-earth-alt',
        'info-light-earth',
        'info-mag-earth',
      ])
        t.set(k, '—');
    }
    if (sun && b !== sun) {
      const dS = this.world.distanceKm(b.id, 'sun');
      t.set('info-dist-sun', formatDistance(dS, units, settings.distanceUnit));
      t.set('info-speed-sun', formatSpeed(this.world.relativeSpeedKmS(b.id, 'sun'), units));
    } else {
      t.set('info-dist-sun', '—');
      t.set('info-speed-sun', '—');
    }
    const src = this.world.ephemeris.sourceOf(b.id, instant.tdb);
    t.set('info-tier', PROVIDER_NAMES[src.provider] ?? src.provider);
    t.set('info-tier-level', TIER_NAMES[src.tier] ?? `Tier ${src.tier}`);
  }
}
