import { describe, expect, it } from 'vitest';
import { wallTime } from '@/core/place/zone';
import { Instant } from '@/core/time';
import { quarters } from './moon';
import { horizontal, nextTransit, nextTwilight } from './sky';
import {
  daylightSeconds,
  GLARE_DEG,
  localDay,
  MOON_NEAR_DEG,
  nightOf,
  PLANETS_NEAR_DEG,
  skyEvents,
  TODAY_PLANETS,
  todayReport,
  visibility,
  VISIBLE_MIN_ALT_DEG,
  type Night,
  type RiseSet,
} from './today';

const PARIS = { latDeg: 48.8566, lonDeg: 2.3522, heightM: 35 };
const TROMSO = { latDeg: 69.6496, lonDeg: 18.956, heightM: 10 };
const LONGYEARBYEN = { latDeg: 78.2232, lonDeg: 15.6267, heightM: 10 };
const MCMURDO = { latDeg: -77.846, lonDeg: 166.676, heightM: 10 };
const SYDNEY = { latDeg: -33.8688, lonDeg: 151.2093, heightM: 10 };
const QUITO = { latDeg: -0.1807, lonDeg: -78.4678, heightM: 2850 };
const ROME = { latDeg: 41.9028, lonDeg: 12.4964, heightM: 20 };
const VALENCIA = { latDeg: 39.4699, lonDeg: -0.3763, heightM: 10 };

const t = (iso: string) => Date.parse(iso);
const H = 3_600_000;
/** Sampling step of `visibility` (5 min): best times are good to one step. */
const STEP_MS = 5 * 60_000;
const altAt = (body: Parameters<typeof horizontal>[0], o: typeof PARIS, ms: number) =>
  horizontal(body, o, Instant.fromUnixMs(ms)).altDeg;

describe('the local day', () => {
  it('is the calendar day in the place’s zone, 23 or 25 hours long when clocks change', () => {
    expect(localDay(t('2026-12-11T19:00:00Z'), 'Europe/Paris')).toEqual({
      startMs: t('2026-12-10T23:00:00Z'),
      endMs: t('2026-12-11T23:00:00Z'),
    });
    // 01:30 UTC on 12 December is still 11 December in New York.
    expect(localDay(t('2026-12-12T01:30:00Z'), 'America/New_York').startMs).toBe(
      t('2026-12-11T05:00:00Z'),
    );
    const spring = localDay(t('2026-03-29T12:00:00Z'), 'Europe/Paris');
    const autumn = localDay(t('2026-10-25T12:00:00Z'), 'Europe/Paris');
    expect(spring.endMs - spring.startMs).toBe(23 * H);
    expect(autumn.endMs - autumn.startMs).toBe(25 * H);
  });

  it('counts the time above the horizon from the first rise and set', () => {
    const day = { startMs: 0, endMs: 24 * H };
    const rs = (riseMs: number | null, setMs: number | null, always: RiseSet['always'] = null) => ({
      riseMs,
      setMs,
      transit: null,
      always,
    });
    expect(daylightSeconds(rs(8 * H, 17 * H), day)).toBe(9 * 3600);
    // Up at midnight, sets at 01:00, rises again at 02:00 (near the polar circles).
    expect(daylightSeconds(rs(2 * H, 1 * H), day)).toBe(23 * 3600);
    expect(daylightSeconds(rs(20 * H, null), day)).toBe(4 * 3600);
    expect(daylightSeconds(rs(null, 3 * H), day)).toBe(3 * 3600);
    expect(daylightSeconds(rs(null, null, 'up'), day)).toBe(24 * 3600);
    expect(daylightSeconds(rs(null, null, 'down'), day)).toBe(0);
  });
});

describe('the night', () => {
  const night = (o: typeof PARIS, iso: string, zone: string): Night =>
    nightOf(o, t(iso), localDay(t(iso), zone));

  it('runs from civil dusk to civil dawn: the night under way, or else the next', () => {
    const dusk = nextTwilight(PARIS, Instant.fromIso('2026-12-11T12:00:00Z'), 'dusk', 'civil')!;
    const dawn = nextTwilight(PARIS, Instant.fromIso('2026-12-12T00:00:00Z'), 'dawn', 'civil')!;
    // In the morning, in the evening, and after midnight: the same night (to the second:
    // the searches start from different instants).
    for (const iso of ['2026-12-11T09:00:00Z', '2026-12-11T19:00:00Z', '2026-12-12T02:00:00Z']) {
      const n = night(PARIS, iso, 'Europe/Paris');
      expect(n.kind).toBe('dark');
      expect(n.startMs).toBeCloseTo(dusk.toUnixMs(), -3);
      expect(n.endMs).toBeCloseTo(dawn.toUnixMs(), -3);
    }
    // Once dawn has come, the next night.
    const next = night(PARIS, '2026-12-12T07:30:00Z', 'Europe/Paris');
    expect(next.startMs).toBeGreaterThan(t('2026-12-12T16:00:00Z'));
    expect(next.endMs).toBeGreaterThan(t('2026-12-13T06:00:00Z'));
  });

  it('fills the local day in the polar night, and is empty when the Sun stays up', () => {
    const polar = night(LONGYEARBYEN, '2026-12-21T12:00:00Z', 'Arctic/Longyearbyen');
    expect(polar).toEqual({
      kind: 'polar',
      ...localDay(t('2026-12-21T12:00:00Z'), 'Arctic/Longyearbyen'),
    });
    // The midnight Sun, and a white night on Svalbard in April (the Sun never 6° down).
    expect(night(TROMSO, '2026-06-21T12:00:00Z', 'Europe/Oslo').kind).toBe('light');
    expect(night(LONGYEARBYEN, '2026-04-25T12:00:00Z', 'Arctic/Longyearbyen').kind).toBe('light');
    // Tromsø in December: civil twilight at noon, so a night of more than 19 hours.
    const long = night(TROMSO, '2026-12-21T12:00:00Z', 'Europe/Oslo');
    expect(long.kind).toBe('dark');
    expect(long.endMs - long.startMs).toBeGreaterThan(19 * H);
  });
});

describe('when a planet can be seen', () => {
  it('a planet at opposition is up all night, and highest when it culminates', () => {
    // Jupiter at opposition, 10 January 2026.
    const at = t('2026-01-10T20:00:00Z');
    const n = nightOf(PARIS, at, localDay(at, 'Europe/Paris'));
    const v = visibility('jupiter', PARIS, n)!;
    expect(v.spans).toEqual([{ startMs: n.startMs, endMs: n.endMs }]);
    const tr = nextTransit('jupiter', PARIS, Instant.fromUnixMs(n.startMs));
    expect(Math.abs(v.best.timeMs - tr.time.toUnixMs())).toBeLessThanOrEqual(STEP_MS);
    expect(v.best.altDeg).toBeCloseTo(tr.altDeg, 1);
  });

  it('Venus at greatest eastern elongation is an evening object, low in the south-west', () => {
    // Greatest eastern elongation, 10 January 2025 (47°).
    const at = t('2025-01-10T18:00:00Z');
    const n = nightOf(PARIS, at, localDay(at, 'Europe/Paris'));
    const v = visibility('venus', PARIS, n)!;
    expect(v.spans).toHaveLength(1);
    const [span] = v.spans;
    expect(span!.startMs).toBe(n.startMs);
    expect(altAt('venus', PARIS, span!.endMs)).toBeCloseTo(VISIBLE_MIN_ALT_DEG, 1);
    // Down by 21:30 local time, three to four hours after sunset.
    expect(span!.endMs).toBeLessThan(t('2025-01-10T20:30:00Z'));
    expect(v.best.timeMs).toBe(n.startMs);
    expect(v.best.azDeg).toBeGreaterThan(180);
    expect(v.best.azDeg).toBeLessThan(270);
  });

  it('spans start and end at the night’s ends or where the planet passes 5°', () => {
    const cases: [typeof PARIS, string, string][] = [
      [PARIS, '2026-12-11T19:00:00Z', 'Europe/Paris'],
      [SYDNEY, '2026-07-01T10:00:00Z', 'Australia/Sydney'],
      [TROMSO, '2026-12-21T12:00:00Z', 'Europe/Oslo'],
      [LONGYEARBYEN, '2026-12-21T12:00:00Z', 'Arctic/Longyearbyen'],
    ];
    let spans = 0;
    for (const [o, iso, zone] of cases) {
      const n = nightOf(o, t(iso), localDay(t(iso), zone));
      for (const p of TODAY_PLANETS) {
        const v = visibility(p, o, n);
        if (!v) continue;
        let last = -Infinity;
        for (const s of v.spans) {
          spans++;
          expect(s.startMs).toBeGreaterThanOrEqual(Math.max(n.startMs, last));
          expect(s.endMs).toBeGreaterThan(s.startMs);
          expect(s.endMs).toBeLessThanOrEqual(n.endMs);
          for (const edge of [s.startMs, s.endMs]) {
            if (edge === n.startMs || edge === n.endMs) continue;
            expect(altAt(p, o, edge)).toBeCloseTo(VISIBLE_MIN_ALT_DEG, 1);
          }
          last = s.endMs;
        }
        expect(v.best.altDeg).toBeGreaterThanOrEqual(VISIBLE_MIN_ALT_DEG);
        expect(v.best.altDeg).toBeCloseTo(altAt(p, o, v.best.timeMs), 6);
      }
    }
    expect(spans).toBeGreaterThan(12);
  });
});

describe('the report', () => {
  const paris = todayReport({
    observer: PARIS,
    timeZone: 'Europe/Paris',
    atMs: t('2026-12-11T19:00:00Z'),
    aheadDays: 30,
  });

  it('holds the day’s Sun and Moon, the night and the planets in order', () => {
    expect(paris.day).toEqual(localDay(t('2026-12-11T19:00:00Z'), 'Europe/Paris'));
    const { sun } = paris;
    expect(sun.riseMs).not.toBeNull();
    expect(sun.setMs! - sun.riseMs!).toBeCloseTo(sun.daylightS * 1000, -1);
    // Twilights nest around the day: astronomical outside nautical outside civil.
    const tw = sun.twilight;
    expect(tw.astronomical.dawnMs!).toBeLessThan(tw.nautical.dawnMs!);
    expect(tw.nautical.dawnMs!).toBeLessThan(tw.civil.dawnMs!);
    expect(tw.civil.dawnMs!).toBeLessThan(sun.riseMs!);
    expect(sun.setMs!).toBeLessThan(tw.civil.duskMs!);
    expect(tw.civil.duskMs!).toBeLessThan(tw.nautical.duskMs!);
    expect(tw.nautical.duskMs!).toBeLessThan(tw.astronomical.duskMs!);
    expect(paris.night.startMs).toBeCloseTo(tw.civil.duskMs!, -3);
    expect(paris.planets.map((p) => p.body)).toEqual(TODAY_PLANETS);
    // Two days after the new Moon of 9 December.
    expect(paris.moon.phase.name).toBe('Waxing crescent');
  });

  it('names the constellation each body stands in: on 11 December, the Sun is in Ophiuchus', () => {
    // The Sun crosses Ophiuchus from about 29 November to 17 December, in the sign of
    // Sagittarius (core/astrology/zodiac.ts).
    expect(paris.constellations.sun).toBe('Ophiuchus');
    expect(Object.keys(paris.constellations)).toHaveLength(10);
  });

  it('says why a planet cannot be seen', () => {
    const mercury = paris.planets.find((p) => p.body === 'mercury')!;
    expect(mercury.elongationDeg).toBeLessThan(GLARE_DEG);
    expect(mercury.hidden).toBe('glare');
    for (const p of paris.planets) expect(p.hidden === null).toBe(p.tonight !== null);

    const summer = todayReport({
      observer: TROMSO,
      timeZone: 'Europe/Oslo',
      atMs: t('2026-06-21T12:00:00Z'),
      aheadDays: 1,
    });
    expect(summer.planets.every((p) => p.hidden === 'no-darkness')).toBe(true);

    // McMurdo in the polar night: Jupiter, in Leo, never climbs above the horizon.
    const antarctic = todayReport({
      observer: MCMURDO,
      timeZone: 'Antarctica/McMurdo',
      atMs: t('2027-06-15T12:00:00Z'),
      aheadDays: 1,
    });
    expect(antarctic.night.kind).toBe('polar');
    const jupiter = antarctic.planets.find((p) => p.body === 'jupiter')!;
    expect(jupiter.elongationDeg).toBeGreaterThan(GLARE_DEG);
    expect(jupiter.transit!.altDeg).toBeLessThan(VISIBLE_MIN_ALT_DEG);
    expect(jupiter.hidden).toBe('below');
  });

  it('names the constellation a planet is in', () => {
    // Widely reported: Mars at its 2018 opposition in Capricornus, Saturn at its 2023
    // opposition in Aquarius, Jupiter at its 2023 opposition in Aries.
    const where = (iso: string, body: string) =>
      todayReport({ observer: PARIS, timeZone: 'UTC', atMs: t(iso), aheadDays: 1 }).planets.find(
        (p) => p.body === body,
      )!.constellation;
    expect(where('2018-07-27T05:00:00Z', 'mars')).toBe('Capricornus');
    expect(where('2023-08-27T08:00:00Z', 'saturn')).toBe('Aquarius');
    expect(where('2023-11-03T05:00:00Z', 'jupiter')).toBe('Aries');
  });
});

describe('events', () => {
  const from = Instant.fromIso('2026-12-11T19:00:00Z');
  const to = from.plusDays(30);
  const events = skyEvents(PARIS, from, to);

  it('lists the month ahead in order, within the window', () => {
    const times = events.map((e) => e.timeMs);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const ms of times) {
      expect(ms).toBeGreaterThanOrEqual(from.toUnixMs());
      expect(ms).toBeLessThan(to.toUnixMs());
    }
    // Every quarter in the window, at the engine's (USNO-tested) instant.
    const phases = events.filter((e) => e.kind === 'phase').map((e) => [e.title, e.timeMs]);
    expect(phases).toEqual(
      quarters(from, to).map((q) => [
        ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'][q.quarter],
        q.time.toUnixMs(),
      ]),
    );
    const titles = events.map((e) => e.title);
    expect(titles).toContain('December solstice');
    expect(titles).toContain('Earth at perihelion');
    expect(titles).toContain('Venus at greatest elongation');
    // Timed no more finely than they are known: Earth's perihelion to the day.
    const precision = (title: string) => events.find((e) => e.title === title)!.precision;
    expect(precision('Full Moon')).toBe('minute');
    expect(precision('Venus at greatest elongation')).toBe('hour');
    expect(precision('Earth at perihelion')).toBe('day');
  });

  it('finds close passes, but none in the Sun’s glare', () => {
    // Venus passed 0.5° from Jupiter on 1–2 March 2023; Saturn was behind the Sun
    // (conjunction 16 February), so the Moon's pass near it on the 19th is left out.
    const feb = skyEvents(
      PARIS,
      Instant.fromIso('2023-02-15T00:00:00Z'),
      Instant.fromIso('2023-03-15T00:00:00Z'),
    );
    const pair = feb.find((e) => e.title === 'Venus near Jupiter')!;
    expect(new Date(pair.timeMs).toISOString().slice(0, 10)).toMatch(/2023-03-0[12]/);
    expect(pair.detail).toBe('0.5° apart');
    expect(feb.some((e) => e.title === 'Saturn in conjunction with the Sun')).toBe(true);
    expect(feb.some((e) => e.title === 'Moon near Saturn')).toBe(false);
    for (const e of [...feb, ...events]) {
      const sep = Number.parseFloat(e.detail);
      if (e.kind === 'moon-near') expect(sep).toBeLessThan(MOON_NEAR_DEG);
      if (e.kind === 'planets-near') expect(sep).toBeLessThan(PLANETS_NEAR_DEG);
    }
  });

  it('words the seasons for the hemisphere', () => {
    const solstice = (o: typeof PARIS) =>
      skyEvents(o, from, to).find((e) => e.title === 'December solstice')!.detail;
    expect(solstice(PARIS)).toBe('Shortest day of the year');
    expect(solstice(SYDNEY)).toBe('Longest day of the year');
    expect(solstice(QUITO)).toBe('');
  });
});

describe('eclipses', () => {
  const report = (o: typeof PARIS, iso: string) =>
    todayReport({ observer: o, timeZone: 'UTC', atMs: t(iso), aheadDays: 1 });
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  it('lists the next ones, and the next seen from the place when that is not one', () => {
    // NASA: annular solar 2027-02-06 (South America, Africa), penumbral lunar 2027-02-20,
    // total solar 2027-08-02 (Spain, North Africa, Egypt: partial from Paris).
    const list = report(PARIS, '2026-12-11T19:00:00Z').eclipses;
    expect(list.map((e) => [day(e.timeMs), e.title, e.visibleHere])).toEqual([
      ['2027-02-06', 'Annular solar eclipse', false],
      ['2027-02-20', 'Penumbral lunar eclipse', true],
      ['2027-08-02', 'Total solar eclipse', true],
    ]);
    expect(list[0]!.detail).toBe('Not seen from here');
    expect(list[2]!.detail).toMatch(/^Partial from here: \d+% of the Sun covered$/);

    // The total lunar eclipse of 3 March 2026 peaks at 11:33 UTC, by day in Paris; the
    // partial one of 28 August 2026 is seen before dawn.
    const lunar = report(PARIS, '2026-02-01T00:00:00Z').eclipses.filter(
      (e) => e.kind === 'lunar-eclipse',
    );
    expect(lunar.map((e) => [day(e.timeMs), e.title, e.visibleHere])).toEqual([
      ['2026-03-03', 'Total lunar eclipse', false],
      ['2026-08-28', 'Partial lunar eclipse', true],
    ]);
    expect(lunar[0]!.detail).toBe('Not seen from here: the Moon is below the horizon');
  });

  it('says how a solar eclipse looks from the place, setting Sun included', () => {
    // 12 August 2026: total in Valencia, the Sun low; in Rome it sets before mid-eclipse.
    const valencia = report(VALENCIA, '2026-08-01T00:00:00Z').eclipses[0]!;
    expect(valencia.title).toBe('Total solar eclipse');
    expect(valencia.detail).toBe('Total from here');
    const rome = report(ROME, '2026-08-01T00:00:00Z').eclipses[0]!;
    expect(rome.detail).toMatch(
      /^Partial from here: \d+% of the Sun covered; the Sun sets during it$/,
    );
  });
});

it('formats nothing in a zone it was not given', () => {
  // The report is in Unix ms; the zone only bounds the local day.
  const r = todayReport({
    observer: PARIS,
    timeZone: 'Asia/Tokyo',
    atMs: t('2026-12-11T19:00:00Z'),
    aheadDays: 1,
  });
  expect(wallTime(r.day.startMs, 'Asia/Tokyo')).toMatchObject({ day: 12, hour: 0, minute: 0 });
});
