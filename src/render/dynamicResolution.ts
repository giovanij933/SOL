/**
 * Dynamic resolution: fewer pixels when frames come slowly, more again when they come
 * quickly. The scale multiplies the device pixel ratio the engine draws at
 * (`Engine.resolutionScale`); labels and the interface are unaffected.
 *
 * Decisions come from the median interval between frames over a window of at least a
 * second and three frames, so a single hitch (a map uploaded, a worker's answer) moves
 * nothing. Each level draws 0.64 times the pixels of the one above it; the thresholds are
 * further apart than that (40 ms against 20 ms), so a step up whose cost is all in its
 * pixels does not come straight back down. The first two seconds after a (re)start are
 * not judged: shaders compile then. Intervals longer than `MAX_INTERVAL_MS` are not frames
 * anyone waited for (a computer waking from sleep, a paused debugger); the app resets the
 * controller when a hidden tab comes back.
 *
 * Pure: the app feeds it intervals and applies the scale.
 */

/** Scales of the device pixel ratio, best first. */
export const LEVELS = [1, 0.8, 0.64, 0.5] as const;

/** A window's median interval above which the level steps down (below 25 frames/s), ms. */
export const SLOW_MS = 40;
/** ... and below which it steps up (above 50 frames/s), ms. */
export const FAST_MS = 20;
/** A window lasts at least this long, ms... */
export const WINDOW_MS = 1000;
/** ...and holds at least this many frames. */
export const MIN_FRAMES = 3;
/** Not judged after a (re)start, ms of frames. */
export const WARMUP_MS = 2000;
/** Longer intervals are skipped, ms. */
export const MAX_INTERVAL_MS = 30_000;

export class DynamicResolution {
  private level = 0;
  private readonly intervals: number[] = [];
  private windowMs = 0;
  private warmupMs = 0;

  /** Fraction of the device pixel ratio to draw at. */
  get scale(): number {
    return LEVELS[this.level]!;
  }

  /** Start afresh, keeping the scale: after start-up, or when a hidden tab comes back. */
  reset(): void {
    this.intervals.length = 0;
    this.windowMs = 0;
    this.warmupMs = 0;
  }

  /** One frame's interval since the last, ms. True when the scale changed. */
  frame(intervalMs: number): boolean {
    if (!(intervalMs > 0 && intervalMs <= MAX_INTERVAL_MS)) return false;
    if (this.warmupMs < WARMUP_MS) {
      this.warmupMs += intervalMs;
      return false;
    }
    this.intervals.push(intervalMs);
    this.windowMs += intervalMs;
    if (this.windowMs < WINDOW_MS || this.intervals.length < MIN_FRAMES) return false;
    const median = medianOf(this.intervals);
    this.intervals.length = 0;
    this.windowMs = 0;
    const was = this.level;
    if (median > SLOW_MS) this.level = Math.min(this.level + 1, LEVELS.length - 1);
    else if (median < FAST_MS) this.level = Math.max(this.level - 1, 0);
    return this.level !== was;
  }
}

function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
