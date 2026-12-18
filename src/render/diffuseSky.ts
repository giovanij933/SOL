/**
 * The night sky's diffuse light: the zodiacal light (core/optics/zodiacal.ts, its twin) and
 * the Milky Way's, the stars not drawn one by one (core/optics/milkyWay.ts, its twin).
 *
 * Drawn behind everything: a box around the camera (which sits at the render origin) at the
 * stars' distance, its back faces drawn first among the transparent layers (renderOrder −11,
 * before the stars), without writing depth, so that every body hides it. Each fragment takes
 * its ray from its place on the box and looks the light up along it. In the sky view the ray
 * is un-refracted first (skyOptics.ts), as a body's is, and the air's two passes then dim the
 * light as they dim the stars (atmosphereMaterial.ts); aberration (20″) is left out.
 *
 * It is physical light, written through `expose()`, but kept out of the meter
 * (`overlayBlending(m, 'keep')`, as the comets' light is, CLAUDE.md): in space it covers the
 * whole frame, and metered it would join every body in view into one object the size of the
 * frame. From the ground the air's light pass marks the sky as metered anyway, this light in
 * it, as the eye takes the whole night sky in. Where even the brightest zodiacal light could
 * not show at the frame's exposure (by day), the box is not drawn.
 *
 * The Milky Way's map arrives after the first frames (`setMilkyWay`); its textures are made
 * at full size at the start and filled then, never swapped (CLAUDE.md, placeholders).
 */

import {
  BackSide,
  BoxGeometry,
  DataTexture,
  FloatType,
  Mesh,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  Vector3,
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  abs,
  atan,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  clamp,
  dot,
  float,
  floor,
  Fn,
  If,
  int,
  ivec2,
  length,
  min,
  mix,
  normalize,
  pow,
  screenUV,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ICRS_TO_GALACTIC } from '@/core/frames/galactic';
import { multiply, transpose } from '@/core/math/mat3';
import { milkyWayPeak, type MilkyWayMap } from '@/core/optics/milkyWay';
import type { Node } from 'three/webgpu';
import { AU_KM } from '@/core/units/constants';
import {
  ZODIACAL_RGB_30,
  ZODIACAL_RGB_90,
  zodiacalGrid,
  zodiacalWeight,
} from '@/core/optics/zodiacal';
import type { Vec3 } from '@/core/math/vec3';
import { S10_LUMINANCE } from '@/core/optics/colour';
import { ICRF_TO_RENDER, toRender } from './frame';
import { expose, overlayAlpha, overlayBlending } from './hdr';
import { INVISIBLE } from './moonlight';
import { unrefractDir, type SkyOptics } from './skyOptics';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/** Half the box's side (km): the stars' distance, far inside the far plane (1e15 km). */
const BOX_KM = 1e12;
const DEG = 180 / Math.PI;
/** The Milky Way map's size (orrery_pipeline/data/milkyway.py). */
export const MILKY_WAY_SIZE = { width: 1024, height: 512, colourWidth: 256, colourHeight: 128 };
/** Render frame → galactic (row-major). */
export const RENDER_TO_GALACTIC = multiply(ICRS_TO_GALACTIC, transpose(ICRF_TO_RENDER));

export class DiffuseSkyLayer {
  readonly mesh: Mesh;
  /** Draw it (tests compare frames with and without; it also follows the stars' setting). */
  enabled = true;
  /** The Sun's direction from the camera (render frame, unit). */
  private readonly sunDir = uniform(new Vector3(1, 0, 0));
  /** The zodiacal table's share (`zodiacalWeight`) times its colour scale. */
  private readonly zodiacal = uniform(1);
  private readonly grid = zodiacalGrid();
  /** The brightest zodiacal light the layer can hold (relative luminance). */
  private readonly peak: number;
  /** The Milky Way's share: 0 until its map arrives. */
  private readonly milky = uniform(0);
  private milkyPeak = 0;
  private readonly milkyLog: DataTexture;
  private readonly milkyChroma: DataTexture;

  constructor(optics: SkyOptics) {
    const table = new DataTexture(this.grid.log10, 181, 91, RedFormat, FloatType);
    table.minFilter = NearestFilter;
    table.magFilter = NearestFilter;
    table.generateMipmaps = false;
    table.needsUpdate = true;
    let max = 0;
    for (const v of this.grid.log10) max = Math.max(max, v);
    this.peak = Math.pow(10, max) * S10_LUMINANCE * 1.1;
    const { width, height, colourWidth, colourHeight } = MILKY_WAY_SIZE;
    this.milkyLog = dataTexture(new Float32Array(width * height), width, height, RedFormat);
    this.milkyChroma = dataTexture(
      new Float32Array(colourWidth * colourHeight * 4),
      colourWidth,
      colourHeight,
      RGBAFormat,
    );
    const milkyLog = this.milkyLog;
    const milkyChroma = this.milkyChroma;
    const milky = this.milky;

    const material = new MeshBasicNodeMaterial();
    material.side = BackSide;
    material.transparent = true;
    material.depthTest = true;
    material.depthWrite = false;
    overlayBlending(material, 'keep');
    const sun = this.sunDir;
    const weight = this.zodiacal;
    material.colorNode = Fn(() => {
      const ray = pixelRay().toVar();
      If(optics.k.greaterThan(0), () => {
        ray.assign(unrefractDir(ray, optics.zenithRender, optics.k));
      });
      const rgb = zodiacalLight(ray, sun, table)
        .mul(weight)
        .add(milkyWayLight(ray, milkyLog, milkyChroma).mul(milky));
      return vec4(expose(rgb), overlayAlpha('keep'));
    })();

    this.mesh = new Mesh(new BoxGeometry(2 * BOX_KM, 2 * BOX_KM, 2 * BOX_KM), material);
    this.mesh.name = 'diffuse sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -11;
  }

  /**
   * Set for a frame: the camera and the Sun (SSB-relative ICRF km; null if the Sun is not
   * available), the frame's exposure, whether the background sky is shown at all.
   */
  update(camera: Vec3, sun: Vec3 | null, exposure: number, show: boolean): void {
    let w = 0;
    if (sun) {
      const rel = toRender([sun[0] - camera[0], sun[1] - camera[1], sun[2] - camera[2]]);
      const len = Math.hypot(rel[0], rel[1], rel[2]);
      this.sunDir.value.set(rel[0] / len, rel[1] / len, rel[2] / len);
      w = zodiacalWeight([-rel[0] / AU_KM, -rel[1] / AU_KM, -rel[2] / AU_KM]);
    }
    this.zodiacal.value = w;
    const peak = this.peak * w + this.milkyPeak * this.milky.value;
    this.mesh.visible = this.enabled && show && peak > 0 && exposure * peak >= INVISIBLE;
  }

  /** The Milky Way's map, once loaded (core/optics/milkyWay.ts `parseMilkyWay`). */
  setMilkyWay(m: MilkyWayMap): void {
    const s = MILKY_WAY_SIZE;
    if (
      m.width !== s.width ||
      m.height !== s.height ||
      m.colourWidth !== s.colourWidth ||
      m.colourHeight !== s.colourHeight
    ) {
      throw new Error('Milky Way map: unexpected size');
    }
    (this.milkyLog.image.data as Float32Array).set(m.log10);
    (this.milkyChroma.image.data as Float32Array).set(m.chroma);
    this.milkyLog.needsUpdate = true;
    this.milkyChroma.needsUpdate = true;
    this.milkyPeak = milkyWayPeak(m) * 1.1;
    this.milky.value = 1;
  }

  /** True once the Milky Way's map is in (tests wait for it). */
  get hasMilkyWay(): boolean {
    return this.milky.value > 0;
  }
}

function dataTexture(
  data: Float32Array,
  width: number,
  height: number,
  format: typeof RedFormat | typeof RGBAFormat,
): DataTexture {
  const t = new DataTexture(data, width, height, format, FloatType);
  t.minFilter = NearestFilter;
  t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * The ray through this fragment's pixel (render frame, unit), from its place on the screen
 * and the camera's matrices. Not from the box's interpolated position: the box's faces are
 * clipped at the near plane (1 m) where they pass beside the camera, 10¹² km away, and across
 * a clipped triangle float32 cannot carry the perspective weights (a range of 10¹⁵): whole
 * patches of sky took rays tens of degrees off.
 */
function pixelRay(): V3 {
  const ndc = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2)));
  // Any depth on the ray will do; halfway keeps w well away from 0 for either depth mapping.
  const p = cameraProjectionMatrixInverse.mul(vec4(ndc, 0.5, 1));
  return normalize(cameraWorldMatrix.mul(vec4(p.xyz.div(p.w), 0)).xyz);
}

/**
 * The zodiacal light along `d` (render frame, unit) with the Sun towards `sun`: the 1° table
 * of log₁₀ S10☉ read texel by texel and weighed bilinearly, in the colour of the elongation
 * (twin: `zodiacalRgb`, `helioecliptic`, `zodiacalFromGrid`).
 */
function zodiacalLight(d: V3, sun: V3, table: DataTexture): V3 {
  const ax = d.x.mul(sun.x).add(d.z.mul(sun.z));
  const cx = d.x.mul(sun.z).sub(d.z.mul(sun.x));
  const dLon = atan(abs(cx), ax).mul(DEG);
  const beta = atan(abs(d.y), length(vec2(d.x, d.z))).mul(DEG);
  const cosE = dot(d, sun);
  const sinE = length(d.cross(sun));
  const elong = atan(sinE, cosE).mul(DEG);
  const x = clamp(dLon, 0, 180);
  const y = clamp(beta, 0, 90);
  const i = min(floor(x), float(179));
  const j = min(floor(y), float(89));
  const fx = x.sub(i);
  const fy = y.sub(j);
  const at = (a: F, b: F): F => textureLoad(table, ivec2(int(a), int(b))).x;
  const i1 = i.add(1);
  const j1 = j.add(1);
  const v = mix(mix(at(i, j), at(i1, j), fx), mix(at(i, j1), at(i1, j1), fx), fy);
  const r = clamp(elong.sub(30).div(60), 0, 1);
  const colour = mix(vec3(...ZODIACAL_RGB_30), vec3(...ZODIACAL_RGB_90), r);
  return colour.mul(pow(float(10), v));
}

/**
 * The Milky Way's light along `d` (render frame, unit): the brightness map (log₁₀ S10☉)
 * and the colour map (RGB per S10☉) each read texel by texel and weighed bilinearly between
 * pixel centres, wrapping in l and held at the first and last rows (twin: `milkyWayRgb`,
 * `mapTexels`).
 */
function milkyWayLight(d: V3, log: DataTexture, chroma: DataTexture): V3 {
  const m = RENDER_TO_GALACTIC;
  const gx = dot(vec3(m[0], m[1], m[2]), d);
  const gy = dot(vec3(m[3], m[4], m[5]), d);
  const gz = dot(vec3(m[6], m[7], m[8]), d);
  const l = atan(gy, gx).mul(DEG);
  const b = atan(gz, length(vec2(gx, gy))).mul(DEG);
  const s = MILKY_WAY_SIZE;
  const texels = (w: number, h: number) => {
    const x = l.div(360).mul(w).sub(0.5);
    const y = clamp(float(90).sub(b).div(180).mul(h).sub(0.5), 0, h - 1);
    const fl = floor(x);
    const wrap = (a: F): F => a.sub(floor(a.div(w)).mul(w));
    const i0 = wrap(fl);
    const j0 = min(floor(y), float(h - 2));
    return { i0, i1: wrap(i0.add(1)), j0, j1: j0.add(1), fx: x.sub(fl), fy: y.sub(j0) };
  };
  const t = texels(s.width, s.height);
  const lv = (i: F, j: F): F => textureLoad(log, ivec2(int(i), int(j))).x;
  const v = mix(
    mix(lv(t.i0, t.j0), lv(t.i1, t.j0), t.fx),
    mix(lv(t.i0, t.j1), lv(t.i1, t.j1), t.fx),
    t.fy,
  );
  const c = texels(s.colourWidth, s.colourHeight);
  const cv = (i: F, j: F): V3 => textureLoad(chroma, ivec2(int(i), int(j))).xyz;
  const rgb = mix(
    mix(cv(c.i0, c.j0), cv(c.i1, c.j0), c.fx),
    mix(cv(c.i0, c.j1), cv(c.i1, c.j1), c.fx),
    c.fy,
  );
  return rgb.mul(pow(float(10), v));
}
