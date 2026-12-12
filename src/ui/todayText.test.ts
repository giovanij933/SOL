import { describe, expect, it } from 'vitest';
import type { Night, PlanetReport, Visibility } from '@/events/today';
import {
  bestText,
  compass,
  duration,
  eventWhen,
  hm,
  longDate,
  opticalAid,
  shortDate,
  visibilityText,
} from './todayText';

const Z = 'Europe/Paris';
const t = (iso: string) => Date.parse(iso);

function planet(tonight: Visibility | null, hidden: PlanetReport['hidden'] = null): PlanetReport {
  return {
    body: 'mars',
    riseMs: null,
    transit: null,
    setMs: null,
    always: null,
    magnitude: 0,
    elongationDeg: 90,
    side: 'morning',
    constellation: 'Leo',
    tonight,
    hidden,
  };
}

describe('Today panel text', () => {
  it('gives local times to the nearest minute, and dates', () => {
    expect(hm(t('2026-12-11T07:33:29Z'), Z)).toBe('08:33');
    expect(hm(t('2026-12-11T07:33:30Z'), Z)).toBe('08:34');
    expect(hm(t('2026-12-11T22:59:45Z'), Z)).toBe('00:00');
    expect(hm(null, Z)).toBe('—');
    expect(longDate(t('2026-12-11T19:00:00Z'), Z)).toBe('Friday 11 December 2026');
    expect(shortDate(t('2026-12-17T05:42:00Z'), Z)).toBe('Thu 17 Dec');
    expect(shortDate(t('2027-02-06T15:59:00Z'), Z, true)).toBe('6 Feb 2027');
  });

  it('times an event as finely as it is known', () => {
    const at = (iso: string, precision: 'minute' | 'hour' | 'day') => ({
      timeMs: t(iso),
      precision,
    });
    expect(eventWhen(at('2026-12-17T05:42:20Z', 'minute'), Z)).toEqual({
      date: 'Thu 17 Dec',
      time: '06:42',
    });
    // A time that rounds into the next day takes that day's date.
    expect(eventWhen(at('2026-12-17T22:59:40Z', 'minute'), Z)).toEqual({
      date: 'Fri 18 Dec',
      time: '00:00',
    });
    expect(eventWhen(at('2027-01-01T17:09:00Z', 'hour'), Z)).toEqual({
      date: 'Fri 1 Jan',
      time: '≈ 18:00',
    });
    expect(eventWhen(at('2027-01-01T17:31:00Z', 'hour'), Z)).toEqual({
      date: 'Fri 1 Jan',
      time: '≈ 19:00',
    });
    expect(eventWhen(at('2027-01-01T22:45:00Z', 'hour'), Z)).toEqual({
      date: 'Sat 2 Jan',
      time: '≈ 00:00',
    });
    expect(eventWhen(at('2027-01-03T02:07:00Z', 'day'), Z)).toEqual({
      date: 'Sun 3 Jan',
      time: '',
    });
    expect(eventWhen(at('2027-08-02T09:01:14Z', 'minute'), Z, true)).toEqual({
      date: '2 Aug 2027',
      time: '11:01',
    });
  });

  it('sums up durations, directions and what a planet needs', () => {
    expect(duration(8 * 3600 + 20 * 60 + 10)).toBe('8 h 20 min');
    expect(duration(42 * 60)).toBe('42 min');
    expect(duration(24 * 3600)).toBe('24 h 00 min');
    expect([0, 44, 46, 180, 200, 337, 338, -10].map(compass)).toEqual([
      'N',
      'NE',
      'NE',
      'S',
      'S',
      'NW',
      'N',
      'N',
    ]);
    expect([-4.8, 5.0, 5.7, 7.9, 13.9].map(opticalAid)).toEqual([
      '',
      '',
      'binoculars',
      'binoculars',
      'telescope',
    ]);
  });

  it('says when a planet can be seen tonight, or why not', () => {
    const night: Night = {
      kind: 'dark',
      startMs: t('2026-12-11T16:30:00Z'),
      endMs: t('2026-12-12T06:57:00Z'),
    };
    const best = { timeMs: t('2026-12-12T05:03:00Z'), altDeg: 53.4, azDeg: 181 };
    const span = (a: number, b: number) => ({ startMs: a, endMs: b });
    const say = (spans: { startMs: number; endMs: number }[]) =>
      visibilityText(planet({ spans, best }), night, Z);
    const { startMs: dusk, endMs: dawn } = night;
    expect(say([span(dusk, dawn)])).toBe('All night');
    expect(say([span(dusk, t('2026-12-12T00:35:00Z'))])).toBe('From dusk until 01:35');
    expect(say([span(t('2026-12-11T22:36:00Z'), dawn)])).toBe('From 23:36 until dawn');
    expect(say([span(t('2026-12-11T21:10:00Z'), t('2026-12-12T02:40:00Z'))])).toBe(
      '22:10 to 03:40',
    );
    expect(
      say([span(dusk, t('2026-12-11T19:10:00Z')), span(t('2026-12-12T03:30:00Z'), dawn)]),
    ).toBe('From dusk until 20:10; from 04:30 until dawn');
    expect(bestText(planet({ spans: [span(dusk, dawn)], best }), Z)).toBe('highest 53° S at 06:03');

    const polar: Night = { kind: 'polar', startMs: dusk, endMs: dawn };
    expect(visibilityText(planet({ spans: [span(dusk, dawn)], best }), polar, Z)).toBe('All day');
    expect(visibilityText(planet(null, 'glare'), night, Z)).toBe('Too close to the Sun');
    expect(visibilityText(planet(null, 'no-darkness'), night, Z)).toBe('No dark sky tonight');
    expect(visibilityText(planet(null, 'below'), night, Z)).toBe('Stays below the horizon');
    expect(visibilityText(planet(null, 'daylight'), night, Z)).toBe('Up only in daylight');
  });
});
