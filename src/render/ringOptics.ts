/**
 * TSL versions of the ring optics in `core/optics/rings.ts`, shared by the ring material and
 * the ring shadow on the planet. Each function mirrors its plain-math twin, whose tests
 * define the behaviour; the constants are imported from there so the two cannot drift.
 */

import { abs, dot, exp, float, fwidth, log, max, min, select, smoothstep, sqrt } from 'three/tsl';
import type { Node } from 'three/webgpu';
import {
  ALPHA_MAX,
  MU_MIN,
  PHASE_BACK_G,
  PHASE_BACK_WEIGHT,
  PHASE_FORWARD_G,
  TAU_SCALE,
} from '@/core/optics/rings';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/** Normal optical depth from texture opacity (twin: `opticalDepth`). */
export function ringTau(alpha: F): F {
  const l = log(float(1).sub(min(alpha, ALPHA_MAX))).negate();
  return l.mul(l).mul(TAU_SCALE);
}

function henyeyGreenstein(g: number, cosTheta: F): F {
  const d = float(1 + g * g).sub(cosTheta.mul(2 * g));
  return float(1 - g * g).div(d.mul(sqrt(d)));
}

/** Two-lobe particle phase function (twin: `ringPhase`). */
export function ringPhase(cosPhase: F): F {
  const cosTheta = cosPhase.negate();
  return henyeyGreenstein(PHASE_BACK_G, cosTheta)
    .mul(PHASE_BACK_WEIGHT)
    .add(henyeyGreenstein(PHASE_FORWARD_G, cosTheta).mul(1 - PHASE_BACK_WEIGHT));
}

/** Lit-face reflection geometry (twin: `reflectedFactor`); mu0, mu already ≥ MU_MIN. */
export function reflectedFactor(tau: F, mu0: F, mu: F): F {
  const path = float(1).div(mu0).add(float(1).div(mu));
  return mu0.div(mu0.add(mu)).mul(float(1).sub(exp(tau.negate().mul(path))));
}

/** Unlit-face diffuse transmission (twin: `transmittedFactor`); mu0, mu ≥ MU_MIN. */
export function transmittedFactor(tau: F, mu0: F, mu: F): F {
  const e0 = exp(tau.negate().div(mu0));
  const dm = mu0.sub(mu);
  const general = mu0.mul(e0.sub(exp(tau.negate().div(mu)))).div(dm);
  const limit = tau.div(mu0).mul(e0);
  return select(abs(dm).greaterThan(1e-3), general, limit);
}

/** Clamp a |cos| away from zero, as the twin does. */
export function muClamp(cosine: F): F {
  return max(abs(cosine), MU_MIN);
}

/**
 * Fraction of the Sun's disk seen from `p` past the planet (twin: `ellipsoidShadow`), with
 * the penumbra widened to at least a pixel's footprint against aliasing.
 *
 * @param p point, body frame (km)
 * @param sunDir unit vector to the Sun, body frame
 * @param invRadii 1 / the planet's semi-axes (km⁻¹)
 * @param sunAngularRadius the Sun's angular radius at the planet (rad)
 */
export function ellipsoidShadow(p: V3, sunDir: V3, invRadii: V3, sunAngularRadius: F): F {
  const P = p.mul(invRadii);
  const S = sunDir.mul(invRadii);
  const a = dot(S, S);
  const b = dot(P, S);
  const c = dot(P, P);
  const tClosest = b.negate().div(a);
  const dMin = sqrt(max(c.sub(b.mul(b).div(a)), 0));
  const w = max(sunAngularRadius.mul(tClosest).mul(invRadii.x), 1e-9).add(fwidth(dMin));
  return select(
    tClosest.lessThanEqual(0),
    float(1),
    smoothstep(float(1).sub(w), float(1).add(w), dMin),
  );
}
