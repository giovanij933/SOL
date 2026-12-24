/**
 * The pointing controller with a stand-in window: Android's absolute events, iOS's compass
 * heading and permission, a browser without a compass, and one without sensors.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decimalYear, magneticField } from '@/core/geomag/wmm';
import { SkyView } from '@/sim/sky';
import { createAppStore } from '@/sim/store';
import { Pointing } from './pointing';

const NOW = Date.UTC(2026, 11, 24, 21);
const PLACE = {
  name: 'London',
  detail: 'test',
  latDeg: 51.5,
  lonDeg: -0.13,
  heightM: 0,
  timeZone: 'Europe/London',
  source: 'manual' as const,
};

interface FakeEnv {
  win: EventTarget & Record<string, unknown>;
  permission: { requestPermission?: () => Promise<'granted' | 'denied'> };
}

function install(opts: { absolute: boolean; ios?: 'granted' | 'denied' }): FakeEnv {
  const win = new EventTarget() as FakeEnv['win'];
  if (opts.absolute) win.ondeviceorientationabsolute = null;
  const permission: FakeEnv['permission'] = {};
  if (opts.ios) permission.requestPermission = () => Promise.resolve(opts.ios!);
  vi.stubGlobal('window', win);
  vi.stubGlobal('DeviceOrientationEvent', permission);
  vi.stubGlobal('screen', { orientation: { angle: 0 } });
  return { win, permission };
}

function fire(win: EventTarget, type: string, fields: Record<string, unknown>): void {
  win.dispatchEvent(Object.assign(new Event(type), fields));
}

function setup() {
  const store = createAppStore({ place: PLACE });
  const sky = new SkyView();
  sky.smoothing = 0;
  sky.setLook({ azDeg: 123, altDeg: 10 });
  return { store, sky, pointing: new Pointing(store, sky, () => NOW) };
}

const decl = magneticField(PLACE.latDeg, PLACE.lonDeg, 0, decimalYear(NOW)).declDeg;
const earth = {
  centre: [0, 0, 0] as const,
  icrfToEarth: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
  aKm: 6378.1366,
  cKm: 6356.7519,
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pointing the phone', () => {
  it('Android: α from magnetic north, turned to true north by the declination', async () => {
    const { win } = install({ absolute: true });
    const { store, sky, pointing } = setup();
    await pointing.start();
    expect(store.getState().pointing.status).toBe('waiting');
    // Upright, its top (and so its back) facing magnetic north.
    fire(win, 'deviceorientationabsolute', { alpha: 0, beta: 90, gamma: 0, absolute: true });
    sky.update(0, earth);
    const p = store.getState().pointing;
    expect(p.status).toBe('on');
    expect(p.north).toBe('true');
    expect(p.declinationDeg).toBeCloseTo(decl, 12);
    const az = sky.getLook().azDeg;
    expect(((az - decl + 540) % 360) - 180).toBeCloseTo(0, 6);
    pointing.stop();
    expect(store.getState().pointing.status).toBe('off');
    expect(sky.pointing).toBe(false);
  });

  it('iOS: asks first, then makes α absolute from the compass heading', async () => {
    const { win } = install({ absolute: false, ios: 'granted' });
    const { store, sky, pointing } = setup();
    await pointing.start();
    // Relative α reads 200°; the compass says the phone faces 75° (magnetic).
    fire(win, 'deviceorientation', { alpha: 200, beta: 90, gamma: 0, webkitCompassHeading: 75 });
    sky.update(0, earth);
    expect(store.getState().pointing.north).toBe('true');
    const az = sky.getLook().azDeg;
    expect(((az - (75 + decl) + 540) % 360) - 180).toBeCloseTo(0, 6);
  });

  it('iOS, refused: says how to allow it, and stays off', async () => {
    install({ absolute: false, ios: 'denied' });
    const { store, pointing } = setup();
    await pointing.start();
    const p = store.getState().pointing;
    expect(p.status).toBe('off');
    expect(p.note).toMatch(/refused/);
  });

  it('no compass: the view keeps its heading and says to line it up by dragging', async () => {
    const { win } = install({ absolute: false });
    const { store, sky, pointing } = setup();
    await pointing.start();
    fire(win, 'deviceorientation', { alpha: 10, beta: 90, gamma: 0, absolute: false });
    sky.update(0, earth);
    expect(sky.getLook().azDeg).toBeCloseTo(123, 6);
    const p = store.getState().pointing;
    expect(p.north).toBe('none');
    expect(p.note).toMatch(/Drag sideways/);
    // Turning the phone 30° clockwise (α down by 30°) turns the view by as much.
    fire(win, 'deviceorientation', { alpha: -20, beta: 90, gamma: 0, absolute: false });
    sky.update(0, earth);
    expect(sky.getLook().azDeg).toBeCloseTo(153, 6);
  });

  it('no sensors: gives up after a few seconds and says so', async () => {
    install({ absolute: true });
    const { store, pointing } = setup();
    await pointing.start();
    vi.advanceTimersByTime(3000);
    const p = store.getState().pointing;
    expect(p.status).toBe('off');
    expect(p.note).toMatch(/does not report/);
    expect(pointing.active).toBe(false);
  });

  it('ignores readings without angles', async () => {
    const { win } = install({ absolute: true });
    const { store, pointing } = setup();
    await pointing.start();
    fire(win, 'deviceorientationabsolute', { alpha: null, beta: null, gamma: null });
    expect(store.getState().pointing.status).toBe('waiting');
  });
});
