/**
 * Ray-traced atmosphere shell, with the cloud deck inside it.
 *
 * Like the bodies (bodyMaterial.ts), the geometry is only a proxy box drawn with back faces.
 * Each fragment intersects its view ray with the top of the atmosphere (the planet's
 * ellipsoid grown by the atmosphere's height), the cloud deck and the planet itself, in
 * kilometres, using float64-derived uniforms (the constant terms c = |o|² − 1 of the
 * quadratics come from the CPU, as for the bodies), and integrates single scattering along
 * the ray (atmosphereOptics.ts; twin: core/optics/atmosphere.ts).
 *
 * Two passes, because blending has one alpha but the atmosphere's transmittance differs per
 * colour (a red setting Sun, reddened ground near the limb): the first multiplies what is
 * already drawn (the ground, or the stars) by the transmittance, the second adds the light
 * scattered towards the camera. Both carry the depth of the ray's entry into the atmosphere
 * (the near plane from inside it), so a body in front of the atmosphere hides it.
 *
 * Clouds. Where the ray crosses the cloud deck (coverage c from the cloud map), what lies
 * behind the deck is dimmed by 1 − c and the cloud's own light, seen through the air in
 * front of it, is added; the air in front of and behind the deck comes from one
 * integration with a split point at the deck (`integrateAtmosphere`). With T and L the
 * transmittance and in-scatter from the camera, at the deck (T_c, L_c) and at the end of the
 * ray (T, L):
 *   multiply by (1 − c)·T,   add c·T_c·C + L − c·(L − L_c),
 * which is exactly T_c·(c·C + (1 − c)·(behind·T/T_c + (L − L_c)/T_c)) + L_c.
 *
 * Limb pixels. The ground covers part of a pixel at the limb (`coverage`, the analytic
 * value the body shader uses), but each pass applies one colour to the whole pixel. The
 * ground's share and the sky's share are computed separately and mixed by coverage: if the
 * pixel's centre ray misses the ground, the ground's share is that ray split at its tangent
 * point; if it hits, the sky's share is estimated as the ground ray's path doubled
 * (transmittance T², in-scatter L·(1 + T)), the symmetric continuation past the tangent.
 */

import {
  AddEquation,
  BackSide,
  CustomBlending,
  DataTexture,
  MaxEquation,
  Matrix3,
  OneFactor,
  SrcColorFactor,
  type Texture,
  Vector3,
  ZeroFactor,
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  cameraFar,
  cameraNear,
  clamp,
  Discard,
  dot,
  float,
  Fn,
  fwidth,
  length,
  max,
  min,
  mix,
  normalize,
  positionView,
  select,
  sqrt,
  texture,
  uniform,
  vec3,
  vec4,
  viewZToLogarithmicDepth,
  viewZToReversedPerspectiveDepth,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import {
  type AtmosphereUniforms,
  createAtmosphereUniforms,
  integrateAtmosphere,
  localRadius,
  sunTransmittance,
} from './atmosphereOptics';
import { AMBIENT_IRRADIANCE, type DepthMode } from './bodyMaterial';
import { createEclipseUniforms, type EclipseUniforms, sunLeft } from './eclipseOptics';
import { equirectUv, sampleEquirect } from './equirect';
import { expose } from './hdr';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface AtmosphereMaterialUniforms {
  /** view → body-fixed rotation. */
  readonly viewToBody: { value: Matrix3 };
  /** Camera relative to the planet's centre, body frame, displayed km. */
  readonly camBody: { value: Vector3 };
  /** The camera in the top ellipsoid's unit-sphere space, and |·|² − 1 in float64. */
  readonly topUnit: { value: Vector3 };
  readonly cTop: { value: number };
  /** 1 / the top ellipsoid's semi-axes. */
  readonly invTopRadii: { value: Vector3 };
  /** The camera in the planet's unit-sphere space, and |·|² − 1 in float64. */
  readonly camUnit: { value: Vector3 };
  readonly c: { value: number };
  /** The camera in the cloud deck's unit-sphere space, |·|² − 1, and 1 / its semi-axes. */
  readonly cloudUnit: { value: Vector3 };
  readonly cCloud: { value: number };
  readonly invCloudRadii: { value: Vector3 };
  /** Lambertian albedo of a fully covered cloud deck, seen from above. */
  readonly cloudAlbedo: { value: number };
  /** Irradiance scale, as for bodies. */
  readonly light: { value: number };
  /** The bodies' constant fill light, applied to clouds too. */
  readonly ambient: { value: number };
  readonly atmosphere: AtmosphereUniforms;
  /** Other bodies whose shadows may fall on the air and the clouds (eclipseOptics.ts). */
  readonly eclipse: EclipseUniforms;
}

export interface AtmosphereMaterials {
  /** First pass: multiplies the frame by the transmittance. */
  readonly multiply: MeshBasicNodeMaterial;
  /** Second pass: adds the scattered light. */
  readonly add: MeshBasicNodeMaterial;
  readonly uniforms: AtmosphereMaterialUniforms;
  /** The cloud coverage map (materials created with `clouds`). */
  setCloudMap(map: Texture | null): void;
}

/** No clouds, until the map loads. */
const CLEAR = /* @__PURE__ */ (() => {
  const t = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/** Near root of a ray against an ellipsoid from outside, stable form (as the body shader). */
function nearRoot(cUnit: V3, cConst: F, dUnit: V3) {
  const a = dot(dUnit, dUnit);
  const b = dot(cUnit, dUnit);
  const disc = b.mul(b).sub(a.mul(cConst));
  const t = cConst.div(b.negate().add(sqrt(max(disc, 0))));
  return { a, b, disc, t };
}

/** 1 where `cond` holds, else 0. */
const one = (cond: Node<'bool'>): F => select(cond, float(1), float(0));

export function createAtmosphereMaterials(opts: {
  readonly depth: DepthMode;
  /** The atmosphere holds a cloud deck. */
  readonly clouds?: boolean;
}): AtmosphereMaterials {
  const atm = createAtmosphereUniforms();
  const n = atm.nodes;
  const eclipse = createEclipseUniforms();
  const shade = (p: V3) => sunLeft(eclipse, p);
  const u = {
    viewToBody: uniform(new Matrix3()),
    camBody: uniform(new Vector3(0, 0, 1e5)),
    topUnit: uniform(new Vector3(0, 0, 10)),
    cTop: uniform(99),
    invTopRadii: uniform(new Vector3(1, 1, 1)),
    camUnit: uniform(new Vector3(0, 0, 10)),
    c: uniform(99),
    cloudUnit: uniform(new Vector3(0, 0, 10)),
    cCloud: uniform(99),
    invCloudRadii: uniform(new Vector3(1, 1, 1)),
    cloudAlbedo: uniform(0.7),
    light: uniform(1),
    ambient: uniform(AMBIENT_IRRADIANCE),
  };
  const cloudMap = texture(CLEAR);

  // The view ray, body frame (a unit vector: viewToBody is a rotation).
  const dView = normalize(positionView);
  const d = u.viewToBody.mul(dView);
  const o = u.camBody;

  // Top of the atmosphere: both roots, in the stable form.
  const dT = d.mul(u.invTopRadii);
  const aT = dot(dT, dT);
  const bT = dot(u.topUnit, dT);
  const discT = bT.mul(bT).sub(aT.mul(u.cTop));
  const sqT = sqrt(max(discT, 0));
  const qT = bT.negate().sub(select(bT.greaterThanEqual(0), sqT, sqT.negate()));
  const rootA = qT.div(aT);
  const rootB = u.cTop.div(select(qT.equal(0), 1e-30, qT));
  const tNear = min(rootA, rootB);
  const tFar = max(rootA, rootB);

  // The ground: the near root and the pixel's coverage, exactly as the body shader has them.
  const g = nearRoot(u.camUnit, u.c, d.mul(n.invRadii));
  const facing = g.b.lessThan(0).and(u.c.greaterThan(0));
  const hitsGround = facing.and(g.disc.greaterThan(0));
  const coverage = select(
    facing,
    clamp(g.disc.div(max(fwidth(g.disc), float(1e-30))).add(0.5), 0, 1),
    float(0),
  );

  const t0 = max(tNear, 0);
  const tEnd = select(hitsGround, min(tFar, g.t), tFar);
  const tTangent = clamp(dot(o, d).negate(), t0, tEnd);
  const valid = discT.greaterThan(0).and(tFar.greaterThan(0)).and(tEnd.greaterThan(t0));

  // The cloud deck: the first crossing in front of the camera (the near root from above the
  // deck, the far root from below it), if it comes before the end of the ray.
  const cl = nearRoot(u.cloudUnit, u.cCloud, d.mul(u.invCloudRadii));
  const below = u.cCloud.lessThanEqual(0);
  const tCloud = select(
    below,
    cl.b
      .negate()
      .add(sqrt(max(cl.disc, 0)))
      .div(cl.a),
    cl.t,
  );
  const crosses = select(below, float(1), one(cl.b.lessThan(0).and(cl.disc.greaterThan(0))))
    .mul(one(tCloud.lessThan(tEnd)))
    .mul(one(tCloud.greaterThan(0)));
  // Antialiased edge of the deck's silhouette, seen from above it.
  const deckEdge = select(
    below,
    float(1),
    clamp(cl.disc.div(max(fwidth(cl.disc), float(1e-30))).add(0.5), 0, 1),
  );

  // Depth of the ray's entry; from inside the atmosphere, the near plane.
  const viewZ = min(t0.mul(dView.z), cameraNear.negate());
  const depthNode =
    opts.depth === 'reversed-z'
      ? viewZToReversedPerspectiveDepth(viewZ, cameraNear, cameraFar)
      : viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar);

  const make = (light: boolean) => {
    const m = new MeshBasicNodeMaterial();
    m.side = BackSide;
    m.transparent = true;
    m.depthTest = true;
    m.depthWrite = false;
    m.blending = CustomBlending;
    m.blendEquation = AddEquation;
    m.blendSrc = light ? OneFactor : ZeroFactor;
    m.blendDst = light ? OneFactor : SrcColorFactor;
    // Alpha marks physical pixels for the meter (hdr.ts): the light pass sets it wherever a
    // ray crosses the air (max with what is there), the transmittance pass leaves it alone.
    m.blendEquationAlpha = light ? MaxEquation : AddEquation;
    m.blendSrcAlpha = light ? OneFactor : ZeroFactor;
    m.blendDstAlpha = OneFactor;
    m.colorNode = Fn(() => {
      Discard(valid.not());
      const tc = clamp(tCloud, t0, tEnd);
      const r = integrateAtmosphere(n, o, d, t0, tEnd, light, [tTangent, tc], shade);
      const atTangent = r.splits[0]!;
      const atCloud = r.splits[1]!;

      // The ground's share and the sky's share of the pixel.
      const T1 = r.transmittance;
      const L1 = r.inScatter;
      const Tg = select(hitsGround, T1, atTangent.transmittance);
      const Lg = select(hitsGround, L1, atTangent.inScatter);
      const Tm = select(hitsGround, T1.mul(T1), T1);
      const Lm = select(hitsGround, L1.mul(T1.add(1)), L1);
      const tGroundEnd = select(hitsGround, tEnd, tTangent);

      let cloudG: F = float(0);
      let cloudM: F = float(0);
      let C: V3 = vec3(0);
      if (opts.clouds) {
        const pc = o.add(d.mul(tc));
        const cover = sampleEquirect(cloudMap, equirectUv(pc)).r.mul(deckEdge).mul(crosses);
        cloudM = cover;
        cloudG = cover.mul(one(tc.lessThan(tGroundEnd)));
        if (light) {
          // The cloud's own light: Lambertian on the deck, lit through the air above it.
          const nc = normalize(pc.mul(u.invCloudRadii).mul(u.invCloudRadii));
          const rc = length(pc);
          const Rc = localRadius(pc, n.invRadii);
          const sun = sunTransmittance(n, max(rc, Rc), dot(pc, n.sunDir).div(rc), Rc).mul(
            shade(pc),
          );
          const lit = sun.mul(max(dot(nc, n.sunDir), 0)).add(u.ambient);
          // From below, a thick deck passes on what it does not reflect, diffusely.
          C = lit.mul(select(below, float(1).sub(u.cloudAlbedo), u.cloudAlbedo));
        }
      }

      if (!light) {
        const T = mix(Tm.mul(float(1).sub(cloudM)), Tg.mul(float(1).sub(cloudG)), coverage);
        return vec4(T, 1);
      }
      const Tc = atCloud.transmittance;
      const Lc = atCloud.inScatter;
      const withCloud = (L: V3, cover: F): V3 => L.add(Tc.mul(C).sub(L.sub(Lc)).mul(cover));
      const L = mix(withCloud(Lm, cloudM), withCloud(Lg, cloudG), coverage);
      return vec4(expose(L.mul(u.light)), 1);
    })();
    m.depthNode = depthNode;
    return m;
  };

  return {
    multiply: make(false),
    add: make(true),
    uniforms: { ...u, atmosphere: atm.uniforms, eclipse },
    setCloudMap(map) {
      cloudMap.value = map ?? CLEAR;
    },
  };
}
