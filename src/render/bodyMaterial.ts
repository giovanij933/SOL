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
 *
 * Shading, in luminance relative to a white surface lit face-on at 1 au (sim/exposure.ts):
 * I/F times the light uniform (sunlight at the body's distance), for a Lambertian surface lit
 * by the direct Sun plus a faint ambient (AMBIENT_IRRADIANCE). The direct sunlight is dimmed,
 * where the body has them, by the ring shadow (core/optics/rings.ts), by the air it crossed
 * (sunTransmittance, the shader half of core/optics/atmosphere.ts), by the shadow of the
 * cloud deck (1 − albedo·coverage where the ray to the Sun leaves the deck) and by other
 * bodies' shadows (eclipseOptics.ts, the part of the Sun's disk they hide). Water adds a
 * Cook–Torrance sun glint (core/optics/ocean.ts); the night side adds city lights faded in
 * across the terminator. A body with an atmosphere is lit by its moon as well, where that
 * light can show (render/moonlight.ts): through the air, past the clouds' shadows, with its
 * own glint on the water. The air between the surface and the camera, and the clouds
 * themselves, are drawn on top by the atmosphere passes (atmosphereMaterial.ts). The result
 * is multiplied by the frame's exposure (hdr.ts); alpha is the edge coverage.
 */

import { BackSide, Color, type DataTexture, Matrix3, type Texture, Vector3 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  abs,
  cameraFar,
  cameraNear,
  clamp,
  dot,
  Discard,
  exp,
  float,
  Fn,
  fwidth,
  If,
  length,
  max,
  min,
  mix,
  normalize,
  positionView,
  pow,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
  viewZToLogarithmicDepth,
  viewZToReversedPerspectiveDepth,
} from 'three/tsl';
import { WATER_F0 } from '@/core/optics/ocean';
import { MU_MIN } from '@/core/optics/rings';
import { LIMB_DARKENING } from '@/sim/exposure';
import {
  type AtmosphereUniforms,
  createAtmosphereUniforms,
  moonDirAt,
  moonTransmittance,
  sunTransmittance,
} from './atmosphereOptics';
import { bentLight, createEclipseUniforms, type EclipseUniforms, sunLeft } from './eclipseOptics';
import { equirectUv, sampleEquirect } from './equirect';
import { expose } from './hdr';
import { muClamp, ringTau } from './ringOptics';
import type { SkyOptics } from './skyOptics';
import { mapPlaceholder } from './textures';

type V3 = Node<'vec3'>;

export type DepthMode = 'reversed-z' | 'logarithmic';

/**
 * Light reaching a night side, relative to full sunlight at 1 au: 10⁻⁸ (≈ 0.001 lux,
 * starlight and airglow on a moonless night). At the dark-sky exposure (sim/exposure.ts) a
 * night side reads as a dim disk against the stars, about a tenth of the key value; beside
 * anything sunlit it vanishes. It is the same everywhere, so far from the Sun it nears the
 * sunlight: at Neptune a thin crescent's blocks are only a few hundred times brighter
 * than its night side, and the meter must still tell them apart (ten times more, as this
 * once was, and the night side drew the exposure and looked lit). Shared by everything a
 * night side shows: surface, clouds, rings.
 */
export const AMBIENT_IRRADIANCE = 1e-8;

/**
 * Luminance of the night-lights map at value 1, relative units: 2·10⁻⁵ (≈ 1 cd/m², a lit
 * city seen from orbit, from the exposure of ISS night photographs). Beside the day side
 * they are invisible, as in any photograph; with only the night side in view the exposure
 * rises until they show. The map's dark-blue base (sRGB ≈ 7, 9, 23) is not light: this much
 * is taken off (linear).
 */
const NIGHT_LUMINANCE = 2e-5;
const NIGHT_FLOOR = [0.003, 0.004, 0.014] as const;

/**
 * The water mask is a JPEG whose ringing leaves a few per cent on land near coasts and
 * rivers (2/255 at Paris). From the ground, where the glint is bright at grazing angles, that
 * much drew a path of sunlight across dry land. Below this the mask reads as land; above, it
 * is stretched so that open water stays 1.
 */
const WATER_MASK_FLOOR = 0.04;

/**
 * City lights as the map shows them need a viewpoint high enough to average its pixels
 * (about 0.5 km): they fade out between 50 km and 500 m above the ground. From the ground
 * the map's glow would light all the ground in view like a lamp, where a real observer sees
 * dark fields and scattered lights.
 */
export function nightLightsGain(altitudeKm: number): number {
  const x = (Math.log10(Math.max(altitudeKm, 1e-9)) - Math.log10(0.5)) / 2;
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
}

/** Rec. 709 luminance weights (linear sRGB). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/**
 * Self-luminous surfaces show their map's luminance pattern at this fraction of its
 * contrast, about its mean (so the mean emission is unchanged). The Sun's map is a stylised
 * texture with blotches at 0.3–2× its mean; the photosphere in white light is nearly uniform
 * apart from limb darkening (granulation is ~15 % rms, far below a pixel at most ranges).
 */
const EMISSION_CONTRAST = 0.25;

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
  /** Self-luminous bodies: the colour of the emission (unit luminance), times the map's
   * luminance pattern. */
  readonly tint: { value: Color };
  /** Sunlight at the body relative to 1 au; self-luminous bodies: the disk-centre luminance. */
  readonly light: { value: number };
  /** Self-luminous bodies: 1 / the map's mean luminance (its pattern is shown about 1). */
  readonly emissionScale: { value: number };
  /** Light on the night side, relative to full sunlight at 1 au. */
  readonly ambient: { value: number };
  /** City lights' share, by the camera's altitude (`nightLightsGain`). */
  readonly nightGain: { value: number };
  /** 1 where the sky view's air bends the rays (every body but the ground), else 0. */
  readonly refracts: { value: number };
  /** Ring strip radii (displayed km), for the rings' shadow; unused without rings. */
  readonly ringInner: { value: number };
  readonly ringOuter: { value: number };
  /** The air sunlight crosses to reach the surface (bodies created with `atmosphere`). */
  readonly atmosphere: AtmosphereUniforms;
  /** Mean-square slope of the water's facets (bodies created with `ocean`). */
  readonly oceanSlopeVariance: { value: number };
  /** 1 / the cloud deck's displayed semi-axes, and its albedo (bodies created with `clouds`). */
  readonly invCloudRadii: { value: Vector3 };
  readonly cloudAlbedo: { value: number };
  /** Other bodies whose shadows may fall on this one (eclipseOptics.ts). */
  readonly eclipse: EclipseUniforms;
  /** Unit vector towards the planet a moon orbits, body frame (bodies created with
   * `planetshine`). */
  readonly shineDir: { value: Vector3 };
  /** The planet's light on the moon per channel, relative to full sunlight at 1 au (0: none). */
  readonly shine: { value: Vector3 };
}

export interface BodyMaterial {
  readonly material: MeshBasicNodeMaterial;
  readonly uniforms: BodyMaterialUniforms;
  setMap(map: Texture | null): void;
  /** The ring strip whose opacity shadows the surface (bodies created with `rings`). */
  setRingMap(map: Texture | null): void;
  /** Night-side emission, sRGB (bodies created with `night`). */
  setNightMap(map: Texture | null): void;
  /** Water mask, 1 = water (bodies created with `ocean`). */
  setOceanMask(map: Texture | null): void;
  /** Cloud coverage, for the clouds' shadows (bodies created with `clouds`). */
  setCloudMap(map: Texture | null): void;
}

export interface BodyMaterialOptions {
  readonly depth: DepthMode;
  /** Self-luminous (the Sun): limb-darkened emission instead of reflected light. */
  readonly emissive?: boolean;
  readonly map?: Texture | null;
  /** The body has rings in its equatorial plane that shadow it. */
  readonly rings?: boolean;
  /** Sunlight reaches the surface through an atmosphere (reddened, dimmed near the terminator). */
  readonly atmosphere?: boolean;
  /** The night side has lights (a map of emission). */
  readonly night?: boolean;
  /** Water reflects the Sun specularly where the mask says so. */
  readonly ocean?: boolean;
  /** A cloud deck shadows the surface. */
  readonly clouds?: boolean;
  /** A moon: its planet's light falls on it (sim/planetshine.ts; earthshine on the Moon). */
  readonly planetshine?: boolean;
  /** Sunlight bent through Earth's air can reach it, in Earth's umbra (`bentLight`, ADR-0020). */
  readonly bentLight?: boolean;
  /** The sky view's refraction: rays are un-refracted where `refracts` is 1. */
  readonly optics?: SkyOptics;
}

const WHITE = /* @__PURE__ */ mapPlaceholder([255, 255, 255, 255]);

/**
 * An empty map: a ring strip that casts no shadow, a night with no lights, no water, no
 * clouds, until the real one loads. Each slot needs its own: texture nodes made from the same
 * texture share one binding, so setting one slot's map would set them all.
 */
function clear(strip = false): DataTexture {
  return mapPlaceholder([0, 0, 0, 0], strip);
}

/** Sun glint (I/F) off water facets (twin: `glint` in core/optics/ocean.ts). */
function glint(n: V3, v: V3, l: V3, m2: Node<'float'>): Node<'float'> {
  const h = normalize(l.add(v));
  const nl = dot(n, l);
  const nv = dot(n, v);
  const nh = max(dot(n, h), 1e-3);
  const vh = max(dot(v, h), 1e-6);
  const c2 = nh.mul(nh);
  const D = exp(c2.sub(1).div(m2.mul(c2))).div(m2.mul(c2).mul(c2).mul(Math.PI));
  const F = float(1 - WATER_F0)
    .mul(pow(float(1).sub(vh), 5))
    .add(WATER_F0);
  const G = min(float(1), min(nh.mul(nv).mul(2).div(vh), nh.mul(nl).mul(2).div(vh)));
  const visible = select(nl.greaterThan(0).and(nv.greaterThan(0)), float(1), float(0));
  return D.mul(F)
    .mul(G)
    .mul(Math.PI / 4)
    .div(max(nv, 1e-4))
    .mul(visible);
}

export function createBodyMaterial(opts: BodyMaterialOptions): BodyMaterial {
  const atm = createAtmosphereUniforms();
  const eclipse = createEclipseUniforms();
  const u = {
    viewToBody: uniform(new Matrix3()),
    camUnit: uniform(new Vector3(0, 0, 3)),
    c: uniform(8),
    radii: uniform(new Vector3(1, 1, 1)),
    invRadii: uniform(new Vector3(1, 1, 1)),
    sunDir: uniform(new Vector3(1, 0, 0)),
    color: uniform(new Color(1, 1, 1)),
    tint: uniform(new Color(1, 1, 1)),
    light: uniform(1),
    emissionScale: uniform(1),
    ambient: uniform(AMBIENT_IRRADIANCE),
    nightGain: uniform(1),
    refracts: uniform(1),
    ringInner: uniform(1),
    ringOuter: uniform(2),
    oceanSlopeVariance: uniform(0.04),
    invCloudRadii: uniform(new Vector3(1, 1, 1)),
    cloudAlbedo: uniform(0.7),
    shineDir: uniform(new Vector3(1, 0, 0)),
    shine: uniform(new Vector3(0, 0, 0)),
  };
  const mapNode = texture(opts.map ?? WHITE);
  const empty = { ring: clear(true), night: clear(), ocean: clear(), cloud: clear() };
  const ringMapNode = texture(empty.ring);
  const nightMapNode = texture(empty.night);
  const oceanMaskNode = texture(empty.ocean);
  const cloudMapNode = texture(empty.cloud);

  const material = new MeshBasicNodeMaterial();
  material.side = BackSide;
  material.depthTest = true;
  material.depthWrite = true;
  material.alphaToCoverage = true;
  material.transparent = false;

  // Shared ray setup, evaluated once per fragment (TSL de-duplicates the node graph). In
  // the sky view the ray is un-refracted first: the box sits where the body appears, the
  // ray meets it where it is (render/skyOptics.ts).
  const dView = opts.optics
    ? opts.optics.unrefractedRay(normalize(positionView), u.refracts)
    : normalize(positionView);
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
    const uv = equirectUv(pBody);
    const surface = sampleEquirect(mapNode, uv).rgb;
    const albedo = surface.mul(u.color);

    let rgb;
    if (opts.emissive) {
      // Limb darkening (sim/exposure.ts). The map gives the pattern, the tint the colour.
      const mu = clamp(dot(nBody, normalize(dBody)).negate(), 0, 1);
      const oneMinus = float(1).sub(mu);
      const ld = float(1)
        .sub(oneMinus.mul(LIMB_DARKENING[0]))
        .sub(oneMinus.mul(oneMinus).mul(LIMB_DARKENING[1]));
      const pattern = mix(
        float(1),
        dot(surface, vec3(...LUMA)).mul(u.emissionScale),
        float(EMISSION_CONTRAST),
      );
      rgb = u.tint.mul(pattern).mul(ld).mul(u.light);
    } else {
      const ndl = dot(nBody, u.sunDir);
      // Direct sunlight arriving at the surface, per channel, before the cosine factor.
      let direct: V3 = vec3(u.light);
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
        direct = direct.mul(select(crosses, exp(tau.negate().div(muClamp(sz))), float(1)));
      }
      if (opts.atmosphere) {
        // Through the air above this point: reddened and dimmed towards the terminator, gone
        // once the Sun has set (twin: sunTransmittance; μ from the surface normal).
        const R = length(pBody);
        direct = direct.mul(sunTransmittance(atm.nodes, R, ndl, R));
      }
      /**
       * Clouds' shadows: the deck's coverage where the ray towards the light (direction l)
       * leaves it. A covered fraction c passes 1 − A of the light it intercepts, diffusely
       * (as the deck is lit in atmosphereMaterial.ts), so the light is scaled by 1 − A·c.
       */
      const cloudShadow = (l: V3) => {
        const pc = pBody.mul(u.invCloudRadii);
        const sc = l.mul(u.invCloudRadii);
        const qa = dot(sc, sc);
        const qb = dot(pc, sc);
        const qc = dot(pc, pc).sub(1);
        const tOut = qb
          .negate()
          .add(sqrt(max(qb.mul(qb).sub(qa.mul(qc)), 0)))
          .div(qa);
        const cover = sampleEquirect(cloudMapNode, equirectUv(pBody.add(l.mul(tOut)))).r;
        return float(1).sub(u.cloudAlbedo.mul(cover));
      };
      if (opts.clouds) direct = direct.mul(cloudShadow(u.sunDir));
      // Other bodies' shadows: the part of the Sun's disk they leave, and in Earth's umbra
      // the sunlight its air bends in, from directions within a degree of the Sun's.
      direct = opts.bentLight
        ? direct.mul(vec3(sunLeft(eclipse, pBody)).add(bentLight(eclipse, pBody)))
        : direct.mul(sunLeft(eclipse, pBody));
      rgb = albedo.mul(direct.mul(max(ndl, 0)).add(u.ambient));
      if (opts.planetshine) {
        // The planet's light, from its centre (twin: planetshineOn): earthshine on the Moon.
        rgb = rgb.add(albedo.mul(u.shine.mul(max(dot(nBody, u.shineDir), 0))));
      }
      const water = opts.ocean
        ? max(sampleEquirect(oceanMaskNode, uv).r.sub(WATER_MASK_FLOOR), 0).div(
            1 - WATER_MASK_FLOOR,
          )
        : null;
      if (water) {
        const sheen = glint(nBody, dBody.negate(), u.sunDir, u.oceanSlopeVariance);
        rgb = rgb.add(direct.mul(sheen.mul(water)));
      }
      if (opts.atmosphere) {
        // Moonlight, where it can show: the Moon seen from this point, through the air above
        // it (μ from the surface normal, as for the Sun) and past the clouds' shadows.
        const a = atm.nodes;
        const moonlit = vec3(0).toVar();
        If(a.moonOn.greaterThan(0), () => {
          const md = moonDirAt(a, pBody);
          const ndm = dot(nBody, md);
          const R = length(pBody);
          let through: V3 = moonTransmittance(a, R, ndm, R).mul(a.moonWeight).mul(u.light);
          if (opts.clouds) through = through.mul(cloudShadow(md));
          moonlit.assign(albedo.mul(through.mul(max(ndm, 0))));
          if (water) {
            // The Moon's own path of light on the water.
            const sheen = glint(nBody, dBody.negate(), md, u.oceanSlopeVariance);
            moonlit.addAssign(through.mul(sheen.mul(water)));
          }
        });
        rgb = rgb.add(moonlit);
      }
      if (opts.night) {
        // City lights fade in as the Sun sets: none with it 3° up (n·l = 0.05), full once
        // it is 9° down (−0.15, nautical twilight).
        const map = sampleEquirect(nightMapNode, uv).rgb;
        const lights = max(map.sub(vec3(...NIGHT_FLOOR)), vec3(0));
        const dark = float(1).sub(smoothstep(-0.15, 0.05, ndl));
        rgb = rgb.add(lights.mul(NIGHT_LUMINANCE).mul(dark).mul(u.nightGain));
      }
    }
    return vec4(expose(rgb), coverage);
  })();

  material.depthNode =
    opts.depth === 'reversed-z'
      ? viewZToReversedPerspectiveDepth(viewZ, cameraNear, cameraFar)
      : viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar);

  return {
    material,
    uniforms: { ...u, atmosphere: atm.uniforms, eclipse },
    setMap(map) {
      mapNode.value = map ?? WHITE;
    },
    setRingMap(map) {
      ringMapNode.value = map ?? empty.ring;
    },
    setNightMap(map) {
      nightMapNode.value = map ?? empty.night;
    },
    setOceanMask(map) {
      oceanMaskNode.value = map ?? empty.ocean;
    },
    setCloudMap(map) {
      cloudMapNode.value = map ?? empty.cloud;
    },
  };
}
