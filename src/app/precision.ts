/**
 * The precision tier at run time: DE440 chunks fetched as the clock needs them (ADR-0003).
 *
 * The manifest (`data/de440/manifest.json`) comes first, then the chunk that holds the
 * simulated time. The next chunk the clock will reach is fetched ahead: within 2 % of the
 * edge, or 30 s ahead at the clock's rate. Four chunks are held (0.7 MB each); the least
 * recently needed is dropped first.
 *
 * Until a chunk arrives, and outside what the chunks cover (1890–2101), the composite uses
 * the B tier. When one arrives, `onChange` lets the ephemeris forget its memoised states, so
 * even a paused view moves onto DE440 at once. A chunk that fails to load is left alone for a
 * minute (offline, or a failing network); the B tier stands in. Offline that is expected
 * (the service worker keeps the present decade and those already seen), and not reported.
 */

import type { JulianDate } from '@/core/time';
import type { ChunkedProvider } from '@/ephemeris/providers/chunked';
import { parseDe440Chunk } from '@/ephemeris/providers/de440';

interface ManifestChunk {
  readonly index: number;
  readonly file: string;
}

interface Manifest {
  readonly startJd: number;
  readonly spanDays: number;
  readonly chunks: readonly ManifestChunk[];
}

/** Chunks held at once. */
const HOLD = 4;
/** A chunk that failed is not asked for again for this long (ms). */
const RETRY_MS = 60_000;
/** The next chunk is fetched this many real seconds before the clock reaches it… */
const LOOKAHEAD_S = 30;
/**
 * …or within this share of a chunk's span of its edge, whichever is more. The service worker
 * keeps a neighbour this near the build's date at install (vite.config.ts).
 */
const EDGE_SHARE = 0.02;

export type Load = (url: string) => Promise<ArrayBuffer>;

const offline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.arrayBuffer();
}

/** What a loader fetches: DE440's planets (the default) or JPL's moons. */
export interface ChunkSource<C extends { readonly index: number }> {
  /** Folder under `data/`. */
  readonly dir: string;
  /** For messages. */
  readonly label: string;
  readonly parse: (bytes: ArrayBuffer) => C;
}

const DE440_SOURCE = { dir: 'de440', label: 'DE440', parse: parseDe440Chunk };

export class PrecisionLoader<
  C extends { readonly index: number } = ReturnType<typeof parseDe440Chunk>,
> {
  private manifest: Manifest | null = null;
  private manifestFailed = false;
  private base = '';
  private readonly files = new Map<number, string>();
  private readonly held = new Set<number>();
  private readonly loading = new Set<number>();
  private readonly failedAt = new Map<number, number>();
  private readonly usedAt = new Map<number, number>();
  /** The chunk the clock is in, if the chunks cover it; undefined before the first `need`. */
  private current: number | null | undefined = undefined;
  private last: { tdb: JulianDate; rate: number } | null = null;

  constructor(
    private readonly provider: ChunkedProvider<C>,
    private readonly onChange: () => void,
    private readonly load: Load = fetchBytes,
    private readonly now: () => number = () => performance.now(),
    private readonly source: ChunkSource<C> = DE440_SOURCE as unknown as ChunkSource<C>,
  ) {}

  /** Read the manifest; chunks follow as `need` asks for them. */
  async start(baseUrl: string): Promise<void> {
    this.base = `${baseUrl}data/${this.source.dir}/`;
    try {
      const text = new TextDecoder().decode(await this.load(`${this.base}manifest.json`));
      const m = JSON.parse(text) as Manifest;
      const chunks: readonly ManifestChunk[] = Array.isArray(m.chunks) ? m.chunks : [];
      if (!(m.spanDays > 0) || chunks.length === 0) throw new Error('not a chunk manifest');
      for (const c of chunks) this.files.set(c.index, c.file);
      this.manifest = m;
    } catch (e) {
      this.manifestFailed = true;
      console.warn(
        `${this.source.label}: no chunk list (${String(e)}); positions from the theories.`,
      );
      return;
    }
    if (this.last) this.need(this.last.tdb, this.last.rate);
  }

  /** Called with the simulated time every frame: cheap unless a chunk is due. */
  need(tdb: JulianDate, rate: number): void {
    this.last = { tdb, rate };
    const m = this.manifest;
    if (!m) return;
    const days = tdb.jd1 - m.startJd + tdb.jd2;
    const index = Math.floor(days / m.spanDays);
    this.current = this.files.has(index) ? index : null;
    if (this.current === null) return;
    const t = this.now();
    this.fetchChunk(index, t);
    const into = days - index * m.spanDays;
    const ahead = Math.max(EDGE_SHARE * m.spanDays, (Math.abs(rate) * LOOKAHEAD_S) / 86400);
    if (rate > 0 && m.spanDays - into < ahead) this.fetchChunk(index + 1, t);
    if (rate < 0 && into < ahead) this.fetchChunk(index - 1, t);
  }

  /**
   * Nothing the clock needs is on its way: the chunk it is in is held, has failed, or does
   * not exist, or nothing has been asked of this loader. The tests wait for this before
   * measuring.
   */
  get settled(): boolean {
    if (this.manifestFailed) return true;
    // Never asked (Mars's moons while the view is elsewhere): nothing is on its way.
    if (this.last === null) return true;
    if (!this.manifest || this.current === undefined) return false;
    return this.current === null || !this.loading.has(this.current);
  }

  /** Indices of the chunks held, for the tests. */
  heldChunks(): number[] {
    return [...this.held].sort((a, b) => a - b);
  }

  /** Addresses of the chunks held or on their way (app/pwa.ts keeps them for offline use). */
  wantedUrls(): string[] {
    return [...new Set([...this.held, ...this.loading])].flatMap((i) => {
      const file = this.files.get(i);
      return file === undefined ? [] : [`${this.base}${file}`];
    });
  }

  private fetchChunk(index: number, t: number): void {
    const file = this.files.get(index);
    if (file === undefined) return;
    this.usedAt.set(index, t);
    if (this.held.has(index) || this.loading.has(index)) return;
    const failed = this.failedAt.get(index);
    if (failed !== undefined && t - failed < RETRY_MS) return;
    this.loading.add(index);
    this.load(`${this.base}${file}`)
      .then((bytes) => {
        const chunk = this.source.parse(bytes);
        if (chunk.index !== index) throw new Error(`${file} holds chunk ${chunk.index}`);
        this.provider.add(chunk);
        this.held.add(index);
        this.failedAt.delete(index);
        this.prune();
        this.onChange();
      })
      .catch((e: unknown) => {
        this.failedAt.set(index, this.now());
        // Offline, a decade the device has not kept is astronomy-engine's, as the panel says:
        // nothing to report.
        if (offline()) return;
        console.warn(
          `${this.source.label}: chunk ${index} did not load (${String(e)}); the theories meanwhile.`,
        );
      })
      .finally(() => this.loading.delete(index));
  }

  /** Keep `HOLD` chunks: drop the least recently needed, never the clock's own. */
  private prune(): void {
    while (this.held.size > HOLD) {
      let oldest: number | null = null;
      for (const i of this.held) {
        if (i === this.current) continue;
        if (oldest === null || (this.usedAt.get(i) ?? 0) < (this.usedAt.get(oldest) ?? 0))
          oldest = i;
      }
      if (oldest === null) return;
      this.provider.drop(oldest);
      this.held.delete(oldest);
    }
  }
}
