/**
 * Eclipse shadows in the shaders (twin: `tabulatedEllipsoidFraction` in
 * core/optics/shadow.ts; which occulters, and where: sim/shadows.ts).
 *
 * Per material, up to MAX_OCCULTERS occulters, each given by its centre relative to the
 * receiver's centre and by the matrix that takes a vector from the receiver's body frame
 * into the occulter's unit-sphere space (its rotation, then 1/radii); the Sun's centre
 * likewise. All in true kilometres: a shaded point (displayed km, body frame) is brought to
 * true km by 1/S, so a shadow falls where it really does in readable scale too. Each
 * occulter then reduces to two disks exactly as `ellipsoidOcculter` does, and the visible
 * fraction is read from the shared table (a half-float texture, bilinear).
 *
 * Precision: the offsets are float64 differences rounded once (the Moon 384,400 km from
 * Earth, to 0.03 km). The separation is 2·asin(|q̂ + p̂|/2): an arccosine of a dot product
 * near 1 would lose 3·10⁻⁴ rad in float32, 8 % of the Sun's radius. The direction across
 * the limb is made perpendicular to the Sun twice, as in the twin (on the shadow's axis it
 * is rounding noise).
 *
 * Earth's air bends sunlight into its umbra (`bentLight`, ADR-0020; twin:
 * ShadowPlan.refractedAt): the same reduction for that occulter gives the depth in the
 * shadow, x = d − b, and the receiver's table (`buildUmbraTable`, a half-float RGBA strip,
 * linear) the light there in three channels.
 */

import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RedFormat,
  RGBAFormat,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { Node } from 'three/webgpu';
import {
  abs,
  asin,
  dot,
  float,
  If,
  length,
  max,
  min,
  normalize,
  select,
  sign,
  sqrt,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
} from 'three/tsl';
import { IDENTITY, type Mat3 } from '@/core/math/mat3';
import { buildVisibleFractionTable, SHADOW_TABLE } from '@/core/optics/shadow';
import { UMBRA_MODEL, type UmbraTable } from '@/core/optics/umbra';
import { MAX_OCCULTERS, type ShadowPlan } from '@/sim/shadows';
import type { BodyRuntime, World } from '@/sim/world';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

let sharedTable: DataTexture | null = null;

/** The visible-fraction table as a texture, built once and shared by every material. */
function shadowTable(): DataTexture {
  if (sharedTable) return sharedTable;
  const t = buildVisibleFractionTable();
  const data = new Uint16Array(t.values.length);
  for (let i = 0; i < data.length; i++) data[i] = DataUtils.toHalfFloat(t.values[i]!);
  const tex = new DataTexture(data, t.wSamples, t.qSamples, RedFormat, HalfFloatType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.needsUpdate = true;
  sharedTable = tex;
  return tex;
}

/** A strip for one table of bent light: RGBA half floats, linear, clamped. */
function bentStrip(): DataTexture {
  const n = UMBRA_MODEL.samples;
  const tex = new DataTexture(new Uint16Array(4 * n), n, 1, RGBAFormat, HalfFloatType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let bentPlaceholder: DataTexture | null = null;

/**
 * Per shadow plan and receiver: the strip its materials read, and the table it holds. A
 * material's texture node is built on a shared empty strip with the same sampler (on WebGPU
 * a texture node keeps the sampler it was built with) and pointed at its receiver's.
 */
const bentStrips = new WeakMap<ShadowPlan, Map<number, { tex: DataTexture; table: UmbraTable }>>();

function bentStripFor(plan: ShadowPlan, i: number, table: UmbraTable): DataTexture {
  let strips = bentStrips.get(plan);
  if (!strips)
    bentStrips.set(plan, (strips = new Map<number, { tex: DataTexture; table: UmbraTable }>()));
  let s = strips.get(i);
  if (!s) strips.set(i, (s = { tex: bentStrip(), table }));
  else if (s.table === table) return s.tex;
  s.table = table;
  const data = s.tex.image.data as Uint16Array;
  for (let j = 0; j < data.length; j++) data[j] = DataUtils.toHalfFloat(table.powLight[j]!);
  s.tex.needsUpdate = true;
  return s.tex;
}

/**
 * A material's occulters: `count` in use; the Sun's centre (`sun`) and each occulter's
 * (`centres`, xyz) relative to the receiver's centre, receiver body frame, true km; three
 * rows (xyz) per occulter taking the receiver's frame into the occulter's unit sphere;
 * `toTrue` = 1/S turns displayed km into true km.
 */
export function createEclipseUniforms() {
  return {
    count: uniform(0),
    sun: uniform(new Vector3(1.5e8, 0, 0)),
    sunRadiusKm: uniform(695_700),
    toTrue: uniform(1),
    centres: uniformArray(
      Array.from({ length: MAX_OCCULTERS }, () => new Vector4(0, 0, 0, 0)),
      'vec4',
    ),
    rows: uniformArray(
      Array.from({ length: 3 * MAX_OCCULTERS }, () => new Vector4(0, 0, 0, 0)),
      'vec4',
    ),
    /**
     * Light bent through the refractor's air (`bentLight`): 1 while the refractor shadows
     * the receiver; its centre and rows as above; k = R/(R + top); the table's x span (rad).
     */
    bent: uniform(0),
    bentCentre: uniform(new Vector3()),
    bentRow0: uniform(new Vector3(1, 0, 0)),
    bentRow1: uniform(new Vector3(0, 1, 0)),
    bentRow2: uniform(new Vector3(0, 0, 1)),
    bentK: uniform(1),
    bentSpan: uniform(new Vector2(0, 1)),
    bentTable: texture((bentPlaceholder ??= bentStrip())),
  };
}

export type EclipseUniforms = ReturnType<typeof createEclipseUniforms>;

/**
 * Fraction of the Sun's light reaching the point `pDisplay` (receiver body frame, displayed
 * km) past the occulters. Must be called inside a TSL `Fn`.
 */
export function sunLeft(e: EclipseUniforms, pDisplay: V3): F {
  const table = shadowTable();
  const { wSamples: nw, qSamples: nq } = SHADOW_TABLE;
  const p = pDisplay.mul(e.toTrue);
  const toSun = e.sun.sub(p);
  const sunDist = length(toSun);
  const s = toSun.div(sunDist);
  const a = asin(min(e.sunRadiusKm.div(sunDist), 1));
  const vis = float(1).toVar();
  for (let k = 0; k < MAX_OCCULTERS; k++) {
    If(e.count.greaterThan(k), () => {
      const c = (e.centres.element(k) as unknown as Node<'vec4'>).xyz;
      const r0 = (e.rows.element(3 * k) as unknown as Node<'vec4'>).xyz;
      const r1 = (e.rows.element(3 * k + 1) as unknown as Node<'vec4'>).xyz;
      const r2 = (e.rows.element(3 * k + 2) as unknown as Node<'vec4'>).xyz;
      const toUnit = (v: V3): V3 => vec3(dot(r0, v), dot(r1, v), dot(r2, v));
      const rel = p.sub(c);
      const pp = toUnit(rel);
      const qq = toUnit(s);
      const pr = length(pp);
      const qr = length(qq);
      const b = asin(min(float(1).div(pr), 1));
      const d = asin(min(length(qq.div(qr).add(pp.div(pr))).mul(0.5), 1)).mul(2);
      // The Sun's radius stretched across the limb (see ellipsoidOcculter).
      const e0 = rel.negate();
      const e1 = e0.sub(s.mul(dot(e0, s)));
      const e2 = e1.sub(s.mul(dot(e1, s)));
      const en = length(e2);
      const es = toUnit(e2.div(max(en, 1e-30)));
      const along = dot(es, qq).div(qr.mul(qr));
      const stretch = select(en.greaterThan(0), length(es.sub(qq.mul(along))).div(qr), float(1));
      const aa = a.mul(stretch);
      // Table coordinates (tableCoords in core/optics/shadow.ts).
      const q = aa.div(aa.add(b));
      const diff = abs(aa.sub(b));
      const w = select(
        d.greaterThanEqual(diff),
        d.sub(diff).div(min(aa, b).mul(2)),
        d.div(max(diff, 1e-30)).sub(1),
      );
      const tw = sign(w).mul(sqrt(abs(w)));
      const x = sign(q.sub(0.5)).mul(sqrt(abs(q.sub(0.5)).mul(2)));
      const uv = vec2(
        tw
          .add(1)
          .mul(0.5 * (nw - 1))
          .add(0.5)
          .div(nw),
        x
          .add(1)
          .mul(0.5 * (nq - 1))
          .add(0.5)
          .div(nq),
      );
      const f = texture(table, uv).level(float(0)).r;
      vis.mulAssign(select(pr.greaterThan(1), f, float(0)));
    });
  }
  return vis;
}

/**
 * Sunlight bent into the point `pDisplay` (receiver body frame, displayed km) through the
 * refractor's air, per channel, relative to the unobstructed Sun's: the twin of
 * ShadowPlan.refractedAt. Must be called inside a TSL `Fn`.
 */
export function bentLight(e: EclipseUniforms, pDisplay: V3): V3 {
  const n = UMBRA_MODEL.samples;
  const out = vec3(0, 0, 0).toVar();
  If(e.bent.greaterThan(0), () => {
    const p = pDisplay.mul(e.toTrue);
    const s = normalize(e.sun.sub(p));
    const toUnit = (v: V3): V3 => vec3(dot(e.bentRow0, v), dot(e.bentRow1, v), dot(e.bentRow2, v));
    const pp = toUnit(p.sub(e.bentCentre));
    const qq = toUnit(s);
    const pr = length(pp);
    const qr = length(qq);
    const d = asin(min(length(qq.div(qr).add(pp.div(pr))).mul(0.5), 1)).mul(2);
    const x = d.sub(asin(min(e.bentK.div(pr), 1)));
    const span = e.bentSpan;
    const u = max(x.sub(span.x).div(span.y.sub(span.x)), 0);
    const uv = vec2(
      min(u, 1)
        .mul(n - 1)
        .add(0.5)
        .div(n),
      0.5,
    );
    const q = e.bentTable.sample(uv).level(float(0)).rgb;
    out.assign(select(x.lessThan(span.y).and(pr.greaterThan(1)), q.mul(sqrt(q)), vec3(0, 0, 0)));
  });
  return out;
}

/**
 * Load receiver `rt`'s occulters from this frame's plan into `u`. `S` is the receiver's
 * display magnification.
 */
export function setEclipse(
  u: EclipseUniforms,
  plan: ShadowPlan,
  world: World,
  rt: BodyRuntime,
  S: number,
): void {
  const rec = plan.receivers[rt.index]!;
  const n = rec.occulters.length;
  u.count.value = n;
  const table = plan.umbraTable(rt.index);
  u.bent.value = table ? 1 : 0;
  if (n === 0) return;
  const R: Mat3 = rt.icrfToBody ?? IDENTITY;
  const sun = mul(R, rec.sun);
  u.sun.value.set(sun[0], sun[1], sun[2]);
  u.sunRadiusKm.value = plan.sunRadiusKm;
  u.toTrue.value = 1 / S;
  for (let k = 0; k < n; k++) {
    const occ = world.bodies[rec.occulters[k]!]!;
    const Ro: Mat3 = occ.icrfToBody ?? IDENTITY;
    const radii = plan.occulterRadiiKm(occ.index);
    const c = mul(R, rec.offsets[k]!);
    (u.centres.array[k] as Vector4).set(c[0], c[1], c[2], 0);
    if (table && k === rec.refractor) u.bentCentre.value.set(c[0], c[1], c[2]);
    // Row i of diag(1/radii)·Ro·Rᵀ.
    for (let i = 0; i < 3; i++) {
      const row = [0, 0, 0];
      for (let j = 0; j < 3; j++) {
        row[j] =
          (Ro[3 * i]! * R[3 * j]! +
            Ro[3 * i + 1]! * R[3 * j + 1]! +
            Ro[3 * i + 2]! * R[3 * j + 2]!) /
          radii[i]!;
      }
      (u.rows.array[3 * k + i] as Vector4).set(row[0]!, row[1]!, row[2]!, 0);
      if (table && k === rec.refractor)
        [u.bentRow0, u.bentRow1, u.bentRow2][i]!.value.set(row[0]!, row[1]!, row[2]);
    }
  }
  if (table) {
    u.bentK.value = plan.refractorK;
    u.bentSpan.value.set(table.xMin, table.xMax);
    u.bentTable.value = bentStripFor(plan, rt.index, table);
  }
}

function mul(m: Mat3, v: readonly number[]): [number, number, number] {
  return [
    m[0] * v[0]! + m[1] * v[1]! + m[2] * v[2]!,
    m[3] * v[0]! + m[4] * v[1]! + m[5] * v[2]!,
    m[6] * v[0]! + m[7] * v[1]! + m[8] * v[2]!,
  ];
}
