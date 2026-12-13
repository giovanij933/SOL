import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { makeAtmosphere } from '@/core/optics/atmosphere';
import { emissionXyz, LUMA, PER_CANDELA } from '@/core/optics/colour';
import { airglowOf } from './airglowSpec';
import { atmosphereInputsOf } from './atmosphereSpec';

const catalog = getCatalog();
const earthAir = catalog.get('earth').render.atmosphere!;
const layers = airglowOf(earthAir);
const lum = (c: readonly number[]) => LUMA[0] * c[0]! + LUMA[1] * c[1]! + LUMA[2] * c[2]!;

describe('Earth’s airglow from the catalogue', () => {
  it('is a layer at the mesopause and one in the F region, both above the scattering air', () => {
    expect(layers).toHaveLength(2);
    const top = makeAtmosphere(atmosphereInputsOf(earthAir)).topKm;
    for (const l of layers) {
      // The optics model needs the shells clear of the air (core/optics/airglow.ts).
      expect(l.bottomKm).toBeGreaterThanOrEqual(top);
      expect(l.topKm).toBeGreaterThan(l.bottomKm);
    }
    expect(layers[0]!.topKm).toBeLessThanOrEqual(110);
    expect(layers[1]!.bottomKm).toBeGreaterThanOrEqual(150);
  });

  it('keeps each layer’s luminance through the colour conversion', () => {
    earthAir.airglow!.forEach((spec, i) => {
      const y =
        emissionXyz({
          lines: spec.lines.map((l) => ({ nm: l.wavelengthNm, rayleigh: l.zenithRayleigh.value })),
          continua: spec.continua.map((c) => ({
            fromNm: c.fromNm,
            toNm: c.toNm,
            rayleighPerNm: c.zenithRayleighPerNm.value,
          })),
        })[1] * PER_CANDELA;
      expect(lum(layers[i]!.zenith) / y).toBeCloseTo(1, 12);
    });
  });

  it('glows green at the mesopause and red above', () => {
    const [meso, red] = layers as [(typeof layers)[0], (typeof layers)[0]];
    // The oxygen green line and sodium's yellow over a flat continuum.
    expect(meso.zenith[1]).toBeGreaterThan(meso.zenith[0]);
    expect(meso.zenith[1]).toBeGreaterThan(meso.zenith[2]);
    expect(meso.zenith[2]).toBeGreaterThan(0);
    // Oxygen's 630.0 and 636.4 nm lines lie outside sRGB: clipped to the red primary.
    expect(red.zenith[0]).toBeGreaterThan(0);
    expect(red.zenith[1]).toBe(0);
    expect(red.zenith[2]).toBe(0);
    // The red layer is the fainter, by more than an order of magnitude in luminance.
    expect(lum(red.zenith)).toBeLessThan(lum(meso.zenith) / 10);
  });

  it('is nothing for an atmosphere whose catalogue gives none', () => {
    const { airglow, ...bare } = earthAir;
    expect(airglow).toBeDefined();
    expect(airglowOf(bare)).toEqual([]);
  });
});
