import { describe, expect, it } from 'vitest';
import { DynamicResolution, FAST_MS, LEVELS, SLOW_MS } from './dynamicResolution';

/** Run `seconds` of frames whose interval depends on the current scale. */
function run(dr: DynamicResolution, seconds: number, intervalAt: (scale: number) => number) {
  const scales: number[] = [];
  let t = 0;
  while (t < seconds * 1000) {
    const ms = intervalAt(dr.scale);
    t += ms;
    if (dr.frame(ms)) scales.push(dr.scale);
  }
  return scales;
}

/** A frame whose cost is all in its pixels: `fullMs` at full resolution. */
const fillBound = (fullMs: number) => (scale: number) => fullMs * scale * scale;

describe('dynamic resolution', () => {
  it('leaves a smooth 60 frames/s alone', () => {
    const dr = new DynamicResolution();
    expect(run(dr, 30, () => 1000 / 60)).toEqual([]);
    expect(dr.scale).toBe(1);
  });

  it('leaves a steady 30 frames/s alone: slow enough to notice, not to act on', () => {
    const dr = new DynamicResolution();
    expect(run(dr, 30, () => 1000 / 30)).toEqual([]);
  });

  it('steps down while frames are slow, to the floor and no further', () => {
    const dr = new DynamicResolution();
    expect(run(dr, 60, () => 100)).toEqual([0.8, 0.64, 0.5]);
    expect(dr.scale).toBe(LEVELS.at(-1));
  });

  it('settles where the pixels cost less than a slow frame, without going back and forth', () => {
    // 70 ms at full resolution: 44.8 ms at 0.8 is still slow, 28.7 ms at 0.64 is not, and
    // 44.8 ms is too slow to step back up to.
    const dr = new DynamicResolution();
    expect(run(dr, 120, fillBound(70))).toEqual([0.8, 0.64]);
    // At every level the frames are either acted on or stable: none is both.
    for (const s of LEVELS) {
      const ms = fillBound(70)(s);
      expect(ms > SLOW_MS && ms < FAST_MS).toBe(false);
    }
  });

  it('comes back to full resolution once frames are quick again', () => {
    const dr = new DynamicResolution();
    run(dr, 30, () => 100);
    expect(dr.scale).toBe(0.5);
    expect(run(dr, 30, () => 1000 / 60)).toEqual([0.64, 0.8, 1]);
  });

  it('ignores hitches: the median decides', () => {
    const dr = new DynamicResolution();
    let i = 0;
    // One frame in three takes 200 ms (a map uploaded, a worker's answer).
    expect(run(dr, 30, () => (i++ % 3 === 0 ? 200 : 1000 / 60))).toEqual([]);
  });

  it('skips a computer waking from sleep', () => {
    const dr = new DynamicResolution();
    for (let k = 0; k < 20; k++) expect(dr.frame(3_600_000)).toBe(false);
    expect(run(dr, 10, () => 1000 / 60)).toEqual([]);
    expect(dr.scale).toBe(1);
  });

  it('does not judge the start, while shaders compile', () => {
    const dr = new DynamicResolution();
    let t = 0;
    // Two seconds of 500 ms frames, then smooth ones.
    expect(run(dr, 30, () => ((t += 1) <= 4 ? 500 : 1000 / 60))).toEqual([]);
    // After a reset (a hidden tab back) likewise.
    dr.reset();
    t = 0;
    expect(run(dr, 30, () => ((t += 1) <= 4 ? 500 : 1000 / 60))).toEqual([]);
  });

  it('acts within seconds on the slowest devices', () => {
    const dr = new DynamicResolution();
    // 2 frames/s: two seconds of warm-up, then a window every three frames (1.5 s).
    expect(run(dr, 7, () => 500)).toEqual([0.8, 0.64, 0.5]);
    // The sky view on a software renderer: 2.9 s a frame.
    const slow = new DynamicResolution();
    expect(run(slow, 30, () => 2900)).toEqual([0.8, 0.64, 0.5]);
  });
});
