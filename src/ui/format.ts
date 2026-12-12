/**
 * Number and time formatting for the HUD and panels. Pure; unit-aware.
 *
 * Distances: `auto` shows km up to 10 million km and AU beyond (with km kept in the panel);
 * imperial switches km → miles. Thin spaces group digits (ISO 80000-1) so columns of
 * monospace numbers stay readable.
 */

import type { DistanceUnit, UnitSystem } from '@/sim/store';
import { AU_KM, C_KM_S } from '@/core/units/constants';

export const KM_PER_MILE = 1.609344;
const THIN = ' ';
const MINUS = '−';

export function group(n: number, decimals = 0): string {
  const neg = n < 0;
  const fixed = Math.abs(n).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, THIN);
  return (neg ? MINUS : '') + grouped + (frac ? `.${frac}` : '');
}

/** Significant-figure formatting without exponent noise for 0.001 … 1e15. */
export function sig(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  const mag = Math.floor(Math.log10(Math.abs(n)));
  const decimals = Math.max(0, digits - 1 - mag);
  return group(n, Math.min(decimals, 9));
}

export function formatDistance(km: number, units: UnitSystem, unit: DistanceUnit = 'auto'): string {
  if (!Number.isFinite(km)) return '—';
  const useAu = unit === 'au' || (unit === 'auto' && Math.abs(km) >= 1e7);
  if (useAu) return `${sig(km / AU_KM, 5)} AU`;
  if (units === 'imperial') {
    const mi = km / KM_PER_MILE;
    if (Math.abs(mi) < 1) return `${group(mi * 5280)} ft`;
    return `${group(mi, Math.abs(mi) < 100 ? 1 : 0)} mi`;
  }
  if (Math.abs(km) < 1) return `${group(km * 1000, km < 0.01 ? 2 : 0)} m`;
  return `${group(km, Math.abs(km) < 100 ? 1 : 0)} km`;
}

export function formatSpeed(kmS: number, units: UnitSystem): string {
  if (!Number.isFinite(kmS)) return '—';
  if (units === 'imperial') return `${sig(kmS / KM_PER_MILE, 4)} mi/s`;
  return `${sig(kmS, 4)} km/s`;
}

/** One-way light time for a distance, e.g. "1.282 s", "8 min 19.0 s", "4 h 09 min". */
export function formatLightTime(km: number): string {
  if (!Number.isFinite(km)) return '—';
  const s = km / C_KM_S;
  if (s < 1e-3) return `${sig(s * 1e6, 3)} µs`;
  if (s < 1) return `${sig(s * 1e3, 3)} ms`;
  if (s < 60) return `${s.toFixed(3)} s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    return `${m} min ${(s - 60 * m).toFixed(1).padStart(4, '0')} s`;
  }
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s - 3600 * h) / 60);
    return `${h} h ${String(m).padStart(2, '0')} min`;
  }
  return `${sig(s / 86400, 3)} d`;
}

export function formatAngleDeg(deg: number, decimals = 2): string {
  if (!Number.isFinite(deg)) return '—';
  return `${deg < 0 ? MINUS : ''}${Math.abs(deg).toFixed(decimals)}°`;
}

export function formatMagnitude(m: number): string {
  if (!Number.isFinite(m)) return '—';
  return `${m < 0 ? MINUS : '+'}${Math.abs(m).toFixed(1)}`;
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** The nearest of eight compass points for an azimuth (from north through east). */
export function compassPoint(azDeg: number): (typeof POINTS)[number] {
  const i = Math.round((((azDeg % 360) + 360) % 360) / 45) % 8;
  return POINTS[i]!;
}

/** "48.86° N, 2.35° E" */
export function formatLatLon(latDeg: number, lonDeg: number, decimals = 2): string {
  const lat = `${Math.abs(latDeg).toFixed(decimals)}° ${latDeg < 0 ? 'S' : 'N'}`;
  const lon = `${Math.abs(lonDeg).toFixed(decimals)}° ${lonDeg < 0 ? 'W' : 'E'}`;
  return `${lat}, ${lon}`;
}

/** "2026-12-05 03:24:05" in UTC or in an IANA time zone, from Unix ms. */
export function formatDateTime(
  ms: number,
  timeZone = 'UTC',
): { date: string; time: string; zone: string } {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return { date: '—', time: '—', zone: '' };
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const year = Number(get('year'));
  // Intl renders years before 1000 or after 9999 oddly; the clock range is 1600–2400.
  return {
    date: `${String(year).padStart(4, '0')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}:${get('second')}`,
    zone: timeZone === 'UTC' ? 'UTC' : get('timeZoneName'),
  };
}
