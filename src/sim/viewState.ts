/**
 * The view as a link: what a shared URL, a saved view and a curated moment hold.
 *
 * Everything needed to see the same thing again, as URL query parameters:
 *
 *   t=2024-04-08T18:42:00Z   the moment (UTC); absent: the present, followed live
 *   rate=3600 · paused=1     how time runs (simulated seconds per second; 1 if absent)
 *   focus=earth              the body in view
 *   mode=orbit|track|lock|sky · scale=true|readable
 *   view=az,el,alt,tilt      in space: the camera about the focus, in the mode's frame
 *                            (degrees, altitude above the drawn surface in km)
 *   look=az,alt,fov          in the sky view: where the eye looks (degrees)
 *   at=lat,lon[,height] · tz=Area/City
 *                            the observer's place (degrees, metres) and time zone
 *   show=grid · hide=orbits,belts
 *                            layers that differ from the defaults
 *   chart=tropical|sidereal,placidus|whole-sign|equal
 *                            the astrological chart's tab open, with its zodiac and houses
 *
 * Pure: no DOM, no app. A link's parameters are checked one by one; a bad one is dropped
 * with a note and the rest still apply. Nothing a link holds is shown as text: a place
 * from a link has no name (the app names it by its coordinates), so a link cannot put
 * words into the interface.
 */

import { Instant } from '@/core/time';
import { HEIGHT_RANGE_M, isTimeZone } from '@/core/place';
import { CLOCK_RANGE } from './clock';
import { FOV_DEFAULT_DEG, FOV_MAX_DEG, FOV_MIN_DEG } from './sky';
import { HOUSE_SYSTEMS, type HouseSystem, type Zodiac } from '@/core/astrology';
import { DEFAULT_SETTINGS, type CameraMode, type ScaleMode, type Settings } from './store';

/** The camera about the focused body, in the camera mode's frame. */
export interface SpaceView {
  readonly azDeg: number;
  readonly elDeg: number;
  /** Above the body's surface as drawn, km. */
  readonly altitudeKm: number;
  readonly tiltDeg: number;
}

/** Where the eye looks in the sky view. */
export interface LookView {
  readonly azDeg: number;
  readonly altDeg: number;
  readonly fovDeg: number;
}

/** The observer's place as a link holds it: no name. */
export interface ViewPlace {
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly heightM: number;
  readonly timeZone: string;
}

/**
 * A place's name and second line, where they come from somewhere trusted: a curated moment,
 * or a view the user saved. Never from a link.
 */
export interface PlaceLabel {
  readonly name: string;
  readonly detail: string;
}

/** The layers a link can turn on or off, by their names in the link. */
export const LAYERS = {
  orbits: 'showOrbits',
  labels: 'showLabels',
  stars: 'showStars',
  belts: 'showBelts',
  constellations: 'showConstellations',
  grid: 'showGrid',
  zodiac: 'showZodiac',
} as const satisfies Record<string, keyof Settings>;
export type LayerName = keyof typeof LAYERS;

export interface ViewState {
  /** The moment; absent, the present, followed live. */
  readonly instant?: Instant;
  /** Simulated seconds per real second; 1 if absent. */
  readonly rate?: number;
  readonly paused?: boolean;
  readonly focus?: string;
  readonly mode?: CameraMode;
  readonly scale?: ScaleMode;
  readonly view?: SpaceView;
  readonly look?: LookView;
  readonly place?: ViewPlace;
  /** Layers shown or hidden, where they differ from the defaults. */
  readonly layers?: Partial<Record<LayerName, boolean>>;
  /** The chart tab is open, with these options. */
  readonly chart?: ChartView;
}

export interface ChartView {
  readonly zodiac: Zodiac;
  readonly houses: HouseSystem;
}

const ZODIACS: readonly Zodiac[] = ['tropical', 'sidereal'];

/** The parameters this module reads and writes, in the order it writes them. */
export const VIEW_KEYS = [
  't',
  'rate',
  'paused',
  'focus',
  'mode',
  'scale',
  'view',
  'look',
  'at',
  'tz',
  'show',
  'hide',
  'chart',
] as const;

/** Fastest rate a link may set (simulated seconds per second): ten times the fastest preset. */
export const MAX_RATE = 100 * 365.25 * 86_400;
/** Lowest and highest camera altitudes a link may set (km). */
export const ALTITUDE_RANGE_KM: readonly [number, number] = [1e-3, 1e11];
const EL_MAX_DEG = 89.999;
const TILT_MAX_DEG = 95;
const BODY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MODES: readonly CameraMode[] = ['orbit', 'track', 'lock', 'sky'];
const SCALES: readonly ScaleMode[] = ['true', 'readable'];
/**
 * A date, or a date and time with or without seconds, fraction and zone. A time without a
 * zone is read as UTC (JavaScript would read it in the reader's own zone, so the same link
 * would show different moments in different places).
 */
const ISO =
  /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)(Z|[+-]\d{2}:?\d{2})?)?$/;

export interface DecodedView {
  readonly state: ViewState;
  /** What was dropped and why, for the console. */
  readonly problems: readonly string[];
}

/** Read the view from a link's parameters. */
export function decodeView(params: URLSearchParams): DecodedView {
  const problems: string[] = [];
  const state: { -readonly [K in keyof ViewState]: ViewState[K] } = {};
  const get = (key: (typeof VIEW_KEYS)[number]): string | null => {
    const v = params.get(key);
    return v === null ? null : v.trim();
  };

  const t = get('t');
  if (t !== null) {
    const instant = parseTime(t);
    if (instant) state.instant = instant;
    else problems.push(`t=${t}: not a date and time (use e.g. 2024-04-08T18:42:00Z)`);
  }

  const rate = get('rate');
  if (rate !== null) {
    const r = parseNumber(rate);
    if (r === null || Math.abs(r) > MAX_RATE) problems.push(`rate=${rate}: not a rate`);
    else state.rate = r;
  }
  const paused = get('paused');
  if (paused !== null) {
    if (paused === '1' || paused === 'true') state.paused = true;
    else if (paused === '0' || paused === 'false') state.paused = false;
    else problems.push(`paused=${paused}: use 1 or 0`);
  }

  const focus = get('focus');
  if (focus !== null) {
    const id = focus.toLowerCase();
    if (BODY_ID.test(id)) state.focus = id;
    else problems.push(`focus=${focus}: not a body id`);
  }
  const mode = get('mode');
  if (mode !== null) {
    if ((MODES as readonly string[]).includes(mode)) state.mode = mode as CameraMode;
    else problems.push(`mode=${mode}: use one of ${MODES.join(', ')}`);
  }
  const scale = get('scale');
  if (scale !== null) {
    if ((SCALES as readonly string[]).includes(scale)) state.scale = scale as ScaleMode;
    else problems.push(`scale=${scale}: use true or readable`);
  }

  const view = get('view');
  if (view !== null) {
    const v = parseList(view, 3, 4);
    if (v && v[2]! > 0) {
      state.view = {
        azDeg: wrap360(v[0]!),
        elDeg: clamp(v[1]!, -EL_MAX_DEG, EL_MAX_DEG),
        altitudeKm: clamp(v[2]!, ALTITUDE_RANGE_KM[0], ALTITUDE_RANGE_KM[1]),
        tiltDeg: clamp(v[3] ?? 0, 0, TILT_MAX_DEG),
      };
    } else problems.push(`view=${view}: use azimuth,elevation,altitude[,tilt]`);
  }
  const look = get('look');
  if (look !== null) {
    const v = parseList(look, 2, 3);
    if (v) {
      state.look = {
        azDeg: wrap360(v[0]!),
        altDeg: clamp(v[1]!, -90, 90),
        fovDeg: clamp(v[2] ?? FOV_DEFAULT_DEG, FOV_MIN_DEG, FOV_MAX_DEG),
      };
    } else problems.push(`look=${look}: use azimuth,altitude[,field]`);
  }

  const at = get('at');
  if (at !== null) {
    const v = parseList(at, 2, 3);
    const h = v?.[2] ?? 0;
    if (
      v &&
      Math.abs(v[0]!) <= 90 &&
      Math.abs(v[1]!) <= 180 &&
      h >= HEIGHT_RANGE_M[0] &&
      h <= HEIGHT_RANGE_M[1]
    ) {
      const tz = get('tz');
      let timeZone = zoneFromLongitude(v[1]!);
      if (tz !== null) {
        if (isTimeZone(tz)) timeZone = tz;
        else problems.push(`tz=${tz}: not a time zone; using ${timeZone}`);
      }
      state.place = { latDeg: v[0]!, lonDeg: v[1]!, heightM: h, timeZone };
    } else problems.push(`at=${at}: use latitude,longitude[,height in m]`);
  }

  const layers: Partial<Record<LayerName, boolean>> = {};
  for (const [key, on] of [
    ['show', true],
    ['hide', false],
  ] as const) {
    const list = get(key);
    if (list === null || list === '') continue;
    for (const name of list.split(',')) {
      const n = name.trim().toLowerCase();
      if (n in LAYERS) layers[n as LayerName] = on;
      else problems.push(`${key}=${list}: no layer called "${n}"`);
    }
  }
  if (Object.keys(layers).length > 0) state.layers = layers;

  const chart = get('chart');
  if (chart !== null) {
    const [z, h] = chart
      .toLowerCase()
      .split(',')
      .map((x) => x.trim());
    const zodiac = ZODIACS.find((x) => x === z);
    const houses = HOUSE_SYSTEMS.find((x) => x.id === (h ?? 'placidus'))?.id;
    if (zodiac && houses) state.chart = { zodiac, houses };
    else problems.push(`chart=${chart}: use tropical|sidereal,placidus|whole-sign|equal`);
  }

  return { state, problems };
}

/**
 * Write the view as link parameters, in a fixed order. In space the camera is written
 * (`view`), in the sky view the look; layers only where they differ from the defaults.
 */
export function encodeView(state: ViewState): URLSearchParams {
  const p = new URLSearchParams();
  if (state.instant) p.set('t', formatTime(state.instant));
  if (state.rate !== undefined && state.rate !== 1) p.set('rate', String(state.rate));
  if (state.paused) p.set('paused', '1');
  if (state.focus) p.set('focus', state.focus);
  if (state.mode) p.set('mode', state.mode);
  if (state.scale) p.set('scale', state.scale);
  if (state.mode === 'sky') {
    if (state.look) {
      const l = state.look;
      p.set('look', [fixed(wrap360(l.azDeg), 4), fixed(l.altDeg, 4), sig(l.fovDeg, 4)].join(','));
    }
  } else if (state.view) {
    const v = state.view;
    const d = angleDecimals(v.altitudeKm);
    const parts = [fixed(wrap360(v.azDeg), d), fixed(v.elDeg, d), sig(v.altitudeKm, 6)];
    if (Math.abs(v.tiltDeg) >= 5e-4) parts.push(fixed(v.tiltDeg, 3));
    p.set('view', parts.join(','));
  }
  if (state.place) {
    const pl = state.place;
    const parts = [fixed(pl.latDeg, 5), fixed(pl.lonDeg, 5)];
    if (Math.round(pl.heightM) !== 0) parts.push(String(Math.round(pl.heightM)));
    p.set('at', parts.join(','));
    p.set('tz', pl.timeZone);
  }
  if (state.layers) {
    const show: string[] = [];
    const hide: string[] = [];
    for (const name of Object.keys(LAYERS) as LayerName[]) {
      const on = state.layers[name];
      if (on === undefined || on === DEFAULT_SETTINGS[LAYERS[name]]) continue;
      (on ? show : hide).push(name);
    }
    if (show.length) p.set('show', show.join(','));
    if (hide.length) p.set('hide', hide.join(','));
  }
  if (state.chart) p.set('chart', `${state.chart.zodiac},${state.chart.houses}`);
  return p;
}

/** The layers that differ from the defaults, from a full set of settings. */
export function layersOf(settings: Settings): Partial<Record<LayerName, boolean>> {
  const out: Partial<Record<LayerName, boolean>> = {};
  for (const name of Object.keys(LAYERS) as LayerName[]) {
    const on = settings[LAYERS[name]];
    if (on !== DEFAULT_SETTINGS[LAYERS[name]]) out[name] = on;
  }
  return out;
}

/** Settings with a link's layers applied: the defaults, then what the link changes. */
export function applyLayers(
  settings: Settings,
  layers: Partial<Record<LayerName, boolean>> | undefined,
): Settings {
  const patch: { -readonly [K in (typeof LAYERS)[LayerName]]?: boolean } = {};
  for (const name of Object.keys(LAYERS) as LayerName[]) {
    patch[LAYERS[name]] = layers?.[name] ?? DEFAULT_SETTINGS[LAYERS[name]];
  }
  return { ...settings, ...patch };
}

/**
 * A link's parameters with the view's replaced: parameters that are not the view's (the
 * renderer switches, `debug`) are kept, after the view's.
 */
export function mergeView(view: URLSearchParams, current: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(view);
  for (const [k, v] of current) {
    if (!(VIEW_KEYS as readonly string[]).includes(k)) out.append(k, v);
  }
  return out;
}

/**
 * Parameters as a query string people can read: `view=30,20,250000`, not
 * `view=30%2C20%2C250000`. What a query value may hold as it is (RFC 3986) is left so;
 * '+', '&', '=', '#' and the rest stay escaped ('+' would read as a space, as in a zone
 * such as `Etc/GMT+5`). `URLSearchParams` reads it back unchanged.
 */
export function formatQuery(params: URLSearchParams): string {
  const enc = (s: string) =>
    encodeURIComponent(s).replace(/%(2C|3A|2F|40)/gi, (c) => decodeURIComponent(c));
  return [...params].map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
}

/** A moment as a link writes it: UTC, to the millisecond only when it is not whole. */
export function formatTime(instant: Instant): string {
  return instant.toIsoUtc().replace('.000Z', 'Z');
}

function parseTime(text: string): Instant | null {
  // A '+' left unescaped in a link arrives as a space.
  const m = ISO.exec(text.replace(/ (\d{2}:?\d{2})$/, '+$1'));
  if (!m) return null;
  const [, date, clock, zone] = m;
  // Date.parse is only required to read milliseconds.
  const time = clock?.replace(/(\.\d{3})\d+$/, '$1');
  // Date.parse wants the colon in an offset, and a zone on a time (else it reads local time).
  const z = zone === undefined ? 'Z' : zone === 'Z' ? 'Z' : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
  const iso = time === undefined ? `${date}T00:00:00Z` : `${date}T${time}${z}`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const instant = Instant.fromUnixMs(ms);
  if (instant.secondsSince(CLOCK_RANGE.min) < 0) return CLOCK_RANGE.min;
  if (instant.secondsSince(CLOCK_RANGE.max) > 0) return CLOCK_RANGE.max;
  return instant;
}

function parseNumber(text: string): number | null {
  if (text === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
  const x = Number(text);
  return Number.isFinite(x) ? x : null;
}

function parseList(text: string, min: number, max: number): number[] | null {
  const parts = text.split(',');
  if (parts.length < min || parts.length > max) return null;
  const out: number[] = [];
  for (const part of parts) {
    const x = parseNumber(part.trim());
    if (x === null) return null;
    out.push(x);
  }
  return out;
}

/**
 * A fixed-offset zone for a longitude, for a hand-written link with a place and no zone:
 * local times then follow the Sun to within half an hour. (Etc/GMT zones count west as
 * positive.)
 */
export function zoneFromLongitude(lonDeg: number): string {
  const hours = Math.round(lonDeg / 15);
  if (hours === 0) return 'UTC';
  return `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`;
}

/**
 * Decimals for the camera's angles at `altitudeKm`: enough that rounding moves the camera by
 * under a thousandth of its altitude above a body as large as the Sun (radius < 10⁶ km).
 */
function angleDecimals(altitudeKm: number): number {
  const alt = Math.max(altitudeKm, ALTITUDE_RANGE_KM[0]);
  const d = Math.ceil(Math.log10((1e6 + alt) / alt) + 0.95);
  return clamp(d, 2, 10);
}

function fixed(x: number, decimals: number): string {
  const s = x.toFixed(decimals);
  const trimmed = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return trimmed === '-0' ? '0' : trimmed;
}

function sig(x: number, digits: number): string {
  return String(Number(x.toPrecision(digits)));
}

function wrap360(deg: number): number {
  const w = ((deg % 360) + 360) % 360;
  return w === 360 ? 0 : w;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}
