import { describe, expect, it } from 'vitest';
import { wallToUtcCandidates } from '../place/zone';
import { DEG } from '../math/angles';
import {
  allPairKeys,
  balance,
  composeReading,
  READING_PLANETS,
  type ReadingInput,
  type ReadingPointId,
} from './reading';
import { READING_TEXT_EN as T } from './text/en';

const lon = (sign: number, deg = 15) => (sign * 30 + deg) * DEG;

/** A chart with every planet placed by sign and house. */
function chart(signs: Partial<Record<ReadingPointId, number>>, timeKnown = true): ReadingInput {
  const ids: ReadingPointId[] = [...READING_PLANETS, 'node'];
  return {
    points: ids.map((id, i) => ({
      id,
      lon: lon(signs[id] ?? i % 12, 3 + i * 2.3),
      retrograde: id === 'saturn' || id === 'node',
      house: timeKnown ? (i % 12) + 1 : null,
    })),
    ascendant: timeKnown ? lon(5, 10) : null,
    midheaven: timeKnown ? lon(2, 20) : null,
  };
}

describe('the reading library', () => {
  it('has a text for every placement, written out (no placeholders)', () => {
    const ids: ReadingPointId[] = [...READING_PLANETS, 'node'];
    for (const id of ids) {
      expect(T.inSign[id], id).toHaveLength(12);
      expect(T.inHouse[id], id).toHaveLength(12);
    }
    for (const list of [T.signs, T.houses, T.ascendant, T.midheaven]) expect(list).toHaveLength(12);
    expect(Object.keys(T.aspects).sort()).toEqual(allPairKeys().sort());
    const all = JSON.stringify(T);
    expect(all).not.toMatch(/TODO|lorem|\$\{|undefined/i);
  });

  it('names the right sign in each planet-in-sign text', () => {
    const names = [
      'Aries',
      'Taurus',
      'Gemini',
      'Cancer',
      'Leo',
      'Virgo',
      'Libra',
      'Scorpio',
      'Sagittarius',
      'Capricorn',
      'Aquarius',
      'Pisces',
    ];
    for (const id of [...READING_PLANETS, 'node'] as const)
      T.inSign[id].forEach((t, s) => expect(t, `${id} ${s}`).toContain(names[s]));
    T.ascendant.forEach((t, s) => expect(t).toContain(names[s]));
    T.midheaven.forEach((t, s) => expect(t).toContain(names[s]));
  });

  it('names the right house in each planet-in-house text', () => {
    const ord = [
      '1st',
      '2nd',
      '3rd',
      '4th',
      '5th',
      '6th',
      '7th',
      '8th',
      '9th',
      '10th',
      '11th',
      '12th',
    ];
    for (const id of [...READING_PLANETS, 'node'] as const)
      T.inHouse[id].forEach((t, h) => expect(t, `${id} ${h}`).toContain(`${ord[h]} house`));
  });

  it('makes no forecasts of health, death or fortune', () => {
    expect(JSON.stringify(T)).not.toMatch(
      /\b(you will|die|death|illness|disease|lottery|divorce)\b/i,
    );
  });
});

describe('composeReading', () => {
  it('is deterministic and covers each part of the chart', () => {
    const input = chart({ sun: 4, moon: 11 });
    const r = composeReading(input, T);
    expect(composeReading(input, T)).toEqual(r);
    expect(r.summary).toBe('Sun in Leo · Moon in Pisces · Virgo rising');
    const ids = r.sections.map((s) => s.id);
    expect(ids).toEqual([
      'overview',
      'sun',
      'moon',
      'ascendant',
      'mercury',
      'venus',
      'mars',
      'jupiter',
      'saturn',
      'generation',
      'direction',
      'aspects',
      'about',
    ]);
    const sun = r.sections.find((s) => s.id === 'sun')!;
    expect(sun.paragraphs.map((p) => p.label)).toEqual(['Sun in Leo', 'Sun in the 1st house']);
    expect(sun.paragraphs[0]!.text).toBe(T.inSign.sun[4]);
    const saturn = r.sections.find((s) => s.id === 'saturn')!;
    expect(saturn.paragraphs.at(-1)!.label).toBe('Saturn retrograde');
    // Virgo rising: Mercury rules the chart.
    expect(r.sections[0]!.paragraphs.some((p) => p.label === 'Chart ruler: Mercury')).toBe(true);
  });

  it('leaves out the angles and houses without a birth time, and says when the Moon changed sign', () => {
    const input = {
      ...chart({ sun: 0, moon: 2 }, false),
      signChanges: [{ id: 'moon' as const, from: 2, to: 3 }],
    };
    const r = composeReading(input, T);
    const ids = r.sections.map((s) => s.id);
    expect(ids).not.toContain('ascendant');
    expect(r.summary).toBe('Sun in Aries · Moon in Gemini');
    const moon = r.sections.find((s) => s.id === 'moon')!;
    expect(moon.paragraphs.map((p) => p.label)).toEqual(['Moon in Gemini', 'Or Moon in Cancer']);
    expect(JSON.stringify(r)).not.toMatch(/house\b(?!s)/);
    const moonAspects = r.sections
      .find((s) => s.id === 'aspects')
      ?.paragraphs.filter((p) => p.label?.includes('Moon'));
    for (const p of moonAspects ?? []) expect(p.text).toContain('may not hold');
  });

  it('counts elements and finds a stellium', () => {
    const input = chart({ sun: 0, moon: 4, mercury: 0, venus: 0, mars: 8, jupiter: 0 });
    const b = balance(input);
    expect(b.elements.fire).toBeGreaterThanOrEqual(6);
    const overview = composeReading(input, T).sections[0]!;
    expect(overview.paragraphs.map((p) => p.label)).toContain('Stellium in Aries');
    expect(overview.paragraphs.some((p) => p.label?.startsWith('Much fire'))).toBe(true);
  });

  it('describes at most twelve aspects, the tightest first', () => {
    const r = composeReading(chart({}), T);
    const asp = r.sections.find((s) => s.id === 'aspects');
    if (!asp) return;
    expect(asp.paragraphs.length).toBeLessThanOrEqual(12);
    const orbs = asp.paragraphs.map((p) => {
      const m = /(\d+)°(\d+)′$/.exec(p.label ?? '')!;
      return Number(m[1]) + Number(m[2]) / 60;
    });
    expect([...orbs].sort((a, b) => a - b)).toEqual(orbs);
  });
});

describe('wallToUtcCandidates', () => {
  it('converts an ordinary local time', () => {
    const t = wallToUtcCandidates(
      { year: 1990, month: 7, day: 14, hour: 15, minute: 30, second: 0 },
      'Europe/Paris',
    );
    expect(t.map((x) => new Date(x).toISOString())).toEqual(['1990-07-14T13:30:00.000Z']);
  });

  it('gives two instants in the repeated hour and none in the skipped one', () => {
    // New York: clocks fell back from 02:00 EDT to 01:00 EST on 2024-11-03 and sprang
    // forward from 02:00 to 03:00 on 2024-03-10.
    const repeated = wallToUtcCandidates(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30, second: 0 },
      'America/New_York',
    );
    expect(repeated.map((x) => new Date(x).toISOString())).toEqual([
      '2024-11-03T05:30:00.000Z',
      '2024-11-03T06:30:00.000Z',
    ]);
    expect(
      wallToUtcCandidates(
        { year: 2024, month: 3, day: 10, hour: 2, minute: 30, second: 0 },
        'America/New_York',
      ),
    ).toEqual([]);
  });

  it('works before 1970 and in zones with half hours', () => {
    const [t] = wallToUtcCandidates(
      { year: 1955, month: 1, day: 26, hour: 6, minute: 0, second: 0 },
      'Asia/Kolkata',
    );
    expect(new Date(t!).toISOString()).toBe('1955-01-26T00:30:00.000Z');
  });
});
