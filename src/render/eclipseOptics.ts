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
 */

import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RedFormat,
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
  if (n === 0) return;
  const R: Mat3 = rt.icrfToBody ?? IDENTITY;
  const sun = mul(R, rec.sun);
  u.sun.value.set(sun[0], sun[1], sun[2]);
  u.sunRadiusKm.value = plan.sunRadiusKm;
  u.toTrue.value = 1 / S;
  for (let k = 0; k < n; k++) {
    const occ = world.bodies[rec.occulters[k]!]!;
    const Ro: Mat3 = occ.icrfToBody ?? IDENTITY;
    const radii = occ.radiiKm!;
    const c = mul(R, rec.offsets[k]!);
    (u.centres.array[k] as Vector4).set(c[0], c[1], c[2], 0);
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
    }
  }
}

function mul(m: Mat3, v: readonly number[]): [number, number, number] {
  return [
    m[0] * v[0]! + m[1] * v[1]! + m[2] * v[2]!,
    m[3] * v[0]! + m[4] * v[1]! + m[5] * v[2]!,
    m[6] * v[0]! + m[7] * v[1]! + m[8] * v[2]!,
  ];
}
