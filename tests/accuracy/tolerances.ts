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
  moonPort: {
    /**
     * TypeScript ports of TASS 1.7 / GUST86 / MarsSat vs the original C compiled with gcc.
     * Only floating-point rounding (libm vs V8 sin/cos, summation of long series) may differ:
     * 1 mm on orbits of ~10⁶ km is ~1e-12 relative.
     */
    positionKm: 1e-6,
    velocityKmS: 1e-11,
  },
  ephemeris: {
    /**
     * B tier (astronomy-engine 2.1.19: truncated VSOP87, its own lunar series, Pluto by
     * integration) vs JPL DE440 barycentres at 124 seeded epochs, 1900–2100. Measured
     * maxima (km; arcsec as seen from the Earth, from the Sun for Earth/EMB):
     * Sun 1627/1.97 · Mercury 6620/8.57 · Venus 5197/19.5 · EMB, Earth 2914/1.97 ·
     * Moon 2903/3.18 · Mars 7484/11.6 · Jupiter 55 630/11.9 · Saturn 153 800/21.5 ·
     * Uranus 253 300/19.3 · Neptune 440 800/20.2 · Pluto 314 400/7.9.
     * Tolerance = 1.5 × measured: 124 random epochs sample the error distribution, and
     * the true maximum over two centuries can exceed the sampled one. The P tier (M5)
     * replaces these with sub-km DE440 chunks.
     */
    baseline: {
      sun: { km: 2_500, arcsec: 3 },
      mercury: { km: 10_000, arcsec: 13 },
      venus: { km: 8_000, arcsec: 30 },
      emb: { km: 4_500, arcsec: 3 },
      earth: { km: 4_500, arcsec: 3 },
      moon: { km: 4_500, arcsec: 5 },
      'mars-barycentre': { km: 11_000, arcsec: 17 },
      'jupiter-barycentre': { km: 85_000, arcsec: 18 },
      'saturn-barycentre': { km: 230_000, arcsec: 32 },
      'uranus-barycentre': { km: 380_000, arcsec: 29 },
      'neptune-barycentre': { km: 660_000, arcsec: 30 },
      'pluto-barycentre': { km: 470_000, arcsec: 12 },
    },
    /** Geocentric Moon vs Horizons (DE441), 214 epochs 1970–2040. Measured 14.8 km. */
    geoMoonKm: 20,
    /** L1.2 (astronomy-engine) vs Horizons jup365, 1916–2056. Measured 349/210/321/670 km. */
    galileanKm: { io: 450, europa: 300, ganymede: 450, callisto: 900 },
    /**
     * Planet centre − system barycentre (the satellites' μ-weighted reflex) vs Horizons
     * centre − DE440 barycentre, 122 epochs. Measured position / velocity maxima:
     * Jupiter 0.058 km / 1.1e-6 km/s · Uranus 0.155 / 1.5e-6 · Neptune 0.139 / 4.5e-6 (with
     * the calibrated Triton phase) · Saturn 5.5 / 5.4e-7 · Mars 0.21 / 5.8e-8.
     * `detrend` (days) = period of the harmonics removed with a quadratic, for references
     * whose Horizons centre sits on an older barycentre chain (sat427/DE438, mar097). For
     * Saturn the remaining ~5 km is still reference noise: it has almost no velocity
     * signature, and the velocity residual bounds Titan's error at ≲ 500 km (μ_Titan v).
     */
    reflex: {
      jupiter: { km: 0.1, kmS: 2e-6, detrend: 0 },
      saturn: { km: 8, kmS: 8e-7, detrend: 10759.22 },
      uranus: { km: 0.25, kmS: 2.5e-6, detrend: 0 },
      neptune: { km: 0.2, kmS: 7e-6, detrend: 0 },
      mars: { km: 0.35, kmS: 1e-7, detrend: 686.98 },
    },
    /**
     * Triton (IAU-model position + phase calibrated on 1900–2000) vs JPL nep097 on
     * 2000–2100, inferred from Neptune's reflex: measured 516 km (0.08° of its orbit).
     */
    tritonKm: 750,
    /**
     * K tier: two-body elements osculating at one epoch vs Horizons numerical integrations,
     * angular error seen from the Earth, by |t − epoch| (exclusive bands). Planetary
     * perturbations make this grow quickly; it is the error of the method, not a bug: the
     * propagated state equals the input at the epoch (checked). Measured maxima:
     * main belt (Ceres, Pallas, Juno, Vesta) 48.9″ (≤1 y) · 341″ (≤2 y) · 4232″ (≤5 y) ·
     * 4161″ (≤10 y) · 6040″ (≤20 y); Bennu 82.7″ · 92.7″ · 275″; Halley 6.7″ (≤1 y).
     * Tolerance = 1.5 × measured. The scheduled pipeline refresh keeps epochs within a
     * year of "now"; the UI marks K-tier positions as approximate beyond a year.
     */
    kepler: {
      mainBelt: [
        { withinYears: 1, arcsec: 75 },
        { withinYears: 2, arcsec: 520 },
        { withinYears: 5, arcsec: 6_400 },
        { withinYears: 10, arcsec: 6_400 },
        { withinYears: 20, arcsec: 9_100 },
      ],
      bennu: [
        { withinYears: 1, arcsec: 125 },
        { withinYears: 2, arcsec: 140 },
        { withinYears: 5, arcsec: 420 },
      ],
      halley: [{ withinYears: 1, arcsec: 10 }],
    },
    /**
     * Pluto as a proxy for Eris/Haumea/Makemake: two-body about the SSB with
     * μ = GM(Sun + planets), from a 2024 state, over 1900–2100 vs DE440. Measured 30.1″
     * (heliocentric two-body: 1752″, which is why the pipeline uses the SSB form).
     */
    tnoBarycentricArcsec: 45,
  },
  belts: {
    /**
     * Belt dots (core/belts, astorb osculating elements of 2013-07-27, heliocentric
     * two-body) against JPL, as the angle seen from the Sun between the dot and the body:
     * how far along its orbit the dot is misplaced. The method's error, not a bug: the
     * twin equals the K tier's propagator to 10⁻¹⁰ (tests/unit/belts.test.ts) and the
     * elements are exact at the epoch. Bands by |t − 2013-07-27| (exclusive).
     *
     * Main belt: Ceres, Pallas, Juno, Vesta vs Horizons, 2020–2039. Measured 1.42° (≤ 13 y,
     * Juno) and 2.50° (≤ 27 y, Pallas). Nothing measures it before 2020: the error grows
     * roughly in proportion to |t − 2013| (Pallas 0.1° → 2.5° from 6 to 23 y), so expect
     * several degrees by 1950 or 2100 and up to about ten by 1900 (extrapolated).
     */
    mainBeltDeg: [
      { withinYears: 13, deg: 2.1 },
      { withinYears: 27, deg: 3.8 },
    ],
    /** Near-Earth: Bennu vs Horizons, 2020–2024. Measured 0.59° (11 y). */
    nearEarthDeg: [{ withinYears: 12, deg: 0.9 }],
    /**
     * Trans-Neptunian: Pluto (astorb's own record, heliocentric like every belt orbit) vs
     * DE440's Pluto barycentre, 1900–2100. Measured 146″ (≤ 10 y), 333″ (≤ 50 y), 2114″
     * (≤ 114 y, before 1963).
     */
    transNeptunianArcsec: [
      { withinYears: 10, arcsec: 220 },
      { withinYears: 50, arcsec: 500 },
      { withinYears: 114, arcsec: 3200 },
    ],
    /**
     * The Jupiter Trojans of belts-0.bin (3711): the circular mean of each swarm's
     * heliocentric ecliptic longitude from Jupiter's, against the Lagrange points ±60°,
     * 1900–2100. At the epoch the swarms sit at +63.5° and −63.4° (tadpole orbits reach
     * further from Jupiter than towards it); two-body drift moves L4's to 72.6° by 1900.
     * Measured 12.6° max. A wrong epoch or frame shows here at once: Jupiter moves 30° a
     * year.
     */
    trojanSwarmDeg: 15,
  },
  eclipses: {
    /**
     * Where the Moon's shadow axis (sim/shadows.ts, light-time corrected) meets the ground
     * at greatest eclipse vs NASA's point of greatest eclipse, 264 central eclipses
     * 1901–2100 with the Sun ≥ 20° up, after correcting for the two ΔT. The catalogue
     * rounds lat/lon to 0.1° (up to 8 km) and our Moon is the B tier's (up to 15 km off
     * DE441). Measured: 10.9 km max, 4.6 km mean; without the light-time correction 47 km
     * max, 37 km mean. Tolerance = 1.5 × measured.
     */
    greatestEclipseKm: 16,
    /**
     * Ratio of the Moon's apparent radius to the Sun's at greatest eclipse vs NASA's
     * magnitude. Systematic +0.09 %: our lunar radius is the IAU mean (1737.4 km), NASA's
     * central phases use 0.272281 Earth radii (1736.6 km), and its Sun is 959.63″ at 1 au
     * (696,000 km) against the IAU's 695,700. Measured: 1.0e-3 max, 8.8e-4 mean.
     */
    magnitude: 1.5e-3,
  },
} as const;

export { ARCSEC_RAD, MAS_RAD };
