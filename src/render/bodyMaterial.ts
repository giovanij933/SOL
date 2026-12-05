/**
 * Ray-traced ellipsoid material ("impostor") for planets, moons and the Sun.
 *
 * Why ray tracing: a triangle mesh is a polygonal approximation; at 1 m above Earth a chord
 * must be < 7 km to stay within 1 m of the true surface, which would need a planet-wide
 * quadtree. Here every pixel intersects the exact ellipsoid, so the limb, terminator and depth
 * are exact at any range, and the geometry is a 12-triangle box.
 *
 * Precision (ADR-0002): the quadratic is solved in unit-sphere space (the ellipsoid scaled to
 * a unit sphere). The constant term c = |o|² − 1, which cancels catastrophically in float32
 * near the surface, is computed in float64 on the CPU and passed as a uniform; the near root
 * uses the stable form t = c / (−b + √(b² − a·c)). The hit distance therefore has float32
 * *relative* precision (~10⁻⁷) even 1 m above the surface, and the depth written is exact.
 *
 * The proxy box is drawn with back faces, so it covers the projected ellipsoid whether the
 * camera is outside the box or inside it (every ray that meets the ellipsoid leaves the box
 * through a back face in front of the camera).
 *
 * Silhouettes are antialiased analytically: the discriminant's screen-space gradient gives
 * a coverage value used with alpha-to-coverage under MSAA.
 */

import { BackSide, Color, DataTexture, Matrix3, type Texture, Vector3 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  abs,
  atan,
  cameraFar,
  cameraNear,
  clamp,
  dFdx,
  dFdy,
  Discard,
  dot,
  exp,
  float,
  Fn,
  fract,
  fwidth,
  length,
  max,
  normalize,
  positionView,
  select,
  sqrt,
  texture,
  uniform,
  vec2,
  vec4,
  viewZToLogarithmicDepth,
  viewZToReversedPerspectiveDepth,
} from 'three/tsl';
import { MU_MIN } from '@/core/optics/rings';
import { muClamp, ringTau } from './ringOptics';

export type DepthMode = 'reversed-z' | 'logarithmic';

export interface BodyMaterialUniforms {
  /** view → body-fixed rotation. */
  readonly viewToBody: { value: Matrix3 };
  /** Camera position in unit-sphere space: body-fixed offset from the centre / radii. */
  readonly camUnit: { value: Vector3 };
  /** |camUnit|² − 1, from float64. */
  readonly c: { value: number };
  /** Displayed semi-axes (km) and their reciprocals. */
  readonly radii: { value: Vector3 };
  readonly invRadii: { value: Vector3 };
  /** Unit vector towards the Sun, body frame. */
  readonly sunDir: { value: Vector3 };
  /** Base colour (linear) multiplied with the texture. */
  readonly color: { value: Color };
  /** Irradiance scale (1 = full sunlight in the display exposure). */
  readonly light: { value: number };
  /** Constant fill so night sides are not pure black (0 = physical). */
  readonly ambient: { value: number };
  /** Ring strip radii (displayed km), for the rings' shadow; unused without rings. */
  readonly ringInner: { value: number };
  readonly ringOuter: { value: number };
}

export interface BodyMaterial {
  readonly material: MeshBasicNodeMaterial;
  readonly uniforms: BodyMaterialUniforms;
  setMap(map: Texture | null): void;
  /** The ring strip whose opacity shadows the surface (bodies created with `rings`). */
  setRingMap(map: Texture | null): void;
}

export interface BodyMaterialOptions {
  readonly depth: DepthMode;
  /** Self-luminous (the Sun): limb-darkened emission instead of reflected light. */
  readonly emissive?: boolean;
  readonly map?: Texture | null;
  /** The body has rings in its equatorial plane that shadow it. */
  readonly rings?: boolean;
}

const WHITE = /* @__PURE__ */ (() => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/** A ring strip that casts no shadow, until the real one loads. */
const CLEAR = /* @__PURE__ */ (() => {
  const t = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

export function createBodyMaterial(opts: BodyMaterialOptions): BodyMaterial {
  const u = {
    viewToBody: uniform(new Matrix3()),
    camUnit: uniform(new Vector3(0, 0, 3)),
    c: uniform(8),
    radii: uniform(new Vector3(1, 1, 1)),
    invRadii: uniform(new Vector3(1, 1, 1)),
    sunDir: uniform(new Vector3(1, 0, 0)),
    color: uniform(new Color(1, 1, 1)),
    light: uniform(1),
    ambient: uniform(0.02),
    ringInner: uniform(1),
    ringOuter: uniform(2),
  };
  const mapNode = texture(opts.map ?? WHITE);
  const ringMapNode = texture(CLEAR);

  const material = new MeshBasicNodeMaterial();
  material.side = BackSide;
  material.depthTest = true;
  material.depthWrite = true;
  material.alphaToCoverage = true;
  material.transparent = false;

  // Shared ray setup, evaluated once per fragment (TSL de-duplicates the node graph).
  const dView = normalize(positionView);
  const dBody = u.viewToBody.mul(dView);
  const dd = dBody.mul(u.invRadii);
  const a = dot(dd, dd);
  const b = dot(u.camUnit, dd);
  const disc = b.mul(b).sub(a.mul(u.c));
  const t = u.c.div(b.negate().add(sqrt(max(disc, 0))));
  const pUnit = u.camUnit.add(dd.mul(t));
  const viewZ = t.mul(dView.z);

  // Coverage across the limb: disc changes sign there; normalise by its screen gradient.
  const coverage = clamp(disc.div(max(fwidth(disc), float(1e-30))).add(0.5), 0, 1);

  material.colorNode = Fn(() => {
    // Miss (or ellipsoid behind the camera).
    Discard(coverage.lessThanEqual(0).or(b.greaterThanEqual(0)).or(t.lessThanEqual(0)));

    const nBody = normalize(pUnit.mul(u.invRadii));
    const pBody = pUnit.mul(u.radii);
    // Planetocentric longitude/latitude → equirectangular UV (left edge 180°W).
    const lon = atan(pBody.y, pBody.x);
    const lat = atan(pBody.z, length(pBody.xy));
    const uA = lon.div(2 * Math.PI).add(0.5);
    // Tarini's seam fix: take UV derivatives from whichever parametrisation has no seam here.
    const uB = fract(lon.div(2 * Math.PI)).sub(0.5);
    const dUa = vec2(dFdx(uA), dFdy(uA));
    const dUb = vec2(dFdx(uB), dFdy(uB));
    const useB = abs(dUa.x)
      .add(abs(dUa.y))
      .greaterThan(abs(dUb.x).add(abs(dUb.y)));
    const dU = select(useB, dUb, dUa);
    const v = lat.div(Math.PI).add(0.5);
    const dV = vec2(dFdx(v), dFdy(v));
    const uv = vec2(uA, v);
    const albedo = mapNode.sample(uv).grad(vec2(dU.x, dV.x), vec2(dU.y, dV.y)).rgb.mul(u.color);

    let rgb;
    if (opts.emissive) {
      // Limb darkening, quadratic law with V-band coefficients (Neckel & Labs 1994, approx.).
      const mu = clamp(dot(nBody, normalize(dBody)).negate(), 0, 1);
      const oneMinus = float(1).sub(mu);
      const ld = float(1).sub(oneMinus.mul(0.47)).sub(oneMinus.mul(oneMinus).mul(0.23));
      rgb = albedo.mul(ld).mul(u.light);
    } else {
      const ndl = max(dot(nBody, u.sunDir), 0);
      let sunlight = ndl.mul(u.light);
      if (opts.rings) {
        // Rings' shadow (twin: ringShadowTransmittance): where the ray to the Sun crosses
        // the ring plane, sunlight is dimmed by e^(−τ/μ₀) for the strip's τ at that radius.
        const sz = u.sunDir.z;
        const tPlane = pBody.z.negate().div(sz);
        const rPlane = length(pBody.xy.add(u.sunDir.xy.mul(tPlane)));
        const ringU = clamp(rPlane.sub(u.ringInner).div(u.ringOuter.sub(u.ringInner)), 0, 1);
        const tau = ringTau(ringMapNode.sample(vec2(ringU, 0.5)).a);
        const crosses = tPlane
          .greaterThan(0)
          .and(rPlane.greaterThanEqual(u.ringInner))
          .and(rPlane.lessThanEqual(u.ringOuter))
          .and(abs(sz).greaterThan(MU_MIN));
        sunlight = sunlight.mul(select(crosses, exp(tau.negate().div(muClamp(sz))), float(1)));
      }
      rgb = albedo.mul(sunlight.add(u.ambient));
    }
    return vec4(rgb, coverage);
  })();

  material.depthNode =
    opts.depth === 'reversed-z'
      ? viewZToReversedPerspectiveDepth(viewZ, cameraNear, cameraFar)
      : viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar);

  return {
    material,
    uniforms: u,
    setMap(map) {
      mapNode.value = map ?? WHITE;
    },
    setRingMap(map) {
      ringMapNode.value = map ?? CLEAR;
    },
  };
}
