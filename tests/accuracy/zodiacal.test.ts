/**
 * The zodiacal light as the app draws it, against Leinert et al. (1998).
 *
 * The twin's table is Leinert's Table 17 (src/core/optics/zodiacal.test.ts checks every
 * node). What these tests check is the step from his units to the renderer's light, which
 * the unit tests take on trust: the table is in S10☉ (one solar-type star of V = 10 per
 * square degree), turned into luminance by way of the Sun's V magnitude
 * (`S10_LUMINANCE`, core/optics/colour.ts). Leinert also gives the S10☉ in SI at 500 nm
 * (1 S10☉ = 1.28 × 10⁻⁸ W m⁻² sr⁻¹ µm⁻¹, his Tables 16 and 17): through the solar spectrum
 * and the eye's response that is a luminance too, and the two must agree. A slip of units
 * (a missing π, degrees for radians, a square degree for a steradian) moves them apart by a
 * factor of three or far more.
 *
 * Then the brightness in V the renderer gives at the directions the literature quotes, which
 * must be Leinert's within what the dust's reddening moves from 500 nm to V.
 */

import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import {
  cieCmf,
  LUMA,
  LUMINOUS_EFFICACY,
  planck,
  S10_LUMINANCE,
  SUN_TEFF_K,
} from '@/core/optics/colour';
import { TABLE17_PER_S10 } from '@/core/optics/generated/zodiacal';
import { zodiacalGrid, zodiacalRgb, zodiacalS10 } from '@/core/optics/zodiacal';
import { SOLAR_ILLUMINANCE_LUX } from '@/core/units/constants';
import { ErrorStats } from '../helpers/fixtures';
import { TOL } from './tolerances';

const DEG = Math.PI / 180;
/** Leinert's S10☉ at 500 nm, W m⁻² sr⁻¹ µm⁻¹ (Table 17 ÷ Table 16). */
const S10_SI_500NM = TABLE17_PER_S10 * 1e-8;
/** V mag/arcsec² of one S10☉ (Leinert's section 2). */
const S10_V_MAG_ARCSEC2 = 27.78;

const luminance = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

/** The unit direction at ecliptic longitude `dLon` from the Sun and latitude `beta` (deg). */
function direction(dLonDeg: number, betaDeg: number): Vec3 {
  // Render frame: x towards the Sun's longitude, y the ecliptic's north, z completing.
  const l = dLonDeg * DEG;
  const b = betaDeg * DEG;
  return [Math.cos(b) * Math.cos(l), Math.sin(b), -Math.cos(b) * Math.sin(l)];
}

describe('the zodiacal light against Leinert et al. 1998', () => {
  it('turns one S10☉ into the luminance his SI value gives', () => {
    // Luminance of Leinert's 1.28e-8 W m⁻² sr⁻¹ µm⁻¹ at 500 nm in a solar spectrum (the
    // renderer's Sun: a black body at the effective temperature), in cd/m², then in the
    // renderer's unit (a white Lambertian surface lit by the Sun at 1 au: E☉/π).
    let sum = 0;
    for (let nm = 360; nm <= 830; nm++) sum += cieCmf(nm)[1] * planck(nm, SUN_TEFF_K);
    const perNm = (S10_SI_500NM * 1e-3) / planck(500, SUN_TEFF_K);
    const cdPerM2 = LUMINOUS_EFFICACY * perNm * sum;
    const si = (cdPerM2 * Math.PI) / SOLAR_ILLUMINANCE_LUX;
    const s = new ErrorStats();
    s.add(S10_LUMINANCE / si - 1, {
      viaV: S10_LUMINANCE.toExponential(4),
      viaSi: si.toExponential(4),
      cdPerM2: cdPerM2.toExponential(4),
    });
    s.report('S10☉ luminance: via V☉ / via 500 nm SI − 1');
    expect(s.max).toBeLessThan(TOL.zodiacal.s10ViaSiRel);
  });

  it('is as bright in V as his table at the quoted directions', () => {
    const g = zodiacalGrid();
    const s = new ErrorStats();
    const signed: number[] = [];
    // The ecliptic pole, the gegenschein, the ecliptic at 90° and at 30°, and off it.
    const places: [number, number][] = [
      [0, 90],
      [180, 0],
      [90, 0],
      [30, 0],
      [60, 30],
      [135, 45],
    ];
    for (const [dLon, beta] of places) {
      const c = zodiacalRgb(g, direction(dLon, beta), [1, 0, 0]);
      const v = S10_V_MAG_ARCSEC2 - 2.5 * Math.log10(luminance(c) / S10_LUMINANCE);
      const table = S10_V_MAG_ARCSEC2 - 2.5 * Math.log10(zodiacalS10(dLon, beta));
      s.add(v - table, { at: `${dLon},${beta}`, v: v.toFixed(3), table: table.toFixed(3) });
      signed.push(v - table);
    }
    s.report('zodiacal light V − Leinert Table 16 (mag/arcsec²)');
    // Redder than sunlight, the light is a little brighter in V than at 500 nm, never fainter.
    for (const d of signed) expect(d).toBeLessThan(0);
    expect(s.max).toBeLessThan(TOL.zodiacal.vsTableMag);
  });
});
