import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { MAP_ANISOTROPY, mapPlaceholder, mapSampling } from './textures';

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
