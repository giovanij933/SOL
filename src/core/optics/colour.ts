/**
 * Colour of emitted light (pure): spectra to the renderer's linear RGB and luminance.
 *
 * The renderer's light is reflected sunlight, drawn white: a white surface in sunlight is
 * (1, 1, 1) (core/optics/atmosphere.ts), so its RGB is white-balanced for the Sun. Light
 * that is not sunlight (the airglow's lines) is placed in the same system here: its CIE XYZ
 * (1931 2° observer) goes to linear sRGB, each channel is divided by sunlight's (a 5772 K
 * black body, unit luminance), and the result is scaled back to the light's luminance.
 * Spectral lines outside the sRGB gamut (557.7 nm green) are clipped to it, keeping their
 * luminance. Luminance is in the renderer's unit (sim/exposure.ts): relative to a white
 * Lambertian surface lit face-on by the Sun at 1 au, SOLAR_ILLUMINANCE_LUX / π cd/m².
 *
 * The colour-matching functions are Wyman, Sloan & Shirley's (2013) multi-lobe fit to the
 * CIE tables, within about 1 % of their peak (tested against tabulated values).
 */

import type { MutableVec3, Vec3 } from '@/core/math/vec3';
import { SOLAR_ILLUMINANCE_LUX, SUN_APPARENT_MAG_V } from '@/core/units/constants';

/** Rec. 709 / sRGB luminance weights of linear R, G, B. */
export const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];

/** Luminous efficacy of 540 THz light (≈ 555 nm), lm/W: the SI definition of the candela. */
export const LUMINOUS_EFFICACY = 683;

/** The Sun's effective temperature, K (IAU 2015 Resolution B3 nominal value). */
export const SUN_TEFF_K = 5772;

/** Planck constant (J·s) and Boltzmann constant (J/K), SI exact. */
const H_PLANCK = 6.62607015e-34;
const K_BOLTZMANN = 1.380649e-23;
/** Speed of light, m/s (SI exact). */
const C_M_S = 299_792_458;

/** One rayleigh: 10¹⁰ photons per second per square metre of column, over 4π sr. */
export const RAYLEIGH_PHOTONS_PER_M2_S_SR = 1e10 / (4 * Math.PI);

/** Linear sRGB (D65) from CIE XYZ (IEC 61966-2-1). Row-major. */
const XYZ_TO_SRGB = [
  3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057,
] as const;

const lobe = (x: number, mu: number, s1: number, s2: number): number => {
  const t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
};

/** CIE 1931 2° colour-matching functions x̄, ȳ, z̄ at wavelength λ (nm), Wyman et al. 2013. */
export function cieCmf(nm: number): Vec3 {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) +
      0.362 * lobe(nm, 442.0, 16.0, 26.7) -
      0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}

/** Linear sRGB of a CIE XYZ triple. */
export function xyzToLinearSrgb(xyz: Vec3): Vec3 {
  const m = XYZ_TO_SRGB;
  return [
    m[0] * xyz[0] + m[1] * xyz[1] + m[2] * xyz[2],
    m[3] * xyz[0] + m[4] * xyz[1] + m[5] * xyz[2],
    m[6] * xyz[0] + m[7] * xyz[1] + m[8] * xyz[2],
  ];
}

/** Black-body spectral radiance at λ (nm) and temperature T (K), W·m⁻²·sr⁻¹·nm⁻¹. */
export function planck(nm: number, kelvin: number): number {
  const lambda = nm * 1e-9;
  const a = (2 * H_PLANCK * C_M_S * C_M_S) / lambda ** 5;
  return (a / Math.expm1((H_PLANCK * C_M_S) / (lambda * K_BOLTZMANN * kelvin))) * 1e-9;
}

/** Energy of a photon of wavelength λ (nm), J. */
export function photonEnergy(nm: number): number {
  return (H_PLANCK * C_M_S) / (nm * 1e-9);
}

/** Radiance (W·m⁻²·sr⁻¹) of 1 rayleigh of light at λ (nm), seen through its column. */
export function rayleighRadiance(nm: number): number {
  return RAYLEIGH_PHOTONS_PER_M2_S_SR * photonEnergy(nm);
}

/** Relative luminance (the renderer's unit) of 1 cd/m². */
export const PER_CANDELA = Math.PI / SOLAR_ILLUMINANCE_LUX;

/**
 * An emission spectrum in rayleighs (the column emission rate, as seen at the zenith):
 * lines (wavelength nm, rayleighs) and continua (from, to nm, rayleighs per nm, flat in
 * photons between).
 */
export interface EmissionSpectrum {
  readonly lines: readonly { readonly nm: number; readonly rayleigh: number }[];
  readonly continua: readonly {
    readonly fromNm: number;
    readonly toNm: number;
    readonly rayleighPerNm: number;
  }[];
}

/**
 * CIE XYZ (cd/m²; Y is the luminance) of an emission spectrum seen through its whole
 * column. Continua are summed in steps of at most 1 nm.
 */
export function emissionXyz(s: EmissionSpectrum): Vec3 {
  const xyz: MutableVec3 = [0, 0, 0];
  const add = (nm: number, rayleigh: number) => {
    const c = cieCmf(nm);
    const w = rayleigh * rayleighRadiance(nm);
    for (let k = 0; k < 3; k++) xyz[k]! += LUMINOUS_EFFICACY * c[k]! * w;
  };
  for (const l of s.lines) add(l.nm, l.rayleigh);
  for (const c of s.continua) {
    const n = Math.max(1, Math.ceil(c.toNm - c.fromNm));
    const step = (c.toNm - c.fromNm) / n;
    for (let i = 0; i < n; i++) add(c.fromNm + (i + 0.5) * step, c.rayleighPerNm * step);
  }
  return xyz;
}

/** Sunlight's linear sRGB at unit luminance (a 5772 K black body). */
export const SUNLIGHT_SRGB: Vec3 = (() => {
  const xyz: MutableVec3 = [0, 0, 0];
  for (let nm = 360; nm <= 830; nm++) {
    const c = cieCmf(nm);
    const b = planck(nm, SUN_TEFF_K);
    for (let k = 0; k < 3; k++) xyz[k]! += c[k]! * b;
  }
  const rgb = xyzToLinearSrgb(xyz);
  const y = LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2];
  return [rgb[0] / y, rgb[1] / y, rgb[2] / y];
})();

/** One square degree (sr). */
export const SQUARE_DEGREE_SR = (Math.PI / 180) ** 2;

/**
 * Relative luminance of 1 S10☉, the unit of the diffuse night sky's literature (Leinert et
 * al. 1998): one solar-type star of V = 10 per square degree. A star of magnitude m lights a
 * surface facing it with E☉·10^(−0.4·(m − m☉)); spread over Ω its luminance is that over Ω,
 * and the renderer's unit is E☉/π. About 2.0 × 10⁻¹¹ (27.78 V mag/arcsec²).
 */
export const S10_LUMINANCE =
  (Math.PI * Math.pow(10, -0.4 * (10 - SUN_APPARENT_MAG_V))) / SQUARE_DEGREE_SR;

/**
 * The renderer's RGB of sunlight whose spectrum is reshaped by f(λ), at the brightness of
 * 1 S10☉ where f = 1: S10_LUMINANCE times the reshaped light's luminance over sunlight's, in
 * its colour. Reflected or scattered sunlight is given so (the zodiacal light, Leinert et
 * al. 1998, normalised at 500 nm), and starlight as a black body (`blackBody`).
 */
export function reshapedSunlightRgb(f: (nm: number) => number): Vec3 {
  const xyz: MutableVec3 = [0, 0, 0];
  let ySun = 0;
  for (let nm = 360; nm <= 830; nm++) {
    const c = cieCmf(nm);
    const b = planck(nm, SUN_TEFF_K);
    const w = b * f(nm);
    for (let k = 0; k < 3; k++) xyz[k]! += c[k]! * w;
    ySun += c[1] * b;
  }
  // Unreshaped sunlight comes out white at unit relative luminance.
  const s = 1 / (ySun * PER_CANDELA);
  const rgb = renderRgb([xyz[0] * s, xyz[1] * s, xyz[2] * s]);
  return [rgb[0] * S10_LUMINANCE, rgb[1] * S10_LUMINANCE, rgb[2] * S10_LUMINANCE];
}

/**
 * The reshaping f(λ) that turns sunlight into a black body of `kelvin`, equal to it at
 * `refNm`: a star's light, referred to the band at `refNm` (S10☉ at 440 nm, say).
 */
export function blackBody(kelvin: number, refNm: number): (nm: number) => number {
  const k = planck(refNm, SUN_TEFF_K) / planck(refNm, kelvin);
  return (nm) => (k * planck(nm, kelvin)) / planck(nm, SUN_TEFF_K);
}

/**
 * The renderer's RGB (relative luminance per channel, white-balanced for sunlight) of a
 * light whose CIE XYZ is `xyz` (cd/m²): chromaticity from the balanced, gamut-clipped
 * channels, luminance Y.
 */
export function renderRgb(xyz: Vec3): Vec3 {
  const rgb = xyzToLinearSrgb(xyz);
  const b: Vec3 = [
    Math.max(rgb[0] / SUNLIGHT_SRGB[0], 0),
    Math.max(rgb[1] / SUNLIGHT_SRGB[1], 0),
    Math.max(rgb[2] / SUNLIGHT_SRGB[2], 0),
  ];
  const y = LUMA[0] * b[0] + LUMA[1] * b[1] + LUMA[2] * b[2];
  const k = y > 0 ? (xyz[1] * PER_CANDELA) / y : 0;
  return [b[0] * k, b[1] * k, b[2] * k];
}
