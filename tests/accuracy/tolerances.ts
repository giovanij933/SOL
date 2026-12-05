/**
 * Accuracy tolerances, in one place, each with its justification.
 *
 * RULE: never loosen a tolerance to make a test pass without writing down why next to
 * the number (what changed, what was measured, why the new bound is still correct).
 * Measured maxima are recorded in the comments when a tolerance is set.
 */

const ARCSEC_RAD = Math.PI / 648000;
const MAS_RAD = ARCSEC_RAD / 1000;

export const TOL = {
  time: {
    /** TAI−UTC vs ERFA iauDat: table lookup must be exact (incl. 1960s drift). Measured: 0. */
    taiMinusUtcS: 1e-9,
    /** UTC→TT vs ERFA iauUtctai+iauTaitt; float64 two-part arithmetic. Measured: 1.1e-16 d. */
    utcToTtDays: 2e-11,
    /**
     * TDB−TT: our USNO Circular 179 7-term series vs ERFA's full 787-term iauDtdb.
     * The Circular states ~10 µs accuracy for 1600–2200. Measured 1960–2099: 8.3 µs max.
     */
    tdbMinusTtS: 15e-6,
    /** Espenak–Meeus ΔT polynomials vs astronomy-engine's independent implementation. */
    deltaTPolynomialS: 1e-9,
  },
  frames: {
    /** Pure formula ports of SOFA routines: limited only by float64 rounding. Measured: 3.3e-16. */
    formulaRad: 1e-12,
    /** Nutation: same 77-term series as ERFA; summation order identical. Measured: 2e-20. */
    nutationRad: 1e-14,
    /**
     * GAST, equinox-based (GMST06 + EE with truncated complementary terms) vs ERFA's
     * CIO-based iauGst06 with the same NPB matrix. Truncation of iauEect00 at 5 µas.
     * Measured: 1.9e-11 rad (3.9 µas).
     */
    gastRad: 20e-6 * ARCSEC_RAD,
    /** IAU 2000B vs full 2000A GAST: documented ~1 mas model difference. Measured: 1.66 mas. */
    gast2000BvsARad: 3 * MAS_RAD,
    /** WGS84 geodetic → Cartesian vs iauGd2gc. 1 mm. Measured: 1.8e-12 km. */
    geodeticKm: 1e-6,
    /** Aberration / deflection direction vs iauAb/iauLd. Measured: 1.1e-16 rad. */
    apparentRad: 1e-12,
  },
} as const;

export { ARCSEC_RAD, MAS_RAD };
