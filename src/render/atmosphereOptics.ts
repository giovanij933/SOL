/**
 * TSL versions of the atmosphere optics in `core/optics/atmosphere.ts`, shared by the
 * atmosphere, cloud and body materials. Each function mirrors its plain-math twin, whose
 * tests define the behaviour; the constants are imported from there so the two cannot
 * drift. Lengths are displayed kilometres (readable scale multiplies them, and divides the
 * coefficients, by the same factor; see `scaleAtmosphere`).
 */

import { Vector3 } from 'three';
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  floor,
  int,
  length,
  Loop,
  max,
  min,
  select,
  smoothstep,
  sqrt,
  uniform,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { type Atmosphere, EXP_MAX, STEPS } from '@/core/optics/atmosphere';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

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
  };
  return { uniforms: n, nodes: n };
}

/** Copy an (already scaled) atmosphere into uniforms. */
export function setAtmosphere(u: AtmosphereUniforms, a: Atmosphere): void {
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

/** Sunlight reaching radius r, per channel (twin: `sunTransmittance`). */
export function sunTransmittance(n: AtmosphereNodes, r: F, mu: F, R: F): V3 {
  const tau = n.betaR
    .mul(slantColumn(r, mu, R, n.hR))
    .add(n.betaMe.mul(slantColumn(r, mu, R, n.hM)));
  return exp(tau.negate()).mul(sunVisibility(r, mu, R, n.sunAngularRadius));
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
 * Single scattering along o + t·d for t ∈ [t0, t1] (twin: `integrateSegment`, with the same
 * split points; body frame, displayed km, d a unit vector). Must be called inside a TSL `Fn`.
 * With `light` false only transmittances are computed (for the multiplicative pass).
 * `shadow`, if given, scales the sunlight reaching each step's midpoint (other bodies'
 * shadows, eclipseOptics.ts); the twin has none, which equals a shadow of 1.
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
    const tau = n.betaR.mul(colR).add(n.betaMe.mul(colM));
    if (light) {
      const pm = o.add(d.mul(ta.add(tb).mul(0.5)));
      const rm = length(pm);
      const Rm = localRadius(pm, n.invRadii);
      const mu = dot(pm, n.sunDir).div(rm);
      const through = sunTransmittance(n, max(rm, Rm), mu, Rm);
      const sun = shadow ? through.mul(shadow(pm)) : through;
      const scatter = n.betaR.mul(colR.mul(pR)).add(n.betaMs.mul(colM.mul(pM)));
      L.addAssign(T.mul(scatter).mul(sun).mul(withinSegment(tau)));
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
