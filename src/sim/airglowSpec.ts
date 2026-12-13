/**
 * A catalogue atmosphere's airglow as the optics model's layers (core/optics/airglow.ts):
 * each layer's lines and continua, in rayleighs at the zenith, become its zenith radiance in
 * the renderer's RGB (core/optics/colour.ts). The renderer, the e2e tests and the accuracy
 * tests all go through here.
 */

import type { AtmosphereSpec } from '@/catalog/schema';
import type { AirglowLayer } from '@/core/optics/airglow';
import { emissionXyz, renderRgb } from '@/core/optics/colour';

export function airglowOf(spec: AtmosphereSpec): AirglowLayer[] {
  return (spec.airglow ?? []).map((l) => ({
    bottomKm: l.bottomKm.value,
    topKm: l.topKm.value,
    zenith: renderRgb(
      emissionXyz({
        lines: l.lines.map((x) => ({ nm: x.wavelengthNm, rayleigh: x.zenithRayleigh.value })),
        continua: l.continua.map((c) => ({
          fromNm: c.fromNm,
          toNm: c.toNm,
          rayleighPerNm: c.zenithRayleighPerNm.value,
        })),
      }),
    ),
  }));
}
