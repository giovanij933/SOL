/**
 * A catalogue atmosphere as the optics model's inputs, and the parameters its sky table must
 * have been built from. The renderer, the e2e tests and the accuracy tests all go through
 * here, so the catalogue reaches the shaders and the twin the same way.
 */

import type { AtmosphereSpec, Body } from '@/catalog/schema';
import { type AtmosphereInputs, makeAtmosphere } from '@/core/optics/atmosphere';
import { skyTableParameters } from '@/core/optics/skyTable';

/** The Sun's angular radius at 1 au (rad): the pipeline's table uses it for the shadow edge. */
export const SKY_TABLE_SUN_ANGULAR_RADIUS = 0.00465;

export function atmosphereInputsOf(spec: AtmosphereSpec): AtmosphereInputs {
  const m = spec.mie;
  const o = spec.ozone;
  return {
    rayleighOpticalDepth: spec.rayleigh.opticalDepth.value,
    rayleighScaleHeightKm: spec.rayleigh.scaleHeightKm.value,
    ...(m && {
      mie: {
        opticalDepth: m.opticalDepth.value,
        singleScatteringAlbedo: m.singleScatteringAlbedo.value,
        asymmetry: m.asymmetry.value,
        scaleHeightKm: m.scaleHeightKm.value,
      },
    }),
    ...(o && {
      ozone: {
        opticalDepth: o.opticalDepth.value,
        centreKm: o.centreKm.value,
        halfWidthKm: o.halfWidthKm.value,
      },
    }),
  };
}

/** The parameters of an up-to-date sky table for this body (orrery_pipeline/data/sky.py). */
export function expectedSkyTableParameters(body: Body): number[] | null {
  const spec = body.render.atmosphere;
  if (!spec || !body.shape) return null;
  const inputs = atmosphereInputsOf(spec);
  return skyTableParameters(
    inputs,
    spec.groundAlbedo?.value ?? 0,
    body.shape.meanKm,
    makeAtmosphere(inputs).topKm,
    SKY_TABLE_SUN_ANGULAR_RADIUS,
  );
}
