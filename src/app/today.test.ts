import { describe, expect, it } from 'vitest';
import type { Place } from '@/core/place';
import type { TodayReport, TodayRequest } from '@/events/today';
import { needsReport, REFRESH_MS } from './today';

const PARIS: Place = {
  name: 'Paris',
  detail: 'France',
  latDeg: 48.853,
  lonDeg: 2.349,
  heightM: 0,
  timeZone: 'Europe/Paris',
  source: 'city',
};
const AT = Date.parse('2026-12-11T19:00:00Z');
const request: TodayRequest = {
  observer: { latDeg: PARIS.latDeg, lonDeg: PARIS.lonDeg, heightM: PARIS.heightM },
  timeZone: PARIS.timeZone,
  atMs: AT,
  aheadDays: 30,
};
/** A report for `request`: the local day and a night from 17:31 to 07:58. */
const report = {
  request,
  day: { startMs: Date.parse('2026-12-10T23:00:00Z'), endMs: Date.parse('2026-12-11T23:00:00Z') },
  night: {
    kind: 'dark',
    startMs: Date.parse('2026-12-11T16:31:00Z'),
    endMs: Date.parse('2026-12-12T06:58:00Z'),
  },
} as unknown as TodayReport;

describe('when the Today panel asks for a new report', () => {
  it('asks first, and for another place', () => {
    expect(needsReport(null, null, PARIS, AT)).toBe(true);
    expect(needsReport(request, report, PARIS, AT)).toBe(false);
    expect(needsReport(request, report, { ...PARIS, latDeg: 48.9 }, AT)).toBe(true);
    expect(needsReport(request, report, { ...PARIS, heightM: 100 }, AT)).toBe(true);
    expect(needsReport(request, report, { ...PARIS, timeZone: 'Europe/London' }, AT)).toBe(true);
    // The name is not part of the sky.
    expect(needsReport(request, report, { ...PARIS, name: 'Home' }, AT)).toBe(false);
  });

  it('asks again an hour of simulated time on, or back', () => {
    expect(needsReport(request, report, PARIS, AT + REFRESH_MS - 1)).toBe(false);
    expect(needsReport(request, report, PARIS, AT + REFRESH_MS + 1)).toBe(true);
    expect(needsReport(request, report, PARIS, AT - REFRESH_MS - 1)).toBe(true);
  });

  it('asks on a new local day and after the night’s dawn, once its report is in', () => {
    // 23:30 UTC is 00:30 on the 12th in Paris: a new day (within the hour).
    const nextDay = Date.parse('2026-12-11T23:30:00Z');
    expect(nextDay - AT).toBeGreaterThan(REFRESH_MS);
    const late = { ...request, atMs: Date.parse('2026-12-11T22:45:00Z') };
    const lateReport = { ...report, request: late } as TodayReport;
    expect(needsReport(late, lateReport, PARIS, Date.parse('2026-12-11T22:59:00Z'))).toBe(false);
    expect(needsReport(late, lateReport, PARIS, nextDay)).toBe(true);
    // Past the dawn that ends the report's night.
    const dawn = { ...request, atMs: Date.parse('2026-12-12T06:30:00Z') };
    const dawnReport = {
      ...report,
      request: dawn,
      day: { startMs: report.day.endMs, endMs: report.day.endMs + 86_400_000 },
    } as TodayReport;
    expect(needsReport(dawn, dawnReport, PARIS, Date.parse('2026-12-12T06:50:00Z'))).toBe(false);
    expect(needsReport(dawn, dawnReport, PARIS, Date.parse('2026-12-12T07:05:00Z'))).toBe(true);
    // While a reply is awaited, only the place and the hour count.
    expect(needsReport(dawn, report, PARIS, Date.parse('2026-12-12T07:05:00Z'))).toBe(false);
  });
});
