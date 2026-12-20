/**
 * From birth details to the input of a natal reading (core/astrology/reading.ts): the chart
 * at the moment of birth (sim/chart.ts), or, when the time is unknown, at local noon with
 * no angles or houses and a note of any planet that changed sign during the day.
 *
 * Birth details are never stored or put in the address bar here; the interface decides.
 */

import { signOf, type HouseSystem, type Zodiac } from '@/core/astrology';
import type { ReadingInput, ReadingPointId } from '@/core/astrology/reading';
import {
  addDays,
  startOfDay,
  wallAsUtcMs,
  wallToUtcCandidates,
  zoneOffsetSeconds,
  type CivilDate,
} from '@/core/place';
import { Instant } from '@/core/time';
import type { CompositeEphemeris } from '@/ephemeris/composite';
import { computeChart, type Chart } from './chart';

export interface BirthDetails {
  readonly date: CivilDate;
  /** Local clock time, or null when unknown. */
  readonly time: { readonly hour: number; readonly minute: number } | null;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly timeZone: string;
  /** Overrides the zone's offset (seconds ahead of UTC), for births the zone data gets wrong. */
  readonly offsetSeconds?: number | null;
}

export type BirthMoment =
  | {
      readonly ok: true;
      readonly utcMs: number;
      readonly offsetSeconds: number;
      readonly alternatives: readonly number[];
    }
  | { readonly ok: false; readonly reason: 'skipped' };

/**
 * The birth instant. Where clocks fell back and the time happened twice, the first is taken
 * and the other given in `alternatives`; a time the clocks skipped has none.
 */
export function birthMoment(d: BirthDetails): BirthMoment {
  const wall = {
    ...d.date,
    hour: d.time?.hour ?? 12,
    minute: d.time?.minute ?? 0,
    second: 0,
  };
  if (d.offsetSeconds !== undefined && d.offsetSeconds !== null) {
    return {
      ok: true,
      utcMs: wallAsUtcMs(wall) - d.offsetSeconds * 1000,
      offsetSeconds: d.offsetSeconds,
      alternatives: [],
    };
  }
  const c = wallToUtcCandidates(wall, d.timeZone);
  if (c.length === 0) {
    // Noon is never skipped; a known time can be.
    return { ok: false, reason: 'skipped' };
  }
  return {
    ok: true,
    utcMs: c[0]!,
    offsetSeconds: zoneOffsetSeconds(c[0]!, d.timeZone),
    alternatives: c.slice(1),
  };
}

export interface ReadingChart {
  readonly input: ReadingInput;
  readonly chart: Chart;
}

/** The reading's input for a birth at `utcMs` (from `birthMoment`). */
export function readingChart(
  eph: CompositeEphemeris,
  d: BirthDetails,
  utcMs: number,
  opts: { zodiac: Zodiac; houses: HouseSystem },
): ReadingChart {
  const chart = computeChart(eph, Instant.fromUnixMs(utcMs), d.latDeg, d.lonDeg, opts);
  const timeKnown = d.time !== null;
  const points = chart.points.map((p) => ({
    id: p.id as ReadingPointId,
    lon: p.lon,
    retrograde: p.retrograde,
    house: timeKnown ? p.house : null,
  }));
  let signChanges: { id: ReadingPointId; from: number; to: number }[] | undefined;
  if (!timeKnown) {
    const offset = d.offsetSeconds ?? null;
    const dayStart =
      offset === null ? startOfDay(d.date, d.timeZone) : wallAsUtcMs(d.date) - offset * 1000;
    const next = addDays(d.date, 1);
    const dayEnd =
      (offset === null ? startOfDay(next, d.timeZone) : wallAsUtcMs(next) - offset * 1000) - 60_000;
    const first = computeChart(eph, Instant.fromUnixMs(dayStart), d.latDeg, d.lonDeg, opts);
    const last = computeChart(eph, Instant.fromUnixMs(dayEnd), d.latDeg, d.lonDeg, opts);
    signChanges = [];
    for (const p of first.points) {
      const q = last.points.find((x) => x.id === p.id);
      if (!q) continue;
      const from = signOf(p.lon).sign;
      const to = signOf(q.lon).sign;
      if (from !== to) {
        // The noon chart shows one of the two; the note names the other.
        const atNoon = signOf(points.find((x) => x.id === p.id)!.lon).sign;
        signChanges.push({
          id: p.id as ReadingPointId,
          from: atNoon,
          to: atNoon === from ? to : from,
        });
      }
    }
  }
  return {
    chart,
    input: {
      points,
      ascendant: timeKnown ? chart.ascendant : null,
      midheaven: timeKnown ? chart.midheaven : null,
      ...(signChanges ? { signChanges } : {}),
    },
  };
}
