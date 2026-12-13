/**
 * The night sky's airglow as the app draws it, against what the dark sky is measured to be.
 *
 * The reference is a budget of the moonless sky at a dark site's zenith in V: the whole sky
 * near solar minimum (Benn & Ellison 1998, La Palma: 21.9 mag/arcsec²) less the zodiacal
 * light far from the ecliptic and the integrated light of faint stars far from the Milky
 * Way leaves the airglow at about 22.5 mag/arcsec² (Leinert et al. 1998, section 9, gives
 * the same within its night-to-night range). These figures are provisional, like the
 * catalogue's airglow (ADR-0007): neither paper could be fetched where this was written, so
 * they could not be checked against the printed tables. The test's tolerance is the
 * airglow's own variation (a factor of two from night to night, more over the solar
 * cycle): it guards against slips of units, which move the glow by magnitudes (a missing
 * 4π is 2.7 mag, nanometres for ångströms 2.5 mag), not against a tenth of a magnitude.
 *
 * The twin: the catalogue's layers (sim/airglowSpec.ts) seen 1 m above sea level through the
 * catalogue air, its transmittance from the atmosphere twin (core/optics/atmosphere.ts).
 */

import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import type { Vec3 } from '@/core/math/vec3';
import { airglowAlong } from '@/core/optics/airglow';
import { atmosphereSegment, integrateSegment, makeAtmosphere } from '@/core/optics/atmosphere';
import { LUMA } from '@/core/optics/colour';
import { SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { airglowOf } from '@/sim/airglowSpec';
import { atmosphereInputsOf } from '@/sim/atmosphereSpec';
import { ErrorStats } from '../helpers/fixtures';
import { TOL } from './tolerances';

const DEG = Math.PI / 180;
const earth = getCatalog().get('earth');
const R = earth.shape!.meanKm;
const SPHERE: Vec3 = [R, R, R];
const air = makeAtmosphere(atmosphereInputsOf(earth.render.atmosphere!));
const layers = airglowOf(earth.render.atmosphere!);
/** One square arcsecond (sr). */
const ARCSEC2 = (Math.PI / 648_000) ** 2;
/** The dark sky's airglow at the zenith, V mag/arcsec² (provisional: see above). */
const DARK_SKY_AIRGLOW_V = 22.5;

/** V mag/arcsec² of a radiance in the renderer's units, taking luminance for V. */
const vMag = (L: Vec3) =>
  SUN_APPARENT_MAG_V -
  2.5 * Math.log10(((LUMA[0] * L[0] + LUMA[1] * L[1] + LUMA[2] * L[2]) * ARCSEC2) / Math.PI);

/** The airglow seen from 1 m above sea level, z degrees from the zenith. */
function airglowFromGround(zDeg: number): Vec3 {
  const o: Vec3 = [0, 0, R + 0.001];
  const d: Vec3 = [Math.sin(zDeg * DEG), 0, Math.cos(zDeg * DEG)];
  const seg = atmosphereSegment(o, d, SPHERE, air.topKm)!;
  // The Sun far below the horizon: only the air's transmittance matters here.
  const T = integrateSegment(air, SPHERE, [0, 0, -1], 0.00465, o, d, seg.t0, seg.t1).transmittance;
  return airglowAlong(layers, SPHERE, o, d, T, false);
}

describe('the airglow against the dark sky', () => {
  it('is as bright at the zenith as the measured dark sky leaves for it', () => {
    const s = new ErrorStats();
    const v = vMag(airglowFromGround(0));
    s.add(v - DARK_SKY_AIRGLOW_V, { v: v.toFixed(3) });
    s.report('zenith airglow − dark-sky budget (V mag/arcsec²)');
    expect(s.max).toBeLessThan(TOL.airglow.vsDarkSkyBudgetMag);
  });

  it('brightens towards the horizon until the air dims it', () => {
    const v = [0, 30, 60, 75, 85, 89].map((z) => vMag(airglowFromGround(z)));
    if (process.env.ACCURACY_REPORT)
      console.info(
        `[accuracy] airglow V at z 0/30/60/75/85/89°: ${v.map((x) => x.toFixed(3)).join(', ')}`,
      );
    // van Rhijn: brighter with the path through the shells, the most near z = 75–80°…
    expect(v[1]!).toBeLessThan(v[0]!);
    expect(v[2]!).toBeLessThan(v[1]!);
    expect(v[3]!).toBeLessThan(v[2]!);
    // …then extinction wins: at the horizon the glow is fainter than at the zenith.
    expect(v[4]!).toBeGreaterThan(v[3]!);
    expect(v[5]!).toBeGreaterThan(v[0]!);
  });
});
