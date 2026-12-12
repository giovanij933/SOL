/**
 * The sky view's alt-az grid and compass points, in the observer's horizon frame (x east,
 * y north, z up): circles of equal altitude every 10° and lines of equal azimuth every 15°,
 * cut into pieces of at most 1°. The lines of azimuth stop at 80° but the four cardinal
 * ones, which run to the zenith, so the top of the sky is not a knot of 24 lines.
 *
 * The grid marks where things appear (apparent altitude and azimuth): it is not refracted.
 * Pure; the renderer turns it with the place (render/skyLines.ts).
 */

import type { Vec3 } from '@/core/math/vec3';

const DEG = Math.PI / 180;

export const ALT_STEP_DEG = 10;
export const AZ_STEP_DEG = 15;
/** Lines of azimuth other than the cardinal four end at this altitude. */
export const AZ_LINE_TOP_DEG = 80;
const PIECE_DEG = 1;

/** Line weights: the horizon brightest, the cardinal directions next, the rest faint. */
export const GRID_WEIGHT = { horizon: 1, cardinal: 0.75, line: 0.45 } as const;

/** East–north–up unit vector of an azimuth (from north through east) and altitude, radians. */
export function enu(az: number, alt: number): Vec3 {
  const ca = Math.cos(alt);
  return [ca * Math.sin(az), ca * Math.cos(az), Math.sin(alt)];
}

export interface GridLines {
  /** Pairs of unit vectors (ENU), each piece's start then its end, flat. */
  readonly pieces: Float64Array;
  /** One weight per vertex (GRID_WEIGHT). */
  readonly weights: Float32Array;
}

/** The grid's pieces. */
export function altAzGrid(): GridLines {
  const pieces: number[] = [];
  const weights: number[] = [];
  const push = (a: Vec3, b: Vec3, w: number) => {
    pieces.push(...a, ...b);
    weights.push(w, w);
  };
  // Circles of altitude: 0° (the horizon) to 80°.
  for (let alt = 0; alt < 90; alt += ALT_STEP_DEG) {
    const w = alt === 0 ? GRID_WEIGHT.horizon : GRID_WEIGHT.line;
    // Pieces of at most 1° along the circle, whose radius is cos(alt).
    const n = Math.max(24, Math.ceil((360 * Math.cos(alt * DEG)) / PIECE_DEG));
    for (let i = 0; i < n; i++) {
      push(enu((i / n) * 2 * Math.PI, alt * DEG), enu(((i + 1) / n) * 2 * Math.PI, alt * DEG), w);
    }
  }
  // Lines of azimuth, from the horizon up.
  for (let az = 0; az < 360; az += AZ_STEP_DEG) {
    const cardinal = az % 90 === 0;
    const top = cardinal ? 90 : AZ_LINE_TOP_DEG;
    const w = cardinal ? GRID_WEIGHT.cardinal : GRID_WEIGHT.line;
    for (let alt = 0; alt < top; alt += PIECE_DEG) {
      push(enu(az * DEG, alt * DEG), enu(az * DEG, Math.min(alt + PIECE_DEG, top) * DEG), w);
    }
  }
  return { pieces: Float64Array.from(pieces), weights: Float32Array.from(weights) };
}

export interface CompassPoint {
  readonly text: string;
  /** Azimuth from north through east, degrees. */
  readonly azDeg: number;
}

/** The eight compass points, shown on the horizon. */
export const COMPASS_POINTS: readonly CompassPoint[] = [
  { text: 'N', azDeg: 0 },
  { text: 'NE', azDeg: 45 },
  { text: 'E', azDeg: 90 },
  { text: 'SE', azDeg: 135 },
  { text: 'S', azDeg: 180 },
  { text: 'SW', azDeg: 225 },
  { text: 'W', azDeg: 270 },
  { text: 'NW', azDeg: 315 },
];
