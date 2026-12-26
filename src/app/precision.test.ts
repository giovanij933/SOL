import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCatalog } from '@/catalog';
import { makeJD } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { createDe440Provider } from '@/ephemeris/providers/de440';
import { createJplMoonProvider, MARS_MOONS, parseMoonChunk } from '@/ephemeris/providers/jplMoons';
import { PrecisionLoader } from './precision';

const DIR = new URL('../../public/data/de440/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as {
  startJd: number;
  spanDays: number;
};
const catalog = getCatalog();

/** An instant `days` into chunk `index`. */
const at = (index: number, days: number) =>
  makeJD(manifest.startJd + index * manifest.spanDays + Math.floor(days), days % 1);

function setup(fail: (url: string) => boolean = () => false) {
  const urls: string[] = [];
  let ms = 0;
  // Like a network: the answer comes in a later task, not at once.
  const load = (url: string): Promise<ArrayBuffer> => {
    urls.push(url);
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        if (fail(url)) return reject(new Error('offline'));
        const b = readFileSync(new URL(url.slice(url.lastIndexOf('/') + 1), DIR));
        resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      }, 1),
    );
  };
  const provider = createDe440Provider();
  const eph = createEphemeris(catalog, { precision: [provider] });
  const onChange = vi.fn(() => eph.invalidate());
  const loader = new PrecisionLoader(provider, onChange, load, () => ms);
  const chunks = () => urls.filter((u) => u.endsWith('.bin')).map((u) => u.slice(-6, -4));
  return { loader, provider, eph, urls, chunks, onChange, advance: (d: number) => (ms += d) };
}

const settled = async (loader: PrecisionLoader) => {
  await vi.waitFor(() => expect(loader.settled).toBe(true));
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PrecisionLoader', () => {
  it('loads the chunk the clock is in, and the ephemeris moves onto it', async () => {
    const { loader, provider, eph, urls, onChange } = setup();
    const t = at(17, 1000.25);
    loader.need(t, 1);
    expect(loader.settled).toBe(false);
    await loader.start('/');
    expect(urls).toEqual(['/data/de440/manifest.json', '/data/de440/de440-17.bin']);
    // Until it arrives, astronomy-engine.
    expect(eph.sourceOf('mars-barycentre', t).tier).toBe('B');
    await settled(loader);
    expect(onChange).toHaveBeenCalledOnce();
    expect(eph.sourceOf('mars-barycentre', t).tier).toBe('P');
    expect(provider.held()).toEqual([17]);
    // Asked again, nothing more is fetched.
    loader.need(t, 1);
    expect(urls).toHaveLength(2);
  });

  it('fetches the next chunk before the clock reaches it, the previous when it runs back', async () => {
    const forward = setup();
    await forward.loader.start('/');
    forward.loader.need(at(17, 3680 - 10), 1);
    expect(forward.chunks()).toEqual(['17', '18']);

    const back = setup();
    await back.loader.start('/');
    back.loader.need(at(17, 10), -1);
    expect(back.chunks()).toEqual(['17', '16']);

    // Mid-chunk, but at 10⁷ times real time (116 days a second) the edge is 20 s away.
    const fast = setup();
    await fast.loader.start('/');
    fast.loader.need(at(17, 1400), 1e7);
    expect(fast.chunks()).toEqual(['17', '18']);
    // At real time, mid-chunk: only its own.
    const slow = setup();
    await slow.loader.start('/');
    slow.loader.need(at(17, 1400), 1);
    expect(slow.chunks()).toEqual(['17']);
  });

  it('holds four chunks; the least recently needed goes first', async () => {
    const { loader, provider, advance } = setup();
    await loader.start('/');
    for (const index of [10, 11, 12, 13]) {
      advance(1000);
      loader.need(at(index, 1000), 0);
      await settled(loader);
    }
    advance(1000);
    loader.need(at(10, 1000), 0); // 10 is needed again: 11 is now the oldest
    advance(1000);
    loader.need(at(14, 1000), 0);
    await settled(loader);
    expect(loader.heldChunks()).toEqual([10, 12, 13, 14]);
    expect(provider.held()).toEqual([10, 12, 13, 14]);
  });

  it('a chunk that fails is asked for again after a minute; the B tier stands in', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { loader, eph, chunks, advance } = setup((url) => url.endsWith('.bin'));
    await loader.start('/');
    const t = at(17, 1000);
    loader.need(t, 1);
    await settled(loader);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('chunk 17 did not load'));
    expect(eph.sourceOf('mars-barycentre', t).tier).toBe('B');
    advance(59_000);
    loader.need(t, 1);
    expect(chunks()).toEqual(['17']);
    advance(2_000);
    loader.need(t, 1);
    expect(chunks()).toEqual(['17', '17']);
  });

  it('offline, a chunk the device has not kept falls back without a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('navigator', { onLine: false });
    const { loader, eph, chunks } = setup((url) => url.endsWith('.bin'));
    await loader.start('/');
    const t = at(17, 1000);
    loader.need(t, 1);
    await settled(loader);
    expect(chunks()).toEqual(['17']);
    expect(eph.sourceOf('mars-barycentre', t).tier).toBe('B');
    expect(warn).not.toHaveBeenCalled();
  });

  it('outside the chunks, or without a manifest, nothing is fetched and all is settled', async () => {
    const outside = setup();
    await outside.loader.start('/');
    outside.loader.need(makeJD(2305447.5), 1); // 1600
    expect(outside.chunks()).toEqual([]);
    expect(outside.loader.settled).toBe(true);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const none = setup((url) => url.endsWith('manifest.json'));
    none.loader.need(at(17, 1000), 1);
    await none.loader.start('/');
    expect(none.chunks()).toEqual([]);
    expect(none.loader.settled).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no chunk list'));
  });

  it('a loader nothing has asked of fetches no chunk and is settled', async () => {
    const { loader, chunks } = setup();
    expect(loader.settled).toBe(true);
    await loader.start('/');
    expect(chunks()).toEqual([]);
    expect(loader.settled).toBe(true);
    loader.need(at(17, 1000.25), 1);
    expect(loader.settled).toBe(false);
    await settled(loader);
    expect(chunks()).toEqual(['17']);
  });
});

describe('PrecisionLoader for the moons', () => {
  it('fetches from data/moons/ and moves the moons onto JPL’s ephemerides', async () => {
    const MOONS = new URL('../../public/data/moons/', import.meta.url);
    const urls: string[] = [];
    const load = (url: string): Promise<ArrayBuffer> => {
      urls.push(url);
      const b = readFileSync(new URL(url.slice(url.lastIndexOf('/') + 1), MOONS));
      return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    };
    const moons = createJplMoonProvider();
    const eph = createEphemeris(catalog, { precision: [moons] });
    const loader = new PrecisionLoader(
      moons,
      () => eph.invalidate(),
      load,
      () => 0,
      {
        dir: 'moons',
        label: 'JPL moons',
        parse: parseMoonChunk,
      },
    );
    const t = at(15, 100.5);
    expect(eph.sourceOf('titan', t).provider).toBe('tass17');
    loader.need(t, 1);
    await loader.start('/');
    await vi.waitFor(() => expect(loader.settled).toBe(true));
    expect(urls).toEqual(['/data/moons/manifest.json', '/data/moons/moons-15.bin']);
    expect(loader.heldChunks()).toEqual([15]);
    expect(eph.sourceOf('titan', t)).toMatchObject({ provider: 'jpl-moons', tier: 'P' });
    expect(eph.sourceOf('io', t).provider).toBe('jpl-moons');
    expect(eph.sourceOf('triton', t).provider).toBe('jpl-moons');
    expect(eph.sourceOf('charon', t).provider).toBe('jpl-moons');
    // Mars's moons are not in this set: their theory stands in.
    expect(eph.sourceOf('phobos', t).provider).toBe('marssat');
  });

  it('fetches Mars’s moons from data/mars-moons/', async () => {
    const MARS = new URL('../../public/data/mars-moons/', import.meta.url);
    const urls: string[] = [];
    const load = (url: string): Promise<ArrayBuffer> => {
      urls.push(url);
      const b = readFileSync(new URL(url.slice(url.lastIndexOf('/') + 1), MARS));
      return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    };
    const mars = createJplMoonProvider(MARS_MOONS);
    const eph = createEphemeris(catalog, { precision: [mars] });
    const loader = new PrecisionLoader(
      mars,
      () => eph.invalidate(),
      load,
      () => 0,
      {
        dir: 'mars-moons',
        label: 'JPL Mars moons',
        parse: parseMoonChunk,
      },
    );
    const t = at(15, 100.5);
    loader.need(t, 1);
    await loader.start('/');
    await vi.waitFor(() => expect(loader.settled).toBe(true));
    expect(urls).toEqual(['/data/mars-moons/manifest.json', '/data/mars-moons/mars-moons-15.bin']);
    expect(eph.sourceOf('phobos', t)).toMatchObject({ provider: 'jpl-moons', tier: 'P' });
    expect(eph.sourceOf('deimos', t).provider).toBe('jpl-moons');
  });
});
