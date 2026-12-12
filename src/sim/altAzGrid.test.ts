import { describe, expect, it } from 'vitest';
import {
  ALT_STEP_DEG,
  altAzGrid,
  AZ_LINE_TOP_DEG,
  AZ_STEP_DEG,
  COMPASS_POINTS,
  enu,
  GRID_WEIGHT,
} from './altAzGrid';

const DEG = Math.PI / 180;

describe('altAzGrid', () => {
  const { pieces, weights } = altAzGrid();
  const n = pieces.length / 3;
  const v = (i: number) => [pieces[3 * i]!, pieces[3 * i + 1]!, pieces[3 * i + 2]!] as const;
  const altOf = (p: readonly number[]) => Math.asin(Math.min(1, p[2]!)) / DEG;
  const azOf = (p: readonly number[]) => (((Math.atan2(p[0]!, p[1]!) / DEG) % 360) + 360) % 360;

  it('has one weight per vertex, in pairs', () => {
    expect(n % 2).toBe(0);
    expect(weights.length).toBe(n);
    for (let i = 0; i < n; i += 2) expect(weights[i]).toBe(weights[i + 1]);
  });

  it('cuts every line into pieces of at most 1°, of unit vectors', () => {
    for (let i = 0; i < n; i += 2) {
      const a = v(i);
      const b = v(i + 1);
      const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(Math.acos(Math.min(1, dot))).toBeLessThanOrEqual(DEG + 1e-12);
      expect(Math.abs(Math.hypot(...a) - 1)).toBeLessThan(1e-15);
    }
  });

  it('draws the horizon brightest, circles every 10° and lines every 15°', () => {
    const circles = new Map<number, number>();
    const lines = new Map<number, number>();
    for (let i = 0; i < n; i += 2) {
      const a = v(i);
      const b = v(i + 1);
      if (Math.abs(a[2] - b[2]) < 1e-12) {
        // A circle of altitude: both ends at the same height.
        const alt = Math.round(altOf(a) * 1e9) / 1e9;
        expect(alt % ALT_STEP_DEG).toBe(0);
        expect(weights[i]).toBe(Math.fround(alt === 0 ? GRID_WEIGHT.horizon : GRID_WEIGHT.line));
        circles.set(alt, (circles.get(alt) ?? 0) + 1);
      } else {
        // A line of azimuth: both ends in one vertical plane.
        const az = Math.round(azOf(a) * 1e9) / 1e9;
        if (a[2] < 1 - 1e-12) expect(az % AZ_STEP_DEG).toBe(0);
        if (b[2] < 1 - 1e-12) expect(Math.round(azOf(b) * 1e9) / 1e9).toBe(az);
        expect(weights[i]).toBe(
          Math.fround(az % 90 === 0 ? GRID_WEIGHT.cardinal : GRID_WEIGHT.line),
        );
        lines.set(az, Math.max(lines.get(az) ?? 0, altOf(b)));
      }
    }
    expect([...circles.keys()].sort((x, y) => x - y)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80]);
    expect(lines.size).toBe(360 / AZ_STEP_DEG);
    // The cardinal lines run to the zenith, the others stop at 80°.
    for (const [az, top] of lines) {
      expect(top).toBeCloseTo(az % 90 === 0 ? 90 : AZ_LINE_TOP_DEG, 9);
    }
  });
});

describe('compass points', () => {
  it('stand on the horizon from north through east', () => {
    expect(COMPASS_POINTS.map((c) => c.text).join(' ')).toBe('N NE E SE S SW W NW');
    const east = enu(90 * DEG, 0);
    expect(east[0]).toBeCloseTo(1, 15);
    expect(east[1]).toBeCloseTo(0, 15);
    expect(east[2]).toBe(0);
    expect(enu(0, 90 * DEG)[2]).toBe(1);
  });
});
