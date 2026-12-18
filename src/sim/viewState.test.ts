import { describe, expect, it } from 'vitest';
import { Instant } from '@/core/time';
import { CLOCK_RANGE } from './clock';
import { DEFAULT_SETTINGS } from './store';
import {
  applyLayers,
  decodeView,
  encodeView,
  formatQuery,
  formatTime,
  layersOf,
  mergeView,
  zoneFromLongitude,
  type ViewState,
} from './viewState';

const q = (s: string) => new URLSearchParams(s);

describe('view state links', () => {
  it('writes a view in a fixed order, the camera in space and the look in the sky', () => {
    const space: ViewState = {
      instant: Instant.fromIso('2024-04-08T18:42:00Z'),
      rate: 60,
      paused: true,
      focus: 'earth',
      mode: 'lock',
      scale: 'true',
      view: { azDeg: -60, elDeg: 18.5, altitudeKm: 24500, tiltDeg: 0 },
      look: { azDeg: 200, altDeg: 60, fovDeg: 30 },
      layers: { grid: true, belts: false, orbits: true },
    };
    expect(encodeView(space).toString()).toBe(
      't=2024-04-08T18%3A42%3A00Z&rate=60&paused=1&focus=earth&mode=lock&scale=true' +
        '&view=300%2C18.5%2C24500&show=grid&hide=belts',
    );
    const sky = encodeView({ ...space, mode: 'sky', place: dallas() });
    expect(sky.get('look')).toBe('200,60,30');
    expect(sky.get('view')).toBeNull();
    expect(sky.get('at')).toBe('32.7767,-96.797');
    expect(sky.get('tz')).toBe('America/Chicago');
  });

  it('reads back what it writes', () => {
    const state: ViewState = {
      instant: Instant.fromIso('1997-03-30T20:30:15.250Z'),
      rate: -86400,
      paused: false,
      focus: 'hale-bopp',
      mode: 'orbit',
      scale: 'readable',
      view: { azDeg: 123.456789, elDeg: -12.3456789, altitudeKm: 3.21e7, tiltDeg: 12.5 },
      place: { ...dallas(), heightM: 139 },
      layers: { constellations: false },
    };
    const { state: back, problems } = decodeView(encodeView(state));
    expect(problems).toEqual([]);
    expect(back.instant!.toUnixMs()).toBe(state.instant!.toUnixMs());
    expect(back.rate).toBe(-86400);
    expect(back.paused).toBeUndefined();
    expect(back.focus).toBe('hale-bopp');
    expect(back.mode).toBe('orbit');
    expect(back.scale).toBe('readable');
    expect(back.view!.azDeg).toBeCloseTo(123.456789, 1);
    expect(back.view!.elDeg).toBeCloseTo(-12.3456789, 1);
    expect(back.view!.altitudeKm / 3.21e7).toBeCloseTo(1, 5);
    expect(back.view!.tiltDeg).toBe(12.5);
    expect(back.place).toEqual({ ...dallas(), heightM: 139 });
    expect(back.layers).toEqual({ constellations: false });
  });

  it('keeps the camera within a thousandth of its altitude, from 1 m to 100 AU', () => {
    for (const R of [1737.4, 6378.137, 71_492, 695_700]) {
      for (const altitudeKm of [1e-3, 0.4, 400, 24_500, 1.5e9]) {
        const view = { azDeg: 37.123456789123, elDeg: -21.987654321987, altitudeKm, tiltDeg: 0 };
        const back = decodeView(encodeView({ mode: 'orbit', view })).state.view!;
        const at = (v: typeof view) => {
          const r = R + v.altitudeKm;
          const az = (v.azDeg * Math.PI) / 180;
          const el = (v.elDeg * Math.PI) / 180;
          return [
            r * Math.cos(el) * Math.cos(az),
            r * Math.cos(el) * Math.sin(az),
            r * Math.sin(el),
          ];
        };
        const a = at(view);
        const b = at(back);
        const moved = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
        expect(moved, `R ${R} km, ${altitudeKm} km up`).toBeLessThan(1e-3 * altitudeKm);
      }
    }
  });

  it('a live view has no time, and time at the normal rate writes no rate', () => {
    const p = encodeView({ focus: 'mars', mode: 'orbit', scale: 'readable' });
    expect(p.get('t')).toBeNull();
    expect(p.get('rate')).toBeNull();
    expect(p.get('paused')).toBeNull();
    expect(encodeView({ rate: 1 }).toString()).toBe('');
  });

  it('reads the links of earlier versions', () => {
    const { state, problems } = decodeView(
      q('?gl=1&debug=1&t=2026-12-13T12:00:00Z&focus=mercury&scale=true&mode=track'),
    );
    expect(problems).toEqual([]);
    expect(formatTime(state.instant!)).toBe('2026-12-13T12:00:00Z');
    expect(state.focus).toBe('mercury');
    expect(state.scale).toBe('true');
    expect(state.mode).toBe('track');
  });

  it('drops a bad parameter with a note and keeps the rest', () => {
    const { state, problems } = decodeView(
      q(
        't=yesterday&rate=fast&paused=maybe&focus=../../x&mode=fly&scale=huge&view=1,2' +
          '&look=a,b&at=95,10&show=planets&focus=mars',
      ),
    );
    expect(problems).toHaveLength(10);
    expect(state).toEqual({});
    const partly = decodeView(q('focus=mars&view=10,20,-5&mode=orbit'));
    expect(partly.state).toEqual({ focus: 'mars', mode: 'orbit' });
    expect(partly.problems).toHaveLength(1);
  });

  it('reads times as UTC unless they say otherwise', () => {
    const t = (s: string) => decodeView(q(`t=${encodeURIComponent(s)}`)).state.instant;
    const ms = (s: string) => t(s)!.toUnixMs();
    expect(ms('2024-04-08')).toBe(Date.UTC(2024, 3, 8));
    expect(ms('2024-04-08T18:42')).toBe(Date.UTC(2024, 3, 8, 18, 42));
    expect(ms('2024-04-08T13:42:00-05:00')).toBe(Date.UTC(2024, 3, 8, 18, 42));
    expect(ms('2024-04-08T20:42:00+0200')).toBe(Date.UTC(2024, 3, 8, 18, 42));
    expect(ms('2024-04-08T18:42:00.123456Z')).toBe(Date.UTC(2024, 3, 8, 18, 42, 0, 123));
    // An unescaped '+' arrives as a space.
    expect(decodeView(q('t=2024-04-08T20:42:00+02:00')).state.instant!.toUnixMs()).toBe(
      Date.UTC(2024, 3, 8, 18, 42),
    );
    expect(t('1066-10-14T12:00:00Z')).toBe(CLOCK_RANGE.min);
    expect(t('2999-01-01T00:00:00Z')).toBe(CLOCK_RANGE.max);
    expect(t('2024-04-08 18:42')).toBeUndefined();
    expect(t('2024-13-45T99:00:00Z')).toBeUndefined();
  });

  it('writes milliseconds only when the moment has them', () => {
    expect(formatTime(Instant.fromIso('2024-04-08T18:42:00Z'))).toBe('2024-04-08T18:42:00Z');
    expect(formatTime(Instant.fromIso('2024-04-08T18:42:00.5Z'))).toBe('2024-04-08T18:42:00.500Z');
  });

  it('a place without a usable zone follows the Sun', () => {
    expect(zoneFromLongitude(-96.8)).toBe('Etc/GMT+6');
    expect(zoneFromLongitude(139.7)).toBe('Etc/GMT-9');
    expect(zoneFromLongitude(-7)).toBe('UTC');
    expect(zoneFromLongitude(180)).toBe('Etc/GMT-12');
    const none = decodeView(q('at=32.7767,-96.797'));
    expect(none.state.place?.timeZone).toBe('Etc/GMT+6');
    expect(none.problems).toEqual([]);
    const bad = decodeView(q('at=35.68,139.69&tz=Mars/Olympus_Mons'));
    expect(bad.state.place?.timeZone).toBe('Etc/GMT-9');
    expect(bad.problems).toHaveLength(1);
    expect(decodeView(q('at=32,-96,12000')).state.place).toBeUndefined();
  });

  it('clamps a camera or a look out of range instead of dropping it', () => {
    const { state } = decodeView(q('view=-90,95,1e15,200&look=400,-100,500'));
    expect(state.view).toEqual({ azDeg: 270, elDeg: 89.999, altitudeKm: 1e11, tiltDeg: 95 });
    expect(state.look).toEqual({ azDeg: 40, altDeg: -90, fovDeg: 120 });
  });

  it('layers: a link names only what differs from the defaults', () => {
    const settings = { ...DEFAULT_SETTINGS, showGrid: true, showOrbits: false };
    expect(layersOf(settings)).toEqual({ grid: true, orbits: false });
    expect(layersOf(DEFAULT_SETTINGS)).toEqual({});
    // Applying a link's layers resets the others to their defaults.
    const applied = applyLayers({ ...settings, unitSystem: 'imperial' }, { belts: false });
    expect(applied).toEqual({ ...DEFAULT_SETTINGS, unitSystem: 'imperial', showBelts: false });
    expect(decodeView(q('show=grid,labels&hide=belts')).state.layers).toEqual({
      grid: true,
      labels: true,
      belts: false,
    });
  });

  it('the chart: its tab open with a zodiac and a house system', () => {
    const v = decodeView(q('show=zodiac&chart=sidereal,whole-sign'));
    expect(v.problems).toEqual([]);
    expect(v.state.chart).toEqual({ zodiac: 'sidereal', houses: 'whole-sign' });
    expect(v.state.layers).toEqual({ zodiac: true });
    expect(encodeView(v.state).toString()).toBe('show=zodiac&chart=sidereal%2Cwhole-sign');
    // Houses default to Placidus; a bad value is dropped with a note.
    expect(decodeView(q('chart=tropical')).state.chart).toEqual({
      zodiac: 'tropical',
      houses: 'placidus',
    });
    const bad = decodeView(q('chart=lunar,koch'));
    expect(bad.state.chart).toBeUndefined();
    expect(bad.problems).toHaveLength(1);
  });

  it('keeps the parameters that are not the view’s', () => {
    const merged = mergeView(q('t=2024-04-08T18:42:00Z&focus=sun'), q('gl=1&focus=earth&debug=1'));
    expect(formatQuery(merged)).toBe('t=2024-04-08T18:42:00Z&focus=sun&gl=1&debug=1');
  });

  it('writes a link people can read, which reads back the same', () => {
    const view = encodeView({
      instant: Instant.fromUnixMs(Date.UTC(2020, 11, 21, 16, 30)),
      paused: true,
      focus: 'jupiter',
      mode: 'sky',
      look: { azDeg: 225.65, altDeg: 13.6, fovDeg: 1.5 },
      place: { latDeg: 41.8933, lonDeg: 12.4829, heightM: 0, timeZone: 'Etc/GMT+5' },
    });
    expect(formatQuery(view)).toBe(
      't=2020-12-21T16:30:00Z&paused=1&focus=jupiter&mode=sky&look=225.65,13.6,1.5' +
        '&at=41.8933,12.4829&tz=Etc/GMT%2B5',
    );
    // Whatever a parameter holds comes back as it was.
    const odd = new URLSearchParams();
    for (const v of ['a+b', 'a b', 'x&y=z', '#1', '100%', 'é/ü:@,', 'Etc/GMT+5'])
      odd.append('k', v);
    expect([...q(formatQuery(odd))]).toEqual([...odd]);
    expect([...q(formatQuery(view))]).toEqual([...view]);
  });
});

function dallas() {
  return { latDeg: 32.7767, lonDeg: -96.797, heightM: 0, timeZone: 'America/Chicago' };
}
