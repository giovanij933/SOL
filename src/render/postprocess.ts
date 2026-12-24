/**
 * HDR output and automatic exposure (ADR-0010).
 *
 * The scene is drawn into a half-float target, 4× multisampled, in display units: physical
 * shaders write relative luminance × the frame's exposure (hdr.ts), overlays their display
 * values. One full-screen pass then tone-maps it (ACES), encodes sRGB, adds a static
 * triangular dither of ±1 code value (the dark gradients of skies and night sides band in
 * 8 bits without it) and writes alpha 1 to the canvas.
 *
 * Metering. Every few frames a 128 × 64 pass averages the frame's luminance into blocks of
 * 4 × 4 bilinear taps, and the result is read back without stalling (it arrives a frame or
 * two later). Taps on the Sun's disk, found by direction (within its angular radius plus two
 * pixels), are counted apart as its coverage; taps on non-physical pixels (alpha 0: empty
 * sky, stars, orbit lines, markers) count as dark. sim/exposure.ts turns blocks and Sun
 * coverage into a target exposure, which the exposure follows with the eye's asymmetric
 * time constants. Bodies drawn magnified for readability (ADR-0008), other than the one in
 * focus, are found by direction too and weigh 1/S² (S their magnification): their disks
 * show true surface brightness over S² times their true area, and the inner planets,
 * magnified a thousandfold beside the thin crescent of an outer planet, would otherwise
 * set the exposure. From the ground every body's disk but the Sun's (the Moon, the planets)
 * is metered apart, found by direction in the same way: the sky joins everything into one
 * object, and a small Moon's few blocks would be its bright part and darken the whole night
 * (sim/exposure.ts). A fourth channel counts Sun-bright taps the direction test missed: zero
 * unless the geometry is wrong (checked by the e2e tests). It can only tell while the Sun is
 * exposed below the half-float clamp; at the exposure of a dark sky every sunlit planet
 * reaches the clamp too, and the count is reported as unknown (NaN).
 *
 * Overlays added after metering: the output pass adds `overlay` (display values, before
 * tone mapping), which the meter never sees. The Sun's glare is drawn there (glare.ts): its
 * energy is compressed, not physical, and metered it would set the exposure that sets it.
 */

import {
  ACESFilmicToneMapping,
  FloatType,
  NoToneMapping,
  type PerspectiveCamera,
  RenderTarget,
  type Scene,
  SRGBColorSpace,
  type ToneMapping,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import {
  type Node,
  NodeMaterial,
  QuadMesh,
  RenderPipeline,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  Fn,
  hash,
  Loop,
  max,
  min,
  normalize,
  pass,
  renderOutput,
  screenCoordinate,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { adapt, meter } from '@/sim/exposure';
import { exposure, HDR_MAX } from './hdr';

/** Meter every this many frames (a readback must also have returned). */
const METER_EVERY = 4;
/** Taps brighter than this (relative luminance) are the Sun's: its limb is above 10⁴. */
const SUN_TAP_MIN = 1e3;
/** The Sun's disk is widened by this many device pixels for the meter (its antialiased edge). */
const SUN_MARGIN_PX = 2;
/** Meter grid (blocks across, down) and taps per block side. */
export const METER_W = 128;
export const METER_H = 64;
const TAPS = 4;
/** Rec. 709 luminance weights (linear sRGB). */
const LUMA = vec3(0.2126, 0.7152, 0.0722);
/** Bodies' disks the meter is told of, at most (the largest on screen first). */
export const MAX_DISKS = 16;
/**
 * The meter's second channel holds two tap counts, on the Sun and on disks metered apart, as
 * sun + COUNT_STRIDE · disk (integers, exact in float32).
 */
const COUNT_STRIDE = TAPS * TAPS + 1;

/**
 * A body's disk for the meter: view-space unit direction, angular radius, and how it
 * counts. A number weighs its luminance in the frame's meter (bodies drawn magnified);
 * 'apart' meters it on its own (bodies seen from the ground).
 */
export interface MeterDisk {
  readonly dir: Vector3;
  readonly angularRadius: number;
  readonly weight: number | 'apart';
}

export interface ExposureState {
  /** Exposure of the frame last drawn. */
  exposure: number;
  /** What the meter last asked for. */
  target: number;
  /** Resting exposure for a dark frame, for the current view (sim/exposure.ts). */
  eDark: number;
  /** Log-mean luminance of the metered region, and its share of the frame. */
  key: number;
  coverage: number;
  /** The same for bodies' disks metered apart (sky view; 0 if none). */
  diskKey: number;
  diskCoverage: number;
  /** Share of the frame on the Sun's disk. */
  sunCoverage: number;
  /**
   * Share of the frame that is Sun-bright but outside the disk test: 0 unless the geometry
   * is wrong. NaN when the exposure is too high to tell the Sun from a sunlit planet.
   */
  sunMissed: number;
  /** Meter readings so far. */
  meterings: number;
  /** The last reading's blocks (relative luminance, row by row, as read back), for tests. */
  blocks: Float64Array | null;
}

export class HdrOutput {
  /** Exposure held fixed (tests, debugging), or null for automatic. */
  fixedExposure: number | null = null;
  readonly state: ExposureState = {
    exposure: 1,
    target: 1,
    eDark: 1,
    key: 0,
    coverage: 0,
    diskKey: 0,
    diskCoverage: 0,
    sunCoverage: 0,
    sunMissed: 0,
    meterings: 0,
    blocks: null,
  };

  private readonly scenePass;
  private readonly pipeline: RenderPipeline;
  private readonly meterTarget: RenderTarget;
  private readonly meterQuad: QuadMesh;
  private readonly meterMaterial: NodeMaterial;
  private readonly sunView = uniform(new Vector3(0, 0, 1));
  private readonly sunCos = uniform(2);
  private readonly tanHalf = uniform(new Vector2(1, 1));
  private readonly ditherAmount = uniform(1);
  /** Bodies' disks: xyz the direction, w the cosine of the radius (2: unused). */
  private readonly disks = uniformArray(
    Array.from({ length: MAX_DISKS }, () => new Vector4(0, 0, -1, 2)),
    'vec4',
  );
  /** Their weights in the frame's meter; −1: metered apart. */
  private readonly diskWeights = uniformArray(new Array<number>(MAX_DISKS).fill(1), 'float');
  private overlay: Node<'vec3'> | null = null;
  private toneMapping: ToneMapping = ACESFilmicToneMapping;
  private pending = false;
  private frames = 0;
  private lastTime = -1;
  private disposed = false;

  constructor(
    private readonly renderer: WebGPURenderer,
    scene: Scene,
    private readonly camera: PerspectiveCamera,
  ) {
    this.scenePass = pass(scene, camera, { samples: 4 });
    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    this.buildOutput();

    this.meterTarget = new RenderTarget(METER_W, METER_H, { type: FloatType, depthBuffer: false });
    // Sample the pass's texture directly: using the pass node here would draw the scene again.
    const frame = texture(this.scenePass.renderTarget.texture);
    const material = new NodeMaterial();
    material.fragmentNode = Fn(() => {
      const lum = float(0).toVar();
      const counts = float(0).toVar();
      const diskLum = float(0).toVar();
      const missed = float(0).toVar();
      const bright = exposure.mul(SUN_TAP_MIN);
      for (let j = 0; j < TAPS; j++) {
        for (let i = 0; i < TAPS; i++) {
          const tap = uv().add(
            vec2(((i + 0.5) / TAPS - 0.5) / METER_W, ((j + 0.5) / TAPS - 0.5) / METER_H),
          );
          const c = frame.sample(tap);
          // uv runs from the top-left corner of the screen.
          const ndc = vec2(tap.x.mul(2).sub(1), float(1).sub(tap.y.mul(2)));
          const dir = normalize(vec3(ndc.mul(this.tanHalf), -1));
          const onSun = step(this.sunCos, dot(dir, this.sunView));
          const y = dot(min(c.rgb, vec3(HDR_MAX)), LUMA);
          const weight = float(1).toVar();
          const apart = float(0).toVar();
          Loop(MAX_DISKS, ({ i }) => {
            // (The typings leave array elements untyped.)
            const m = this.disks.element(i) as unknown as Node<'vec4'>;
            const w = this.diskWeights.element(i) as unknown as Node<'float'>;
            const inside = step(m.w, dot(dir, m.xyz));
            const own = step(w, -0.5);
            apart.assign(max(apart, inside.mul(own)));
            const weighed = inside.mul(float(1).sub(own));
            weight.assign(min(weight, weighed.mul(w).add(float(1).sub(weighed))));
          });
          const physical = clamp(c.a.mul(10), 0, 1).mul(weight);
          const offSun = float(1).sub(onSun);
          const onDisk = apart.mul(offSun);
          lum.addAssign(y.mul(physical).mul(offSun.sub(onDisk)));
          diskLum.addAssign(y.mul(physical).mul(onDisk));
          counts.addAssign(onSun.add(onDisk.mul(COUNT_STRIDE)));
          missed.addAssign(step(bright, y).mul(physical).mul(offSun));
        }
      }
      const n = TAPS * TAPS;
      return vec4(lum.div(n), counts, diskLum.div(n), missed.div(n));
    })();
    this.meterMaterial = material;
    this.meterQuad = new QuadMesh(material);
  }

  /** Tone mapping on (ACES) or off (display values clamped: for comparisons with twins). */
  set toneMapped(on: boolean) {
    const t = on ? ACESFilmicToneMapping : NoToneMapping;
    if (t === this.toneMapping) return;
    this.toneMapping = t;
    this.buildOutput();
  }

  /** Dither the output (off for pixel comparisons). */
  set dither(on: boolean) {
    this.ditherAmount.value = on ? 1 : 0;
  }

  /**
   * Start a frame: move the exposure towards the meter's target and set it for the
   * shaders. `eDark` is the dark-sky exposure for the current view. Returns the exposure.
   */
  beginFrame(eDark: number): number {
    const now = performance.now();
    const dt = this.lastTime < 0 ? 0 : Math.min((now - this.lastTime) / 1000, 1);
    this.lastTime = now;
    const s = this.state;
    s.eDark = eDark;
    if (this.fixedExposure !== null) {
      s.exposure = this.fixedExposure;
    } else {
      // Until the first reading, rest at the dark-sky value's cap.
      const target = s.meterings > 0 ? Math.min(s.target, eDark) : Math.min(1, eDark);
      s.exposure = adapt(s.exposure, target, dt);
    }
    exposure.value = s.exposure;
    return s.exposure;
  }

  /**
   * Where the Sun's disk is, for the meter: unit direction in view space (camera looking
   * down −z) and angular radius, or null when there is no Sun.
   */
  setSun(viewDir: Vector3 | null, angularRadius: number): void {
    if (!viewDir || !(angularRadius >= 0)) {
      this.sunCos.value = 2;
      return;
    }
    this.sunView.value.copy(viewDir);
    const size = new Vector2();
    this.renderer.getDrawingBufferSize(size);
    const pixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(size.y, 1);
    this.sunCos.value = Math.cos(Math.min(angularRadius + SUN_MARGIN_PX * pixel, Math.PI));
  }

  /**
   * Bodies' disks the meter treats apart from the rest of the frame (at most MAX_DISKS; the
   * rest are ignored): magnified ones, weighed down, or ones metered on their own.
   * Directions in view space.
   */
  setDisks(disks: readonly MeterDisk[]): void {
    const size = new Vector2();
    this.renderer.getDrawingBufferSize(size);
    const pixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(size.y, 1);
    for (let k = 0; k < MAX_DISKS; k++) {
      const d = disks[k];
      const v = this.disks.array[k] as Vector4;
      if (!d) {
        v.set(0, 0, -1, 2);
        this.diskWeights.array[k] = 1;
        continue;
      }
      const r = Math.min(d.angularRadius + SUN_MARGIN_PX * pixel, Math.PI);
      v.set(d.dir.x, d.dir.y, d.dir.z, Math.cos(r));
      this.diskWeights.array[k] = d.weight === 'apart' ? -1 : d.weight;
    }
  }

  /** Display values added in the output pass, after metering (the Sun's glare), or null. */
  setOverlay(node: Node<'vec3'> | null): void {
    this.overlay = node;
    if (!this.disposed) this.buildOutput();
  }

  render(): void {
    this.pipeline.render();
    if (this.fixedExposure === null && !this.pending && ++this.frames % METER_EVERY === 0) {
      this.measure();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pipeline.dispose();
    this.meterTarget.dispose();
    this.meterMaterial.dispose();
  }

  private buildOutput(): void {
    // Alpha is the meter's mask, not coverage: tone-map the colour alone (renderOutput
    // would otherwise un-premultiply by it, blacking out every overlay on empty sky).
    // Layers drawn over one another (a surface at the clamp, then its air, clouds and glint)
    // can add past the half-float range: the target then holds +Inf, which ACES turns into
    // NaN and the screen into black. Clamp what is read back to the range expose() keeps.
    const scene = min(this.scenePass.getTextureNode('output').rgb, vec3(HDR_MAX));
    const color = vec4(this.overlay ? scene.add(this.overlay) : scene, 1);
    const mapped = renderOutput(color, this.toneMapping, SRGBColorSpace);
    // Triangular noise of ±1 code value, fixed per pixel (a static pattern does not shimmer).
    const px = screenCoordinate.xy.floor();
    const seed = px.x.add(px.y.mul(8192));
    const noise = hash(seed)
      .add(hash(seed.add(1 << 26)))
      .sub(1);
    const dither = noise.mul(this.ditherAmount).div(255);
    this.pipeline.outputNode = vec4(mapped.rgb.add(vec3(dither)), 1);
    this.pipeline.needsUpdate = true;
  }

  private measure(): void {
    const r = this.renderer;
    const cam = this.camera;
    this.tanHalf.value.set(
      Math.tan((cam.fov * Math.PI) / 360) * cam.aspect,
      Math.tan((cam.fov * Math.PI) / 360),
    );
    const previous = r.getRenderTarget();
    r.setRenderTarget(this.meterTarget);
    this.meterQuad.render(r);
    r.setRenderTarget(previous);
    const e = this.state.exposure;
    const eDark = this.state.eDark;
    this.pending = true;
    r.readRenderTargetPixelsAsync(this.meterTarget, 0, 0, METER_W, METER_H).then(
      (buf) => {
        this.pending = false;
        if (!this.disposed) this.read(buf as Float32Array, e, eDark);
      },
      () => {
        this.pending = false;
      },
    );
  }

  private read(buf: Float32Array, e: number, eDark: number): void {
    const n = METER_W * METER_H;
    const taps = TAPS * TAPS;
    const blocks = new Float64Array(n);
    const diskLuminance = new Float64Array(n);
    const diskShare = new Float64Array(n);
    let sun = 0;
    let missed = 0;
    for (let i = 0; i < n; i++) {
      blocks[i] = buf[4 * i]! / e;
      const counts = Math.round(buf[4 * i + 1]!);
      const onDisk = Math.floor(counts / COUNT_STRIDE);
      sun += (counts - COUNT_STRIDE * onDisk) / taps;
      if (onDisk > 0) {
        diskShare[i] = onDisk / taps;
        diskLuminance[i] = (buf[4 * i + 2]! * taps) / onDisk / e;
      }
      missed += buf[4 * i + 3]!;
    }
    const m = meter(blocks, METER_W, sun / n, eDark, {
      luminance: diskLuminance,
      share: diskShare,
    });
    const s = this.state;
    s.target = m.target;
    s.key = m.key;
    s.coverage = m.coverage;
    s.diskKey = m.diskKey;
    s.diskCoverage = m.diskCoverage;
    s.sunCoverage = sun / n;
    s.sunMissed = e * SUN_TAP_MIN <= HDR_MAX / 2 ? missed / n : NaN;
    s.blocks = blocks;
    // The first reading is taken at once: no fade-in on start.
    if (s.meterings === 0 && this.fixedExposure === null) s.exposure = m.target;
    s.meterings++;
  }
}
