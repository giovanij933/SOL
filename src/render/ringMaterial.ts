/**
 * Ray-traced ring material: a flat annulus in the planet's equatorial plane.
 *
 * Like the body impostors (bodyMaterial.ts), the geometry is only a proxy box drawn with back
 * faces; each fragment intersects its view ray with the ring plane exactly, in kilometres,
 * from the camera's float64 offset to the planet (rounded once to a uniform). The hit gives
 * the ring radius, hence the texel of the radial strip, and the true depth, written so the
 * planet hides the far side of the rings and the rings cross in front of the planet.
 *
 * Shading (twin and rationale: core/optics/rings.ts): optical depth from the strip's opacity;
 * opacity along the view 1 − e^(−τ/μ); single-scattering reflection on the lit face and
 * diffuse transmission on the unlit face; a two-lobe particle phase function; Saturn's
 * shadow from a ray to the Sun against the planet's ellipsoid. The output is premultiplied
 * (scattered light, opacity): the background is attenuated by e^(−τ/μ) in HDR.
 */

import {
  AddEquation,
  BackSide,
  CustomBlending,
  DataTexture,
  Matrix3,
  OneFactor,
  OneMinusSrcAlphaFactor,
  type Texture,
  Vector3,
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  cameraFar,
  cameraNear,
  Discard,
  dot,
  exp,
  float,
  Fn,
  length,
  max,
  normalize,
  positionView,
  select,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
  viewZToLogarithmicDepth,
  viewZToReversedPerspectiveDepth,
} from 'three/tsl';
import { ALBEDO_SCALE, LUMA } from '@/core/optics/rings';
import { AMBIENT_IRRADIANCE, type DepthMode } from './bodyMaterial';
import { expose } from './hdr';
import type { SkyOptics } from './skyOptics';
import {
  ellipsoidShadow,
  muClamp,
  reflectedFactor,
  ringPhase,
  ringTau,
  transmittedFactor,
} from './ringOptics';

export interface RingMaterialUniforms {
  /** view → body-fixed rotation. */
  readonly viewToBody: { value: Matrix3 };
  /** Camera position relative to the planet's centre, body frame, displayed km. */
  readonly camBody: { value: Vector3 };
  /** Radii the strip spans (displayed km). */
  readonly inner: { value: number };
  readonly outer: { value: number };
  /** 1 / the planet's displayed semi-axes, for its shadow. */
  readonly planetInvRadii: { value: Vector3 };
  /** Unit vector towards the Sun, body frame. */
  readonly sunDir: { value: Vector3 };
  /** The Sun's angular radius seen from the planet (rad). */
  readonly sunAngularRadius: { value: number };
  /** Irradiance scale, as for bodies. */
  readonly light: { value: number };
  /** Fill light so shadowed rings are not pure black, as for bodies. */
  readonly ambient: { value: number };
  /** 1 where the sky view's air bends the rays, as for bodies. */
  readonly refracts: { value: number };
}

export interface RingMaterial {
  readonly material: MeshBasicNodeMaterial;
  readonly uniforms: RingMaterialUniforms;
  setMap(map: Texture | null): void;
}

const CLEAR = /* @__PURE__ */ (() => {
  const t = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

export function createRingMaterial(opts: {
  readonly depth: DepthMode;
  /** The sky view's refraction, as for bodies. */
  readonly optics?: SkyOptics;
}): RingMaterial {
  const u = {
    viewToBody: uniform(new Matrix3()),
    camBody: uniform(new Vector3(0, 0, 1e6)),
    inner: uniform(1),
    outer: uniform(2),
    planetInvRadii: uniform(new Vector3(1, 1, 1)),
    sunDir: uniform(new Vector3(1, 0, 0)),
    sunAngularRadius: uniform(0),
    light: uniform(1),
    ambient: uniform(AMBIENT_IRRADIANCE),
    refracts: uniform(1),
  };
  const mapNode = texture(CLEAR);

  const material = new MeshBasicNodeMaterial();
  material.side = BackSide;
  material.transparent = true;
  material.depthTest = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendEquation = AddEquation;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.blendEquationAlpha = AddEquation;
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneMinusSrcAlphaFactor;

  // The view ray (un-refracted in the sky view, as for bodies) meets the plane z = 0 at
  // distance t (km) from the camera.
  const dView = opts.optics
    ? opts.optics.unrefractedRay(normalize(positionView), u.refracts)
    : normalize(positionView);
  const d = u.viewToBody.mul(dView);
  const t = u.camBody.z.negate().div(d.z);
  const p = u.camBody.xy.add(d.xy.mul(t));
  const r = length(p);
  const viewZ = t.mul(dView.z);

  material.colorNode = Fn(() => {
    // Written positively so that a NaN (ray parallel to the plane) is discarded too.
    Discard(t.greaterThan(0).and(r.greaterThanEqual(u.inner)).and(r.lessThanEqual(u.outer)).not());

    const s = mapNode.sample(vec2(r.sub(u.inner).div(u.outer.sub(u.inner)), 0.5));
    const tau = ringTau(s.a);
    const mu = muClamp(d.z);
    const mu0 = muClamp(u.sunDir.z);
    const lit = u.sunDir.z.mul(u.camBody.z).greaterThan(0);
    const geom = select(lit, reflectedFactor(tau, mu0, mu), transmittedFactor(tau, mu0, mu));
    // Phase angle: between the directions to the Sun and back to the camera.
    const phase = ringPhase(dot(u.sunDir, d).negate());
    const shadow = ellipsoidShadow(vec3(p, 0), u.sunDir, u.planetInvRadii, u.sunAngularRadius);
    const opacity = float(1).sub(exp(tau.negate().div(mu)));
    // Twin: ringAlbedo. Hue of the strip, luminance compressed to √L.
    const albedo = s.rgb.mul(ALBEDO_SCALE).div(sqrt(max(dot(s.rgb, vec3(...LUMA)), 1e-6)));
    const direct = phase.mul(0.25).mul(geom).mul(shadow).mul(u.light);
    return vec4(expose(albedo.mul(direct.add(u.ambient.mul(opacity)))), opacity);
  })();

  material.depthNode =
    opts.depth === 'reversed-z'
      ? viewZToReversedPerspectiveDepth(viewZ, cameraNear, cameraFar)
      : viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar);

  return {
    material,
    uniforms: u,
    setMap(map) {
      mapNode.value = map ?? CLEAR;
    },
  };
}
