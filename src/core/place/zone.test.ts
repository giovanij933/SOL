import { describe, expect, it } from 'vitest';
import {
  addDays,
  canonicalZone,
  civilDate,
  formatUtcOffset,
  isTimeZone,
  startOfDay,
  wallAsUtcMs,
  wallTime,
  zoneOffsetSeconds,
} from './zone';

const utc = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

describe('time-zone offsets', () => {
  it('follows daylight-saving time', () => {
    expect(zoneOffsetSeconds(utc('2026-01-15T12:00:00Z'), 'Europe/London')).toBe(0);
    expect(zoneOffsetSeconds(utc('2026-07-15T12:00:00Z'), 'Europe/London')).toBe(3600);
    expect(zoneOffsetSeconds(utc('2026-01-15T12:00:00Z'), 'America/New_York')).toBe(-5 * 3600);
    expect(zoneOffsetSeconds(utc('2026-07-15T12:00:00Z'), 'Australia/Sydney')).toBe(10 * 3600);
    expect(zoneOffsetSeconds(utc('2026-01-15T12:00:00Z'), 'Australia/Sydney')).toBe(11 * 3600);
  });

  it('handles half- and quarter-hour zones', () => {
    expect(zoneOffsetSeconds(utc('2026-06-01T00:00:00Z'), 'Asia/Kolkata')).toBe(19800);
    expect(zoneOffsetSeconds(utc('2026-06-01T00:00:00Z'), 'Asia/Kathmandu')).toBe(20700);
    expect(zoneOffsetSeconds(utc('2026-01-01T00:00:00Z'), 'America/St_Johns')).toBe(-12600);
  });

  it('switches at the transition second', () => {
    // Europe: clocks go forward at 01:00 UTC on the last Sunday of March.
    expect(zoneOffsetSeconds(utc('2026-03-29T00:59:59Z'), 'Europe/Paris')).toBe(3600);
    expect(zoneOffsetSeconds(utc('2026-03-29T01:00:00Z'), 'Europe/Paris')).toBe(7200);
  });

  it('keeps local mean time to the second (London before 1847: −0:01:15)', () => {
    expect(zoneOffsetSeconds(utc('1600-01-01T00:00:00Z'), 'Europe/London')).toBe(-75);
  });
});

describe('wall-clock readings', () => {
  it('reads the local date and time', () => {
    expect(wallTime(utc('2026-12-31T23:30:00Z'), 'Asia/Tokyo')).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 8,
      minute: 30,
      second: 0,
    });
    expect(civilDate(utc('2026-12-31T23:30:00Z'), 'America/Los_Angeles')).toEqual({
      year: 2026,
      month: 12,
      day: 31,
    });
  });

  it('uses astronomical years before the common era', () => {
    const ms = wallAsUtcMs({ year: -500, month: 3, day: 1, hour: 6 });
    expect(wallTime(ms, 'UTC')).toEqual({
      year: -500,
      month: 3,
      day: 1,
      hour: 6,
      minute: 0,
      second: 0,
    });
    expect(wallTime(wallAsUtcMs({ year: 0, month: 1, day: 1 }), 'UTC').year).toBe(0);
    // Years 0–99 are not shifted to 1900–1999 as Date.UTC would.
    expect(new Date(wallAsUtcMs({ year: 45, month: 6, day: 1 })).getUTCFullYear()).toBe(45);
  });

  it('adds days across months, years and leap days', () => {
    expect(addDays({ year: 2028, month: 2, day: 28 }, 1)).toEqual({
      year: 2028,
      month: 2,
      day: 29,
    });
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
    expect(addDays({ year: 2026, month: 3, day: 1 }, -1)).toEqual({
      year: 2026,
      month: 2,
      day: 28,
    });
  });
});

describe('the start of a local day', () => {
  it('is local midnight on ordinary days', () => {
    expect(iso(startOfDay({ year: 2026, month: 12, day: 11 }, 'Europe/Paris'))).toBe(
      '2026-12-10T23:00:00.000Z',
    );
    expect(iso(startOfDay({ year: 2026, month: 7, day: 4 }, 'America/New_York'))).toBe(
      '2026-07-04T04:00:00.000Z',
    );
  });

  it('gives 23- and 25-hour days when clocks change in the night', () => {
    const length = (d: { year: number; month: number; day: number }, tz: string) =>
      (startOfDay(addDays(d, 1), tz) - startOfDay(d, tz)) / 3_600_000;
    expect(length({ year: 2026, month: 3, day: 29 }, 'Europe/London')).toBe(23);
    expect(length({ year: 2026, month: 10, day: 25 }, 'Europe/London')).toBe(25);
    expect(length({ year: 2026, month: 11, day: 1 }, 'America/Chicago')).toBe(25);
  });

  it('begins at 01:00 where clocks spring forward at midnight (Chile)', () => {
    // 6 September 2026: Santiago goes from 24:00 −04 to 01:00 −03.
    const start = startOfDay({ year: 2026, month: 9, day: 6 }, 'America/Santiago');
    expect(iso(start)).toBe('2026-09-06T04:00:00.000Z');
    expect(wallTime(start, 'America/Santiago')).toMatchObject({ day: 6, hour: 1, minute: 0 });
    // and falls back over midnight in April: 4 April lasts 25 hours.
    expect(iso(startOfDay({ year: 2026, month: 4, day: 4 }, 'America/Santiago'))).toBe(
      '2026-04-04T03:00:00.000Z',
    );
    expect(iso(startOfDay({ year: 2026, month: 4, day: 5 }, 'America/Santiago'))).toBe(
      '2026-04-05T04:00:00.000Z',
    );
  });

  it('is empty for a day the zone skipped (Samoa, 30 December 2011)', () => {
    const d30 = startOfDay({ year: 2011, month: 12, day: 30 }, 'Pacific/Apia');
    const d31 = startOfDay({ year: 2011, month: 12, day: 31 }, 'Pacific/Apia');
    expect(iso(d30)).toBe('2011-12-30T10:00:00.000Z');
    expect(d31).toBe(d30);
  });
});

describe('zone names', () => {
  it('knows the IANA zones and rejects others', () => {
    expect(isTimeZone('Europe/Vienna')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });

  it('compares renamed zones by the runtime’s spelling', () => {
    expect(canonicalZone('Asia/Kolkata')).toBe(canonicalZone('Asia/Calcutta'));
    expect(canonicalZone('Europe/Kyiv')).toBe(canonicalZone('Europe/Kiev'));
  });

  it('formats offsets', () => {
    expect(formatUtcOffset(0)).toBe('UTC');
    expect(formatUtcOffset(3600)).toBe('UTC+1');
    expect(formatUtcOffset(19800)).toBe('UTC+5:30');
    expect(formatUtcOffset(20700)).toBe('UTC+5:45');
    expect(formatUtcOffset(-12600)).toBe('UTC−3:30');
  });
});
