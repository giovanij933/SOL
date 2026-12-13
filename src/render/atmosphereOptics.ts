/**
 * TSL versions of the atmosphere optics in `core/optics/atmosphere.ts`, shared by the
 * atmosphere, cloud and body materials. Each function mirrors its plain-math twin, whose
 * tests define the behaviour; the constants are imported from there so the two cannot
 * drift. Lengths are displayed kilometres (readable scale multiplies them, and divides the
 * coefficients, by the same factor; see `scaleAtmosphere`).
 */

import { DataTexture, FloatType, NearestFilter, RGBAFormat, Vector2, Vector3 } from 'three';
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  floor,
  If,
  int,
  ivec2,
  length,
  Loop,
  max,
  min,
  mix,
  normalize,
  select,
  sign,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec3,
} from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';
import {
  type Atmosphere,
  EXP_MAX,
  ozoneVerticalDepth,
  type SkyTable,
  STEPS,
} from '@/core/optics/atmosphere';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/** One body's atmosphere as uniforms (displayed units), set each frame by `setAtmosphere`. */
export interface AtmosphereUniforms {
  /** Rayleigh extinction (= scattering) per km at altitude 0. */
  readonly betaR: { value: Vector3 };
  /** Aerosol extinction and scattering per km at altitude 0 (zero without aerosols). */
  readonly betaMe: { value: Vector3 };
  readonly betaMs: { value: Vector3 };
  readonly hR: { value: number };
  readonly hM: { value: number };
  readonly g: { value: number };
  /** 1 / the planet's displayed semi-axes. */
  readonly invRadii: { value: Vector3 };
  /** Unit vector towards the Sun, body frame. */
  readonly sunDir: { value: Vector3 };
  readonly sunAngularRadius: { value: number };
  /** Ozone absorption per km at the tent's peak (zero without ozone), its height, half-width. */
  readonly betaO: { value: Vector3 };
  readonly ozoneCentre: { value: number };
  readonly ozoneHalfWidth: { value: number };
  /** The ozone's vertical optical depth, which the table's air mass multiplies. */
  readonly tauO: { value: Vector3 };
  /** Height of the top above the surface: the table's height axis runs to it. */
  readonly top: { value: number };
  /** The sky table (`skyTableTexture`), and its width and height in samples. */
  readonly table: { value: DataTexture };
  readonly tableSize: { value: Vector2 };
  /**
   * The second light (the planet's brightest moon, render/moonlight.ts): its position
   * relative to the planet's centre (body frame, displayed km: true km × S, so directions
   * from displayed points are true), angular radius, irradiance per channel relative to the
   * Sun's, and 1 to draw its light, 0 to skip it (where it could not show).
   */
  readonly moonPos: { value: Vector3 };
  readonly moonAngularRadius: { value: number };
  readonly moonWeight: { value: Vector3 };
  readonly moonOn: { value: number };
}

/** Uniform nodes, for building shaders. */
export interface AtmosphereNodes {
  readonly betaR: V3;
  readonly betaMe: V3;
  readonly betaMs: V3;
  readonly hR: F;
  readonly hM: F;
  readonly g: F;
  readonly invRadii: V3;
  readonly sunDir: V3;
  readonly sunAngularRadius: F;
  readonly betaO: V3;
  readonly ozoneCentre: F;
  readonly ozoneHalfWidth: F;
  readonly tauO: V3;
  readonly top: F;
  readonly table: TextureNode;
  readonly tableSize: V2;
  readonly moonPos: V3;
  readonly moonAngularRadius: F;
  readonly moonWeight: V3;
  readonly moonOn: F;
}

/** Until an atmosphere's table loads: zeros, which add no light and no ozone air mass. */
const NO_TABLE = rgbaFloatTexture(new Float32Array(16), 2, 2);
const textures = new WeakMap<SkyTable, DataTexture>();

function rgbaFloatTexture(data: Float32Array, width: number, height: number): DataTexture {
  const t = new DataTexture(data, width, height, RGBAFormat, FloatType);
  // Read texel by texel and blended in the shader (`skyTable`), like the twin.
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** The GPU texture of a sky table (one per table, shared by every material). */
export function skyTableTexture(table: SkyTable | null): DataTexture {
  if (!table) return NO_TABLE;
  let t = textures.get(table);
  if (!t) {
    t = rgbaFloatTexture(table.data, table.width, table.height);
    textures.set(table, t);
  }
  return t;
}

export function createAtmosphereUniforms(): {
  uniforms: AtmosphereUniforms;
  nodes: AtmosphereNodes;
} {
  const n = {
    betaR: uniform(new Vector3()),
    betaMe: uniform(new Vector3()),
    betaMs: uniform(new Vector3()),
    hR: uniform(8),
    hM: uniform(1),
    g: uniform(0),
    invRadii: uniform(new Vector3(1, 1, 1)),
    sunDir: uniform(new Vector3(1, 0, 0)),
    sunAngularRadius: uniform(0.00465),
    betaO: uniform(new Vector3()),
    ozoneCentre: uniform(0),
    ozoneHalfWidth: uniform(1),
    tauO: uniform(new Vector3()),
    top: uniform(80),
    table: texture(NO_TABLE),
    tableSize: uniform(new Vector2(2, 2)),
    moonPos: uniform(new Vector3(0, 0, 4e5)),
    moonAngularRadius: uniform(0.0045),
    moonWeight: uniform(new Vector3()),
    moonOn: uniform(0),
  };
  return {
    uniforms: n as unknown as AtmosphereUniforms,
    nodes: n,
  };
}

/** Copy an (already scaled) atmosphere into uniforms. */
export function setAtmosphere(u: AtmosphereUniforms, a: Atmosphere): void {
  const o = a.ozone;
  if (o) {
    u.betaO.value.set(...o.absorptionPerKm);
    u.ozoneCentre.value = o.centreKm;
    u.ozoneHalfWidth.value = o.halfWidthKm;
  } else {
    u.betaO.value.set(0, 0, 0);
    u.ozoneCentre.value = 0;
    u.ozoneHalfWidth.value = 1;
  }
  u.tauO.value.set(...ozoneVerticalDepth(a));
  u.top.value = a.topKm;
  const t = skyTableTexture(a.table);
  if (u.table.value !== t) {
    u.table.value = t;
    u.tableSize.value.set(t.image.width, t.image.height);
  }
  const r = a.rayleigh;
  u.betaR.value.set(...r.extinctionPerKm);
  u.hR.value = r.scaleHeightKm;
  if (a.mie) {
    u.betaMe.value.set(...a.mie.extinctionPerKm);
    u.betaMs.value.set(...a.mie.scatteringPerKm);
    u.hM.value = a.mie.scaleHeightKm;
    u.g.value = a.mie.g;
  } else {
    u.betaMe.value.set(0, 0, 0);
    u.betaMs.value.set(0, 0, 0);
    // Any positive height: the zero coefficients make its columns irrelevant.
    u.hM.value = r.scaleHeightKm;
    u.g.value = 0;
  }
}

/** erfcx(y) approximation (twin: `erfcxApprox`). */
export function erfcx(y: F): F {
  const k = float(Math.sqrt(Math.PI));
  return float(1).div(
    k.mul(y.mul(1 - 1 / Math.PI).add(sqrt(y.mul(y).add(Math.PI)).mul(1 / Math.PI))),
  );
}

/** Column of e^(−(r′ − R)/H) from radius r towards cos zenith μ (twin: `slantColumn`). */
export function slantColumn(r: F, mu: F, R: F, H: F): F {
  const sx = sqrt(r.div(H).mul(0.5));
  const up = sx.mul(erfcx(sx.mul(abs(mu)))).mul(Math.sqrt(Math.PI));
  const here = exp(min(R.sub(r).div(H), EXP_MAX));
  const rt = r.mul(sqrt(max(float(1).sub(mu.mul(mu)), 0)));
  const tangent = sqrt(rt.mul(Math.PI / 2).div(H)).mul(exp(min(R.sub(rt).div(H), EXP_MAX)));
  return select(
    mu.greaterThanEqual(0),
    H.mul(here).mul(up),
    H.mul(tangent.mul(2).sub(here.mul(up))),
  );
}

/** Fraction of the Sun above the horizon (twin: `sunVisibility`). */
export function sunVisibility(r: F, mu: F, R: F, theta: F): F {
  const q = min(R.div(r), 1);
  const muH = sqrt(float(1).sub(q.mul(q))).negate();
  const x = mu.sub(muH).div(max(q, 1e-6));
  const w = max(theta, 1e-6);
  return smoothstep(w.negate(), w, x);
}

/**
 * Sunlight (or a disk of the given angular radius: the Moon's) reaching radius r for a given
 * ozone air mass (twin: inside `sunTransmittance`).
 */
function sunThrough(
  n: AtmosphereNodes,
  r: F,
  mu: F,
  R: F,
  ozoneAirMass: F,
  angularRadius: F = n.sunAngularRadius,
): V3 {
  const tau = n.betaR
    .mul(slantColumn(r, mu, R, n.hR))
    .add(n.betaMe.mul(slantColumn(r, mu, R, n.hM)))
    .add(n.tauO.mul(ozoneAirMass));
  return exp(tau.negate()).mul(sunVisibility(r, mu, R, angularRadius));
}

/**
 * Sunlight reaching radius r within the atmosphere, per channel, through the ozone once the
 * table is loaded (twin: `sunTransmittance`).
 */
export function sunTransmittance(n: AtmosphereNodes, r: F, mu: F, R: F): V3 {
  return sunThrough(n, r, mu, R, skyTable(n, r.sub(R), mu).w);
}

/** The Moon's light reaching radius r at cos zenith μ (twin: `lightTransmittance`). */
export function moonTransmittance(n: AtmosphereNodes, r: F, mu: F, R: F): V3 {
  return sunThrough(n, r, mu, R, skyTable(n, r.sub(R), mu).w, n.moonAngularRadius);
}

/** Unit vector from p (body frame, displayed km) towards the Moon (twin: `secondLightDir`). */
export function moonDirAt(n: AtmosphereNodes, p: V3): V3 {
  return normalize(n.moonPos.sub(p));
}

/**
 * The sky table at height h with the Sun at cosine zenith μ: Ψ_ms (rgb) and the ozone air
 * mass (w). The four samples around the point are read exactly and blended here, as the
 * twin does (`skyTableAt`, `sampleSkyTable`), rather than by the GPU's filtering, whose
 * precision varies.
 */
export function skyTable(n: AtmosphereNodes, h: F, mu: F): V4 {
  const m = clamp(mu, -1, 1);
  const u = sign(m)
    .mul(sqrt(abs(m)))
    .mul(0.5)
    .add(0.5);
  const v = sqrt(clamp(h.div(n.top), 0, 1));
  const x = u.mul(n.tableSize.x.sub(1));
  const y = v.mul(n.tableSize.y.sub(1));
  const i = min(floor(x), n.tableSize.x.sub(2));
  const j = min(floor(y), n.tableSize.y.sub(2));
  const fx = x.sub(i);
  const fy = y.sub(j);
  const at = (di: number, dj: number): V4 => n.table.load(ivec2(int(i).add(di), int(j).add(dj)));
  return mix(mix(at(0, 0), at(1, 0), fx), mix(at(0, 1), at(1, 1), fx), fy);
}

/** Ozone density relative to its peak (twin: `ozoneDensity`). */
export function ozoneDensity(h: F, c: F, w: F): F {
  return max(float(1).sub(abs(h.sub(c)).div(w)), 0);
}

/** ∫ ozoneDensity up to height h (twin: `ozoneCumulative`). */
export function ozoneCumulative(h: F, c: F, w: F): F {
  const x = clamp(h.sub(c).div(w), -1, 1);
  const lo = x.add(1);
  const hi = float(1).sub(x);
  return select(
    x.lessThanEqual(0),
    w.mul(lo.mul(lo)).mul(0.5),
    w.mul(float(1).sub(hi.mul(hi).mul(0.5))),
  );
}

/** Ozone column over a segment (twin: `ozoneSegmentColumn`). */
export function ozoneSegmentColumn(ha: F, hb: F, c: F, w: F, ds: F): F {
  const dh = hb.sub(ha);
  return select(
    abs(dh).greaterThan(w.mul(1e-3)),
    ds.mul(ozoneCumulative(hb, c, w).sub(ozoneCumulative(ha, c, w))).div(dh),
    ds.mul(ozoneDensity(ha.add(hb).mul(0.5), c, w)),
  );
}

/** Rayleigh phase function (twin: `rayleighPhase`). */
export function rayleighPhase(c: F): F {
  return c
    .mul(c)
    .add(1)
    .mul(3 / (16 * Math.PI));
}

/** Cornette–Shanks phase function (twin: `miePhase`). */
export function miePhase(g: F, c: F): F {
  const g2 = g.mul(g);
  const d = g2.add(1).sub(g.mul(c).mul(2));
  return float(1)
    .sub(g2)
    .mul(c.mul(c).add(1))
    .mul(3 / (8 * Math.PI))
    .div(g2.add(2).mul(d).mul(sqrt(d)));
}

/** Radius of the ellipsoid along p (twin: `localRadius`). */
export function localRadius(p: V3, invRadii: V3): F {
  return length(p).div(length(p.mul(invRadii)));
}

/** Column of e^(−h/H) over a segment (twin: `segmentColumn`). */
export function segmentColumn(ha: F, hb: F, H: F, ds: F): F {
  const ra = exp(min(ha.negate().div(H), EXP_MAX));
  const rb = exp(min(hb.negate().div(H), EXP_MAX));
  const dh = hb.sub(ha).div(H);
  return ds.mul(select(abs(dh).greaterThan(1e-3), ra.sub(rb).div(dh), ra.mul(dh.mul(-0.5).add(1))));
}

/** (1 − e^(−τ))/τ per channel, ~1 for small τ (twin: inside `integrateSegment`). */
function withinSegment(tau: V3): V3 {
  const t = max(tau, vec3(1e-4));
  return vec3(1).sub(exp(t.negate())).div(t);
}

/** Cumulative in-scatter (I/F) and transmittance from the start of a ray. */
export interface ScatterNodes {
  readonly inScatter: V3;
  readonly transmittance: V3;
}

/**
 * Scattering along o + t·d for t ∈ [t0, t1] (twin: `integrateSegment`, with the same split
 * points; body frame, displayed km, d a unit vector): single scattering, and multiple
 * scattering from the sky table (zero until it loads). Must be called inside a TSL `Fn`.
 * With `light` false only transmittances are computed (for the multiplicative pass).
 * `shadow`, if given, scales the light of each step's midpoint (other bodies' shadows,
 * eclipseOptics.ts), the multiply scattered light with the sunlight: under the Moon's
 * shadow the air is lit only from beyond it. The twin has none, which equals a shadow of 1.
 * Where `moonOn` is set, the Moon's light is added in the same steps, single and multiple,
 * seen from each midpoint (twin: `integrateSegment` with a `SecondLight` at `position`).
 */
export function integrateAtmosphere(
  n: AtmosphereNodes,
  o: V3,
  d: V3,
  t0: F,
  t1: F,
  light: boolean,
  splits: readonly F[] = [],
  shadow?: (p: V3) => F,
): ScatterNodes & { splits: ScatterNodes[] } {
  // Node spacing (twin: `segmentNodes` and its inverse `segmentNodeU`).
  const tMin = clamp(dot(o, d).negate(), t0, t1);
  const before = tMin.sub(t0);
  const after = t1.sub(tMin);
  const f = before.div(max(before.add(after), 1e-30));
  const nodeAt = (u: F): F => {
    const qa = f.sub(u).div(max(f, 1e-9));
    const qb = u.sub(f).div(max(float(1).sub(f), 1e-9));
    return select(
      u.lessThanEqual(f),
      tMin.sub(before.mul(qa).mul(qa)),
      tMin.add(after.mul(qb).mul(qb)),
    );
  };
  const nodeU = (t: F): F =>
    select(
      t.lessThanEqual(tMin),
      f.sub(f.mul(sqrt(tMin.sub(t).div(max(before, 1e-30))))),
      f.add(
        float(1)
          .sub(f)
          .mul(sqrt(t.sub(tMin).div(max(after, 1e-30)))),
      ),
    );
  const heightAt = (p: V3): F => max(length(p).sub(localRadius(p, n.invRadii)), 0);

  const cosTheta = dot(d, n.sunDir);
  const pR = rayleighPhase(cosTheta);
  const pM = miePhase(n.g, cosTheta);

  /** One step from ta to tb (end heights ha, hb) added to the accumulators L and T. */
  const step = (L: V3, T: V3, ta: F, tb: F, ha: F, hb: F): void => {
    const ds = tb.sub(ta);
    const colR = segmentColumn(ha, hb, n.hR, ds);
    const colM = segmentColumn(ha, hb, n.hM, ds);
    const colO = ozoneSegmentColumn(ha, hb, n.ozoneCentre, n.ozoneHalfWidth, ds);
    const tau = n.betaR.mul(colR).add(n.betaMe.mul(colM)).add(n.betaO.mul(colO));
    if (light) {
      // Sunlight and the multiply scattered light at the step's midpoint: one table read.
      const pm = o.add(d.mul(ta.add(tb).mul(0.5)));
      const rm = length(pm);
      const Rm = localRadius(pm, n.invRadii);
      const mu = dot(pm, n.sunDir).div(rm);
      const tab = skyTable(n, max(rm.sub(Rm), 0), mu);
      const sun = sunThrough(n, max(rm, Rm), mu, Rm, tab.w);
      const scatter = n.betaR.mul(colR.mul(pR)).add(n.betaMs.mul(colM.mul(pM)));
      const multiple = n.betaR.mul(colR).add(n.betaMs.mul(colM)).mul(tab.xyz);
      const lit = scatter.mul(sun).add(multiple);
      const within = withinSegment(tau);
      L.addAssign(T.mul(shadow ? lit.mul(shadow(pm)) : lit).mul(within));
      // The Moon, likewise, from its direction at the midpoint; skipped where it cannot show.
      If(n.moonOn.greaterThan(0), () => {
        const md = moonDirAt(n, pm);
        const c2 = dot(d, md);
        const mu2 = dot(pm, md).div(rm);
        const tab2 = skyTable(n, max(rm.sub(Rm), 0), mu2);
        const lit2 = sunThrough(n, max(rm, Rm), mu2, Rm, tab2.w, n.moonAngularRadius);
        const scatter2 = n.betaR
          .mul(colR.mul(rayleighPhase(c2)))
          .add(n.betaMs.mul(colM.mul(miePhase(n.g, c2))));
        const multiple2 = n.betaR.mul(colR).add(n.betaMs.mul(colM)).mul(tab2.xyz);
        L.addAssign(T.mul(n.moonWeight.mul(scatter2.mul(lit2).add(multiple2))).mul(within));
      });
    }
    T.mulAssign(exp(tau.negate()));
  };

  // Each split: its distance, the step it falls in, and the state at that step's start.
  const cuts = splits.map((t) => {
    const ts = clamp(t, t0, t1);
    const k = int(clamp(floor(nodeU(ts).mul(STEPS)), 0, STEPS - 1));
    return { ts, k, L: vec3(0).toVar(), T: vec3(1).toVar() };
  });

  const L = vec3(0).toVar();
  const T = vec3(1).toVar();
  const ta = t0.toVar();
  const ha = heightAt(o.add(d.mul(t0))).toVar();
  Loop(STEPS, ({ i }) => {
    for (const c of cuts) {
      const here = i.equal(c.k);
      c.L.assign(select(here, L, c.L));
      c.T.assign(select(here, T, c.T));
    }
    const tb = nodeAt(float(i).add(1).div(STEPS));
    const hb = heightAt(o.add(d.mul(tb)));
    step(L, T, ta, tb, ha, hb);
    ta.assign(tb);
    ha.assign(hb);
  });
  return {
    inScatter: L.mul(Math.PI),
    transmittance: T,
    splits: cuts.map((c) => {
      // The partial step from the last node before the split to the split.
      const tk = min(nodeAt(float(c.k).div(STEPS)), c.ts);
      step(c.L, c.T, tk, c.ts, heightAt(o.add(d.mul(tk))), heightAt(o.add(d.mul(c.ts))));
      return { inScatter: c.L.mul(Math.PI), transmittance: c.T };
    }),
  };
}
