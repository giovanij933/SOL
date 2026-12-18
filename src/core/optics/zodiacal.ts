/**
 * Zodiacal light (pure): sunlight scattered by the interplanetary dust, as Leinert et al.
 * (1998) tabulate it for an observer at 1 au. Twin of the shader half in render/diffuseSky.ts.
 *
 * Brightness. Table 17 of the paper (generated/zodiacal.ts) gives the light at 500 nm by
 * helioecliptic longitude λ − λ☉ and ecliptic latitude β, annually averaged, symmetric in the
 * signs of both. It is taken in S10☉ (Table 16, the same table ÷ 1.28) and interpolated
 * bilinearly in log brightness between its nodes, as smooth as the paper's 5° to 15° steps
 * allow; the ecliptic pole (60 S10☉, 77 in Table 17's unit) is in the caption. Eight cells
 * within about 15° of the Sun are blank in the paper: they are filled by carrying the
 * brightness's log slope along each row of constant β towards the Sun (provisional: the
 * inner zodiacal light and the F-corona are not modelled beyond it).
 *
 * Colour. The light is the Sun's, reddened by the dust: Leinert's eq. 22 gives the
 * reddening f(λ) relative to the solar spectrum (1 at 500 nm) at elongations 30° and 90°,
 * between which it is interpolated linearly in elongation (§8.4.2; constant outside). With
 * colour.ts's sunlight, 1 S10☉ at 500 nm is then about 1.03 S10☉ of luminance, slightly warm.
 *
 * Where. The table holds near Earth's orbit, in the ecliptic plane: the cloud is denser
 * nearer the Sun (about r^−2.3 at 90° elongation, Helios) and thins above the plane. The light
 * is drawn in full within 0.05 au of 1 au from the Sun and 0.02 au of the ecliptic plane, and
 * fades out by 0.15 au and 0.06 au (`zodiacalWeight`); elsewhere it is not modelled.
 *
 * GPU table. The shader reads log₁₀ of the brightness on a 1° grid (`zodiacalGrid`), four
 * texels and bilinear weights of its own: every node of the paper's grid falls on a whole
 * degree, so the 1° grid's bilinear interpolant is the paper's log-bilinear one exactly.
 *
 * Frame: the render frame (render/frame.ts), whose axes are ecliptic (y the ecliptic's
 * north). Units: the renderer's relative luminance per channel (colour.ts).
 */

import type { Vec3 } from '@/core/math/vec3';
import { reshapedSunlightRgb } from './colour';
import {
  TABLE17_PER_S10,
  ZODIACAL_500NM,
  ZODIACAL_BETA_DEG,
  ZODIACAL_DLON_DEG,
} from './generated/zodiacal';

const DEG = Math.PI / 180;

/** Table 17 in S10☉, blanks filled (see the module comment): rows λ − λ☉, columns β. */
export const ZODIACAL_S10: readonly (readonly number[])[] = (() => {
  const rows = ZODIACAL_500NM.map((r) => r.map((v) => (v === null ? NaN : v / TABLE17_PER_S10)));
  const x = ZODIACAL_DLON_DEG;
  for (let j = 0; j < ZODIACAL_BETA_DEG.length; j++) {
    let i0 = 0;
    while (Number.isNaN(rows[i0]![j]!)) i0++;
    if (i0 === 0) continue;
    const a = Math.log(rows[i0]![j]!);
    const slope = (a - Math.log(rows[i0 + 1]![j]!)) / (x[i0 + 1]! - x[i0]!);
    for (let i = 0; i < i0; i++) rows[i]![j] = Math.exp(a + slope * (x[i0]! - x[i]!));
  }
  return rows;
})();

/** Index of the cell of `axis` holding x (clamped to the axis), and the fraction across it. */
function locate(axis: readonly number[], x: number): { i: number; f: number } {
  const n = axis.length;
  if (x <= axis[0]!) return { i: 0, f: 0 };
  if (x >= axis[n - 1]!) return { i: n - 2, f: 1 };
  let i = 0;
  while (axis[i + 1]! < x) i++;
  return { i, f: (x - axis[i]!) / (axis[i + 1]! - axis[i]!) };
}

/**
 * The zodiacal light at 500 nm (S10☉) λ − λ☉ = `dLonDeg` and β = `betaDeg` from the Sun,
 * seen from 1 au: the paper's table, log-bilinear between nodes (signs folded).
 */
export function zodiacalS10(dLonDeg: number, betaDeg: number): number {
  let dl = Math.abs(dLonDeg) % 360;
  if (dl > 180) dl = 360 - dl;
  const b = Math.min(Math.abs(betaDeg), 90);
  const u = locate(ZODIACAL_DLON_DEG, dl);
  const v = locate(ZODIACAL_BETA_DEG, b);
  const t = ZODIACAL_S10;
  const l = (i: number, j: number) => Math.log(t[i]![j]!);
  return Math.exp(
    (1 - u.f) * ((1 - v.f) * l(u.i, v.i) + v.f * l(u.i, v.i + 1)) +
      u.f * ((1 - v.f) * l(u.i + 1, v.i) + v.f * l(u.i + 1, v.i + 1)),
  );
}

/** The 1° grid the shader reads: log₁₀ S10☉ at λ − λ☉ = 0…180° (x) and β = 0…90° (y). */
export interface ZodiacalGrid {
  readonly width: 181;
  readonly height: 91;
  readonly log10: Float32Array;
}

export function zodiacalGrid(): ZodiacalGrid {
  const log10 = new Float32Array(181 * 91);
  for (let j = 0; j <= 90; j++) {
    for (let i = 0; i <= 180; i++) log10[j * 181 + i] = Math.log10(zodiacalS10(i, j));
  }
  return { width: 181, height: 91, log10 };
}

/** The shader's lookup: bilinear in log₁₀ on the 1° grid, at |λ − λ☉| and |β| in degrees. */
export function zodiacalFromGrid(g: ZodiacalGrid, dLonDeg: number, betaDeg: number): number {
  const x = Math.min(Math.max(dLonDeg, 0), 180);
  const y = Math.min(Math.max(betaDeg, 0), 90);
  const i = Math.min(Math.floor(x), 179);
  const j = Math.min(Math.floor(y), 89);
  const fx = x - i;
  const fy = y - j;
  const at = (a: number, b: number) => g.log10[b * 181 + a]!;
  const v =
    (1 - fy) * ((1 - fx) * at(i, j) + fx * at(i + 1, j)) +
    fy * ((1 - fx) * at(i, j + 1) + fx * at(i + 1, j + 1));
  return Math.pow(10, v);
}

/** Leinert's eq. 22: the dust's reddening of sunlight at elongation 30° and at 90°. */
export function zodiacalReddening(elongationDeg: 30 | 90): (nm: number) => number {
  const [blue, red] = elongationDeg === 30 ? [1.2, 0.8] : [0.9, 0.6];
  return (nm) => 1 + (nm <= 500 ? blue : red) * Math.log10(nm / 500);
}

/** RGB of 1 S10☉ (at 500 nm) of zodiacal light at elongations ≤ 30° and ≥ 90°. */
export const ZODIACAL_RGB_30: Vec3 = reshapedSunlightRgb(zodiacalReddening(30));
export const ZODIACAL_RGB_90: Vec3 = reshapedSunlightRgb(zodiacalReddening(90));

/**
 * Helioecliptic place of the direction `d` seen with the Sun towards `sun` (unit vectors in
 * the render frame): |λ − λ☉|, |β| and the elongation, in degrees. In atan2 form, as the
 * shader has it, stable at every angle.
 */
export function helioecliptic(d: Vec3, sun: Vec3): { dLon: number; beta: number; elong: number } {
  const ax = d[0] * sun[0] + d[2] * sun[2];
  const cx = d[0] * sun[2] - d[2] * sun[0];
  const dLon = Math.atan2(Math.abs(cx), ax) / DEG;
  const beta = Math.atan2(Math.abs(d[1]), Math.hypot(d[0], d[2])) / DEG;
  const c = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2];
  const s = Math.hypot(
    d[1] * sun[2] - d[2] * sun[1],
    d[2] * sun[0] - d[0] * sun[2],
    d[0] * sun[1] - d[1] * sun[0],
  );
  return { dLon, beta, elong: Math.atan2(s, c) / DEG };
}

/** The zodiacal light towards `d` (render frame) with the Sun towards `sun`, per channel. */
export function zodiacalRgb(g: ZodiacalGrid, d: Vec3, sun: Vec3): Vec3 {
  const h = helioecliptic(d, sun);
  const n = zodiacalFromGrid(g, h.dLon, h.beta);
  const r = Math.min(Math.max((h.elong - 30) / 60, 0), 1);
  const c = (k: number) => n * ((1 - r) * ZODIACAL_RGB_30[k]! + r * ZODIACAL_RGB_90[k]!);
  return [c(0), c(1), c(2)];
}

/** Distances (au) within which the table is drawn in full, and by which it has faded out. */
export const ZODIACAL_REACH = { radial: [0.05, 0.15], height: [0.02, 0.06] } as const;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * How much of the 1 au table to draw for an observer at `fromSunAu` from the Sun (render
 * frame, au; y is the height above the ecliptic plane): 1 near Earth's orbit, 0 away from it.
 */
export function zodiacalWeight(fromSunAu: Vec3): number {
  const r = Math.hypot(fromSunAu[0], fromSunAu[1], fromSunAu[2]);
  const R = ZODIACAL_REACH;
  return (
    (1 - smoothstep(R.radial[0], R.radial[1], Math.abs(r - 1))) *
    (1 - smoothstep(R.height[0], R.height[1], Math.abs(fromSunAu[1])))
  );
}
