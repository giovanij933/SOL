/**
 * The minor-planet belts: up to 150 000 asteroids, Trojans, Hildas, Centaurs and
 * trans-Neptunian objects as sprites, each moved along its two-body orbit on the GPU
 * (ADR-0012). The files' arrays are the vertex attributes (core/belts/format.ts): a float32
 * semi-major axis and six 16-bit fields read back as unit floats.
 *
 * The vertex shader is the twin of core/belts/propagate.ts, step for step: the mean anomaly
 * in [−π, π] from the two-part time, Mikkola's starter and two Newton steps, the orbit's
 * rotation. Its sines and cosines are polynomials (render/tslMath.ts): the platform's may be
 * off by 2 × 10⁻⁴, 10⁵ km at the main belt. It yields a heliocentric position in float32 au,
 * hung from the Sun's camera-relative position (float64 on the CPU, rounded once). This is
 * the one place a position is formed on the GPU from more than a camera-relative offset
 * (CLAUDE.md, invariant 1). Float32 places a dot within 2 000 km of the twin today and
 * 17 000 km anywhere in 1900–2100 (tests/unit/belts.test.ts); the method's own error is
 * 10⁶ km and more; and the floating origin keeps a dot steady until the camera is within
 * about 30 000 km of it.
 *
 * Dots are overlays (display values, ADR-0010): tinted by orbit class, brighter for larger
 * bodies, faded out when the view closes in on a body, where a dot would read as a star.
 * Where a class crowds more than BELT_STYLE.crowdedPerPx2 dots into a square pixel, its dots
 * dim, so its surface brightness grows only slowly as the view pulls back: the main belt
 * stays a belt at 100 au instead of a white disc, while the sparse Kuiper belt keeps its
 * dots at full brightness.
 */

import { Group, InstancedBufferAttribute, Mesh, Vector2, Vector3 } from 'three';
import type { MeshBasicNodeMaterial, Node } from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  float,
  floor,
  Fn,
  length,
  max,
  min,
  pow,
  round,
  select,
  sign,
  sqrt,
  uniform,
  varying,
  vec3,
} from 'three/tsl';
import {
  ANGLE_STEP,
  BELT_CLASSES,
  BELT_K,
  classDensities,
  KEPLER_STEPS,
  splitDays,
  type BeltOrbits,
} from '@/core/belts';
import type { Vec3 } from '@/core/math/vec3';
import { daysBetween, type JulianDate } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import type { CameraPose } from '@/sim/camera';
import type { DepthMode } from './bodyMaterial';
import { icrfToRender } from './frame';
import { spriteMaterial, spriteQuads } from './sprites';
import { sinCos } from './tslMath';

type F = Node<'float'>;

const TAU = 2 * Math.PI;
/** A unit float read from a 16-bit angle field → radians (steps of 2π/65536). */
const UNORM_TO_TURN = (65535 / 65536) * TAU;

/** Display colour per orbit class (BELT_CLASSES order), linear RGB. */
export const BELT_COLORS: readonly (readonly [number, number, number])[] = [
  [0.78, 0.7, 0.6], // main belt
  [1.0, 0.55, 0.35], // near-Earth
  [0.95, 0.78, 0.45], // Hilda
  [0.55, 0.85, 0.6], // Jupiter Trojan
  [0.8, 0.65, 0.95], // Centaur
  [0.5, 0.72, 1.0], // trans-Neptunian
  [0.78, 0.7, 0.6], // other
];

/** How the dots look; `gain` and `radiusPx` are per-frame uniforms set from these. */
export const BELT_STYLE = {
  /** Brightness of an uncrowded dot of H = 14 (display units). */
  gain: 0.25,
  /** Core radius of the Gaussian, CSS px. */
  radiusPx: 0.9,
  /**
   * Dots of one class per square CSS px (face-on) beyond which its dots dim, by
   * (crowding / crowdedPerPx2)^−crowdingExponent. An exponent of 1 would hold a crowded
   * class's surface brightness, as an extended source's, but then every crowded class looks
   * equally dense; 0.8 keeps the main belt denser than the Trojans. Tuned on screenshots
   * from 1 au to 700 au.
   */
  crowdedPerPx2: 0.064,
  crowdingExponent: 0.8,
  /** Brightness ∝ 10^(slope·(14 − H)), clamped: larger bodies show a little more. */
  hSlope: 0.14,
  hGainRange: [0.6, 2.5] as const,
  /** Faded in as the camera's distance to its target grows between these (km). */
  fadeFromKm: 0.05 * AU_KM,
  fadeToKm: 0.5 * AU_KM,
};

export function beltFade(targetDistanceKm: number): number {
  const { fadeFromKm: a, fadeToKm: b } = BELT_STYLE;
  const x = Math.min(Math.max((Math.log(targetDistanceKm) - Math.log(a)) / Math.log(b / a), 0), 1);
  return x * x * (3 - 2 * x);
}

export class BeltLayer {
  readonly group = new Group();
  /** Orbits loaded so far. */
  count = 0;
  private epoch: JulianDate | null = null;
  private readonly viewport = uniform(new Vector2(1, 1));
  private readonly sunRel = uniform(new Vector3());
  private readonly dtHi = uniform(0);
  private readonly dtLo = uniform(0);
  private readonly gain = uniform(BELT_STYLE.gain);
  private readonly radiusPx = uniform(BELT_STYLE.radiusPx);
  /** Radians per CSS px at the centre of the view. */
  private readonly pxAngle = uniform(1e-3);
  /** Dots per au² of each class (core/belts/density.ts). */
  private readonly density = BELT_CLASSES.map(() => uniform(0));
  private readonly material: MeshBasicNodeMaterial;
  private readonly sunView = new Vector3();
  private readonly tiers: BeltOrbits[] = [];

  constructor(depth: DepthMode) {
    this.group.name = 'belts';
    this.group.renderOrder = 1;
    this.group.visible = false;
    const centre = this.centreNode().toVar('beltCentre');
    const style = this.styleNode(centre);
    this.material = spriteMaterial(
      { centre, color: varying(style.color), radiusPx: style.radius },
      this.viewport,
      depth,
      { mask: 'clear' },
    );
  }

  /** Add a tier of orbits (all tiers share one epoch). */
  add(orbits: BeltOrbits): void {
    if (this.epoch && daysBetween(this.epoch, orbits.epoch) !== 0) {
      throw new Error('Belt tiers with different epochs');
    }
    this.epoch = orbits.epoch;
    const g = spriteQuads();
    g.setAttribute('aA', new InstancedBufferAttribute(orbits.a, 1));
    g.setAttribute('aEl', new InstancedBufferAttribute(orbits.elements, 4, true));
    g.setAttribute('aMs', new InstancedBufferAttribute(orbits.anomalyStyle, 2, true));
    g.instanceCount = orbits.count;
    const mesh = new Mesh(g, this.material);
    mesh.name = `belts-${this.group.children.length}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.group.add(mesh);
    this.count += orbits.count;
    this.tiers.push(orbits);
    classDensities(this.tiers).forEach((d, k) => (this.density[k]!.value = d));
  }

  setViewport(width: number, height: number): void {
    this.viewport.value.set(width, height);
  }

  /**
   * Place the dots for this frame. `sun` is the Sun's SSB-relative ICRF position (km),
   * `tt` the time; hidden when `show` is false or the view is close to a body.
   */
  update(pose: CameraPose, tt: JulianDate, sun: Vec3 | null, show: boolean): void {
    const fade = beltFade(pose.targetDistanceKm);
    this.group.visible = show && this.epoch !== null && sun !== null && fade > 0;
    if (!this.group.visible || !this.epoch || !sun) return;
    const c = pose.position;
    icrfToRender([sun[0] - c[0], sun[1] - c[1], sun[2] - c[2]], this.sunView);
    this.sunRel.value.copy(this.sunView);
    const [hi, lo] = splitDays(daysBetween(tt, this.epoch));
    this.dtHi.value = hi;
    this.dtLo.value = lo;
    this.gain.value = BELT_STYLE.gain * fade;
    this.pxAngle.value = (2 * Math.tan(pose.fovY / 2)) / this.viewport.value.y;
  }

  /** Camera-relative render-frame position of each dot (the twin: core/belts/propagate.ts). */
  private centreNode(): Node<'vec3'> {
    return Fn(() => {
      const a = attribute('aA', 'float');
      const el = attribute('aEl', 'vec4');
      const ms = attribute('aMs', 'vec2');
      const e = el.x;
      const inc = el.y.mul(Math.PI);
      const node = el.z.mul(UNORM_TO_TURN);
      const peri = el.w.mul(UNORM_TO_TURN);
      // Mean anomaly: the whole part of the time wrapped to a turn, then the rest; every term
      // in [−π, π], where float32 is finest near perihelion (core/belts/propagate.ts).
      const n = float(BELT_K).div(a.mul(sqrt(a)));
      const uM = round(ms.x.mul(65535));
      const m0 = select(uM.greaterThanEqual(32768), uM.sub(65536), uM).mul(ANGLE_STEP);
      const whole = n.mul(this.dtHi);
      const M = m0
        .add(whole.sub(round(whole.div(TAU)).mul(TAU)))
        .add(n.mul(this.dtLo))
        .toVar();
      M.assign(M.sub(round(M.div(TAU)).mul(TAU)));
      // Mikkola's starter, then Newton.
      const den = e.mul(4).add(0.5);
      const alpha = float(1).sub(e).div(den);
      const beta = M.mul(0.5).div(den);
      const sb = select(beta.greaterThanEqual(0), float(1), float(-1));
      const z3 = beta.add(sb.mul(sqrt(beta.mul(beta).add(alpha.mul(alpha).mul(alpha)))));
      const z = sign(z3).mul(pow(abs(z3), 1 / 3));
      const s0 = z.sub(alpha.div(z)).toVar();
      const s0sq = s0.mul(s0);
      const s = s0.sub(s0sq.mul(s0sq).mul(s0).mul(0.078).div(e.add(1)));
      const E = M.add(e.mul(s.mul(3).sub(s.mul(s).mul(s).mul(4)))).toVar();
      // sin and cos by polynomial (render/tslMath.ts): the platform's may be off by 2 × 10⁻⁴.
      for (let k = 0; k < KEPLER_STEPS; k++) {
        const sc = sinCos(E);
        E.assign(
          E.sub(
            E.sub(e.mul(sc.x))
              .sub(M)
              .div(float(1).sub(e.mul(sc.y))),
          ),
        );
      }
      const scE = sinCos(E);
      const x = a.mul(scE.y.sub(e));
      const y = a.mul(sqrt(float(1).sub(e.mul(e)))).mul(scE.x);
      const scO = sinCos(node);
      const scw = sinCos(peri);
      const sci = sinCos(inc);
      const [sO, cO] = [scO.x, scO.y];
      const [sw, cw] = [scw.x, scw.y];
      const [si, ci] = [sci.x, sci.y];
      const ex = x
        .mul(cO.mul(cw).sub(sO.mul(sw).mul(ci)))
        .sub(y.mul(cO.mul(sw).add(sO.mul(cw).mul(ci))));
      const ey = x
        .mul(sO.mul(cw).add(cO.mul(sw).mul(ci)))
        .add(y.mul(cO.mul(cw).mul(ci).sub(sO.mul(sw))));
      const ez = x.mul(sw.mul(si)).add(y.mul(cw.mul(si)));
      // Ecliptic → render frame is (x, z, −y) (render/frame.ts); au → km; from the Sun.
      return vec3(ex, ez, ey.negate()).mul(AU_KM).add(this.sunRel);
    })();
  }

  /** Colour by class; brightness by H, dimmed where the class crowds (see the module comment). */
  private styleNode(centre: Node<'vec3'>): { color: Node<'vec3'>; radius: F } {
    const packed = round(attribute('aMs', 'vec2').y.mul(65535));
    const hq = floor(packed.div(256));
    const cls = packed.sub(hq.mul(256));
    const h = hq.div(8).sub(2);
    const s = BELT_STYLE;
    const hGain = clamp(pow(10, float(14).sub(h).mul(s.hSlope)), s.hGainRange[0], s.hGainRange[1]);
    let color: Node<'vec3'> = vec3(...BELT_COLORS[0]!);
    let density: F = this.density[0]!;
    for (let k = BELT_COLORS.length - 1; k >= 1; k--) {
      color = select(cls.equal(k), vec3(...BELT_COLORS[k]!), color);
      density = select(cls.equal(k), this.density[k]!, density);
    }
    // A pixel's side at the dot's distance, au; the class's dots per square pixel there.
    const pxAu = length(centre).mul(this.pxAngle).div(AU_KM);
    const crowding = density.mul(pxAu.mul(pxAu)).div(s.crowdedPerPx2);
    const relief = min(float(1).div(max(crowding, 1e-30)), 1);
    const dim = s.crowdingExponent === 1 ? relief : pow(relief, s.crowdingExponent);
    return { color: color.mul(hGain).mul(dim).mul(this.gain), radius: this.radiusPx };
  }
}
