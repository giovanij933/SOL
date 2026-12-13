/**
 * The moonlit sky the app draws against Krisciunas & Schaefer's (1991) model of the
 * brightness of moonlight (PASP 103:1033), an empirical fit to V-band photometry of the
 * moonlit sky at Mauna Kea, which its authors found good to 8–23 %:
 *   B = f(ρ)·I*·10^(−0.4·k·X(Z☾))·(1 − 10^(−0.4·k·X(Z))) nanolamberts,
 * with the Moon's illuminance I* from its phase (eqs. 8–9, the law the catalogue uses), the
 * scattering function f(ρ) = 10^5.36·(1.06 + cos²ρ) + 10^(6.15 − ρ/40) (eq. 21, for ρ > 10°),
 * the air mass X(Z) = (1 − 0.96 sin²Z)^(−1/2) (eq. 3) and the V-band extinction k, here the
 * catalogue atmosphere's own. Nanolamberts become V magnitudes per square arcsecond by
 * Garstang (1986, PASP 98:364, eq. 19). The implementation reproduces the worked example in
 * DESI's specsim (`specsim.atmosphere.krisciunas_schaefer`).
 *
 * The twin (core/optics/atmosphere.ts with the shipped sky table) lights the catalogue's sea-
 * level atmosphere with the Moon alone (a second light is the Sun's light from its
 * direction, scaled: atmosphere.test.ts), its irradiance from the same phase law and its
 * colour from its B − V (sim/moonlight.ts). The two differ by design: K&S's f(ρ) holds Mauna
 * Kea's thin, clean air at 4.2 km, the catalogue a sea-level continental aerosol.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import type { Vec3 } from '@/core/math/vec3';
import {
  atmosphereSegment,
  integrateSegment,
  makeAtmosphere,
  ozoneVerticalDepth,
  withSkyTable,
} from '@/core/optics/atmosphere';
import { LUMA } from '@/core/optics/colour';
import { parseSkyTable } from '@/core/optics/skyTable';
import { SUN_APPARENT_MAG_V } from '@/core/units/constants';
import { atmosphereInputsOf } from '@/sim/atmosphereSpec';
import { moonColour } from '@/sim/moonlight';
import { ErrorStats } from '../helpers/fixtures';
import { TOL } from './tolerances';

const DEG = Math.PI / 180;
const catalog = getCatalog();
const earth = catalog.get('earth');
const moonBody = catalog.get('moon');
const R = earth.shape!.meanKm;
const SPHERE: Vec3 = [R, R, R];
const bytes = readFileSync(new URL('../../public/data/sky-earth.bin', import.meta.url));
const file = parseSkyTable(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const air = withSkyTable(makeAtmosphere(atmosphereInputsOf(earth.render.atmosphere!)), file.table);
const law = moonBody.magnitude;
if (law?.model !== 'phase-polynomial' || !law.bMinusV) throw new Error('no lunar phase law');
const moonTint = moonColour(law.bMinusV.value);
const MOON_RADIUS = 0.0045;
/** One square arcsecond (sr). */
const ARCSEC2 = (Math.PI / 648_000) ** 2;

/** The Moon's V magnitude at mean distance, phase angle in degrees (K&S eq. 9). */
const moonMag = (alphaDeg: number) => law.V0 + law.b * alphaDeg + law.c * alphaDeg ** 4;

/** K&S's moonlit sky, V mag/arcsec². */
function krisciunasSchaefer(
  zDeg: number,
  zMoonDeg: number,
  rhoDeg: number,
  alphaDeg: number,
  k: number,
) {
  const iStar = Math.pow(10, -0.4 * (moonMag(alphaDeg) + 16.57));
  const f =
    Math.pow(10, 5.36) * (1.06 + Math.cos(rhoDeg * DEG) ** 2) + Math.pow(10, 6.15 - rhoDeg / 40);
  const X = (z: number) => 1 / Math.sqrt(1 - 0.96 * Math.sin(z * DEG) ** 2);
  const b =
    f * iStar * Math.pow(10, -0.4 * k * X(zMoonDeg)) * (1 - Math.pow(10, -0.4 * k * X(zDeg)));
  return (20.7233 - Math.log(b / 34.08)) / 0.92104;
}

/** Direction at elevation `el` and azimuth `az` (degrees), z up. */
function dir(elDeg: number, azDeg: number): Vec3 {
  const e = elDeg * DEG;
  const a = azDeg * DEG;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

/** The twin's moonlit sky 1 m above the ground, V mag/arcsec² (luminance as V). */
function twin(zDeg: number, azDeg: number, zMoonDeg: number, alphaDeg: number): number {
  const o: Vec3 = [0, 0, R + 0.001];
  const view = dir(90 - zDeg, azDeg);
  const seg = atmosphereSegment(o, view, SPHERE, air.topKm)!;
  const L = integrateSegment(
    air,
    SPHERE,
    dir(90 - zMoonDeg, 0),
    MOON_RADIUS,
    o,
    view,
    seg.t0,
    seg.t1,
  ).inScatter;
  const e = Math.pow(10, -0.4 * (moonMag(alphaDeg) - SUN_APPARENT_MAG_V));
  const c = moonTint;
  const y = e * (LUMA[0] * L[0] * c[0] + LUMA[1] * L[1] * c[1] + LUMA[2] * L[2] * c[2]);
  return SUN_APPARENT_MAG_V - 2.5 * Math.log10((y * ARCSEC2) / Math.PI);
}

/** The catalogue atmosphere's V-band extinction coefficient (mag per air mass), at 550 nm. */
const kV =
  2.5 *
  Math.log10(Math.E) *
  (air.rayleigh.extinctionPerKm[1] * air.rayleigh.scaleHeightKm +
    (air.mie ? air.mie.extinctionPerKm[1] * air.mie.scaleHeightKm : 0) +
    ozoneVerticalDepth(air)[1]);

describe('the moonlit sky against Krisciunas & Schaefer (1991)', () => {
  it('the K&S implementation reproduces specsim’s worked example', () => {
    // krisciunas_schaefer(20°, 70°, 50°, phase 0.25, k = 0.15) = 19.855 mag/arcsec².
    expect(krisciunasSchaefer(20, 70, 50, 45, 0.15)).toBeCloseTo(19.855, 3);
  });

  it('the catalogue air’s V extinction is about 0.2 mag per air mass', () => {
    expect(kV).toBeGreaterThan(0.18);
    expect(kV).toBeLessThan(0.23);
  });

  it('the drawn moonlit sky follows K&S across the sky', () => {
    const s = new ErrorStats();
    for (const zMoon of [20, 40, 60, 75]) {
      for (const z of [0, 20, 40, 60]) {
        for (const az of [0, 60, 120, 180]) {
          const v = dir(90 - z, az);
          const m = dir(90 - zMoon, 0);
          const rho = Math.acos(Math.min(1, v[0] * m[0] + v[1] * m[1] + v[2] * m[2])) / DEG;
          if (rho < 15) continue;
          const got = twin(z, az, zMoon, 0);
          const want = krisciunasSchaefer(z, zMoon, rho, 0, kV);
          s.add(got - want, {
            zMoon,
            z,
            az,
            rho: rho.toFixed(1),
            got: got.toFixed(3),
            want: want.toFixed(3),
          });
        }
      }
    }
    s.report('moonlit sky − K&S (mag/arcsec²)');
    expect(s.max).toBeLessThan(TOL.moonlight.vsKrisciunasSchaeferMag);
    expect(s.mean).toBeLessThan(TOL.moonlight.vsKrisciunasSchaeferMeanMag);
  });
});
