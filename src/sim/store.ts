/**
 * App state store (zustand vanilla, ADR-0005).
 *
 * Holds coarse, discrete state: what is focused, camera and scale modes, mirrored clock
 * settings, user settings and panel visibility. Nothing here changes every frame. React
 * reads it through selectors; the render loop reads `getState()` without subscribing.
 */

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ClockSnapshot } from './clock';
import { deviceTimeZone, guessPlace, type Place } from '@/core/place';
import type { BodyId } from '@/ephemeris/types';
import type { HouseSystem, Zodiac } from '@/core/astrology';

/** How the camera moves in space, about the focused body. */
export type SpaceMode = 'orbit' | 'track' | 'lock';
/** The space modes, or standing at the observer's place looking at the sky. */
export type CameraMode = SpaceMode | 'sky';
export type ScaleMode = 'true' | 'readable';
export type UnitSystem = 'metric' | 'imperial';
/** Distance display: `auto` picks km near bodies and AU at interplanetary range. */
export type DistanceUnit = 'auto' | 'km' | 'au';
/** What the right-hand panel shows: the focused body, or the day at the observer's place. */
export type InfoTab = 'body' | 'today' | 'chart';

export interface Settings {
  readonly unitSystem: UnitSystem;
  readonly distanceUnit: DistanceUnit;
  readonly showOrbits: boolean;
  readonly showLabels: boolean;
  readonly showStars: boolean;
  /** The asteroid belt, Trojans, Hildas and the Kuiper belt as dots. */
  readonly showBelts: boolean;
  /** The sky view: constellation figures and names. */
  readonly showConstellations: boolean;
  /** The sky view: the alt-az grid. */
  readonly showGrid: boolean;
  /** The sky view: the zodiac's band and signs (sim/zodiacBand.ts). */
  readonly showZodiac: boolean;
  /** The chart tab (ui/ChartPanel.tsx): its zodiac and house system. */
  readonly chartZodiac: Zodiac;
  readonly chartHouses: HouseSystem;
}

export interface RendererInfo {
  readonly backend: 'webgpu' | 'webgl2';
  readonly depth: 'reversed-z' | 'logarithmic';
}

/** The service worker's news (app/pwa.ts). */
export interface PwaState {
  /** The app has just been stored for offline use (the first visit). */
  readonly offlineReady: boolean;
  /** A new version is stored and waits for a reload. */
  readonly updateReady: boolean;
}

/** Where the phone's heading counts from: true north (compass + declination), or nowhere. */
export type PointingNorth = 'true' | 'none';

/** Pointing the phone at the sky (app/pointing.ts); never stored. */
export interface PointingState {
  readonly status: 'off' | 'waiting' | 'on';
  readonly north: PointingNorth;
  /** A message for the person: refused, no sensor, no compass. */
  readonly note: string | null;
  /** The magnetic declination applied (degrees, east positive). */
  readonly declinationDeg: number;
}

export interface AppState {
  readonly focus: BodyId;
  readonly cameraMode: CameraMode;
  readonly scaleMode: ScaleMode;
  readonly clock: ClockSnapshot;
  readonly settings: Settings;
  /** Where the observer is, for local times, rise and set, and the sky view. */
  readonly place: Place;
  readonly pwa: PwaState;
  readonly panels: {
    readonly info: boolean;
    readonly search: boolean;
    readonly help: boolean;
    readonly place: boolean;
    /** Share this view, saved views and curated moments. */
    readonly views: boolean;
    /** A natal reading for birth details (ui/ReadingPanel.tsx). */
    readonly reading: boolean;
  };
  readonly infoTab: InfoTab;
  readonly renderer: RendererInfo | null;
  /** The fraction of the device pixel ratio drawn (dynamic resolution; 1 = full). */
  readonly resolution: number;
  /** A camera transition is running. */
  readonly flying: boolean;
  readonly pointing: PointingState;
  /** Fatal start-up problem shown instead of the scene. */
  readonly fatal: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  unitSystem: 'metric',
  distanceUnit: 'auto',
  showOrbits: true,
  showLabels: true,
  showStars: true,
  showBelts: true,
  showConstellations: true,
  showGrid: false,
  showZodiac: false,
  chartZodiac: 'tropical',
  chartHouses: 'placidus',
};

export type AppStore = StoreApi<AppState>;

export function createAppStore(initial: Partial<AppState> = {}): AppStore {
  return createStore<AppState>(() => ({
    focus: 'earth',
    cameraMode: 'orbit',
    scaleMode: 'readable',
    clock: { rate: 1, paused: false, live: true },
    settings: DEFAULT_SETTINGS,
    place: guessPlace(deviceTimeZone()),
    panels: { info: true, search: false, help: false, place: false, views: false, reading: false },
    infoTab: 'body',
    pwa: { offlineReady: false, updateReady: false },
    renderer: null,
    resolution: 1,
    flying: false,
    pointing: { status: 'off', north: 'none', note: null, declinationDeg: 0 },
    fatal: null,
    ...initial,
  }));
}

/** Small typed helpers so call sites stay terse and intention-revealing. */
export const actions = {
  setPanel(store: AppStore, panel: keyof AppState['panels'], open: boolean): void {
    store.setState((s) => ({ panels: { ...s.panels, [panel]: open } }));
  },
  togglePanel(store: AppStore, panel: keyof AppState['panels']): void {
    store.setState((s) => ({ panels: { ...s.panels, [panel]: !s.panels[panel] } }));
  },
  updateSettings(store: AppStore, patch: Partial<Settings>): void {
    store.setState((s) => ({ settings: { ...s.settings, ...patch } }));
  },
  setPlace(store: AppStore, place: Place): void {
    store.setState({ place });
  },
  /** Show `tab` in the right-hand panel, opening it. */
  showTab(store: AppStore, tab: InfoTab): void {
    store.setState((s) => ({ infoTab: tab, panels: { ...s.panels, info: true } }));
  },
};
