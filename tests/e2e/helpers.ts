/**
 * Shared helpers for the end-to-end tests.
 *
 * The app exposes itself as `window.__orrery` with `?debug=1`. Screenshots are analysed in
 * the page itself (decoded through `createImageBitmap` into a 2D canvas), so the suite needs
 * no image library.
 */

import { expect, type Page } from '@playwright/test';
import type { AtmosphereSpec } from '../../src/catalog/schema';
import type { GlareState } from '../../src/render/glare';
import type { ExposureState } from '../../src/render/postprocess';

/** What the tests read from `window.__orrery` (a structural subset of OrreryApp). */
export interface DebugSkyLines {
  lines: { visible: boolean };
  pieceCount: number;
}

export interface DebugSkyText {
  text: string;
  rect: [number, number, number, number];
}

export interface DebugApp {
  frames: number;
  engine: {
    lost: boolean;
    toneMapped: boolean;
    hdr: {
      /** Exposure held fixed, or null for automatic. */
      fixedExposure: number | null;
      /** Write-only: dither the output. */
      dither: boolean;
      state: ExposureState;
    };
  } | null;
  store: {
    getState(): {
      focus: string;
      renderer: { backend: 'webgpu' | 'webgl2'; depth: 'reversed-z' | 'logarithmic' } | null;
      resolution: number;
      fatal: string | null;
      flying: boolean;
      clock: { rate: number; paused: boolean; live: boolean };
      settings: Record<string, unknown>;
      place: {
        name: string;
        detail: string;
        latDeg: number;
        lonDeg: number;
        heightM: number;
        timeZone: string;
        source: 'device' | 'city' | 'manual' | 'zone' | 'link';
      };
      panels: { info: boolean; search: boolean; help: boolean; place: boolean; views: boolean };
      infoTab: 'body' | 'today';
      cameraMode: 'orbit' | 'track' | 'lock' | 'sky';
      scaleMode: 'true' | 'readable';
    };
    setState(patch: Record<string, unknown>): void;
  };
  camera: {
    pose: {
      position: [number, number, number];
      forward: [number, number, number];
      up: [number, number, number];
      fovY: number;
      altitudeKm: number;
      targetDistanceKm: number;
    } | null;
    setView(v: { altitudeKm?: number; azDeg?: number; elDeg?: number; tiltDeg?: number }): void;
    /** The view in the mode's frame, now or where it is going. */
    getView(which?: 'current' | 'goal'): {
      altitudeKm: number;
      azDeg: number;
      elDeg: number;
      tiltDeg: number;
    };
    /** Face the target `phaseDeg` from the Sun direction, `elDeg` above the frame's equator. */
    frameSunlit(phaseDeg?: number, elDeg?: number): void;
    /** Rows = the camera mode's frame axes in ICRF (body-fixed in lock mode, if known). */
    modeFrame(b: unknown): number[];
    /** Inertia (s): 0 with "reduce motion". */
    smoothing: number;
  };
  setCameraMode(mode: 'orbit' | 'track' | 'lock' | 'sky'): void;
  setScaleMode(mode: 'true' | 'readable'): void;
  /** In the sky view: arriving, on the ground or leaving. */
  inSky: boolean;
  /** The sky view (sim/sky.ts). */
  sky: {
    /** The pose on the ground (or on the way); null before the first frame. */
    pose: NonNullable<DebugApp['camera']['pose']> | null;
    moving: boolean;
    /** Where the view points: azimuth from north through east, altitude, field (degrees). */
    getLook(): { azDeg: number; altDeg: number; fovDeg: number };
    setLook(look: { azDeg?: number; altDeg?: number; fovDeg?: number }): void;
  };
  /** The sky view's apparent places (sim/apparent.ts). */
  apparent: { active: boolean; k: number; airless: Float64Array };
  /** Move the clock to an instant (`clock.instant.plusSeconds` makes one). */
  jumpTo(instant: unknown): void;
  /** Focus a body (instantly: the tests run with reduced motion). */
  flyTo(id: string): void;
  world: {
    get(id: string): DebugBody;
    /** Every body, by world index. */
    bodies: DebugBody[];
    /** The composite ephemeris (ephemeris/composite.ts); times are TDB Julian dates. */
    ephemeris: {
      baryState(body: string, tdb: { jd1: number; jd2: number }): Float64Array;
      sourceOf(body: string, tdb: { jd1: number; jd2: number }): { provider: string; tier: string };
    };
  };
  /** DE440 chunks as the clock needs them (app/precision.ts). */
  precision: { settled: boolean; heldChunks(): number[] };
  /** JPL's moons, chunk for chunk with DE440's (app/precision.ts). */
  moonPrecision: { settled: boolean; heldChunks(): number[] };
  /** JPL Horizons' asteroids and comets, likewise. */
  smallBodyPrecision: { settled: boolean; heldChunks(): number[] };
  marsMoonPrecision: { settled: boolean; heldChunks(): number[] };
  scale: { displayPos: Float64Array; radiusScale: Float64Array };
  scene: {
    /** Per-body apparent magnitude from the camera (sim/photometry.ts), by world index. */
    points: { magnitude: Float64Array; batch: { mesh: { visible: boolean } } };
    /** Screen labels (render/labels.ts): every body's projection, by world index. */
    labels: { projected: { x: number; y: number; depth: number; onScreen: boolean }[] };
    /** Comets' comae and tails (render/comets.ts). */
    comets: {
      enabled: boolean;
      batch: { count: number };
      /** The packets last computed for a comet (sim/comets.ts). */
      packets(id: string): { coma: DebugPackets; dust: DebugPackets; ion: DebugPackets } | null;
    };
    textures: { loadedWidth(key: string): number };
    glare: { enabled: boolean; state: GlareState };
    /** The stars (render/stars.ts): `enabled` false hides them alone. */
    stars: { enabled: boolean };
    /** The sky's diffuse light behind the stars (render/diffuseSky.ts). */
    diffuse: { enabled: boolean; hasMilkyWay: boolean; mesh: { visible: boolean } };
    /** The minor-planet belts (render/belts.ts). */
    belts: { count: number; group: { visible: boolean } };
    /** Bodies' disks (render/bodies.ts) and atmospheres (render/atmosphere.ts). */
    bodies: { group: { visible: boolean } };
    atmospheres: { group: { visible: boolean } };
    /** Each body's atmosphere (render/atmosphere.ts `Airs`) and whether its table is in. */
    airs: { get(id: string): { atmosphere: { table: unknown } } | null };
    /** The moonlight the shaders use this frame (render/moonlight.ts), null where off. */
    moonlight: {
      of(rt: DebugBody): {
        offsetIcrf: [number, number, number];
        angularRadius: number;
        weight: [number, number, number];
      } | null;
    };
    skyTablesSettled: boolean;
    /** The sky view's constellation figures and alt-az grid (render/skyLines.ts). */
    figures: DebugSkyLines;
    grid: DebugSkyLines;
    /** Their texts (render/skyText.ts): what was placed in the last frame, CSS px. */
    figureNames: { placed: DebugSkyText[] };
    compass: { placed: DebugSkyText[] };
    /** The zodiac's band and its signs' names (sim/zodiacBand.ts). */
    zodiac: { lines: { visible: boolean } };
    zodiacNames: { placed: DebugSkyText[] };
    /** Eclipse shadows (sim/shadows.ts), recomputed every frame. */
    shadows: {
      /** Switched off, no body shadows another. */
      enabled: boolean;
      sunRadiusKm: number;
      /** Per body index: occulters, their centres and the Sun's (ICRF km from the receiver). */
      receivers: {
        occulters: number[];
        offsets: [number, number, number][];
        sun: [number, number, number];
      }[];
      /** Per body index: the light reaching its centre (1 unshadowed). */
      centreLight: Float64Array;
      /** Body `k`'s ellipsoid as an occulter (km): Earth's with its air. */
      occulterRadiiKm(k: number): readonly [number, number, number];
      /** Sunlight bent through Earth's air into `p` (ICRF km from body `i`'s centre), per channel. */
      refractedAt(i: number, p: [number, number, number]): number[];
      /** The light bent into body `i`'s centre, as one luminance. */
      centreRefractedLuminance(i: number): number;
    };
  } | null;
  clock: {
    pause(): void;
    /** The simulated instant; `tt` is a two-part Julian date. */
    instant: {
      tt: { jd1: number; jd2: number };
      /** The instant in TDB, which the ephemerides take. */
      tdb: { jd1: number; jd2: number };
      toIsoUtc(): string;
      toUnixMs(): number;
      plusSeconds(s: number): unknown;
    };
  };
}

/** Light packets as the comet layer holds them (sim/comets.ts `Packets`). */
export interface DebugPackets {
  count: number;
  offset: Float64Array;
  flux: Float64Array;
  sigma: Float64Array;
}

/** A body as the tests read it (a structural subset of BodyRuntime). */
export interface DebugBody {
  index: number;
  state: Float64Array;
  /** Catalogue id; display colour (CSS). */
  body: { id: string; render: { atmosphere?: AtmosphereSpec; color: string } };
  /** ICRF → body-fixed rotation (row-major), when the body has a rotation model. */
  icrfToBody: number[] | null;
  /** Ellipsoid semi-axes (km). */
  radiiKm: [number, number, number] | null;
  meanRadiusKm: number;
}

declare global {
  interface Window {
    __orrery?: DebugApp;
  }
}

/** Console messages that are not failures: SwiftShader performance notes, dev chatter. */
const BENIGN = [
  /GL Driver Message/,
  /\[vite\]/,
  /React DevTools/,
  /GPU stall due to ReadPixels/,
  // Playwright's own note, where it blocks the service worker (playwright.config.ts).
  /Service Worker registration blocked by Playwright/,
];

export interface OpenedApp {
  /** Errors and warnings logged so far (benign ones dropped). */
  readonly problems: string[];
}

/** Open the app with `query` (debug is added) and wait until it has drawn a few frames. */
export async function openApp(page: Page, query: string, minFrames = 3): Promise<OpenedApp> {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const text = m.text();
    if (BENIGN.some((re) => re.test(text))) return;
    // Chrome's "Failed to load resource" does not say which: the location does.
    const url = text.startsWith('Failed to load resource') ? ` (${m.location().url})` : '';
    problems.push(`[${m.type()}] ${text}${url}`);
  });
  const sep = query.includes('?') ? '&' : '?';
  await page.goto(`/${query}${sep}debug=1`);
  await waitFrames(page, minFrames, 90_000);
  // The sky tables change the air's light when they land, a DE440 chunk every body's place
  // (by up to a few arcseconds), a moon chunk the moons' (by up to 12 000 km) and a
  // small-body chunk the asteroids' and comets': let them land first.
  await page.waitForFunction(() => window.__orrery?.scene?.skyTablesSettled === true, undefined, {
    timeout: 30_000,
  });
  await page.waitForFunction(
    () =>
      window.__orrery?.precision.settled === true &&
      window.__orrery.moonPrecision.settled &&
      window.__orrery.smallBodyPrecision.settled &&
      window.__orrery.marsMoonPrecision.settled,
    undefined,
    { timeout: 30_000 },
  );
  return { problems };
}

/** Wait until `n` more frames have been drawn. */
export async function waitFrames(page: Page, n: number, timeout = 60_000): Promise<void> {
  const f0 = await page.evaluate(() => window.__orrery?.frames ?? 0);
  await page.waitForFunction((target) => (window.__orrery?.frames ?? 0) >= target, f0 + n, {
    timeout,
  });
}

/**
 * Wait until the automatic exposure has settled on the current view: `readings` new meter
 * readings, and the exposure within 1 % of what they ask for. Returns the state (blocks left
 * out).
 */
export async function settleExposure(
  page: Page,
  readings = 3,
  timeout = 90_000,
): Promise<Omit<ExposureState, 'blocks'>> {
  const m0 = await page.evaluate(() => window.__orrery!.engine!.hdr.state.meterings);
  await page.waitForFunction(
    (target) => {
      const s = window.__orrery!.engine!.hdr.state;
      const goal = Math.min(s.target, s.eDark);
      return s.meterings >= target && Math.abs(Math.log(s.exposure / goal)) < 0.01;
    },
    m0 + readings,
    { timeout },
  );
  return page.evaluate(() => {
    const { blocks: _, ...rest } = window.__orrery!.engine!.hdr.state;
    return rest;
  });
}

/**
 * Hide every panel and the labels, so only the scene is on screen; the belts too unless asked
 * for (tests that measure bodies from afar would find their dots in the way), and the sky
 * view's constellations and grid (lines across what a test measures).
 */
export async function clearScreen(
  page: Page,
  opts: {
    labels?: boolean;
    orbits?: boolean;
    stars?: boolean;
    belts?: boolean;
    constellations?: boolean;
    grid?: boolean;
    /** The sky's diffuse light (render/diffuseSky.ts): off unless a test is about it. */
    diffuse?: boolean;
  } = {},
): Promise<void> {
  await page.evaluate(
    ({ labels, orbits, stars, belts, constellations, grid, diffuse }) => {
      const a = window.__orrery!;
      a.scene!.diffuse.enabled = diffuse;
      const s = a.store.getState();
      a.store.setState({
        panels: { info: false, search: false, help: false, place: false, views: false },
        settings: {
          ...s.settings,
          showLabels: labels,
          showOrbits: orbits,
          showStars: stars,
          showBelts: belts,
          showConstellations: constellations,
          showGrid: grid,
        },
      });
    },
    {
      labels: opts.labels ?? false,
      orbits: opts.orbits ?? true,
      stars: opts.stars ?? true,
      belts: opts.belts ?? false,
      constellations: opts.constellations ?? false,
      grid: opts.grid ?? false,
      diffuse: opts.diffuse ?? false,
    },
  );
}

/** Hide the whole interface (bars, readouts, labels): only the canvas stays visible. */
export async function hideInterface(page: Page): Promise<void> {
  await page.addStyleTag({
    content: 'body * { visibility: hidden !important } canvas { visibility: visible !important }',
  });
}

export interface Gray {
  width: number;
  height: number;
  /** Luminance-ish value per pixel (max of R, G, B), 0–255. */
  value: number[];
  /** Raw RGB triplets. */
  rgb: number[];
}

/** Decode a PNG screenshot inside the page; returns RGB rows of the region given. */
export async function decode(
  page: Page,
  png: Buffer,
  region: { x: number; y: number; w: number; h: number },
): Promise<Gray> {
  return page.evaluate(
    async ({ b64, region }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(region.x, region.y, region.w, region.h).data;
      const rgb: number[] = [];
      const value: number[] = [];
      for (let i = 0; i < img.length; i += 4) {
        rgb.push(img[i]!, img[i + 1]!, img[i + 2]!);
        value.push(Math.max(img[i]!, img[i + 1]!, img[i + 2]!));
      }
      return { width: region.w, height: region.h, rgb, value };
    },
    { b64: png.toString('base64'), region },
  );
}

/**
 * Sub-pixel row of a horizon (sky above, ground below) in each sampled column of `img`,
 * averaged. The first row whose next 9 pixels all match the ground colour is the horizon. The
 * pixel above it mixes ground and sky in proportion to its antialiased coverage, which gives
 * the fraction: its colour is projected onto the line from the sky (measured a few rows
 * higher, since with an atmosphere it is not black) to the ground.
 */
export function horizonRow(img: Gray, groundRow: number): { mean: number; columns: number } {
  const { width, height, rgb } = img;
  const px = (x: number, y: number) => [
    rgb[3 * (y * width + x)]!,
    rgb[3 * (y * width + x) + 1]!,
    rgb[3 * (y * width + x) + 2]!,
  ];
  const close = (a: number[], b: number[]) => a.every((v, k) => Math.abs(v - b[k]!) <= 18);
  /** Rows between the boundary pixel and the sky reference above it. */
  const SKY_GAP = 3;
  const rows: number[] = [];
  for (let x = 0; x < width; x += 3) {
    const ground = px(x, groundRow);
    for (let y = SKY_GAP + 1; y < height - 9; y++) {
      let all = true;
      for (let j = 0; j < 9 && all; j++) all = close(px(x, y + j), ground);
      if (!all) continue;
      const above = px(x, y - 1);
      const sky = px(x, y - 1 - SKY_GAP);
      let along = 0;
      let span = 0;
      for (let k = 0; k < 3; k++) {
        const g = ground[k]! - sky[k]!;
        along += (above[k]! - sky[k]!) * g;
        span += g * g;
      }
      const coverage = span > 0 ? Math.min(Math.max(along / span, 0), 1) : 1;
      rows.push(y - coverage);
      break;
    }
  }
  return { mean: rows.reduce((s, r) => s + r, 0) / Math.max(rows.length, 1), columns: rows.length };
}

/** Screen position (CSS px) of a body's display position, from the camera pose (float64). */
export async function projectBody(
  page: Page,
  id: string,
  viewport: { width: number; height: number },
) {
  return page.evaluate(
    ({ id, w, h }) => {
      const a = window.__orrery!;
      const pose = a.camera.pose!;
      const { position: c, forward: f, up: u } = pose;
      const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
      const b = a.world.get(id);
      const d = [0, 1, 2].map((i) => a.scale.displayPos[3 * b.index + i]! - c[i]!);
      const vz = d[0]! * f[0] + d[1]! * f[1] + d[2]! * f[2];
      const vx = d[0]! * r[0]! + d[1]! * r[1]! + d[2]! * r[2]!;
      const vy = d[0]! * u[0] + d[1]! * u[1] + d[2]! * u[2];
      const k = h / 2 / Math.tan(pose.fovY / 2);
      return { x: w / 2 + (vx / vz) * k, y: h / 2 - (vy / vz) * k, depth: vz };
    },
    { id, w: viewport.width, h: viewport.height },
  );
}

/**
 * Lock the camera 1 m above `id`, looking at the horizon: by default 20° west of the
 * subsolar point and 5° north (the Sun high); `at` moves it (degrees from the subsolar point).
 */
export async function standOnSurface(
  page: Page,
  id: string,
  at: { lonDeg?: number; latDeg?: number } = {},
): Promise<void> {
  const where = { id, dLon: at.lonDeg ?? -20, dLat: at.latDeg ?? 5 };
  await page.evaluate(({ id, dLon, dLat }) => {
    const a = window.__orrery!;
    a.setCameraMode('lock');
    const body = a.world.get(id);
    const sun = a.world.get('sun');
    const d = [0, 1, 2].map((i) => sun.state[i]! - body.state[i]!);
    // Lock mode turns with the surface; bodies without a rotation model use ecliptic axes.
    const R = a.camera.modeFrame(body);
    const l = [
      R[0]! * d[0]! + R[1]! * d[1]! + R[2]! * d[2]!,
      R[3]! * d[0]! + R[4]! * d[1]! + R[5]! * d[2]!,
      R[6]! * d[0]! + R[7]! * d[1]! + R[8]! * d[2]!,
    ];
    const n = Math.hypot(l[0]!, l[1]!, l[2]!);
    const lon = (Math.atan2(l[1]!, l[0]!) * 180) / Math.PI;
    const lat = (Math.asin(l[2]! / n) * 180) / Math.PI;
    a.camera.setView({ altitudeKm: 0.001, azDeg: lon + dLon, elDeg: lat + dLat, tiltDeg: 90 });
  }, where);
}

/** Fail with the collected console problems, if any. */
export function expectNoProblems(app: OpenedApp): void {
  expect(app.problems, app.problems.join('\n')).toEqual([]);
}

/** sRGB code value (0–255) → linear. */
export const decodeSrgb = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * Serve one flat grey (sRGB 128) for every file of these textures, and a manifest that says
 * so: the bodies become uniform Lambert spheres of their catalogue albedo, through the app's
 * own loading and calibration. Call before opening the app.
 */
export async function uniformMaps(
  page: Page,
  keys: readonly string[],
): Promise<{ served: number }> {
  await page.goto('about:blank');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgb(128, 128, 128)';
    g.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  const body = Buffer.from(png, 'base64');
  const count = { served: 0 };
  for (const key of keys) {
    await page.route(`**/textures/${key}-*.jpg`, async (route) => {
      count.served++;
      await route.fulfill({ body, contentType: 'image/png' });
    });
  }
  await page.route('**/textures/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as {
      textures: Record<string, { files: { meanLuminance?: number }[] }>;
    };
    for (const key of keys) {
      for (const file of manifest.textures[key]!.files) file.meanLuminance = decodeSrgb(128);
    }
    await route.fulfill({ response, json: manifest });
  });
  return count;
}
