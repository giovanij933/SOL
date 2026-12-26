/**
 * OrreryApp: wires catalogue, ephemeris, simulation and renderer, and runs the frame loop.
 *
 * Construction is synchronous and cheap (catalogue, ephemeris, first world state), so React
 * can mount at once; `start()` then brings up the GPU, which is asynchronous and may fail —
 * the app reports that through the store instead of crashing.
 */

import { Pointing } from './pointing';
import { getCatalog, type Catalog } from '@/catalog';
import { airDensityRatio } from '@/core/frames/apparent';
import { toHorizontal } from '@/core/frames/topocentric';
import { IDENTITY } from '@/core/math/mat3';
import { add, dot, norm, normalize, scale as scaleVec, sub, type Vec3 } from '@/core/math/vec3';
import { DEG as DEG_RAD } from '@/core/math/angles';
import { decimalYear, Instant } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { createDe440Provider } from '@/ephemeris/providers/de440';
import { createJplMoonProvider, MARS_MOONS, parseMoonChunk } from '@/ephemeris/providers/jplMoons';
import type { ChebyshevChunk } from '@/ephemeris/providers/de440';
import type { BodyId } from '@/ephemeris/types';
import {
  createJplSmallBodyProvider,
  parseSmallBodyChunk,
  type SmallBodyChunk,
} from '@/ephemeris/providers/jplSmallBodies';
import { ApparentPlaces } from '@/sim/apparent';
import { CameraController, type CameraPose } from '@/sim/camera';
import { inFullAccuracyRange, SimClock, formatRate } from '@/sim/clock';
import type { OrbitJob, OrbitJobResult } from '@/sim/orbitJob';
import { OrbitSampler } from '@/sim/orbits';
import { apparentMagnitude } from '@/sim/photometry';
import { ScaleModel } from '@/sim/scale';
import {
  EYE_HEIGHT_M,
  FOV_DEFAULT_DEG,
  SkyView,
  skyFrame,
  type EarthNow,
  type SkyFrame,
  type SkyLook,
} from '@/sim/sky';
import {
  createAppStore,
  DEFAULT_SETTINGS,
  type AppStore,
  type CameraMode,
  type ScaleMode,
  type SpaceMode,
} from '@/sim/store';
import {
  applyLayers,
  layersOf,
  type ChartView,
  type PlaceLabel,
  type ViewState,
} from '@/sim/viewState';
import { World } from '@/sim/world';
import { DynamicResolution } from '@/render/dynamicResolution';
import { Engine, type EngineOptions } from '@/render/engine';
import { SceneRenderer, type SkyContext } from '@/render/scene';
import {
  compassPoint,
  formatAngleDeg,
  formatDateTime,
  formatDistance,
  formatLightTime,
  formatMagnitude,
  formatSpeed,
  sig,
} from '@/ui/format';
import { ownPlace, persistPlace, placeForView } from './place';
import { PrecisionLoader } from './precision';
import { persistTab, TodayService } from './today';
import { Telemetry } from './telemetry';

export interface StartOptions extends EngineOptions {
  readonly baseUrl: string;
  /**
   * The fraction of the device pixel ratio to draw at (URL `res`): fixed, or 'auto' to
   * follow the frame rate (render/dynamicResolution.ts). Default 'auto'.
   */
  readonly resolution?: number | 'auto';
}

/** Telemetry refresh period (s): numbers change ~10× a second, not every frame. */
const TELEMETRY_PERIOD = 0.1;
/**
 * Mars's moons have a chunk set of their own (data/mars-moons/, ADR-0018): Phobos's orbit takes
 * 1.2 MB a decade, and its theory's 17 km shows only near Mars. It is asked for while the
 * focus is in Mars's system.
 */
const MARS_SYSTEM: ReadonlySet<BodyId> = new Set(['mars', ...MARS_MOONS]);

/** Display names for ephemeris providers (tiers: see ADR-0003). */
const PROVIDER_NAMES: Record<string, string> = {
  de440: 'JPL DE440',
  'jpl-moons': 'JPL satellite ephemerides',
  'jpl-small-bodies': 'JPL Horizons (orbit solution integrated)',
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
  P: 'Tier P · numerical integration',
  B: 'Tier B · analytic theory',
  M: 'Tier M · analytic moon theory',
  K: 'Tier K · two-body orbit',
};
/** Orbit resampling budget per frame (ms). */
const ORBIT_BUDGET_MS = 2;
/**
 * From space, the sky view first flies to above the place unless the camera is already
 * about Earth, within this angle of the place's zenith…
 */
const SKY_DIRECT_ANGLE_RAD = (35 * Math.PI) / 180;
/** …and nearer than this many Earth radii. */
const SKY_DIRECT_RADII = 40;
/** Bodies a phone's heading can be lined up on: bright, and placed exactly. */
const ALIGN_BODIES = ['moon', 'venus', 'jupiter', 'mars', 'saturn', 'mercury'] as const;
/** The body must be this near the centre of the view (degrees). */
const ALIGN_WITHIN_DEG = 20;

export class OrreryApp {
  readonly catalog: Catalog;
  readonly store: AppStore;
  readonly clock: SimClock;
  readonly world: World;
  /** DE440 chunks as the clock needs them: the precision tier (app/precision.ts). */
  readonly precision: PrecisionLoader;
  /** JPL's moons, chunk for chunk with DE440's (ADR-0018). */
  readonly moonPrecision: PrecisionLoader<ChebyshevChunk>;
  /** JPL Horizons' asteroids and comets, chunk for chunk with DE440's (ADR-0019). */
  readonly smallBodyPrecision: PrecisionLoader<SmallBodyChunk>;
  /** Phobos and Deimos: fetched only while the focus is in Mars's system (`MARS_SYSTEM`). */
  readonly marsMoonPrecision: PrecisionLoader<ChebyshevChunk>;
  readonly scale: ScaleModel;
  /** The sky view's apparent places, written over the displayed positions each frame. */
  readonly apparent: ApparentPlaces;
  readonly camera: CameraController;
  /** The view from the observer's place (camera mode 'sky'). */
  readonly sky = new SkyView();
  /** The sky view following the phone's motion sensors (app/pointing.ts). */
  readonly pointing: Pointing;
  readonly sampler: OrbitSampler;
  readonly telemetry = new Telemetry();
  /** Today panel reports, built in the events worker. */
  readonly today = new TodayService();
  /** The system's "reduce motion", read where it matters, so that a change applies at once. */
  private readonly motionQuery =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  get reducedMotion(): boolean {
    return this.motionQuery?.matches ?? false;
  }
  /** The camera's and the sky view's inertia (s), none with "reduce motion". */
  private inertia = 0;
  private readonly applyMotion = (): void => {
    const smoothing = this.reducedMotion ? 0 : this.inertia;
    this.camera.smoothing = smoothing;
    this.sky.smoothing = smoothing;
  };
  engine: Engine | null = null;
  scene: SceneRenderer | null = null;
  private orbitWorker: Worker | null = null;

  private lastTime = 0;
  /** Follows the frame rate, unless the resolution is fixed (StartOptions.resolution). */
  private dynres: DynamicResolution | null = null;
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
  /** The sky view is showing: arriving, on the ground or leaving. */
  private skyActive = false;
  /** The space mode to return to and the scale to restore after the sky view. */
  private spaceMode: SpaceMode = 'orbit';
  private scaleBeforeSky: ScaleMode | null = null;
  /** Runs once the current flight through space has ended. */
  private afterFlight: (() => void) | null = null;
  /** Frames rendered, for tests and the debug overlay. */
  frames = 0;

  /** Start from `initial`, a link's view (sim/viewState.ts); what it leaves out has defaults. */
  constructor(initial: ViewState = {}) {
    this.catalog = getCatalog();
    const de440 = createDe440Provider();
    const moons = createJplMoonProvider();
    const marsMoons = createJplMoonProvider(MARS_MOONS);
    const smallBodies = createJplSmallBodyProvider();
    const ephemeris = createEphemeris(this.catalog, {
      precision: [de440, moons, marsMoons, smallBodies],
    });
    this.world = new World(this.catalog, ephemeris);
    this.precision = new PrecisionLoader(de440, () => ephemeris.invalidate());
    this.moonPrecision = new PrecisionLoader(
      moons,
      () => ephemeris.invalidate(),
      undefined,
      undefined,
      {
        dir: 'moons',
        label: 'JPL moons',
        parse: parseMoonChunk,
      },
    );
    this.smallBodyPrecision = new PrecisionLoader(
      smallBodies,
      () => ephemeris.invalidate(),
      undefined,
      undefined,
      { dir: 'smallbodies', label: 'JPL small bodies', parse: parseSmallBodyChunk },
    );
    this.marsMoonPrecision = new PrecisionLoader(
      marsMoons,
      () => ephemeris.invalidate(),
      undefined,
      undefined,
      { dir: 'mars-moons', label: 'JPL Mars moons', parse: parseMoonChunk },
    );
    this.clock = new SimClock(initial.instant ? { start: initial.instant } : {});
    if (initial.rate !== undefined && initial.rate !== 1) this.clock.setRate(initial.rate);
    if (initial.paused) this.clock.pause();
    this.precision.need(this.clock.instant.tdb, this.clock.rate);
    this.moonPrecision.need(this.clock.instant.tdb, this.clock.rate);
    this.smallBodyPrecision.need(this.clock.instant.tdb, this.clock.rate);
    this.world.update(this.clock.instant);
    const focus = initial.focus && this.canFocus(initial.focus) ? initial.focus : 'earth';
    this.store = createAppStore({
      focus,
      cameraMode: initial.mode ?? 'orbit',
      scaleMode: initial.scale ?? 'readable',
      clock: this.clock.snapshot(),
      settings: applyLayers(DEFAULT_SETTINGS, initial.layers),
    });
    if (MARS_SYSTEM.has(focus))
      this.marsMoonPrecision.need(this.clock.instant.tdb, this.clock.rate);
    this.pointing = new Pointing(this.store, this.sky);
    // The user's own place, then a link's over it for this view (never stored).
    persistPlace(this.store);
    persistTab(this.store);
    if (initial.chart) this.showChart(initial.chart);
    if (initial.place) this.store.setState({ place: placeForView(initial.place) });
    this.scale = new ScaleModel(this.world);
    this.apparent = new ApparentPlaces(this.world, this.scale);
    const beta = this.store.getState().scaleMode === 'readable' ? 1 : 0;
    this.scale.beta = this.scaleFrom = this.scaleTo = beta;
    const target = this.world.get(focus);
    // Initial scale estimate from a camera parked at the target's framing distance.
    const s = target.state;
    this.scale.update([s[0]! + 1e5, s[1]!, s[2]! + 1e5]);
    this.camera = new CameraController(this.world, this.scale, target);
    this.inertia = this.camera.smoothing;
    this.applyMotion();
    this.motionQuery?.addEventListener('change', this.applyMotion);
    this.camera.onFlightChange = (flying) => this.store.setState({ flying });
    this.sky.place = this.store.getState().place;
    this.sky.onPathEnd = (kind) => this.skyPathEnded(kind);
    const mode = this.store.getState().cameraMode;
    if (mode === 'sky') {
      this.enterSky({ instant: true });
      if (initial.look) this.sky.setLook(initial.look);
    } else {
      this.camera.setMode(mode);
      if (initial.view) this.camera.setView(initial.view);
    }
    this.sampler = new OrbitSampler(this.world, createEphemeris(this.catalog));
    this.sampler.focusId = focus;
    this.clock.subscribe((snap) => this.store.setState({ clock: snap }));
  }

  /** A body the camera can be centred on. */
  private canFocus(id: string): boolean {
    return this.world.has(id) && this.world.get(id).renderable;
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
    // The chunk for the clock's time loads while the renderer comes up.
    void this.precision.start(opts.baseUrl);
    void this.moonPrecision.start(opts.baseUrl);
    void this.smallBodyPrecision.start(opts.baseUrl);
    void this.marsMoonPrecision.start(opts.baseUrl);
    if (opts.resolution === undefined || opts.resolution === 'auto') {
      this.dynres = new DynamicResolution();
      // A tab coming back starts afresh: its first frames are not a measure of anything.
      document.addEventListener('visibilitychange', this.onVisibility);
    }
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
      engine.resolutionScale = this.resolutionScale();
      engine.onLost = (detail) => void this.recover(engine, detail);
      // The device may already have gone before the handler was attached.
      if (engine.lost) {
        void this.recover(engine, 'lost during start-up');
        return;
      }
      this.store.setState({ renderer: engine.info, resolution: engine.resolutionScale });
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
      void scene.loadSkyTables();
      void scene.loadMilkyWay();
      this.lastTime = performance.now();
      this.dynres?.reset();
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
    this.pointing.stop();
    this.resizeObserver?.disconnect();
    this.motionQuery?.removeEventListener('change', this.applyMotion);
    document.removeEventListener('visibilitychange', this.onVisibility);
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
    if (this.skyActive) {
      // From the ground: turn to it.
      this.store.setState({ focus: id });
      if (id !== 'earth') this.lookAtBody(id);
      return;
    }
    this.store.setState({ focus: id });
    // The destination fills the screen on arrival: fetch its texture during the flight.
    this.scene?.bodies.prefetch(id);
    this.camera.flyTo(b, { instant: this.reducedMotion });
  }

  setCameraMode(mode: CameraMode): void {
    if (mode === 'sky') {
      this.enterSky();
      return;
    }
    if (this.skyActive) {
      this.leaveSky(mode);
      return;
    }
    this.camera.setMode(mode);
    this.store.setState({ cameraMode: mode });
  }

  /** In the sky view (arriving, on the ground or leaving). */
  get inSky(): boolean {
    return this.skyActive;
  }

  /** Stop a flight where it is, or finish an arrival or departure at once. */
  skipTransition(): void {
    if (this.camera.flying) this.camera.cancelFlight();
    else if (this.skyActive && this.sky.moving) this.sky.finishPath(this.earthNow());
  }

  /** Sky view on or off (back to the space mode it was entered from). */
  toggleSky(): void {
    if (this.skyActive) this.leaveSky(this.spaceMode);
    else this.enterSky();
  }

  /** Re-frame: the focused body in space, the default look from the ground. */
  resetView(): void {
    if (this.skyActive) {
      if (!this.sky.moving)
        this.sky.turnTo(this.defaultLook(skyFrame(this.sky.place, this.earthNow())));
      return;
    }
    this.camera.resetView();
  }

  /**
   * Stand at the observer's place and look at the sky. From space the camera first flies to
   * above the place, then descends; with `instant` (start-up, reduced motion) it is there at
   * once.
   */
  enterSky(opts: { instant?: boolean } = {}): void {
    if (!this.world.has('earth')) return;
    if (this.skyActive && !this.sky.moving) return;
    const state = this.store.getState();
    if (!this.skyActive) {
      this.spaceMode = this.camera.mode;
      this.scaleBeforeSky = state.scaleMode;
    }
    this.skyActive = true;
    this.afterFlight = null;
    this.store.setState({ cameraMode: 'sky' });
    // With no body chosen, the panel shows what is up at the place.
    if (state.focus === 'earth' && state.panels.info && state.infoTab === 'body')
      this.store.setState({ infoTab: 'today' });
    // The sky is seen true to scale: nothing magnified, moons where they are.
    if (state.scaleMode !== 'true') this.setScaleMode('true');
    this.sky.place = state.place;
    const now = this.earthNow();
    const frame = skyFrame(this.sky.place, now);
    const pose = this.camera.pose;
    if (opts.instant || this.reducedMotion || !pose) {
      this.camera.cancelFlight();
      this.scale.beta = this.scaleTo;
      this.scaleT = 1;
      this.sky.setLook(this.defaultLook(frame));
      this.sky.finishPath(now);
      return;
    }
    this.sky.setLook(this.defaultLook(frame));
    const earth = this.world.get('earth');
    const off = sub(pose.position, now.centre);
    const dist = norm(off);
    const cosToZenith = (off[0] * frame.up[0] + off[1] * frame.up[1] + off[2] * frame.up[2]) / dist;
    const near =
      this.camera.target === earth &&
      !this.camera.flying &&
      dist < SKY_DIRECT_RADII * now.aKm &&
      cosToZenith > Math.cos(SKY_DIRECT_ANGLE_RAD);
    // The focus stays what it was: the flight ends looking at it if it is up.
    this.store.setState({ flying: true });
    if (near) {
      this.sky.arrive(pose, now);
      return;
    }
    this.scene?.bodies.prefetch('earth');
    this.camera.flyTo(earth, {
      direction: frame.up,
      distanceKm: this.camera.framingDistance(earth),
    });
    this.afterFlight = () => {
      this.store.setState({ flying: true });
      this.sky.arrive(this.camera.pose!, this.earthNow());
    };
  }

  /** Climb from the ground back into space, above the place, in `mode` (`instant`: be there). */
  private leaveSky(mode: SpaceMode, opts: { instant?: boolean } = {}): void {
    if (!this.skyActive) return;
    this.pointing.stop();
    const earth = this.world.get('earth');
    this.store.setState({ cameraMode: mode, focus: 'earth' });
    this.camera.setMode(mode);
    if (this.afterFlight) {
      // Still flying in: carry on in space.
      this.afterFlight = null;
      this.skyPathEnded('depart');
      return;
    }
    const now = this.earthNow();
    const frame = skyFrame(this.sky.place, now);
    const target = this.camera.placeAt(
      earth,
      add(now.centre, scaleVec(frame.up, this.camera.framingDistance(earth))),
    );
    this.sky.depart(target, now);
    this.store.setState({ flying: true });
    if (this.reducedMotion || opts.instant) this.sky.finishPath(now);
  }

  private skyPathEnded(kind: 'arrive' | 'depart'): void {
    this.store.setState({ flying: false });
    if (kind !== 'depart') return;
    this.skyActive = false;
    const restore = this.scaleBeforeSky;
    this.scaleBeforeSky = null;
    if (restore && restore !== this.store.getState().scaleMode) this.setScaleMode(restore);
  }

  /** The sky view's needs from the scene, or null in space. */
  private skyContext(): SkyContext | null {
    if (!this.skyActive) return null;
    const ap = this.apparent;
    const frame = skyFrame(this.sky.place, this.earthNow());
    return {
      zenith: frame.up,
      east: frame.east,
      north: frame.north,
      fovDeg: this.sky.getLook().fovDeg,
      groundId: 'earth',
      k: ap.active ? ap.k : 0,
      beta: ap.active ? ap.beta : [0, 0, 0],
      airless: ap.active ? ap.airless : this.scale.displayPos,
    };
  }

  /**
   * The sky view: every body where the eye sees it, not where it is (sim/apparent.ts). The
   * air thins with height, so refraction fades out as the view climbs away.
   */
  private seeApparent(pose: CameraPose): void {
    const frame = skyFrame(this.sky.place, this.earthNow());
    const k = airDensityRatio(pose.altitudeKm, EYE_HEIGHT_M / 1000);
    this.apparent.apply(pose.position, 'earth', frame.up, k);
  }

  /** Earth as drawn now, for the sky view. */
  /**
   * While pointing the phone: turn its heading so that the bright body nearest the centre
   * of the view (the Moon or a planet, within 20°) is at the centre. Its name, or null if
   * none is near enough. Only the heading changes: a phone's tilt sensors are better than
   * its compass.
   */
  alignPointing(): string | null {
    const pose = this.sky.pose;
    if (!this.skyActive || !this.sky.pointing || !pose) return null;
    const frame = this.skyFrameNow();
    const centre = toHorizontal(pose.forward, frame);
    let best: { id: string; az: number; sep: number } | null = null;
    for (const id of ALIGN_BODIES) {
      if (!this.world.has(id) || !this.world.get(id).available) continue;
      const dir = sub(this.seenPos(id, frame), frame.eye);
      const sep = Math.acos(
        Math.min(1, Math.max(-1, dot(normalize(dir), normalize(pose.forward)))),
      );
      if (sep > ALIGN_WITHIN_DEG * DEG_RAD || (best && sep >= best.sep)) continue;
      best = { id, az: toHorizontal(dir, frame).azDeg, sep };
    }
    if (!best) return null;
    const d = (best.az - centre.azDeg) * DEG_RAD;
    this.sky.headingOffset += Math.atan2(Math.sin(d), Math.cos(d));
    return this.world.get(best.id).body.name;
  }

  /** East, north and up at the observer's place now, and the eye (tests, pointing). */
  skyFrameNow(): SkyFrame {
    return skyFrame(this.sky.place, this.earthNow());
  }

  private earthNow(): EarthNow {
    const e = this.world.get('earth');
    const o = 3 * e.index;
    const d = this.scale.displayPos;
    const S = this.scale.radiusScale[e.index]!;
    const r = e.radiiKm ?? [e.meanRadiusKm, e.meanRadiusKm, e.meanRadiusKm];
    return {
      centre: [d[o]!, d[o + 1]!, d[o + 2]!],
      icrfToEarth: e.icrfToBody ?? IDENTITY,
      aKm: r[0] * S,
      cKm: r[2] * S,
    };
  }

  /** Displayed centre of a body (SSB-relative ICRF km). */
  private displayPos(id: string): Vec3 {
    const o = 3 * this.world.get(id).index;
    const d = this.scale.displayPos;
    return [d[o]!, d[o + 1]!, d[o + 2]!];
  }

  /**
   * Where a body appears from the place, standing on the ground (SSB-relative ICRF km): as
   * this frame drew it in the sky view, or reduced now (on entering, from space).
   */
  private seenPos(id: string, frame: SkyFrame): Vec3 {
    if (this.apparent.active) return this.displayPos(id);
    return this.apparent.seen(this.world.get(id), frame.eye, 'earth', frame.up, 1);
  }

  /** Where to look on arriving: the focused body if it is up, else towards the Sun or the equator. */
  private defaultLook(frame: SkyFrame): SkyLook {
    const fovDeg = FOV_DEFAULT_DEG;
    const focus = this.store.getState().focus;
    if (focus !== 'earth' && this.world.has(focus) && this.world.get(focus).available) {
      const h = toHorizontal(sub(this.seenPos(focus, frame), frame.eye), frame);
      if (h.altDeg > 0) return { azDeg: h.azDeg, altDeg: h.altDeg, fovDeg };
    }
    if (this.world.has('sun')) {
      const h = toHorizontal(sub(this.seenPos('sun', frame), frame.eye), frame);
      // Day: towards the Sun with the horizon in view; twilight: the glow above it.
      if (h.altDeg > 0) return { azDeg: h.azDeg, altDeg: Math.min(h.altDeg, 25), fovDeg };
      if (h.altDeg > -12) return { azDeg: h.azDeg, altDeg: 10, fovDeg };
    }
    // Night: towards the equator, where the Moon and planets pass.
    return { azDeg: this.sky.place.latDeg >= 0 ? 180 : 0, altDeg: 30, fovDeg };
  }

  private lookAtBody(id: string): void {
    if (this.sky.moving) return;
    const frame = skyFrame(this.sky.place, this.earthNow());
    this.sky.lookAt(sub(this.seenPos(id, frame), frame.eye), frame);
  }

  setScaleMode(mode: ScaleMode): void {
    this.store.setState({ scaleMode: mode });
    this.scaleFrom = this.scale.beta;
    this.scaleTo = mode === 'readable' ? 1 : 0;
    this.scaleT = 0;
    if (this.reducedMotion) {
      // No blend: the new scale at once. (Setting only scaleT = 1 skipped the blend and
      // left the old scale on screen.)
      this.scale.beta = this.scaleTo;
      this.scaleT = 1;
    }
  }

  toggleScaleMode(): void {
    this.setScaleMode(this.store.getState().scaleMode === 'readable' ? 'true' : 'readable');
  }

  jumpTo(instant: Instant): void {
    this.clock.jumpTo(instant);
  }

  /**
   * The view now, as a link holds it (sim/viewState.ts). The time is left out while the
   * clock follows the present, so that the link shows its reader's present, unless `time`
   * asks for it. The place is left out unless `place` asks for it or it came with a link:
   * the address bar, which shows this, never holds the user's own place. A running clock
   * is written to the second, a paused one exactly.
   */
  captureView(opts: { time?: boolean; place?: boolean } = {}): ViewState {
    const s = this.store.getState();
    const clock = this.clock;
    const inSky = s.cameraMode === 'sky';
    let instant: Instant | undefined;
    if (opts.time ?? !clock.live) {
      instant = clock.paused
        ? clock.instant
        : Instant.fromUnixMs(Math.round(clock.instant.toUnixMs() / 1000) * 1000);
    }
    const p = s.place;
    return {
      ...(instant ? { instant } : {}),
      rate: clock.rate,
      paused: clock.paused,
      focus: s.focus,
      mode: s.cameraMode,
      // The sky is seen true to scale; the link keeps the scale to go back to.
      scale: inSky ? (this.scaleBeforeSky ?? s.scaleMode) : s.scaleMode,
      ...(inSky ? { look: this.sky.getGoal() } : { view: this.camera.getView('goal') }),
      ...((opts.place ?? p.source === 'link')
        ? {
            place: { latDeg: p.latDeg, lonDeg: p.lonDeg, heightM: p.heightM, timeZone: p.timeZone },
          }
        : {}),
      layers: layersOf(s.settings),
      ...(s.panels.info && s.infoTab === 'chart'
        ? { chart: { zodiac: s.settings.chartZodiac, houses: s.settings.chartHouses } }
        : {}),
    };
  }

  /** Open the chart tab with a link's or a saved view's zodiac and houses. */
  private showChart(c: ChartView): void {
    this.store.setState((s) => ({
      settings: { ...s.settings, chartZodiac: c.zodiac, chartHouses: c.houses },
      infoTab: 'chart',
      panels: { ...s.panels, info: true },
    }));
  }

  /**
   * Show a view at once: a saved view or a curated moment (a link's is read at start-up).
   * Its time, place and layers first (layers it does not name go back to their defaults, a
   * view without a time is the present), then its body, mode and camera. A view without a
   * camera flies to its body as a choice from the list would.
   */
  applyView(v: ViewState, placeLabel?: PlaceLabel): void {
    // A link says where to look: the phone no longer does.
    this.pointing.stop();
    // Settle any transition: a flight (and the arrival it leads to), an arrival on the
    // ground or a departure from it.
    this.camera.cancelFlight();
    this.afterFlight = null;
    if (this.skyActive && this.sky.moving) this.sky.finishPath(this.earthNow());
    // Time first: where the bodies are sets the camera's frames.
    if (v.instant) {
      this.clock.jumpTo(v.instant);
      this.clock.setRate(v.rate ?? 1);
    } else {
      this.clock.now();
      if (v.rate !== undefined && v.rate !== 1) this.clock.setRate(v.rate);
    }
    if (v.paused) this.clock.pause();
    else this.clock.play();
    this.world.update(this.clock.instant);
    this.store.setState((s) => ({ settings: applyLayers(s.settings, v.layers) }));
    if (v.chart) this.showChart(v.chart);
    // A view without a place is seen from the user's own, as a link without one is.
    if (v.place) this.store.setState({ place: placeForView(v.place, placeLabel) });
    else if (this.store.getState().place.source === 'link')
      this.store.setState({ place: ownPlace() });

    const state = this.store.getState();
    const focus = v.focus && this.canFocus(v.focus) ? v.focus : state.focus;
    const mode = v.mode ?? state.cameraMode;
    this.scene?.bodies.prefetch(focus);
    if (mode === 'sky') {
      this.store.setState({ focus });
      if (!this.skyActive) this.enterSky({ instant: true });
      if (v.scale) this.scaleBeforeSky = v.scale;
      if (v.look) this.sky.setLook(v.look);
      else this.sky.setLook(this.defaultLook(skyFrame(this.sky.place, this.earthNow())));
      return;
    }
    if (this.skyActive) this.leaveSky(mode, { instant: true });
    const scale = v.scale ?? state.scaleMode;
    this.store.setState({ focus, cameraMode: mode, scaleMode: scale });
    // The scale at once, without the blend.
    this.scale.beta = this.scaleFrom = this.scaleTo = scale === 'readable' ? 1 : 0;
    this.scaleT = 1;
    const target = this.world.get(focus);
    if (v.view) {
      this.camera.flyTo(target, { instant: true });
      this.camera.setMode(mode);
      this.camera.setView(v.view);
    } else {
      this.camera.setMode(mode);
      if (target !== this.camera.target) this.camera.flyTo(target, { instant: this.reducedMotion });
    }
  }

  // ---------------------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------------------

  private resize(): void {
    if (!this.viewport || !this.scene) return;
    const r = this.viewport.getBoundingClientRect();
    this.scene.resize(r.width, r.height, window.devicePixelRatio || 1);
    this.sky.setViewport(r.width, r.height);
  }

  /** The fraction of the device pixel ratio to draw at now. */
  private resolutionScale(): number {
    const fixed = this.opts?.resolution;
    return typeof fixed === 'number' ? fixed : (this.dynres?.scale ?? 1);
  }

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.dynres?.reset();
  };

  private frame(now: number): void {
    const intervalMs = now - this.lastTime;
    const dt = Math.min(Math.max(intervalMs / 1000, 0), 0.25);
    this.lastTime = now;
    if (this.dynres?.frame(intervalMs) && this.engine) {
      this.engine.resolutionScale = this.dynres.scale;
      this.resize();
      this.store.setState({ resolution: this.dynres.scale });
    }
    const instant = this.clock.tick(dt);
    this.precision.need(instant.tdb, this.clock.rate);
    this.moonPrecision.need(instant.tdb, this.clock.rate);
    this.smallBodyPrecision.need(instant.tdb, this.clock.rate);
    if (MARS_SYSTEM.has(this.store.getState().focus))
      this.marsMoonPrecision.need(instant.tdb, this.clock.rate);
    this.world.update(instant);
    // Animate the true ↔ readable blend (log-space, smootherstep over 1.2 s).
    if (this.scaleT < 1) {
      this.scaleT = Math.min(1, this.scaleT + dt / 1.2);
      const e =
        this.scaleT * this.scaleT * this.scaleT * (this.scaleT * (this.scaleT * 6 - 15) + 10);
      this.scale.beta = this.scaleFrom + (this.scaleTo - this.scaleFrom) * e;
    }
    const prev = this.skyActive && this.sky.pose ? this.sky.pose : this.camera.pose;
    const camPos = prev ? prev.position : this.world.positionOf(this.camera.target.id);
    this.scale.update(camPos);
    const state = this.store.getState();
    let pose: CameraPose;
    if (this.skyActive && !this.camera.flying) {
      this.sky.place = state.place;
      const next = this.afterFlight;
      this.afterFlight = null;
      next?.();
      pose = this.sky.update(dt, this.earthNow());
      this.seeApparent(pose);
    } else {
      pose = this.camera.update(dt);
      this.apparent.clear();
    }
    this.sampler.focusId = state.focus;
    this.sampler.work(instant, ORBIT_BUDGET_MS);
    this.scene?.frame(pose, instant, state.settings, state.focus, this.skyContext());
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
    if (this.skyActive) this.updateSkyTelemetry(pose, focus);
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
      // Dimmed by any shadow falling on it, plus in Earth's umbra the light its air bends in
      // (ADR-0020), as its point is drawn.
      const shadows = this.scene?.shadows;
      const lit = shadows
        ? shadows.centreLight[b.index]! + shadows.centreRefractedLuminance(b.index)
        : 1;
      const eclipsed = lit < 1 ? -2.5 * Math.log10(lit) : 0;
      t.set(
        'info-mag-earth',
        sun ? formatMagnitude(apparentMagnitude(b, sun, earth.state) + eclipsed) : '—',
      );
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

  /** Sky view: where the view points, its field, and where the focused body is. */
  private updateSkyTelemetry(pose: CameraPose, focus: string): void {
    const t = this.telemetry;
    const frame = skyFrame(this.sky.place, this.earthNow());
    const look = toHorizontal(pose.forward, frame);
    const fov = this.sky.getLook().fovDeg;
    t.set(
      'sky-look',
      `${compassPoint(look.azDeg)} ${look.azDeg.toFixed(0)}° · ${formatAngleDeg(look.altDeg, 0)} up`,
    );
    t.set('sky-field', formatAngleDeg(fov, fov < 10 ? 1 : 0));
    if (focus === 'earth' || !this.world.get(focus).available) {
      t.set('sky-focus', '—');
      return;
    }
    const h = toHorizontal(sub(this.displayPos(focus), frame.eye), frame);
    t.set(
      'sky-focus',
      h.altDeg < 0
        ? `below the horizon (${formatAngleDeg(h.altDeg, 1)})`
        : `${formatAngleDeg(h.altDeg, 1)} up · ${compassPoint(h.azDeg)} ${h.azDeg.toFixed(1)}°`,
    );
  }
}
