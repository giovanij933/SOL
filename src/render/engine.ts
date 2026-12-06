/**
 * Renderer bootstrap: WebGPU first, WebGL2 fallback; reversed-Z depth first, logarithmic
 * depth fallback (ADR-0001, ADR-0002).
 *
 * Depth strategy
 * - WebGPU: reversed-Z with a 32-bit float depth buffer, always available.
 * - WebGL2 with EXT_clip_control: reversed-Z as well.
 * - WebGL2 without it: a logarithmic depth buffer (three.js writes it per fragment for every
 *   node material; the ray-traced bodies write their own, see bodyMaterial.ts).
 * Either way the far plane is effectively infinite and relative depth precision is ~10⁻⁷
 * from 1 mm to 10¹⁵ km, so nothing z-fights from a metre above a surface to 100 AU.
 *
 * Frames go through `HdrOutput` (postprocess.ts): a half-float, multisampled scene pass,
 * tone mapping and automatic exposure.
 */

import { PerspectiveCamera, Scene } from 'three';
import { WebGPURenderer } from 'three/webgpu';
import type { RendererInfo } from '@/sim/store';
import { HdrOutput } from './postprocess';

/** Depth range of the projection (km). Far must stay finite: three's reversed projection
 * divides by (far − near). */
export const FAR_KM = 1e15;

export interface EngineOptions {
  /** Force the WebGL2 backend (URL flag `?gl=1`, or the automated tests). */
  readonly forceWebGL?: boolean;
  /** Force logarithmic depth even when reversed-Z is available (URL flag `?depth=log`). */
  readonly forceLogDepth?: boolean;
}

export class Engine {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 1e-3, FAR_KM);
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  /** Fraction of the device pixel ratio actually rendered (dynamic resolution, M4). */
  resolutionScale = 1;
  /** Scene pass, tone mapping and exposure. */
  readonly hdr: HdrOutput;

  private constructor(
    readonly renderer: WebGPURenderer,
    readonly canvas: HTMLCanvasElement,
    readonly info: RendererInfo,
  ) {
    this.hdr = new HdrOutput(renderer, this.scene, this.camera);
    this.camera.matrixAutoUpdate = true;
    this.scene.matrixWorldAutoUpdate = true;
    // A lost GPU device (driver reset, GPU process crash, a phone reclaiming memory in the
    // background) makes every later call fail: stop drawing at once and report it, instead
    // of erroring per frame. three reports WebGL context loss and most WebGPU losses...
    renderer.onDeviceLost = (lostInfo: {
      api: string;
      message: string;
      reason?: string | null;
    }) => {
      this.markLost(
        `${lostInfo.api}: ${lostInfo.message}${lostInfo.reason ? ` (${lostInfo.reason})` : ''}`,
      );
    };
    // ...but not reason 'destroyed', which it assumes came from its own dispose(). Browsers
    // destroy devices themselves too: Chrome does when it cannot present WebGPU to the page
    // (e.g. a Vulkan device beside a GL compositor), right after the first frame. So watch
    // the device directly, and ignore only the loss our own dispose() causes.
    const device = (
      renderer.backend as { device?: { lost: Promise<{ reason: string; message: string }> } | null }
    ).device;
    void device?.lost.then((i) => {
      if (!this.disposing) this.markLost(`WebGPU: ${i.message} (${i.reason})`);
    });
  }

  /** Set once the GPU device or context is lost; nothing renders afterwards. */
  lost = false;
  /** Called once when the device is lost. */
  onLost: ((detail: string) => void) | null = null;
  private disposing = false;

  private markLost(detail: string): void {
    if (this.lost || this.disposing) return;
    this.lost = true;
    this.setAnimationLoop(null);
    this.onLost?.(detail);
  }

  static async create(container: HTMLElement, opts: EngineOptions = {}): Promise<Engine> {
    const webgpu = !opts.forceWebGL && (await hasWebGPU());
    const reversed = !opts.forceLogDepth && (webgpu || webgl2HasClipControl());
    let { renderer, canvas } = await makeRenderer(container, {
      forceWebGL: !webgpu,
      reversed,
    });
    // three may still fall back (e.g. device creation failed) or decline reversed-Z.
    let backend: RendererInfo['backend'] = isWebGPUBackend(renderer) ? 'webgpu' : 'webgl2';
    if (reversed && !renderer.reversedDepthBuffer) {
      await renderer.dispose();
      canvas.remove();
      ({ renderer, canvas } = await makeRenderer(container, { forceWebGL: true, reversed: false }));
      backend = 'webgl2';
    }
    const depth: RendererInfo['depth'] = renderer.reversedDepthBuffer
      ? 'reversed-z'
      : 'logarithmic';
    return new Engine(renderer, canvas, { backend, depth });
  }

  /** CSS-pixel size of the drawing area and the device pixel ratio. */
  setSize(width: number, height: number, devicePixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.pixelRatio = Math.min(devicePixelRatio, 2) * this.resolutionScale;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  get size(): { width: number; height: number; pixelRatio: number } {
    return { width: this.width, height: this.height, pixelRatio: this.pixelRatio };
  }

  set toneMapped(on: boolean) {
    this.hdr.toneMapped = on;
  }

  render(): void {
    if (this.lost) return;
    this.hdr.render();
  }

  setAnimationLoop(fn: ((time: number) => void) | null): void {
    void this.renderer.setAnimationLoop(fn);
  }

  /** Release the GPU device or context. Safe on a lost device. */
  async dispose(): Promise<void> {
    this.disposing = true;
    this.setAnimationLoop(null);
    this.canvas.remove();
    try {
      this.hdr.dispose();
      await this.renderer.dispose();
    } catch {
      // A lost device has nothing left to free.
    }
  }
}

async function makeRenderer(
  container: HTMLElement,
  o: { forceWebGL: boolean; reversed: boolean },
): Promise<{ renderer: WebGPURenderer; canvas: HTMLCanvasElement }> {
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  container.prepend(canvas);
  const renderer = new WebGPURenderer({
    canvas,
    // Opaque where the backend honours it (WebGPU); WebGL 2 always makes a transparent
    // canvas, so the output pass writes alpha 1 (postprocess.ts).
    alpha: false,
    // The scene pass is multisampled itself; the canvas only receives the output pass.
    antialias: false,
    forceWebGL: o.forceWebGL,
    reversedDepthBuffer: o.reversed,
    logarithmicDepthBuffer: !o.reversed,
    powerPreference: 'high-performance',
  });
  await renderer.init();
  // Alpha 0: the scene pass's alpha marks physical pixels for the meter (hdr.ts).
  renderer.setClearColor(0x000000, 0);
  return { renderer, canvas };
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

function webgl2HasClipControl(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return false;
  const ok = gl.getExtension('EXT_clip_control') !== null;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return ok;
}

function isWebGPUBackend(r: WebGPURenderer): boolean {
  return (r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
}
