import { describe, expect, it } from 'vitest';
import { Instant } from '@/core/time';
import { CLOCK_RANGE, formatRate, RATE_STOPS, SimClock } from './clock';

const T0 = Date.UTC(2026, 11, 5, 12, 0, 0);

describe('SimClock', () => {
  it('starts live at the wall clock and re-anchors every tick', () => {
    let wall = T0;
    const c = new SimClock({ nowMs: () => wall });
    expect(c.live).toBe(true);
    expect(c.instant.toUnixMs()).toBeCloseTo(T0, 3);
    wall += 1234;
    // A bogus frame delta must not matter in live mode.
    c.tick(5);
    expect(c.instant.toUnixMs()).toBeCloseTo(T0 + 1234, 3);
  });

  it('integrates rate × dt and keeps sub-millisecond resolution over long runs', () => {
    const start = Instant.fromIso('2024-04-08T18:00:00Z');
    const c = new SimClock({ start, nowMs: () => T0 });
    c.setRate(60);
    for (let i = 0; i < 6000; i++) c.tick(1 / 60);
    // 100 s of wall time at 60× = 6000 s.
    expect(c.instant.secondsSince(start)).toBeCloseTo(6000, 6);
  });

  it('runs backwards with a negative rate', () => {
    const start = Instant.fromIso('2000-01-01T12:00:00Z');
    const c = new SimClock({ start });
    c.setRate(86_400);
    c.reverse();
    expect(c.rate).toBe(-86_400);
    c.tick(0.1);
    expect(c.instant.secondsSince(start)).toBeCloseTo(-8640, 6);
  });

  it('caps huge frame gaps so a backgrounded tab does not leap', () => {
    const start = Instant.fromIso('2000-01-01T12:00:00Z');
    const c = new SimClock({ start });
    c.setRate(1000);
    c.tick(30);
    expect(c.instant.secondsSince(start)).toBeCloseTo(250, 6);
  });

  it('pauses, resumes and leaves live mode on pause', () => {
    const c = new SimClock({ nowMs: () => T0 });
    c.pause();
    expect(c.live).toBe(false);
    const t = c.instant;
    c.tick(1);
    expect(c.instant.secondsSince(t)).toBe(0);
    c.togglePause();
    expect(c.paused).toBe(false);
  });

  it('clamps at the range limits and pauses', () => {
    const c = new SimClock({ start: Instant.fromIso('2399-12-31T23:59:00Z') });
    c.setRate(3600);
    let events = 0;
    c.subscribe(() => events++);
    c.tick(0.25);
    expect(c.instant.secondsSince(CLOCK_RANGE.max)).toBe(0);
    expect(c.paused).toBe(true);
    expect(events).toBe(1);
  });

  it('steps through rate presets in both directions and keeps the sign', () => {
    const c = new SimClock({ start: Instant.fromIso('2000-01-01T00:00:00Z') });
    c.stepRate(1);
    expect(c.rate).toBe(RATE_STOPS[1]);
    c.reverse();
    c.stepRate(1);
    expect(c.rate).toBe(-RATE_STOPS[2]!);
    for (let i = 0; i < 30; i++) c.stepRate(1);
    expect(c.rate).toBe(-RATE_STOPS[RATE_STOPS.length - 1]!);
    for (let i = 0; i < 30; i++) c.stepRate(-1);
    expect(c.rate).toBe(-1);
    // A non-preset rate steps to the neighbouring presets.
    c.setRate(100);
    c.stepRate(1);
    expect(c.rate).toBe(600);
    c.setRate(100);
    c.stepRate(-1);
    expect(c.rate).toBe(60);
  });

  it('now() returns to live real time', () => {
    let wall = T0;
    const c = new SimClock({ start: Instant.fromIso('1950-01-01T00:00:00Z'), nowMs: () => wall });
    c.setRate(-3600);
    c.now();
    expect(c.live && c.rate === 1 && !c.paused).toBe(true);
    wall += 10_000;
    c.tick(0.016);
    expect(c.instant.toUnixMs()).toBeCloseTo(wall, 3);
  });
});

describe('formatRate', () => {
  it('labels presets', () => {
    expect(formatRate(1)).toBe('Real time');
    expect(formatRate(60)).toBe('1 min/s');
    expect(formatRate(-86_400)).toBe('−1 d/s');
    expect(formatRate(365.25 * 86_400)).toBe('1 yr/s');
    expect(formatRate(6 * 3600)).toBe('6 h/s');
  });
});
