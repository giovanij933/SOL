import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { signOf } from '@/core/astrology';
import { composeReading } from '@/core/astrology/reading';
import { READING_TEXT_EN } from '@/core/astrology/text/en';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { birthMoment, readingChart, type BirthDetails } from './reading';

const eph = createEphemeris(getCatalog());
const opts = { zodiac: 'tropical', houses: 'placidus' } as const;
const london = { latDeg: 51.5074, lonDeg: -0.1278, timeZone: 'Europe/London' };

describe('birth readings', () => {
  it('reads the local clock in the birthplace’s zone, or an offset given instead', () => {
    const d: BirthDetails = {
      ...london,
      date: { year: 1990, month: 7, day: 14 },
      time: { hour: 15, minute: 30 },
    };
    const m = birthMoment(d);
    expect(m.ok && new Date(m.utcMs).toISOString()).toBe('1990-07-14T14:30:00.000Z');
    expect(m.ok && m.offsetSeconds).toBe(3600);
    const o = birthMoment({ ...d, offsetSeconds: 0 });
    expect(o.ok && new Date(o.utcMs).toISOString()).toBe('1990-07-14T15:30:00.000Z');
    const skipped = birthMoment({
      latDeg: 40.7,
      lonDeg: -74,
      timeZone: 'America/New_York',
      date: { year: 2024, month: 3, day: 10 },
      time: { hour: 2, minute: 30 },
    });
    expect(skipped.ok).toBe(false);
  });

  it('puts the Sun in Capricorn and the Moon in Scorpio at J2000 (2000-01-01 12:00 UT)', () => {
    const d: BirthDetails = {
      ...london,
      date: { year: 2000, month: 1, day: 1 },
      time: { hour: 12, minute: 0 },
    };
    const m = birthMoment(d);
    if (!m.ok) throw new Error('no moment');
    const { input } = readingChart(eph, d, m.utcMs, opts);
    const sign = (id: string) => signOf(input.points.find((p) => p.id === id)!.lon).sign;
    expect(sign('sun')).toBe(9);
    expect(sign('moon')).toBe(7);
    expect(input.ascendant).not.toBeNull();
    expect(input.points.every((p) => p.house !== null)).toBe(true);
  });

  it('without a time, has no angles or houses and notes the Moon’s change of sign', () => {
    let changes = 0;
    for (let day = 1; day <= 30; day++) {
      const d: BirthDetails = { ...london, date: { year: 2000, month: 1, day }, time: null };
      const m = birthMoment(d);
      if (!m.ok) throw new Error('no moment');
      const { input } = readingChart(eph, d, m.utcMs, opts);
      expect(input.ascendant).toBeNull();
      expect(input.points.every((p) => p.house === null)).toBe(true);
      const moonNoon = signOf(input.points.find((p) => p.id === 'moon')!.lon).sign;
      for (const c of input.signChanges ?? []) {
        if (c.id === 'moon') {
          changes++;
          expect(c.from).toBe(moonNoon);
          expect(Math.abs(((c.to - c.from + 12) % 12) - 6)).toBe(5); // the next or previous sign
        }
      }
    }
    // The Moon spends about 2.3 days in a sign: 12 to 14 changes in 30 days.
    expect(changes).toBeGreaterThanOrEqual(12);
    expect(changes).toBeLessThanOrEqual(14);
  });

  it('composes a reading for any birth from 1900 to 2100, with and without the time', () => {
    let seed = 20261220;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 60; i++) {
      const year = 1900 + Math.floor(rand() * 200);
      const d: BirthDetails = {
        latDeg: -60 + rand() * 120,
        lonDeg: -180 + rand() * 360,
        timeZone: 'UTC',
        date: { year, month: 1 + Math.floor(rand() * 12), day: 1 + Math.floor(rand() * 28) },
        time:
          i % 3 === 0 ? null : { hour: Math.floor(rand() * 24), minute: Math.floor(rand() * 60) },
      };
      const m = birthMoment(d);
      if (!m.ok) throw new Error('no moment');
      for (const houses of ['placidus', 'whole-sign', 'equal'] as const) {
        const { input } = readingChart(eph, d, m.utcMs, {
          zodiac: i % 2 ? 'sidereal' : 'tropical',
          houses,
        });
        const r = composeReading(input, READING_TEXT_EN);
        expect(r.sections.length).toBeGreaterThanOrEqual(9);
        expect(r.summary).toMatch(/^Sun in \w+ · Moon in \w+/);
      }
    }
  });
});
