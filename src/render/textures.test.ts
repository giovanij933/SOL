import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  MAP_ANISOTROPY,
  mapPlaceholder,
  mapSampling,
  RETRY_FAILED_MS,
  TextureStore,
} from './textures';

/** What a sampler is made from (three.js keys its WebGPU samplers on these). */
const sampler = (t: Texture) => ({
  mag: t.magFilter,
  min: t.minFilter,
  anisotropy: t.anisotropy,
  wrapS: t.wrapS,
  wrapT: t.wrapT,
});

describe('body map sampling', () => {
  it('is trilinear and anisotropic, but not along a radial strip', () => {
    expect(sampler(mapSampling(new Texture()))).toMatchObject({
      mag: LinearFilter,
      min: LinearMipmapLinearFilter,
      anisotropy: MAP_ANISOTROPY,
    });
    expect(mapSampling(new Texture(), true).anisotropy).toBe(1);
  });

  it('is the placeholders’ too: a map that replaces one keeps its sampler on WebGPU', () => {
    expect(sampler(mapPlaceholder([0, 0, 0, 0]))).toEqual(sampler(mapSampling(new Texture())));
    expect(sampler(mapPlaceholder([0, 0, 0, 0], true))).toEqual(
      sampler(mapSampling(new Texture(), true)),
    );
    // What the placeholders were: three.js samples data textures nearest by default.
    expect(new DataTexture(new Uint8Array(4), 1, 1).magFilter).not.toBe(LinearFilter);
  });

  it('holds the colour it is given, in one texel', () => {
    const t = mapPlaceholder([255, 128, 0, 255]);
    expect([t.image.width, t.image.height]).toEqual([1, 1]);
    expect([...(t.image.data as Uint8Array)]).toEqual([255, 128, 0, 255]);
  });
});

describe('loading the body maps', () => {
  const manifest = {
    version: 1,
    textures: {
      moon: {
        source: 'test',
        license: 'test',
        files: [1024, 2048, 4096].map((width) => ({
          file: `moon-${width}.jpg`,
          width,
          height: width / 2,
          meanLuminance: 0.1,
        })),
      },
    },
  };

  /** A loader that has only some of the files (offline: what the service worker kept). */
  function loader(has: number[]) {
    const asked: string[] = [];
    return {
      asked,
      loadAsync(url: string) {
        asked.push(url.slice(url.lastIndexOf('/') + 1));
        const width = Number(/-(\d+)\.jpg$/.exec(url)?.[1]);
        return has.includes(width)
          ? Promise.resolve(new Texture())
          : Promise.reject(new Error('offline'));
      },
    };
  }

  async function store(has: number[]) {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(manifest))));
    const files = loader(has);
    const textures = new TextureStore('/', files);
    await textures.init();
    vi.unstubAllGlobals();
    return { textures, asked: files.asked };
  }

  /** Let a load settle (its promise and the handlers after it). */
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('falls back to the largest file it can get, and stops asking for the others', async () => {
    const { textures, asked } = await store([1024, 2048]);
    for (let frame = 0; frame < 6; frame++) {
      textures.want('moon', 4096, 1000 + frame * 16);
      await settle();
    }
    // 4096 failed, so 2048 was tried and kept; nothing more was asked for, frame after frame.
    expect(asked).toEqual(['moon-4096.jpg', 'moon-2048.jpg']);
    expect(textures.loadedWidth('moon')).toBe(2048);
    // A minute later it tries the larger file again, once.
    textures.want('moon', 4096, 1000 + RETRY_FAILED_MS + 1);
    await settle();
    textures.want('moon', 4096, 1000 + RETRY_FAILED_MS + 20);
    await settle();
    expect(asked).toEqual(['moon-4096.jpg', 'moon-2048.jpg', 'moon-4096.jpg']);
    expect(textures.loadedWidth('moon')).toBe(2048);
  });

  it('online, loads the smallest file wide enough, and upgrades as asked', async () => {
    const { textures, asked } = await store([1024, 2048, 4096]);
    textures.want('moon', 900, 0);
    await settle();
    textures.want('moon', 900, 16);
    textures.want('moon', 3000, 32);
    await settle();
    expect(asked).toEqual(['moon-1024.jpg', 'moon-4096.jpg']);
    expect(textures.loadedWidth('moon')).toBe(4096);
  });
});
