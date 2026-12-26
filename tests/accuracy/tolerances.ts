/**
 * Accuracy tolerances, in one place, each with its justification.
 *
 * RULE: never loosen a tolerance to make a test pass without writing down why next to
 * the number (what changed, what was measured, why the new bound is still correct).
 * Measured maxima are recorded in the comments when a tolerance is set.
 */

const ARCSEC_RAD = Math.PI / 648000;
const MAS_RAD = ARCSEC_RAD / 1000;

/**
 * Theory vs JPL, by moon (km): see TOL.jplMoons.theoryKm. Measured maxima, 168 epochs (152 for
 * Uranus's), each moon's own seeded epochs (2026-12-26): Phobos 16.8 · Deimos 16.5 (vs mar099;
 * 17.7 and 25.0 vs mar097) · Io 510 · Europa 292 · Ganymede 324 · Callisto 708 · Mimas 3747 ·
 * Enceladus 1473 · Tethys 595 · Dione 663 · Rhea 851 · Titan 630 · Hyperion 12 360 · Iapetus
 * 1702 · Ariel 961 · Umbriel 2336 · Titania 1863 · Oberon 2151 · Miranda 1076 · Triton 949
 * (vs nep098: its phase is calibrated on nep097) · Charon 150 (phase calibrated on plu060,
 * 1900–2000; 588 without).
 */
const THEORY = {
  io: 520,
  europa: 320,
  ganymede: 350,
  callisto: 750,
  mimas: 4_000,
  enceladus: 1_600,
  tethys: 650,
  dione: 750,
  rhea: 900,
  titan: 650,
  hyperion: 13_000,
  iapetus: 1_800,
  ariel: 1_000,
  umbriel: 2_500,
  titania: 2_100,
  oberon: 2_400,
  miranda: 1_100,
  phobos: 18,
  deimos: 18,
  triton: 1_000,
  charon: 160,
} as const;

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
     * the true maximum over two centuries can exceed the sampled one. Where a DE440 chunk is
     * loaded, the P tier replaces these (`precision` below).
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
    /**
     * P tier: DE440's own Chebyshev records in the pipeline's chunks (precision.test.ts).
     */
    precision: {
      /**
       * Against jplephem, unrounded, at 160 instants: chunk and record edges, 1900–2100.
       * The coefficients are DE440's, so only rounding differs: float64 holds Pluto's
       * 6 × 10⁹ km to 1e-6 km, and jplephem sums in another order. Measured 1.17e-6 km
       * (Pluto barycentre) and 2.8e-14 km/s (Mercury).
       */
      exactKm: 2e-6,
      exactKmS: 1e-13,
      /**
       * Against the DE440 vectors every tier is measured with (barycentric.json, 124 epochs),
       * which are given to 1e-4 km: M5's exit criterion, 1 m. Measured 8.4e-5 km, the
       * fixture's rounding.
       */
      de440Km: 1e-3,
      /**
       * Against Horizons (DE441) centres of Mercury, Venus and Earth, 1980–2019, given to
       * 1e-4 km. Measured 9.9e-5 km: DE440 and DE441 agree there to their rounding.
       */
      horizonsKm: 1e-3,
      /**
       * Geocentric Moon against Horizons (DE441), 214 epochs 1970–2040. Measured 3.5 m:
       * DE441 is a separate integration, fitted to a longer span, and its Moon differs from
       * DE440's by metres. PLAN.md allowed 50 m.
       */
      horizonsMoonKm: 5e-3,
    },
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
     * Belt dots (core/belts, the MPC's osculating elements at its standard epoch,
     * 2026-06-09, heliocentric two-body) against JPL, as the angle seen from the Sun
     * between the dot and the body: how far along its orbit the dot is misplaced. The
     * method's error, not a bug: the twin equals the K tier's propagator to 10⁻¹⁰
     * (tests/unit/belts.test.ts) and the elements are exact at the epoch. Bands by
     * |t − epoch| (exclusive); each needs rows, so when the MPC's epoch moves past 2029 the
     * Horizons fixture needs rows beyond 2039.
     *
     * Main belt: Ceres, Pallas, Juno, Vesta vs Horizons, 2020–2039 (6.4 y before the epoch
     * to 13.4 y after). Measured 0.009° (≤ 1 y), 0.27° (≤ 3 y, Ceres), 0.62° (≤ 7 y, Juno),
     * 1.50° (≤ 14 y, Ceres). With astorb's 2013 elements, 1.42° and 2.50° over the same
     * years. Nothing measures it further out: the error grows roughly in proportion to
     * |t − epoch|, so expect several degrees by 1950 or 2100 and about ten by 1900.
     */
    mainBeltDeg: [
      { withinYears: 1, deg: 0.015 },
      { withinYears: 3, deg: 0.4 },
      { withinYears: 7, deg: 0.9 },
      { withinYears: 14, deg: 2.2 },
    ],
    /** Near-Earth: Bennu vs Horizons, 2020–2024 (1.5–6.4 y before). Measured 0.074°. */
    nearEarthDeg: [{ withinYears: 7, deg: 0.11 }],
    /**
     * Trans-Neptunian: Pluto (the MPC's own record, heliocentric like every belt orbit) vs
     * DE440's Pluto barycentre, 1900–2100. Measured 169″ (≤ 10 y), 345″ (≤ 50 y), 2683″
     * (≤ 127 y, 1900–1976).
     */
    transNeptunianArcsec: [
      { withinYears: 10, arcsec: 250 },
      { withinYears: 50, arcsec: 500 },
      { withinYears: 127, arcsec: 4000 },
    ],
    /**
     * The Jupiter Trojans of belts-0.bin (4651): the circular mean of each swarm's
     * heliocentric ecliptic longitude from Jupiter's, against the Lagrange points ±60°,
     * 1900–2100. At the epoch the swarms sit at +63° and −62° (tadpole orbits reach
     * further from Jupiter than towards it); two-body drift moves L4's to 73.8° by 1900,
     * 126 years from the epoch. Measured 13.8° max (12.6° from astorb's 2013 epoch); the
     * drift grows as the epoch moves on. A wrong epoch or frame still shows at once:
     * Jupiter moves 30° a year.
     */
    trojanSwarmDeg: 20,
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
  topocentric: {
    /**
     * Azimuth and altitude from the ground (core/frames/apparent.ts: light time, aberration,
     * refraction, on the app's ephemeris) vs JPL Horizons observer tables, refracted and
     * airless, rows with the body above −1°. Dense two-day tables of the Moon (three sites,
     * 2018) and the Sun (2019 equinox at 0°, 0°), where the Earth's turning is measured and
     * the B tier's Moon and Sun are within about an arcsecond: the pipeline's own error.
     * Measured 0.85″ (Moon at 29° N) and 0.81″ (Sun). Tolerance = 1.5 × measured.
     */
    denseArcsec: 1.3,
    /**
     * Tables every 11 months over 1900–2099 (every 3 months over 1960–2019 for Neptune and
     * Pluto), rows past our measured ΔT compared at Horizons' UT1 (see the test). Dominated
     * by the B tier's error in direction (TOL.ephemeris.baseline), and before 1962 by the
     * two ΔT models (0.5″ per second of ΔT for the Moon). Measured: Sun 4.3 · Moon 4.8 ·
     * Mercury 7.8 · Venus 13.9 · Mars 8.9 · Jupiter 13.5 · Saturn 20.4 · Uranus 18.5 ·
     * Neptune 20.6 · Pluto 3.3. Tolerance = 1.5 × measured, as for the B tier.
     */
    arcsec: {
      sun: 6.5,
      moon: 7.5,
      mercury: 12,
      venus: 21,
      mars: 13.5,
      jupiter: 20,
      saturn: 31,
      uranus: 28,
      neptune: 31,
      pluto: 5,
    },
    /**
     * Refraction's lift of the Sun from −1° to 10° (refracted minus airless altitude), ours
     * vs Horizons': the same formula, so only Horizons' rounding of altitudes to 0.0001°
     * remains (0.72″ for a difference of two). Measured 0.22″.
     */
    liftArcsec: 0.8,
  },
  events: {
    // ── Against JPL DE440, reduced by Skyfield (tests/fixtures/events/de440.json) ──
    // The B tier (astronomy-engine) is up to 3.2″ (Moon) and 2.0″ (Sun) off DE440 in direction
    // as seen from Earth (TOL.ephemeris); each event's error is that over the rate at which
    // its defining angle changes.
    /**
     * Moon phases, 1,038 quarters. The elongation moves 25–36″ a minute and the B tier's
     * Moon and Sun err by up to ~5″ between them: ≤ 12 s. Measured 7.3 s max, 1.8 s mean
     * (before the quarters were refined to apparent longitudes: 26–49 s, 38 s mean).
     */
    de440PhaseS: 10,
    /**
     * Equinoxes and solstices 1900–2100. The Sun's apparent longitude moves 2.46″ a minute,
     * so its B-tier error of ~2″ becomes most of a minute. Measured 51.2 s (1962-09-23).
     */
    de440SeasonS: 70,
    /**
     * Twilight at 28.5° N: the Sun's altitude changes ~12″ a second there. Measured 0.13 s.
     */
    de440TwilightS: 0.5,
    /**
     * Conjunctions and oppositions 1900–2100 (minutes; almanacs quote them to the hour). The
     * planet − Sun longitude moves 0.25–4° a day; the B tier's planets are 8–22″ off.
     * Measured max: Mercury 2.54, Venus 4.63, Mars 4.37, Jupiter 3.99, Saturn 5.34,
     * Uranus 4.78, Neptune 8.20 (3.8 mean: a steady offset of the truncated VSOP87),
     * Pluto 3.42. Tolerance ≈ 1.3 × measured.
     */
    de440PlanetMin: {
      mercury: 3.5,
      venus: 6,
      mars: 6,
      jupiter: 5.5,
      saturn: 7,
      uranus: 6.5,
      neptune: 11,
      pluto: 4.5,
    },
    /**
     * Greatest elongations of Mercury and Venus 1900–2100: the angle (6.5″ measured) and
     * the instant, which a flat maximum makes ill-defined: an arcsecond moves it by tens of
     * minutes (0.18 h measured; almanacs quote it to the hour).
     */
    de440ElongationArcsec: 9,
    de440ElongationH: 0.3,
    /**
     * Closest approaches under 5° (seven pairs, Moon–Venus and Moon–Jupiter included):
     * separation 17.2″ measured (Venus–Saturn: both B-tier errors add); time 63.9 min
     * measured, for the slow Jupiter–Saturn pair near a stationary point (1980-12-31),
     * 1.3 min mean.
     */
    de440ApproachArcsec: 23,
    de440ApproachMin: 90,
    // ── Against the almanacs, to the minute they state ──
    /**
     * Rise and set vs USNO, 5,909 events: USNO rounds to the minute (0.5); near the poles
     * the Sun crosses the horizon at a shallow angle and B-tier errors of an arcsecond move
     * the time by up to half a minute more. Measured 0.958 min (South Pole, 2022-03-22).
     * Beyond a minute the test measures the error as altitude instead: one row, the South
     * Pole on 2022-09-20 (1.24 min at 0.80″ a minute = 1.0″); bound 3″, the B-tier Sun's
     * 2″ plus USNO's rounding at that rate.
     */
    riseSetMin: 1,
    riseSetGrazingArcsec: 3,
    /**
     * Moon phases vs USNO, which rounds to the minute: 0.5 + our 0.12 min against DE440.
     * Measured 0.646 min (1920-08-21) where ΔT is observed. Later, USNO's forecast of ΔT
     * and ours part: the mean error grows to +0.7 min by 2100; measured 1.336 min.
     */
    phasesMin: 0.75,
    phasesFutureMin: 1.75,
    /**
     * Seasons vs USNO, rounded to the minute: 0.5 + our 0.85 min against DE440. Measured
     * 1.035 min (1962-09-23) where ΔT is observed; 1.771 min later (2090), the ΔT forecasts
     * parting as for the phases.
     */
    seasonsMin: 1.4,
    seasonsFutureMin: 2.3,
    /**
     * Earth's perihelion and aphelion vs USNO. The distance is so flat there that 30 km/day
     * of error in the radial rate moves the instant by an hour, and the Moon swings Earth's
     * centre by 4,670 km a fortnight: measured 130.8 min (1909 aphelion), 25.7 min mean.
     * Quote to the date. Distances vs USNO's (to 15 km): the B-tier Earth is up to 2,914 km
     * off DE440; measured 1,594 km.
     */
    earthApsisMin: 180,
    earthApsisKm: 2200,
    /**
     * The Moon's perigees and apogees vs Espenak, 2,651 of them 2001–2100: as flat in time
     * (measured 34.2 min; astronomy-engine's own test allows 35). Distances: Espenak's agree
     * with DE440's to 2 km (checked at five apsides 2001–2061), and astronomy-engine's Moon
     * is 6–24 km nearer at apsides (mean 11 km), a bias of its lunar series: measured 24.5 km.
     */
    lunarApsisMin: 45,
    lunarApsisKm: 32,
    // ── Eclipses: NASA's catalogues (Espenak) and EclipseWise ──
    /**
     * Solar eclipses' greatest eclipse, TT vs NASA's TD (to the second): the B-tier Moon's
     * 3.2″ at its 0.5″/s across the Sun is ~6 s. Measured 9.0 s (1903-09-21).
     */
    solarPeakS: 12,
    /**
     * Point of greatest eclipse vs NASA's, moved to our ΔT, 264 central eclipses with the
     * Sun ≥ 20° up: NASA rounds lat/lon to 0.1° (up to 8 km) and the B-tier Moon puts the
     * shadow up to ~6 km off. Measured 10.05 km (2094-01-16), 4.2 km mean.
     */
    solarGreatestKm: 14,
    /**
     * Lunar eclipses' peak vs NASA's UT rounded to the minute, where ΔT is observed (after
     * 2025 the catalogue's UT rests on a forecast of ΔT made before 2008). 0.5 + ~6 s of
     * B-tier Moon. Measured 0.617 min (1966-05-04).
     */
    lunarPeakMin: 0.75,
    /**
     * Semi-durations of the partial and total phases, NASA rounding to the minute (0.5); the
     * rest is how much the atmosphere enlarges Earth's shadow, a convention
     * (astronomy-engine: Earth's radius + 88 km). Measured 0.880 (partial) and 0.587 (total).
     */
    lunarSemiDurationMin: 1.1,
    /**
     * astronomy-engine misses penumbral eclipses in which the Moon barely touches the
     * penumbra: three of 460, penumbral magnitudes 0.007, 0.008 and 0.017 (one 0.6 deep is
     * needed to see one at all).
     */
    lunarMissedPenumbralMag: 0.02,
    /**
     * Contacts seen from a place vs EclipseWise, on the catalogue's ΔT: the B-tier Moon
     * (~6 s), and radii: NASA's Moon is 0.2725076 Earth radii for the partial phase and
     * 0.272281 for the central one, its Sun 696,000 km, against the IAU's 1737.4 km and
     * 695,700 km here (~2 s). Measured 8.86 s (2024-04-08, Florida).
     */
    localContactS: 12,
    /**
     * The Sun's altitude at the contacts beyond EclipseWise's rounding (0.1°, a whole degree
     * in 2017), after refracting its geometric values as astronomy-engine does: what remains
     * is the contact times' difference, the Sun moving up to 0.004° a second. Measured 0.
     */
    localAltDeg: 0.05,
    /**
     * 2024-04-08 path width at greatest eclipse vs NASA's 198 km (rounded to the km). The IAU
     * radii make the umbra 1.5 km larger in radius than NASA's (Moon +0.8 km, Sun −300 km
     * × 0.0024): +3 km in width. Measured +2.58 km.
     */
    pathWidthKm: 4,
    /**
     * 2024-04-08 totality on the central line vs NASA's 268 s: the same radii make the
     * Moon's disk outreach the Sun's by 0.86″ more, at 0.4″/s: +4.2 s. Measured +3.7 s.
     */
    centralDurationS: 5.5,
  },
  sky: {
    /**
     * The twin's first order vs the reference's, relative, all 99 radiances: the Earth's
     * curvature (under 1 % with the Sun and the eye 20° or more up), the Chapman function's
     * closed form along sunlight's path and 20 steps along the eye's (2,000 differ by 0.1–0.3 %).
     * Measured 0.83 % (Sun 70°, blue), mean 0.27 %.
     */
    singleScatteringRel: 0.012,
    /**
     * The sky as drawn vs all orders. What remains is the method's (Hillaire 2020), measured by
     * replaying its two approximations inside the reference (successive orders split, M3d-4b):
     * scattering the diffuse light isotropically towards the eye makes the sky up to 20 % too
     * bright opposite a low Sun (red, the aerosols' forward peak) and 6 % too dark near the
     * horizon (blue); the series' estimate of the mean diffuse light is 3–20 % low. The two
     * partly cancel. Measured 14.8 % (Sun 60°, eye 30° from the zenith opposite it, red); single
     * scattering alone is 53 % off. A table of the diffuse light's moments would remove most of
     * it (ROADMAP).
     */
    radianceRel: 0.16,
    /** Mean of the same. Measured 4.5 % (single scattering alone: 31 %). */
    radianceMeanRel: 0.05,
  },
  moonlight: {
    /**
     * The drawn moonlit sky (V mag/arcsec²) vs Krisciunas & Schaefer (1991) as published,
     * given the catalogue air's V extinction (0.204 mag per air mass), 60 directions 15–135°
     * from the Moon, the Moon 20–75° and the eye 0–60° from the zenith. K&S is an empirical
     * fit to Mauna Kea's sky, good to 8–23 % against its own data (0.09–0.22 mag); its f(ρ)
     * holds that site's thin, clean air. Two differences are expected and measured: K&S
     * counts all extinction as scattering, where a sixth of the catalogue's is absorption
     * (ozone, aerosols' ϖ = 0.9), which alone makes K&S 0.21 mag brighter; given only the
     * scattering share, the mean difference falls from 0.22 to 0.10 mag. And the sea-level
     * aerosol's forward peak makes the sky 20° from the Moon 0.1–0.2 mag brighter than K&S's
     * (0.25 mag with the scattering share). The rest is within the method's 15 % (sky).
     * Measured −0.18 to +0.39 mag (Moon 20° from the zenith, eye 40°, 52° from the Moon).
     */
    vsKrisciunasSchaeferMag: 0.45,
    /** Mean |difference| of the same. Measured 0.25 mag (bias +0.22: the twin fainter). */
    vsKrisciunasSchaeferMeanMag: 0.3,
  },

  airglow: {
    /**
     * The drawn airglow at the zenith from sea level (V mag/arcsec²) vs the 22.5 a dark
     * site's sky leaves for it (tests/accuracy/airglow.test.ts; the reference is
     * provisional). The airglow itself varies by a factor of two from night to night and
     * by more over the solar cycle (±0.4 mag about a typical night, before the cycle's
     * 0.5 mag): a tighter bound would test the choice of night, not the model. Slips of
     * units move it by 2.5 mag or more. Measured +0.07 mag (22.57 mag/arcsec²).
     */
    vsDarkSkyBudgetMag: 0.6,
  },
  milkyWay: {
    /**
     * Each of Pioneer 10's 870 mapped cells (Leinert et al. 1998, Table 35, in V by the
     * map's colour) against the shipped map's light plus the drawn stars Pioneer kept,
     * relative (tests/accuracy/milkyWay.test.ts). The pipeline iterates until every cell
     * is within 0.1 %; the file's 8-bit codes (1.9 % a step) round each pixel, which
     * averages out over a cell's hundreds of pixels. Measured 0.11 % (mean 0.02 %).
     */
    pioneerCellRel: 0.003,
    /**
     * The Small Magellanic Cloud's cell, set by HyperLeda's photometry of the Cloud alone
     * (not by Pioneer), against Pioneer's value, relative: the two independent measurements
     * agree. Measured 0.3 %.
     */
    smcCellRel: 0.02,
    /**
     * The Large Magellanic Cloud's cell over Pioneer's: Pioneer's cell holds about twice
     * the light HyperLeda gives the Cloud (V_T = 0.29), and two transcriptions of the table
     * agree on its value (213), so the map follows the photometry and lands below. The range
     * pins it, so that a change to either side shows. Measured 0.737.
     */
    lmcCellRatio: [0.7, 0.78] as const,
    /**
     * Slope of the map's excess at each drawn star on what that star would add were its
     * light in the map too (1 if every drawn star were counted twice; the same test on a
     * copy of the map with the 887 stars brighter than V = 4.5 added gives 0.958). What is
     * left is the faint stars' own clustering about the bright ones. Measured 0.0019.
     */
    doubleCountSlope: 0.05,
  },
  zodiacal: {
    /**
     * One S10☉ in the renderer's luminance by way of the Sun's V magnitude (independent of
     * the Sun's illuminance: both are relative to the Sun) against Leinert's SI value for it
     * at 500 nm (1.28 × 10⁻⁸ W m⁻² sr⁻¹ µm⁻¹) through the renderer's sunlight (128 klx in a
     * 5772 K black body) and 683 lm/W, relative (tests/accuracy/zodiacal.test.ts). The SI
     * route reads the 500 nm value against the renderer's Sun at 500 nm, 1.82 W m⁻² nm⁻¹,
     * where the measured Sun gives about 1.9 (the black body's shape, and 128 klx at the
     * low end of the 127–134 klx in the literature), and Leinert's 1.28 is rounded from
     * V☉ and the measured Sun: together they put the routes 6–9 % apart. A slip of units (a
     * missing π, a square degree for a steradian) moves them a factor of three or more.
     * Measured −7.7 % (the V route the fainter; the renderer uses it).
     */
    s10ViaSiRel: 0.1,
    /**
     * The drawn light's V brightness (luminance) against Leinert's Table 16 (S10☉ at
     * 500 nm, as V mag/arcsec²) at the directions the literature quotes. The dust reddens
     * sunlight (his eq. 22), which brightens it in V relative to 500 nm by a few hundredths
     * of a magnitude; nothing else may move it. Measured −0.030 to −0.040 mag (the inner
     * light, more reddened, the most).
     */
    vsTableMag: 0.1,
  },
  astrology: {
    /**
     * A chart's apparent ecliptic longitude and latitude of date (sim/chart.ts, DE440 tier)
     * against Skyfield's reduction of DE440, 10 bodies × 36 charts 1900–2100. The chart
     * leaves out light deflection (1.75″ at the Sun's limb, a few tenths of an arcsecond
     * near conjunction) and takes IAU 2000B nutation for 2000A (1 mas). Measured 0.35″
     * (Neptune near conjunction), mean 0.017″. Charts quote whole arcminutes.
     */
    lonArcsec: 1,
    /** GAST (IAU 2006/2000B) from the reference's ΔT against Skyfield's (2000A). Measured 0.0018″. */
    gastArcsec: 0.01,
    /**
     * Ascendant, midheaven (closed formulas) and Placidus cusps (fixed-point iteration)
     * against vector geometry and bisection from the same sidereal time and obliquity:
     * two methods, one definition. Measured 0.00018″.
     */
    anglesArcsec: 0.01,
    /**
     * The ascendant on the app's own ΔT, against the reference's on Skyfield's: the two ΔT
     * models part by up to 5.1 s (2097, both extrapolating), and the ascendant moves at
     * about the sky's rate (15″ per second of time) or faster at high latitude. Measured
     * 124″ (2097); the ascendant of a historical or future chart is no better than ΔT.
     */
    ascOwnDeltaTArcsec: 200,
  },
  geomag: {
    /**
     * WMM2025 field components (X, Y, Z, H, F) vs NOAA's 100 test values, printed to 1e-6 nT:
     * the same model, so only rounding of the coefficients' application differs.
     * Measured 7.2e-4 nT (of fields up to 6e4 nT).
     */
    componentNt: 1e-2,
    /** Declination and inclination rounded to 0.01°, as printed: they must match. Measured 0. */
    printedDeg: 1e-9,
    /**
     * Declination vs atan2 of the test values' own Y and X, unrounded. Measured 1.4e-6°.
     * The compass correction needs about 0.1°; the model itself is good to about 0.5° at
     * most places (its stated uncertainty), and local crustal anomalies can add degrees.
     */
    declinationDeg: 1e-4,
  },
  jplSmallBodies: {
    /**
     * Fit vs JPL Horizons at 2578 instants the fit never saw (chunk edges, seeded instants,
     * hourly windows near perihelia and close passes), per axis. Measured 0.418 km (Halley);
     * segment and chunk joins 0.86 km (3D, two fits' errors); the pipeline fits each record to
     * 0.5 km on its samples.
     */
    fitKm: 1.0,
    /** Measured 2.5e-6 km/s against a 60 s central difference. */
    velocityKmS: 1e-5,
    /**
     * The two-body orbits (tier K) that stand in without a chunk, vs the same positions, 3D,
     * 1890–2101 (km): what the chunks are for. Measured: Ceres 3.19e7 · Pallas 1.19e8 · Juno
     * 6.11e7 · Vesta 3.88e7 · Bennu 3.38e8 · Eris 6.21e5 · Haumea 6.42e5 · Makemake 3.49e5 ·
     * Halley 5.51e8 · Hale–Bopp 4.26e8 · Hyakutake 2.54e8 · NEOWISE 2.36e8 · ʻOumuamua 1.88e9 ·
     * Borisov 6.08e9 · 3I/ATLAS 4.90e8. Far from their elements' epoch they ignore a century
     * of planetary pulls; the interstellar objects are 10¹⁰–10¹¹ km out in 1890. 3I/ATLAS's
     * elements (SBDB, osculating in December 2026) come after Jupiter's pull in March 2026,
     * and run back to 1890 they miss its inbound path by about 0.1 km/s: 1.55e8 with the
     * provisional elements, which osculated before it.
     */
    twoBodyKm: {
      ceres: 3.5e7,
      pallas: 1.3e8,
      juno: 6.7e7,
      vesta: 4.3e7,
      bennu: 3.7e8,
      eris: 6.9e5,
      haumea: 7.1e5,
      makemake: 3.9e5,
      halley: 6.1e8,
      'hale-bopp': 4.7e8,
      hyakutake: 2.8e8,
      neowise: 2.6e8,
      oumuamua: 2.1e9,
      borisov: 6.7e9,
      '3i-atlas': 5.4e8,
    },
  },
  jplMoons: {
    /**
     * Chunks vs JPL's own positions (moons/jpl.json, 3761 samples of 21 moons, both sets), per
     * axis: the pipeline fits each interval to 1 km, its float32 rounding included, checked on
     * 4N points (its worst, 0.999 km, is in the manifest). Measured here 0.83 km (Titan);
     * chunks meet within 0.52 km.
     */
    fitKm: 1.0,
    /**
     * Velocity vs the central difference of positions 30 s apart. Measured 1.7e-5 km/s: the
     * difference's own error (float32 coefficients over 60 s), not the derivative's.
     */
    velocityKmS: 1e-4,
    /**
     * The theories that stand in without a chunk (L1.2, TASS 1.7, GUST86) vs JPL, 1890–2101
     * (1900–2091 for Uranus's moons). Not an error of this code: the ports equal the
     * original programs (moonPort). Tolerance = measured, rounded up, so a change shows.
     */
    theoryKm: THEORY,
    /**
     * Planet centre (system barycentre − Σ μᵢ ρᵢ over the catalogue's moons, with JPL's moons)
     * vs JPL's centre, 167 epochs. Measured 0.096 km (Neptune) and 0.40 km (Pluto): what is
     * left is the moons the catalogue lacks (Proteus 0.04 km; Nix, Hydra, Kerberos and Styx
     * 0.21 km) and the masses' ratios (DE440's system GM against the satellite file's). With
     * Charon's earlier mass (105.54, against plu060's 106.10) Pluto's was 11.7 km.
     */
    centreKm: { neptune: 0.12, pluto: 0.5 },
  },
} as const;

export { ARCSEC_RAD, MAS_RAD };
