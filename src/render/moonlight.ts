/**
 * Moonlight for the shaders. Each frame, for every body with an atmosphere: the light of its
 * brightest moon (sim/moonlight.ts, eclipses included), and whether that light can show at
 * the frame's exposure. Where it cannot (by day) the shaders skip it: in the sky it costs a
 * second table read per step of the integration. At a night's exposure it nearly always
 * can: the phase law leaves even a new Moon 10⁻⁹ of the Sun's light. Only a Moon in a total
 * eclipse, which the shadows leave dark (no light bent through Earth's air), goes out.
 * The layers that draw with it (bodies, atmospheres) copy it into their uniforms with
 * `setMoonlight`, in the body's frame and at its display scale.
 */

import type { Mat3 } from '@/core/math/mat3';
import { LUMA } from '@/core/optics/colour';
import { type Moonlight, moonlightOn } from '@/sim/moonlight';
import type { ShadowPlan } from '@/sim/shadows';
import type { BodyRuntime, World } from '@/sim/world';
import type { AtmosphereUniforms } from './atmosphereOptics';
import { sunlightOn } from './sunlight';

/**
 * Display value (exposure × luminance) below which light cannot show: a third of a level of
 * 8-bit sRGB, before the tone curve, which only darkens it further.
 */
export const INVISIBLE = 1e-4;
/**
 * The most the moonlit sky's I/F reaches (as if the Moon were the Sun), near the Moon's disk
 * where the aerosols' forward peak is: the bound the visibility test uses. Moonlit ground
 * and clouds stay below 1.
 */
const SKY_GAIN = 4;

export class MoonlightPlan {
  private readonly lights = new Map<number, Moonlight | null>();
  private readonly bodies: BodyRuntime[];

  /** @param ids the bodies whose air and surface take moonlight (those with an atmosphere) */
  constructor(
    private readonly world: World,
    private readonly shadows: ShadowPlan,
    ids: readonly string[],
  ) {
    this.bodies = ids.filter((id) => world.has(id)).map((id) => world.get(id));
  }

  /** Recompute for this frame's state and exposure (after the shadow plan). */
  update(exposure: number): void {
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    for (const rt of this.bodies) {
      const ml = moonlightOn(this.world, rt, this.shadows.centreLight);
      const y = ml ? LUMA[0] * ml.weight[0] + LUMA[1] * ml.weight[1] + LUMA[2] * ml.weight[2] : 0;
      const shows = exposure * sunlightOn(rt, sun) * y * SKY_GAIN >= INVISIBLE;
      this.lights.set(rt.index, shows ? ml : null);
    }
  }

  /** Body `rt`'s moonlight this frame, or null if it has none or it cannot show. */
  of(rt: BodyRuntime): Moonlight | null {
    return this.lights.get(rt.index) ?? null;
  }
}

/**
 * Copy a body's moonlight into its shader uniforms: the moon's offset rotated by R (ICRF →
 * body frame) and multiplied by the display scale S, so that directions from displayed
 * points are the true ones; null switches it off.
 */
export function setMoonlight(
  u: AtmosphereUniforms,
  ml: Moonlight | null,
  R: Mat3,
  S: number,
): void {
  if (!ml) {
    u.moonOn.value = 0;
    u.moonWeight.value.set(0, 0, 0);
    return;
  }
  const [x, y, z] = ml.offsetIcrf;
  u.moonPos.value.set(
    (R[0] * x + R[1] * y + R[2] * z) * S,
    (R[3] * x + R[4] * y + R[5] * z) * S,
    (R[6] * x + R[7] * y + R[8] * z) * S,
  );
  u.moonAngularRadius.value = ml.angularRadius;
  u.moonWeight.value.set(ml.weight[0], ml.weight[1], ml.weight[2]);
  u.moonOn.value = 1;
}
