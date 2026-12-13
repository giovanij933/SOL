/**
 * Body textures, loaded on demand at the resolution the screen needs.
 *
 * `public/textures/manifest.json` (written by the pipeline) lists, per key, the available
 * widths. Each frame the body layer says how wide a texture would be useful for each body
 * (about 2π × its disk radius in device pixels: one texel per pixel at the disk centre), and
 * the store loads the smallest file that covers it — nothing at all for bodies a few pixels
 * across. Upgrades replace and free the previous texture, so memory follows what is on screen
 * rather than the size of the catalogue. Missing keys are not errors: the body keeps its
 * catalogue colour. A file that fails to load (offline, a larger file never seen online) is
 * not asked for again for `RETRY_FAILED_MS`; meanwhile the next smaller file better than
 * the one in use is tried, which the service worker may have kept.
 */

import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from 'three';

/** Anisotropic filtering of the body maps (radial strips excepted). */
export const MAP_ANISOTROPY = 8;

/** How long a file that failed to load is left alone before it is asked for again, ms. */
export const RETRY_FAILED_MS = 60_000;

/** What loads a file into a texture (three.js's `TextureLoader`; a stand-in in tests). */
export interface FileLoader {
  loadAsync(url: string): Promise<Texture>;
}

/**
 * How every body map is sampled: trilinear and anisotropic, except a radial strip (one texel
 * tall), whose anisotropy would take the mip level from that zero-length axis and never blur
 * along the strip (moiré on the rings).
 */
export function mapSampling<T extends Texture>(t: T, strip = false): T {
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = strip ? 1 : MAP_ANISOTROPY;
  return t;
}

/**
 * A 1 × 1 map of one colour (RGBA, 0–255) for a material to start with, until the real map
 * replaces it, sampled as the maps are. It must be: on WebGPU a texture node kept the sampler
 * of the texture it was built with when another replaced it (three.js 0.187), so a
 * placeholder with three.js's default nearest filtering left every map drawn after it
 * point-sampled, blocky wherever it was magnified.
 */
export function mapPlaceholder(
  rgba: readonly [number, number, number, number],
  strip = false,
): DataTexture {
  const t = mapSampling(new DataTexture(new Uint8Array(rgba), 1, 1), strip);
  t.needsUpdate = true;
  return t;
}

interface ManifestFile {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  /** Colour textures: this file's mean linear luminance, area-weighted (0–1). */
  readonly meanLuminance?: number;
}

interface ManifestEntry {
  readonly files: readonly ManifestFile[];
  readonly source: string;
  readonly license: string;
  /** Radial strips (rings): the radii (km) at the strip's inner and outer ends. */
  readonly radiiKm?: readonly [number, number];
  /** Values are data (a mask, a coverage), sampled without sRGB decoding. */
  readonly data?: boolean;
}

export interface TextureManifest {
  readonly version: number;
  readonly textures: Readonly<Record<string, ManifestEntry>>;
}

type Listener = (t: Texture, width: number) => void;

interface Slot {
  /** Available files, ascending width. */
  readonly files: readonly ManifestFile[];
  current: Texture | null;
  currentWidth: number;
  /** Width being loaded (0: none in flight). */
  loadingWidth: number;
  /** A radial strip (ring texture), filtered isotropically. */
  readonly strip: boolean;
  /** Not a colour: no sRGB decoding. */
  readonly data: boolean;
  readonly listeners: Set<Listener>;
  /** When each file that failed to load was asked for (ms, `performance.now()`), by width. */
  readonly failedAt: Map<number, number>;
}

export class TextureStore {
  private manifest: TextureManifest | null = null;
  private readonly slots = new Map<string, Slot>();
  private disposed = false;

  constructor(
    private readonly baseUrl: string,
    private readonly loader: FileLoader = new TextureLoader(),
  ) {}

  async init(): Promise<void> {
    try {
      const res = await fetch(`${this.baseUrl}textures/manifest.json`);
      if (res.ok) this.manifest = (await res.json()) as TextureManifest;
    } catch {
      this.manifest = null;
    }
  }

  has(key: string): boolean {
    return !!this.manifest?.textures[key];
  }

  /** For a radial ring strip: the radii (km) its two ends map to; null otherwise. */
  radiiKm(key: string): readonly [number, number] | null {
    const r = this.manifest?.textures[key]?.radiiKm;
    return r && r[1] > r[0] && r[0] > 0 ? r : null;
  }

  /**
   * Mean linear luminance (area-weighted) of the file of a colour texture `width` texels
   * wide, or null if unknown.
   */
  meanLuminance(key: string, width: number): number | null {
    const m = this.manifest?.textures[key]?.files.find((f) => f.width === width)?.meanLuminance;
    return m !== undefined && m > 0 ? m : null;
  }

  /** Width of the file of `key` in use (0: none yet). */
  loadedWidth(key: string): number {
    return this.slots.get(key)?.currentWidth ?? 0;
  }

  /** Widths available for `key`, ascending. */
  widths(key: string): number[] {
    return (this.manifest?.textures[key]?.files ?? []).map((f) => f.width).sort((a, b) => a - b);
  }

  /** Register for texture arrivals for `key` (called with the current one, if any). */
  subscribe(key: string, fn: Listener): void {
    const slot = this.slot(key);
    if (!slot) return;
    slot.listeners.add(fn);
    if (slot.current) fn(slot.current, slot.currentWidth);
  }

  /**
   * Ask for `key` at `wantWidth` texels across (0: not needed now). Loads the smallest file
   * at least that wide (or the largest there is) if it is better than what is loaded. Cheap
   * when nothing changes: call it every frame.
   */
  want(key: string, wantWidth: number, nowMs = performance.now()): void {
    if (!(wantWidth > 0)) return;
    const slot = this.slot(key);
    if (!slot || slot.loadingWidth > 0) return;
    const usable = slot.files.filter(
      (f) => !(nowMs - (slot.failedAt.get(f.width) ?? -Infinity) < RETRY_FAILED_MS),
    );
    const target = usable.find((f) => f.width >= wantWidth) ?? usable[usable.length - 1];
    if (!target || target.width <= slot.currentWidth) return;
    slot.loadingWidth = target.width;
    this.loader
      .loadAsync(`${this.baseUrl}textures/${target.file}`)
      .then((t) => {
        if (this.disposed) {
          t.dispose();
          return;
        }
        t.colorSpace = slot.data ? NoColorSpace : SRGBColorSpace;
        mapSampling(t, slot.strip);
        t.generateMipmaps = true;
        const old = slot.current;
        slot.current = t;
        slot.currentWidth = target.width;
        slot.failedAt.delete(target.width);
        for (const fn of slot.listeners) fn(t, target.width);
        // Listeners have switched to the new texture; free the old one's GPU memory.
        old?.dispose();
      })
      .catch(() => {
        // Keep the file in use; leave this one alone for a while (not every frame).
        slot.failedAt.set(target.width, nowMs);
      })
      .finally(() => {
        slot.loadingWidth = 0;
      });
  }

  /** Free every loaded texture and drop all listeners (the renderer is being torn down). */
  dispose(): void {
    this.disposed = true;
    for (const s of this.slots.values()) {
      s.current?.dispose();
      s.listeners.clear();
    }
    this.slots.clear();
  }

  /** Bytes of decoded texture memory currently held (RGBA8 + mips), for diagnostics. */
  get residentBytes(): number {
    let total = 0;
    for (const s of this.slots.values()) {
      const f = s.files.find((x) => x.width === s.currentWidth);
      if (f) total += (f.width * f.height * 4 * 4) / 3;
    }
    return total;
  }

  private slot(key: string): Slot | null {
    let slot = this.slots.get(key);
    if (slot) return slot;
    const entry = this.manifest?.textures[key];
    if (!entry || entry.files.length === 0) return null;
    slot = {
      files: [...entry.files].sort((a, b) => a.width - b.width),
      current: null,
      currentWidth: 0,
      loadingWidth: 0,
      strip: !!entry.radiiKm,
      data: entry.data === true,
      listeners: new Set(),
      failedAt: new Map(),
    };
    this.slots.set(key, slot);
    return slot;
  }
}
