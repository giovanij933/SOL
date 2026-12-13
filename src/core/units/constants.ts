/**
 * Physical and astronomical constants. Units: km, s, kg unless stated.
 * Each constant cites its source.
 */

/** Astronomical unit in km (IAU 2012 Resolution B2, exact). */
export const AU_KM = 149_597_870.7;
/** Speed of light in km/s (exact, SI). */
export const C_KM_S = 299_792.458;
/** Light time for 1 AU in days. */
export const LIGHT_DAYS_PER_AU = AU_KM / C_KM_S / 86400;
/** Seconds per day. */
export const SEC_PER_DAY = 86400;

/** WGS84 equatorial radius (km) and flattening (NIMA TR8350.2). */
export const WGS84_A_KM = 6378.137;
export const WGS84_F = 1 / 298.257223563;

/** Earth rotation rate (rad/s), IERS Conventions 2010 nominal value. */
export const EARTH_OMEGA_RAD_S = 7.292115e-5;

/**
 * Obliquity of the ecliptic used for the "ecliptic J2000" frame (arcsec).
 * 84381.448″ is the IAU 1976 value used by JPL Horizons and SPICE `ECLIPJ2000`;
 * we match it so ecliptic coordinates agree with Horizons.
 */
export const OBLIQUITY_J2000_ARCSEC = 84381.448;

/** Solar GM, km³/s² (JPL DE440 header: GMS = 2.9591220828411956e-4 AU³/d²). */
export const GM_SUN = 1.32712440041279419e11;

/** Nominal solar radius, km (IAU 2015 Resolution B3). */
export const SUN_RADIUS_KM = 695_700;

/** Total solar irradiance at 1 AU, W/m² (IAU 2015 Resolution B3 nominal). */
export const SOLAR_CONSTANT_W_M2 = 1361;

/** Solar illuminance at 1 AU above the atmosphere, lux (≈ 128 klx; Darula et al. 2005). */
export const SOLAR_ILLUMINANCE_LUX = 128_000;

/** Apparent visual magnitude of the Sun at 1 AU (Willmer 2018: V = −26.76). */
export const SUN_APPARENT_MAG_V = -26.76;

/** The Sun's B − V colour index (Ramírez et al. 2012: 0.653 ± 0.003). */
export const SUN_B_MINUS_V = 0.653;
