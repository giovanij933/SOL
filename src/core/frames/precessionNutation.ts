/**
 * Earth orientation: IAU 2006 precession (Fukushima–Williams angles, frame bias
 * included), IAU 2000B nutation, Earth rotation angle and sidereal time.
 *
 * Coefficients are taken verbatim from ERFA (`pfw06.c`, `obl06.c`, `nut00b.c`,
 * `era00.c`, `gmst06.c`, `eect00.c`). Verified against pyerfa in
 * `tests/accuracy/frames.test.ts`.
 *
 * Accuracy: IAU 2000B vs 2000A ≈ 1 mas over 1995–2050; ample for this app.
 */

import { ARCSEC, TAU, TURN_ARCSEC, wrapTwoPi } from '../math/angles';
import { chain, rotX, rotZ, type Mat3 } from '../math/mat3';
import { J2000, DAYS_PER_JULIAN_CENTURY, type JulianDate } from '../time/julian';
import { NUT00B, NUT00B_TERMS } from './generated/nutation2000b';

/** Julian centuries (TT) since J2000 from a two-part JD. */
export function centuriesTT(tt: JulianDate): number {
  return (tt.jd1 - J2000 + tt.jd2) / DAYS_PER_JULIAN_CENTURY;
}

/** Mean obliquity of the ecliptic, IAU 2006 (radians). */
export function meanObliquity(t: number): number {
  return (
    (84381.406 +
      (-46.836769 + (-0.0001831 + (0.0020034 + (-0.000000576 + -0.0000000434 * t) * t) * t) * t) *
        t) *
    ARCSEC
  );
}

export interface FWAngles {
  gamb: number;
  phib: number;
  psib: number;
  epsa: number;
}

/** IAU 2006 Fukushima–Williams bias+precession angles (radians). */
export function fwAngles(t: number): FWAngles {
  const gamb =
    (-0.052928 +
      (10.556378 + (0.4932044 + (-0.00031238 + (-0.000002788 + 0.000000026 * t) * t) * t) * t) *
        t) *
    ARCSEC;
  const phib =
    (84381.412819 +
      (-46.811016 + (0.0511268 + (0.00053289 + (-0.00000044 + -0.0000000176 * t) * t) * t) * t) *
        t) *
    ARCSEC;
  const psib =
    (-0.041775 +
      (5038.481484 + (1.5584175 + (-0.00018522 + (-0.000026452 + -0.0000000148 * t) * t) * t) * t) *
        t) *
    ARCSEC;
  return { gamb, phib, psib, epsa: meanObliquity(t) };
}

/** SOFA iauFw2m: R = Rx(−ε)·Rz(−ψ)·Rx(φ)·Rz(γ). */
export function fw2m(gamb: number, phib: number, psi: number, eps: number): Mat3 {
  return chain(rotX(-eps), rotZ(-psi), rotX(phib), rotZ(gamb));
}

export interface Nutation {
  /** Nutation in longitude, radians. */
  dpsi: number;
  /** Nutation in obliquity, radians. */
  deps: number;
}

const U2R = ARCSEC / 1e7;
const DPPLAN = -0.135 * (ARCSEC / 1000);
const DEPLAN = 0.388 * (ARCSEC / 1000);

/** IAU 2000B nutation (McCarthy & Luzum 2003), SOFA iauNut00b. */
export function nutation2000B(t: number): Nutation {
  const el = ((485868.249036 + 1717915923.2178 * t) % TURN_ARCSEC) * ARCSEC;
  const elp = ((1287104.79305 + 129596581.0481 * t) % TURN_ARCSEC) * ARCSEC;
  const f = ((335779.526232 + 1739527262.8478 * t) % TURN_ARCSEC) * ARCSEC;
  const d = ((1072260.70369 + 1602961601.209 * t) % TURN_ARCSEC) * ARCSEC;
  const om = ((450160.398036 + -6962890.5431 * t) % TURN_ARCSEC) * ARCSEC;
  let dp = 0;
  let de = 0;
  for (let i = NUT00B_TERMS - 1; i >= 0; i--) {
    const o = i * 11;
    const arg =
      (NUT00B[o]! * el +
        NUT00B[o + 1]! * elp +
        NUT00B[o + 2]! * f +
        NUT00B[o + 3]! * d +
        NUT00B[o + 4]! * om) %
      TAU;
    const s = Math.sin(arg);
    const c = Math.cos(arg);
    dp += (NUT00B[o + 5]! + NUT00B[o + 6]! * t) * s + NUT00B[o + 7]! * c;
    de += (NUT00B[o + 8]! + NUT00B[o + 9]! * t) * c + NUT00B[o + 10]! * s;
  }
  return { dpsi: dp * U2R + DPPLAN, deps: de * U2R + DEPLAN };
}

export interface EarthOrientation {
  /** Julian centuries TT since J2000. */
  t: number;
  /** GCRS → true equator & equinox of date (bias · precession · nutation). */
  npb: Mat3;
  /** GCRS → mean equator & equinox of date (bias · precession). */
  pb: Mat3;
  nutation: Nutation;
  /** Mean obliquity of date, radians. */
  epsA: number;
}

/** Full equinox-based orientation of Earth's equator at TT. */
export function earthOrientation(tt: JulianDate): EarthOrientation {
  const t = centuriesTT(tt);
  const fw = fwAngles(t);
  const nut = nutation2000B(t);
  return {
    t,
    npb: fw2m(fw.gamb, fw.phib, fw.psib + nut.dpsi, fw.epsa + nut.deps),
    pb: fw2m(fw.gamb, fw.phib, fw.psib, fw.epsa),
    nutation: nut,
    epsA: fw.epsa,
  };
}

/** Earth rotation angle (IAU 2000), radians in [0, 2π). SOFA iauEra00. */
export function earthRotationAngle(ut1: JulianDate): number {
  const [d1, d2] = ut1.jd1 < ut1.jd2 ? [ut1.jd1, ut1.jd2] : [ut1.jd2, ut1.jd1];
  const t = d1 + (d2 - J2000);
  const f = (d1 % 1) + (d2 % 1);
  return wrapTwoPi(TAU * (f + 0.779057273264 + 0.00273781191135448 * t));
}

/** Greenwich mean sidereal time, IAU 2006 (radians). SOFA iauGmst06. */
export function gmst06(ut1: JulianDate, tt: JulianDate): number {
  const t = centuriesTT(tt);
  return wrapTwoPi(
    earthRotationAngle(ut1) +
      (0.014506 +
        (4612.156534 +
          (1.3915817 + (-0.00000044 + (-0.000029956 + -0.0000000368 * t) * t) * t) * t) *
          t) *
        ARCSEC,
  );
}

/**
 * Equation of the equinoxes complementary terms (SOFA iauEect00), truncated to terms
 * above 5 µas.
 */
export function eqeqComplementary(t: number): number {
  const f = ((335779.526232 + 1739527262.8478 * t) % TURN_ARCSEC) * ARCSEC;
  const d = ((1072260.70369 + 1602961601.209 * t) % TURN_ARCSEC) * ARCSEC;
  const om = ((450160.398036 + -6962890.5431 * t) % TURN_ARCSEC) * ARCSEC;
  const s0 =
    2640.96e-6 * Math.sin(om) -
    0.39e-6 * Math.cos(om) +
    63.52e-6 * Math.sin(2 * om) -
    0.02e-6 * Math.cos(2 * om) +
    11.75e-6 * Math.sin(2 * f - 2 * d + 3 * om) +
    11.21e-6 * Math.sin(2 * f - 2 * d + om) -
    4.55e-6 * Math.sin(2 * f - 2 * d + 2 * om) +
    2.02e-6 * Math.sin(2 * f + 3 * om) +
    1.98e-6 * Math.sin(2 * f + om) -
    1.72e-6 * Math.sin(3 * om);
  const s1 = -0.87e-6 * Math.sin(om);
  return (s0 + s1 * t) * ARCSEC;
}

/** Greenwich apparent sidereal time (radians), consistent with `earthOrientation`. */
export function gast(
  ut1: JulianDate,
  tt: JulianDate,
  eo: EarthOrientation = earthOrientation(tt),
): number {
  const ee = eo.nutation.dpsi * Math.cos(eo.epsA) + eqeqComplementary(eo.t);
  return wrapTwoPi(gmst06(ut1, tt) + ee);
}

/**
 * GCRS → ITRS-like terrestrial frame (polar motion neglected, < 0.5″):
 * R = Rz(GAST) · NPB.
 */
export function celestialToTerrestrial(ut1: JulianDate, tt: JulianDate): Mat3 {
  const eo = earthOrientation(tt);
  return chain(rotZ(gast(ut1, tt, eo)), eo.npb);
}
