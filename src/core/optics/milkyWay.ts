/**
 * The Milky Way's diffuse light: the stars the app does not draw one by one, as an all-sky
 * map in galactic coordinates (orrery_pipeline/data/milkyway.py builds it, calibrated to
 * Pioneer 10's integrated starlight, Leinert et al. 1998 Table 35, with the Magellanic
 * Clouds from HyperLeda's photometry). This is the shader's twin: render/diffuseSky.ts reads
 * the same two maps texel by texel and weighs them the same way.
 *
 * The file (version 1, gzip-compressed, little-endian inside): "ORMW", u16 version, u16 0,
 * u32 W, u32 H, f32 log₁₀ S10☉ of code 0, f32 step; u32 Wc, u32 Hc, f32 B−V of code 0,
 * f32 step; then W·H brightness codes and Wc·Hc colour codes, rows from b = +90°, each row
 * from l = 0°, each code stored as its difference from the one before it in the row
 * (mod 256). Pixel centres: l = (i + ½)·360°/W, b = 90° − (j + ½)·180°/H.
 *
 * The brightness is V-band S10☉. Its colour: a black body of the map's B−V (Ballesteros
 * 2012's temperature) at the V brightness of the same S10☉ of sunlight (both normalised at
 * 550 nm), in the renderer's units (`reshapedSunlightRgb`).
 */

import type { Vec3 } from '../math/vec3';
import { blackBody, reshapedSunlightRgb } from './colour';

export interface MilkyWayMap {
  width: number;
  height: number;
  /** log₁₀ S10☉ (V) per pixel, row-major from the north. */
  log10: Float32Array;
  colourWidth: number;
  colourHeight: number;
  /** B−V per colour pixel. */
  bv: Float32Array;
  /** Relative luminance (RGB) per S10☉ per colour pixel: 4 floats a pixel (A unused). */
  chroma: Float32Array;
}

/** Gzip's first two bytes: the file is fetched as it is stored. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Ballesteros (2012): the temperature of a black body of colour B−V. */
export function bvKelvin(bv: number): number {
  return 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
}

/** The renderer's RGB of 1 S10☉ (V) of starlight of colour B−V. */
export function starlightRgb(bv: number): Vec3 {
  return reshapedSunlightRgb(blackBody(bvKelvin(bv), 550));
}

/** Read the (decompressed) file. */
export function parseMilkyWay(raw: Uint8Array): MilkyWayMap {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = String.fromCharCode(raw[0]!, raw[1]!, raw[2]!, raw[3]!);
  if (magic !== 'ORMW') throw new Error('not a Milky Way map');
  const version = dv.getUint16(4, true);
  if (version !== 1) throw new Error(`Milky Way map version ${version} is not supported`);
  const width = dv.getUint32(8, true);
  const height = dv.getUint32(12, true);
  const lo = dv.getFloat32(16, true);
  const step = dv.getFloat32(20, true);
  const colourWidth = dv.getUint32(24, true);
  const colourHeight = dv.getUint32(28, true);
  const bv0 = dv.getFloat32(32, true);
  const bvStep = dv.getFloat32(36, true);
  if (raw.length !== 40 + width * height + colourWidth * colourHeight) {
    throw new Error('Milky Way map: wrong length');
  }
  const codes = (off: number, w: number, h: number, put: (k: number, code: number) => void) => {
    for (let j = 0; j < h; j++) {
      let c = 0;
      for (let i = 0; i < w; i++) {
        c = (c + raw[off + j * w + i]!) & 255;
        put(j * w + i, c);
      }
    }
  };
  const log10 = new Float32Array(width * height);
  codes(40, width, height, (k, c) => (log10[k] = lo + c * step));
  const lut = new Map<number, Vec3>();
  const chroma = new Float32Array(colourWidth * colourHeight * 4);
  const bv = new Float32Array(colourWidth * colourHeight);
  codes(40 + width * height, colourWidth, colourHeight, (k, c) => {
    bv[k] = bv0 + c * bvStep;
    let rgb = lut.get(c);
    if (!rgb) lut.set(c, (rgb = starlightRgb(bv0 + c * bvStep)));
    chroma.set(rgb, 4 * k);
  });
  return { width, height, log10, colourWidth, colourHeight, bv, chroma };
}

/** Galactic longitude and latitude (degrees, l in [0, 360)) of a galactic unit vector. */
export function galacticLonLat(g: Vec3): { l: number; b: number } {
  const l = (Math.atan2(g[1], g[0]) * 180) / Math.PI;
  const b = (Math.atan2(g[2], Math.hypot(g[0], g[1])) * 180) / Math.PI;
  return { l: l < 0 ? l + 360 : l, b };
}

/**
 * The texel coordinates and weights of a map of w × h pixels at (l, b): bilinear between
 * the pixel centres, wrapping in l, held at the first and last rows.
 */
export function mapTexels(
  w: number,
  h: number,
  l: number,
  b: number,
): { i0: number; i1: number; j0: number; j1: number; fx: number; fy: number } {
  const x = (l / 360) * w - 0.5;
  const y = Math.min(Math.max(((90 - b) / 180) * h - 0.5, 0), h - 1);
  const fl = Math.floor(x);
  const i0 = (fl + w) % w;
  const j0 = Math.min(Math.floor(y), h - 2);
  return { i0, i1: (i0 + 1) % w, j0, j1: j0 + 1, fx: x - fl, fy: y - j0 };
}

/** The map's brightness (S10☉, V) towards a galactic unit vector: bilinear in log₁₀. */
export function milkyWayS10(m: MilkyWayMap, g: Vec3): number {
  const { l, b } = galacticLonLat(g);
  const t = mapTexels(m.width, m.height, l, b);
  const at = (i: number, j: number) => m.log10[j * m.width + i]!;
  const v =
    (1 - t.fy) * ((1 - t.fx) * at(t.i0, t.j0) + t.fx * at(t.i1, t.j0)) +
    t.fy * ((1 - t.fx) * at(t.i0, t.j1) + t.fx * at(t.i1, t.j1));
  return Math.pow(10, v);
}

/** Relative luminance (RGB) per S10☉ towards a galactic unit vector: bilinear. */
export function milkyWayChroma(m: MilkyWayMap, g: Vec3): Vec3 {
  const { l, b } = galacticLonLat(g);
  const t = mapTexels(m.colourWidth, m.colourHeight, l, b);
  const at = (i: number, j: number, k: number) => m.chroma[4 * (j * m.colourWidth + i) + k]!;
  const c = (k: number) =>
    (1 - t.fy) * ((1 - t.fx) * at(t.i0, t.j0, k) + t.fx * at(t.i1, t.j0, k)) +
    t.fy * ((1 - t.fx) * at(t.i0, t.j1, k) + t.fx * at(t.i1, t.j1, k));
  return [c(0), c(1), c(2)];
}

/** The Milky Way's light towards a galactic unit vector (relative luminance, RGB). */
export function milkyWayRgb(m: MilkyWayMap, g: Vec3): Vec3 {
  const s = milkyWayS10(m, g);
  const c = milkyWayChroma(m, g);
  return [s * c[0], s * c[1], s * c[2]];
}

/** An upper bound on the map's luminance (the layer's visibility test). */
export function milkyWayPeak(m: MilkyWayMap): number {
  let log = -Infinity;
  for (const v of m.log10) log = Math.max(log, v);
  let c = 0;
  for (let k = 0; k < m.chroma.length; k += 4) {
    c = Math.max(c, m.chroma[k]!, m.chroma[k + 1]!, m.chroma[k + 2]!);
  }
  return Math.pow(10, log) * c;
}
