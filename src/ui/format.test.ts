import { describe, expect, it } from 'vitest';
import {
  formatDateTime,
  formatDistance,
  formatLightTime,
  formatMagnitude,
  formatSpeed,
  group,
  sig,
} from './format';

const T = ' ';

describe('format', () => {
  it('groups digits with thin spaces', () => {
    expect(group(384400)).toBe(`384${T}400`);
    expect(group(-1234.5, 1)).toBe(`−1${T}234.5`);
  });

  it('formats significant figures', () => {
    expect(sig(1.0167, 5)).toBe('1.0167');
    expect(sig(29.78, 4)).toBe('29.78');
    expect(sig(0.0123, 3)).toBe('0.0123');
  });

  it('picks km or AU automatically and honours imperial', () => {
    expect(formatDistance(384_400, 'metric')).toBe(`384${T}400 km`);
    expect(formatDistance(149_597_870.7, 'metric')).toBe('1.0000 AU');
    expect(formatDistance(0.001, 'metric')).toBe('1.00 m');
    expect(formatDistance(384_400, 'imperial')).toBe(`238${T}855 mi`);
    expect(formatDistance(149_597_870.7, 'metric', 'km')).toBe(`149${T}597${T}871 km`);
  });

  it('formats light time', () => {
    expect(formatLightTime(384_400)).toBe('1.282 s');
    expect(formatLightTime(149_597_870.7)).toBe('8 min 19.0 s');
    expect(formatLightTime(4.5e9)).toBe('4 h 10 min');
  });

  it('formats speeds and magnitudes', () => {
    expect(formatSpeed(29.78, 'metric')).toBe('29.78 km/s');
    expect(formatSpeed(29.78, 'imperial')).toBe('18.50 mi/s');
    expect(formatMagnitude(-4.6)).toBe('−4.6');
    expect(formatMagnitude(5.5)).toBe('+5.5');
  });

  it('formats date/time in UTC and in a zone', () => {
    const ms = Date.UTC(2024, 3, 8, 18, 18, 0);
    expect(formatDateTime(ms)).toEqual({ date: '2024-04-08', time: '18:18:00', zone: 'UTC' });
    expect(formatDateTime(ms, 'America/Chicago').time).toBe('13:18:00');
  });
});
