/**
 * Simulation clock.
 *
 * Holds the simulated instant (TT, two-part Julian date) and advances it by
 * `rate × real elapsed time` each frame. `rate` is in simulated seconds per real second and
 * may be negative (time running backwards). In *live* mode the clock is re-anchored to the
 * wall clock every tick instead of integrating frame deltas, so "Now" never drifts.
 *
 * Pure: no DOM, no React. The UI mirrors discrete changes (rate, pause, live) through
 * `subscribe`; per-frame readers call `instant` directly.
 */

import { Instant } from '@/core/time';

/** Rate presets in simulated seconds per real second, positive half (mirrored for reverse). */
export const RATE_STOPS: readonly number[] = [
  1, // real time
  10,
  60, // 1 min/s
  600, // 10 min/s
  3600, // 1 h/s
  6 * 3600,
  86_400, // 1 d/s
  7 * 86_400, // 1 week/s
  30 * 86_400, // ~1 month/s
  365.25 * 86_400, // 1 yr/s
  10 * 365.25 * 86_400, // 10 yr/s
];

/** Hard limits of the simulation (UTC). Accuracy is documented for FULL_ACCURACY_RANGE. */
export const CLOCK_RANGE = {
  min: Instant.fromIso('1600-01-01T00:00:00Z'),
  max: Instant.fromIso('2400-01-01T00:00:00Z'),
} as const;

/** Range in which every tier's tolerances are tested (PLAN.md assumption A3). */
export const FULL_ACCURACY_RANGE = {
  min: Instant.fromIso('1900-01-01T00:00:00Z'),
  max: Instant.fromIso('2101-01-01T00:00:00Z'),
} as const;

export interface ClockSnapshot {
  readonly rate: number;
  readonly paused: boolean;
  /** Following the wall clock (rate 1, not paused, anchored to `Date.now()`). */
  readonly live: boolean;
}

type Listener = (s: ClockSnapshot) => void;

export interface ClockOptions {
  /** Wall-clock source in Unix ms; injectable for tests. */
  readonly nowMs?: () => number;
  readonly start?: Instant;
}

export class SimClock {
  private _instant: Instant;
  private _rate = 1;
  private _paused = false;
  private _live: boolean;
  private readonly listeners = new Set<Listener>();
  private readonly nowMs: () => number;

  constructor(opts: ClockOptions = {}) {
    this.nowMs = opts.nowMs ?? (() => Date.now());
    this._live = opts.start === undefined;
    this._instant = opts.start ?? Instant.fromUnixMs(this.nowMs());
  }

  get instant(): Instant {
    return this._instant;
  }

  get rate(): number {
    return this._rate;
  }

  get paused(): boolean {
    return this._paused;
  }

  get live(): boolean {
    return this._live;
  }

  snapshot(): ClockSnapshot {
    return { rate: this._rate, paused: this._paused, live: this._live };
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Advance by `realDtSeconds` of wall time. Returns the new instant. Large gaps (a
   * backgrounded tab) are capped at 0.25 s so a return to the page does not jump.
   */
  tick(realDtSeconds: number): Instant {
    if (this._live) {
      this._instant = Instant.fromUnixMs(this.nowMs());
      return this._instant;
    }
    if (this._paused || this._rate === 0) return this._instant;
    const dt = Math.min(Math.max(realDtSeconds, 0), 0.25);
    this.setInstant(this._instant.plusSeconds(this._rate * dt), false);
    return this._instant;
  }

  /** Jump to the wall-clock present and follow it at real-time rate. */
  now(): void {
    this._instant = Instant.fromUnixMs(this.nowMs());
    this._rate = 1;
    this._paused = false;
    this._live = true;
    this.emit();
  }

  jumpTo(instant: Instant): void {
    this._live = false;
    this.setInstant(instant, true);
    this.emit();
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this._rate = rate;
    // Any rate other than +1 leaves live mode; returning to +1 does not re-enter it (the
    // sim time may differ from the wall clock). Use `now()` for that.
    if (rate !== 1) this._live = false;
    this.emit();
  }

  play(): void {
    if (!this._paused) return;
    this._paused = false;
    this.emit();
  }

  pause(): void {
    if (this._paused) return;
    this._paused = true;
    if (this._live) {
      this._live = false;
    }
    this.emit();
  }

  togglePause(): void {
    if (this._paused) this.play();
    else this.pause();
  }

  /** Flip the direction of time, keeping the speed. */
  reverse(): void {
    this.setRate(-this._rate);
  }

  /** Step to the next faster (+1) or slower (−1) preset, keeping the direction. */
  stepRate(direction: 1 | -1): void {
    const sign = this._rate < 0 ? -1 : 1;
    const mag = Math.abs(this._rate);
    let idx = RATE_STOPS.findIndex((s) => s >= mag * (1 - 1e-9));
    if (idx < 0) idx = RATE_STOPS.length - 1;
    const exact = Math.abs(RATE_STOPS[idx]! - mag) <= mag * 1e-9;
    let next = direction > 0 ? (exact ? idx + 1 : idx) : idx - 1;
    next = Math.min(Math.max(next, 0), RATE_STOPS.length - 1);
    this.setRate(sign * RATE_STOPS[next]!);
  }

  private setInstant(instant: Instant, emitOnClamp: boolean): void {
    if (instant.secondsSince(CLOCK_RANGE.min) < 0) {
      this._instant = CLOCK_RANGE.min;
      this.clampStop(emitOnClamp);
    } else if (instant.secondsSince(CLOCK_RANGE.max) > 0) {
      this._instant = CLOCK_RANGE.max;
      this.clampStop(emitOnClamp);
    } else {
      this._instant = instant;
    }
  }

  private clampStop(emit: boolean): void {
    if (!this._paused) {
      this._paused = true;
      if (!emit) this.emit();
    }
  }

  private emit(): void {
    const s = this.snapshot();
    for (const fn of this.listeners) fn(s);
  }
}

/** True when `instant` lies in the range where all accuracy tests apply. */
export function inFullAccuracyRange(instant: Instant): boolean {
  return (
    instant.secondsSince(FULL_ACCURACY_RANGE.min) >= 0 &&
    instant.secondsSince(FULL_ACCURACY_RANGE.max) < 0
  );
}

/** Human label for a rate, e.g. "1 d/s", "−1 h/s", "Real time". */
export function formatRate(rate: number): string {
  const sign = rate < 0 ? '−' : '';
  const r = Math.abs(rate);
  if (r === 0) return 'Stopped';
  if (r === 1) return rate < 0 ? '−1×' : 'Real time';
  const units: [number, string][] = [
    [365.25 * 86_400, 'yr'],
    [30 * 86_400, 'mo'],
    [7 * 86_400, 'wk'],
    [86_400, 'd'],
    [3600, 'h'],
    [60, 'min'],
    [1, 's'],
  ];
  for (const [secs, label] of units) {
    if (r >= secs) {
      const v = r / secs;
      const txt = Number.isInteger(Math.round(v * 10) / 10) ? String(Math.round(v)) : v.toFixed(1);
      return `${sign}${txt} ${label}/s`;
    }
  }
  return `${sign}${r.toPrecision(2)}×`;
}
