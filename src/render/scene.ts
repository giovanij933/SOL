/**
 * SceneRenderer: owns the render layers and runs one frame from the simulation's state.
 *
 * Order per frame: eclipse shadows (sim/shadows.ts) → exposure (postprocess.ts) →
 * moonlight (render/moonlight.ts: where it can show at that exposure) → body points
 * (photometry, disk sizes) → bodies, rings and atmospheres (ray-traced) → orbits →
 * belts → comets' comae and tails → labels (DOM) → camera matrices → the Sun's place for
 * the meter → draw.
 * Everything positional is camera-relative.
 */

import { Color, Quaternion, Vector3 } from 'three';
import type { CameraPose } from '@/sim/camera';
import type { OrbitSampler } from '@/sim/orbits';
import type { ScaleModel } from '@/sim/scale';
import { ShadowPlan } from '@/sim/shadows';
import type { Settings } from '@/sim/store';
import type { BodyRuntime, World } from '@/sim/world';
import { refract } from '@/core/frames/apparent';
import type { Vec3 } from '@/core/math/vec3';
import { altAzGrid, COMPASS_POINTS, enu } from '@/sim/altAzGrid';
import { direction, figurePieces, parseConstellations } from '@/sim/constellations';
import { zodiacBand, zodiacNames } from '@/sim/zodiacBand';
import { eclipticOfDate } from '@/core/astrology';
import { earthOrientation } from '@/core/frames/precessionNutation';
import { apply, multiply, transpose, type Mat3 } from '@/core/math/mat3';
import type { Instant } from '@/core/time';
import { darkExposure, pointMagnitudeShift } from '@/sim/exposure';
import { decodeBelt } from '@/core/belts';
import { parseSkyTable } from '@/core/optics/skyTable';
import { expectedSkyTableParameters } from '@/sim/atmosphereSpec';
import { Airs, AtmosphereLayer } from './atmosphere';
import { BeltLayer, beltFade } from './belts';
import { BodyLayer } from './bodies';
import { BodyPointLayer } from './bodyPoints';
import { CometLayer } from './comets';
import type { Engine } from './engine';
import { cameraQuaternion, ICRF_TO_RENDER, icrfToRender, toRender } from './frame';
import { LabelLayer } from './labels';
import { MoonlightPlan } from './moonlight';
import { OrbitLayer } from './orbits';
import { RingLayer } from './rings';
import { SkyLineLayer } from './skyLines';
import { SkyOptics } from './skyOptics';
import { SkyTextLayer, type SkyTextProjector } from './skyText';
import { decodeStars, StarLayer, type StarRecord } from './stars';
import { DiffuseSkyLayer } from './diffuseSky';
import { isGzip, parseMilkyWay } from '@/core/optics/milkyWay';
import { GlareLayer } from './glare';
import { MAX_DISKS, type MeterDisk } from './postprocess';
import { TextureStore } from './textures';

/** What the sky view needs from the scene; null in space. */
export interface SkyContext {
  /** The observer's zenith (ICRF unit vector). */
  readonly zenith: Vec3;
  /** The horizon's east and north (ICRF unit vectors): with the zenith, the place's frame. */
  readonly east: Vec3;
  readonly north: Vec3;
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
/**
 * From the ground, bodies whose disk is at least this many CSS px in radius are metered
 * apart. Smaller, a body is drawn as its point sprite, which marks its pixels non-physical
 * already: listed, it would only add its margin to the disks' coverage.
 */
const SKY_METER_DISK_MIN_PX = 1;

export class SceneRenderer {
  readonly bodies: BodyLayer;
  readonly rings: RingLayer;
  readonly atmospheres: AtmosphereLayer;
  /** Every body's atmosphere, shared by the layers that draw with it. */
  readonly airs: Airs;
  readonly points: BodyPointLayer;
  readonly orbits: OrbitLayer;
  /** The minor-planet belts, loaded the first time they are shown. */
  readonly belts: BeltLayer;
  /** Comets' comae and tails: physical light. */
  readonly comets: CometLayer;
  readonly stars: StarLayer;
  /** The night sky's diffuse light behind the stars: the zodiacal light. */
  readonly diffuse: DiffuseSkyLayer;
  readonly labels: LabelLayer;
  readonly glare: GlareLayer;
  /** Which bodies' shadows fall on which, this frame (sim/shadows.ts). */
  readonly shadows: ShadowPlan;
  /** The light of each atmosphere's brightest moon, this frame, where it can show. */
  readonly moonlight: MoonlightPlan;
  /** The sky view's refraction and aberration, shared by the shaders. */
  readonly optics = new SkyOptics();
  /** The sky view's constellation figures (sim/constellations.ts) and their names. */
  readonly figures: SkyLineLayer;
  readonly figureNames: SkyTextLayer;
  /** The sky view's alt-az grid (sim/altAzGrid.ts) and the compass points on its horizon. */
  readonly grid: SkyLineLayer;
  readonly compass: SkyTextLayer;
  /** The sky view's zodiac (sim/zodiacBand.ts): the band, the signs' bounds and names. */
  readonly zodiac: SkyLineLayer;
  readonly zodiacNames: SkyTextLayer;
  /** True ecliptic of date → ICRF for the zodiac, and the TT (JD) it was computed for. */
  private eclipticToIcrf: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  private zodiacJd = Number.NaN;
  readonly textures: TextureStore;
  private cssWidth = 1;
  private cssHeight = 1;
  private beltsRequested = false;
  private readonly sunView = new Vector3();
  private readonly inverseView = new Quaternion();
  private readonly diskDirs = Array.from({ length: MAX_DISKS }, () => new Vector3());

  private constructor(
    private readonly d: SceneDeps,
    textures: TextureStore,
  ) {
    const depth = d.engine.info.depth;
    this.textures = textures;
    this.shadows = new ShadowPlan(d.world);
    this.airs = new Airs(d.world);
    this.moonlight = new MoonlightPlan(d.world, this.shadows, this.airs.ids());
    this.bodies = new BodyLayer(
      d.world,
      d.scale,
      depth,
      textures,
      this.shadows,
      this.optics,
      this.airs,
      this.moonlight,
    );
    this.rings = new RingLayer(d.world, d.scale, depth, textures, this.optics);
    this.atmospheres = new AtmosphereLayer(
      d.world,
      d.scale,
      depth,
      textures,
      this.shadows,
      this.airs,
      this.moonlight,
    );
    this.points = new BodyPointLayer(d.world, d.scale, depth, this.shadows);
    this.orbits = new OrbitLayer(d.sampler, d.scale);
    this.belts = new BeltLayer(depth);
    this.comets = new CometLayer(d.world, d.scale, depth);
    this.stars = new StarLayer(45_000, depth, this.optics);
    this.diffuse = new DiffuseSkyLayer(this.optics);
    this.labels = new LabelLayer(d.labelContainer, d.world, d.scale, d.onPick);
    this.glare = new GlareLayer(d.world, d.scale, this.airs);
    this.figures = new SkyLineLayer({
      name: 'constellations',
      depth,
      color: new Color(0.1, 0.16, 0.27),
      optics: this.optics,
    });
    this.figures.setRotation(ICRF_TO_RENDER);
    this.grid = new SkyLineLayer({
      name: 'alt-az grid',
      depth,
      color: new Color(0.24, 0.19, 0.11),
    });
    const grid = altAzGrid();
    this.grid.setPieces(grid.pieces, grid.weights);
    this.zodiac = new SkyLineLayer({
      name: 'zodiac',
      depth,
      color: new Color(0.23, 0.13, 0.27),
      optics: this.optics,
    });
    const band = zodiacBand();
    this.zodiac.setPieces(band.pieces, band.weights);
    this.zodiacNames = new SkyTextLayer(d.labelContainer, 'zodiac-name', 'centre');
    this.zodiacNames.setItems(zodiacNames());
    this.figureNames = new SkyTextLayer(d.labelContainer, 'sky-name', 'centre');
    this.compass = new SkyTextLayer(d.labelContainer, 'compass-point', 'above');
    this.compass.setItems(
      COMPASS_POINTS.map((c) => ({
        text: c.text,
        dir: enu((c.azDeg * Math.PI) / 180, 0),
        // The cardinal points before the others.
        rank: c.azDeg % 90 === 0 ? 0 : 1,
      })),
    );
    const scene = d.engine.scene;
    scene.add(
      this.diffuse.mesh,
      this.stars.batch.mesh,
      this.bodies.group,
      this.atmospheres.group,
      this.rings.group,
      this.orbits.group,
      this.belts.group,
      this.comets.batch.mesh,
      this.points.batch.mesh,
      this.figures.lines,
      this.grid.lines,
      this.zodiac.lines,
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
        const stars = decodeStars(await res.arrayBuffer(), epochYear);
        this.stars.add(stars);
        // The figures join the naked-eye stars, as drawn (proper motion included).
        if (tier === 0) void this.loadConstellations(stars);
      } catch {
        // Offline before the first cache fill: the sky stays empty, nothing else breaks.
      }
    }
  }

  /**
   * The Milky Way's diffuse light (orrery_pipeline/data/milkyway.py): until it arrives, and
   * if it fails to, the sky between the drawn stars holds only the zodiacal light.
   */
  async loadMilkyWay(): Promise<void> {
    try {
      const res = await fetch(`${this.d.baseUrl}data/milky-way.bin`);
      if (!res.ok) return;
      this.diffuse.setMilkyWay(parseMilkyWay(await gunzipIfNeeded(await res.arrayBuffer())));
    } catch (e) {
      // Offline before the first cache fill, or a file this build cannot read.
      console.warn('Milky Way map not loaded', e);
    }
  }

  /**
   * Each atmosphere's sky table (orrery_pipeline/data/sky.py): its multiple scattering and
   * the ozone on sunlight's path. Until it arrives, and if it fails to, or was built for other
   * values than the catalogue's, the air scatters sunlight once and the sky is darker.
   */
  async loadSkyTables(): Promise<void> {
    try {
      await this.fetchSkyTables();
    } finally {
      this.skyTablesSettled = true;
    }
  }

  /** True once every sky table has arrived or failed to (end-to-end tests wait for it). */
  skyTablesSettled = false;

  private async fetchSkyTables(): Promise<void> {
    await Promise.all(
      this.airs.ids().map(async (id) => {
        try {
          const res = await fetch(`${this.d.baseUrl}data/sky-${id}.bin`);
          if (!res.ok) return;
          const file = parseSkyTable(await res.arrayBuffer());
          const want = expectedSkyTableParameters(this.d.world.get(id).body);
          if (!want || want.some((v, k) => v !== file.parameters[k])) {
            console.warn(`sky-${id}.bin is out of date: regenerate it (pipeline: sky)`);
            return;
          }
          this.airs.setTable(id, file.table);
        } catch {
          // Offline before the first cache fill, or a file this build cannot read.
        }
      }),
    );
  }

  /** The constellation figures and names, on the naked-eye stars as drawn. */
  private async loadConstellations(stars: readonly StarRecord[]): Promise<void> {
    try {
      const res = await fetch(`${this.d.baseUrl}data/constellations.json`);
      if (!res.ok) return;
      const figures = parseConstellations(await res.json(), stars.length);
      this.figures.setPieces(figurePieces(figures, stars));
      this.figureNames.setItems(
        figures.flatMap((f) =>
          f.labels.map(([ra, dec]) => ({ text: f.name, dir: direction(ra, dec), rank: f.rank })),
        ),
      );
    } catch {
      // Offline, or a file this build cannot read: the sky without figures.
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
    const exposure = engine.hdr.beginFrame(eDark);
    const shift = pointMagnitudeShift(exposure, eDark);
    // Moonlight, where it can show at this exposure (the shaders skip it elsewhere).
    this.moonlight.update(exposure);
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
    this.stars.batch.mesh.visible = settings.showStars && this.stars.enabled;
    this.diffuse.update(
      pose.position,
      sun?.available ? position(sun.state) : null,
      exposure,
      settings.showStars,
    );
    this.labels.project(pose, this.points.diskPx);
    this.labels.update(
      focusId,
      settings.showLabels,
      sky ? { allow: this.skyLabels(pose, sky, focusId), groundId: sky.groundId } : null,
    );
    this.updateSky(pose, settings, sky, instant);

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
    this.placeDisks(pose, focusId, sky);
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
   * The sky view's figures, grid, names and compass points; hidden in space. Compass points
   * go first and keep their place; names then avoid them and the bodies' labels.
   */
  private updateSky(
    pose: CameraPose,
    settings: Settings,
    sky: SkyContext | null,
    instant: Instant,
  ): void {
    const figures = sky !== null && settings.showConstellations;
    const zodiac = sky !== null && settings.showZodiac;
    this.figures.lines.visible = figures;
    this.grid.lines.visible = sky !== null && settings.showGrid;
    this.zodiac.lines.visible = zodiac;
    // The ecliptic of date moves 50″ a year: once a day is plenty.
    const jd = instant.tt.jd1 + instant.tt.jd2;
    if (zodiac && !(Math.abs(jd - this.zodiacJd) < 1)) {
      this.zodiacJd = jd;
      this.eclipticToIcrf = transpose(eclipticOfDate(earthOrientation(instant.tt)));
      this.zodiac.setRotation(multiply(ICRF_TO_RENDER, this.eclipticToIcrf));
    }
    if (!sky || !settings.showLabels) {
      this.compass.update(null);
      this.zodiacNames.update(null);
      this.figureNames.update(null);
    }
    if (!sky) return;
    const e = toRender(sky.east);
    const n = toRender(sky.north);
    const u = toRender(sky.zenith);
    // Columns: east, north and up in the render frame.
    this.grid.setRotation([e[0], n[0], u[0], e[1], n[1], u[1], e[2], n[2], u[2]]);
    if (!settings.showLabels) return;
    const onScreen = this.screenProjector(pose);
    const { east, north, zenith, beta, k } = sky;
    const horizon: SkyTextProjector = (d) =>
      onScreen([
        d[0] * east[0] + d[1] * north[0] + d[2] * zenith[0],
        d[0] * east[1] + d[1] * north[1] + d[2] * zenith[1],
        d[0] * east[2] + d[1] * north[2] + d[2] * zenith[2],
      ]);
    // A name where its point appears: aberrated (to first order, as the stars) and lifted.
    const seen: SkyTextProjector = (d) => {
      const a: Vec3 = [d[0] + beta[0], d[1] + beta[1], d[2] + beta[2]];
      const len = Math.hypot(...a);
      const s = refract([a[0] / len, a[1] / len, a[2] / len], zenith, k);
      if (s[0] * zenith[0] + s[1] * zenith[1] + s[2] * zenith[2] < 0) return null;
      return onScreen(s);
    };
    const [w, h] = [this.cssWidth, this.cssHeight];
    this.compass.update(horizon, this.labels.placed, w, h);
    const toIcrf = this.eclipticToIcrf;
    this.zodiacNames.update(
      zodiac ? (d) => seen(apply(toIcrf, d)) : null,
      [...this.labels.placed, ...this.compass.placed.map((p) => p.rect)],
      w,
      h,
    );
    this.figureNames.update(
      figures ? seen : null,
      [
        ...this.labels.placed,
        ...this.compass.placed.map((p) => p.rect),
        ...this.zodiacNames.placed.map((p) => p.rect),
      ],
      w,
      h,
    );
  }

  /** A direction (ICRF, unit) → CSS pixels for this frame's pose, or null if off screen. */
  private screenProjector(pose: CameraPose): (d: Vec3) => { x: number; y: number } | null {
    const { forward: f, up: u } = pose;
    const r: Vec3 = [
      f[1] * u[2] - f[2] * u[1],
      f[2] * u[0] - f[0] * u[2],
      f[0] * u[1] - f[1] * u[0],
    ];
    const w = this.cssWidth;
    const h = this.cssHeight;
    const scale = h / 2 / Math.tan(pose.fovY / 2);
    return (d) => {
      const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
      if (z <= 1e-6) return null;
      const x = w / 2 + ((d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z) * scale;
      const y = h / 2 - ((d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z) * scale;
      return x > -40 && x < w + 40 && y > -20 && y < h + 20 ? { x, y } : null;
    };
  }

  /**
   * Bodies' disks the meter treats apart from the frame (postprocess.ts), in view and not
   * wholly behind a nearer body, the largest first. In space: bodies drawn magnified
   * (readable scale), other than the one in focus, weighed down by 1/S². From the ground:
   * every body above the horizon but the Sun (metered on its own already) and the ground,
   * the focus included, drawn as a disk a pixel or more across, metered apart.
   */
  private placeDisks(pose: CameraPose, focusId: string, sky: SkyContext | null): void {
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
      if (b.body.kind === 'star') return false;
      if (sky) {
        if (b.id === sky.groundId || !(this.points.diskPx[i]! >= SKY_METER_DISK_MIN_PX)) {
          return false;
        }
        // Wholly below the horizon: the ground hides it.
        const z = sky.zenith;
        if (u[0] * z[0] + u[1] * z[1] + u[2] * z[2] < -Math.sin(a)) return false;
      } else if (b.id === focusId || !(scale.radiusScale[i]! > METER_MAGNIFIED_MIN)) {
        return false;
      }
      // In front of the camera and near enough the view (a cone about the frame's corners).
      const ahead = u[0] * f[0] + u[1] * f[1] + u[2] * f[2];
      return ahead > 0 && Math.acos(Math.min(ahead, 1)) < Math.atan(half) + a;
    });
    const angle = (p: Vec3, q: Vec3) =>
      Math.acos(Math.min(Math.max(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1), 1));
    const shown = candidates
      .filter((m) => !seen.some((o) => o.dist < m.dist && angle(m.u, o.u) + m.a < o.a))
      .sort((p, q) => q.a - p.a)
      .slice(0, MAX_DISKS);
    this.inverseView.copy(engine.camera.quaternion).invert();
    const disks: MeterDisk[] = shown.map((m, k) => {
      const dir = icrfToRender(m.u, this.diskDirs[k]!).applyQuaternion(this.inverseView);
      const weight = sky ? 'apart' : 1 / scale.radiusScale[m.i]! ** 2;
      return { dir, angularRadius: m.a, weight };
    });
    engine.hdr.setDisks(disks);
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
      this.diffuse.mesh,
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

/**
 * The bytes of a file stored gzip-compressed: as fetched if the server already undid the
 * compression (one that sends it with Content-Encoding: gzip), else decompressed here.
 */
async function gunzipIfNeeded(buf: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buf);
  if (!isGzip(bytes)) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
