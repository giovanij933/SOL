/**
 * The zodiac in the sky view: the ecliptic, the band 8° either side of it where the Sun,
 * the Moon and the planets move, and the boundaries of the twelve tropical signs (every 30°
 * of ecliptic longitude from the March equinox of date), with each sign's name at its
 * middle. Drawn beside the constellation figures, it shows how far the signs have slipped
 * from the stars they are named after (core/astrology/zodiac.ts).
 *
 * Pieces are unit vectors in the true ecliptic and equinox of date (x the equinox, z the
 * ecliptic's north pole), at most 1° long; the renderer turns them to ICRF with
 * `eclipticOfDate` (render/skyLines.ts). Pure.
 */

import { SIGNS, TEXT_STYLE } from '@/core/astrology';
import type { Vec3 } from '@/core/math/vec3';

const DEG = Math.PI / 180;

/** Half-width of the band (degrees of latitude). */
export const BAND_HALF_WIDTH_DEG = 8;
/** The signs' names sit this far north of the ecliptic, clear of the line. */
export const NAME_LAT_DEG = 3;
const PIECE_DEG = 1;

/** Line weights: the ecliptic brightest, then the signs' boundaries, the band's edges faint. */
export const ZODIAC_WEIGHT = { ecliptic: 1, boundary: 0.8, edge: 0.4 } as const;

/** Unit vector at ecliptic longitude and latitude (radians). */
export function eclipticDir(lon: number, lat: number): Vec3 {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
}

export interface ZodiacLines {
  readonly pieces: Float64Array;
  readonly weights: Float32Array;
}

export function zodiacBand(): ZodiacLines {
  const pieces: number[] = [];
  const weights: number[] = [];
  const push = (a: Vec3, b: Vec3, w: number) => {
    pieces.push(...a, ...b);
    weights.push(w, w);
  };
  const n = 360 / PIECE_DEG;
  for (const [lat, w] of [
    [0, ZODIAC_WEIGHT.ecliptic],
    [BAND_HALF_WIDTH_DEG, ZODIAC_WEIGHT.edge],
    [-BAND_HALF_WIDTH_DEG, ZODIAC_WEIGHT.edge],
  ] as const) {
    for (let i = 0; i < n; i++) {
      push(
        eclipticDir(i * PIECE_DEG * DEG, lat * DEG),
        eclipticDir((i + 1) * PIECE_DEG * DEG, lat * DEG),
        w,
      );
    }
  }
  for (let s = 0; s < 12; s++) {
    const lon = s * 30 * DEG;
    for (let lat = -BAND_HALF_WIDTH_DEG; lat < BAND_HALF_WIDTH_DEG; lat += PIECE_DEG) {
      push(
        eclipticDir(lon, lat * DEG),
        eclipticDir(lon, (lat + PIECE_DEG) * DEG),
        ZODIAC_WEIGHT.boundary,
      );
    }
  }
  return { pieces: Float64Array.from(pieces), weights: Float32Array.from(weights) };
}

/** The signs' names (glyph and name) at the middle of each sign, in the band's frame. */
export function zodiacNames(): { text: string; dir: Vec3; rank: number }[] {
  return SIGNS.map((s, i) => ({
    text: `${s.glyph}${TEXT_STYLE} ${s.name}`,
    dir: eclipticDir((i * 30 + 15) * DEG, NAME_LAT_DEG * DEG),
    rank: 0,
  }));
}
