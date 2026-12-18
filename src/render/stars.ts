/**
 * Star field from the pipeline's HYG binaries (format documented in
 * pipeline/src/orrery_pipeline/data/stars.py). Stars are placed at a fixed 10¹² km along
 * their ICRS direction, propagated by proper motion to the current epoch: far beyond every
 * body (so bodies occlude them through the depth test) and well inside the far plane.
 */

import type { DepthMode } from './bodyMaterial';
import { icrfToRender } from './frame';
import type { SkyOptics } from './skyOptics';
import { SpriteBatch } from './sprites';
import { Vector3 } from 'three';
import type { Node } from 'three/webgpu';

const STAR_DISTANCE_KM = 1e12;
const MAS = Math.PI / (180 * 3600 * 1000);

export interface StarRecord {
  ra: number;
  dec: number;
  vmag: number;
  bv: number;
}

export function decodeStars(buf: ArrayBuffer, epochYear: number): StarRecord[] {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'ORST') throw new Error('Not a star file');
  const version = dv.getUint16(4, true);
  if (version !== 1) throw new Error(`Unsupported star file version ${version}`);
  const n = dv.getUint32(8, true);
  const fileEpoch = dv.getFloat32(12, true);
  let off = 16;
  const ra = new Float32Array(buf.slice(off, off + 4 * n));
  off += 4 * n;
  const dec = new Float32Array(buf.slice(off, off + 4 * n));
  off += 4 * n;
  const pmRa = new Int16Array(buf.slice(off, off + 2 * n));
  off += 2 * n;
  const pmDec = new Int16Array(buf.slice(off, off + 2 * n));
  off += 2 * n;
  const mag = new Uint8Array(buf, off, n);
  off += n;
  const bv = new Int8Array(buf, off, n);
  const dt = epochYear - fileEpoch;
  const out: StarRecord[] = new Array<StarRecord>(n);
  for (let i = 0; i < n; i++) {
    const d = dec[i]! + pmDec[i]! * MAS * dt;
    const cd = Math.cos(dec[i]!);
    const a = ra[i]! + (cd > 1e-9 ? (pmRa[i]! * MAS * dt) / cd : 0);
    out[i] = { ra: a, dec: d, vmag: mag[i]! / 20 - 1.5, bv: bv[i]! / 50 };
  }
  return out;
}

/** B−V → linear RGB (normalised to max 1) via Ballesteros' temperature and a Planck fit. */
export function bvToRgb(bv: number): [number, number, number] {
  const b = Math.min(Math.max(bv, -0.4), 2.0);
  const T = 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
  // Blackbody chromaticity → linear sRGB, fitted to Mitchell Charity's table (2° CMFs, D65).
  const t = T / 100;
  let r: number;
  let g: number;
  let bl: number;
  if (t <= 66) {
    r = 1;
    g = Math.min(Math.max((99.47 * Math.log(t) - 161.12) / 255, 0), 1);
    bl = t <= 19 ? 0 : Math.min(Math.max((138.52 * Math.log(t - 10) - 305.04) / 255, 0), 1);
  } else {
    r = Math.min(Math.max((329.7 * Math.pow(t - 60, -0.1332)) / 255, 0), 1);
    g = Math.min(Math.max((288.12 * Math.pow(t - 60, -0.0755)) / 255, 0), 1);
    bl = 1;
  }
  // The fit is in sRGB-encoded units; linearise, then pull 35 % towards white: the eye sees
  // star colours far less saturated than their spectra suggest.
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const mix = (c: number) => 0.65 * lin(c) + 0.35;
  const m = Math.max(mix(r), mix(g), mix(bl));
  return [mix(r) / m, mix(g) / m, mix(bl) / m];
}

/**
 * The star field. Each star keeps its colour and magnitude; the sprite shader styles it
 * (`pointStyle`, sim/exposure.ts) after the exposure's magnitude shift, so a bright scene
 * hides the faint stars first, then all of them.
 */
export class StarLayer {
  readonly batch: SpriteBatch;
  /**
   * Draw them, as the settings allow. Tests turn the stars off alone to measure the diffuse
   * light behind them (render/diffuseSky.ts), which the stars' setting also hides.
   */
  enabled = true;
  private filled = 0;

  /** `optics`: in the sky view, each star is drawn where it appears (render/skyOptics.ts). */
  constructor(capacity: number, depth: DepthMode, optics?: SkyOptics) {
    this.batch = new SpriteBatch(capacity, depth, {
      dynamic: false,
      name: 'stars',
      sky: true,
      magnitudes: true,
      mask: 'keep',
      ...(optics ? { centre: (c: Node<'vec3'>) => optics.apparentStar(c) } : {}),
    });
    this.batch.count = 0;
    this.batch.mesh.renderOrder = -10;
  }

  /** Draw the stars this many magnitudes fainter than they are (≥ 0). */
  set magnitudeShift(dm: number) {
    this.batch.magnitudeShift.value = dm;
  }

  add(stars: readonly StarRecord[]): void {
    const v = new Vector3();
    const { positions, styles } = this.batch;
    for (const s of stars) {
      if (this.filled >= this.batch.capacity) break;
      const i = this.filled++;
      const cd = Math.cos(s.dec);
      icrfToRender(
        [
          STAR_DISTANCE_KM * cd * Math.cos(s.ra),
          STAR_DISTANCE_KM * cd * Math.sin(s.ra),
          STAR_DISTANCE_KM * Math.sin(s.dec),
        ],
        v,
      );
      positions[3 * i] = v.x;
      positions[3 * i + 1] = v.y;
      positions[3 * i + 2] = v.z;
      const [r, g, b] = bvToRgb(s.bv);
      styles[4 * i] = r;
      styles[4 * i + 1] = g;
      styles[4 * i + 2] = b;
      styles[4 * i + 3] = s.vmag;
    }
    this.batch.count = this.filled;
    this.batch.markDirty();
  }
}
