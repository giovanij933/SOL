/**
 * Observers on Earth: WGS84 geodetic coordinates, their GCRS position/velocity, local
 * horizon (ENU) frames, alt-azimuth conversion and atmospheric refraction.
 */

import { DEG, RAD, wrap360 } from '../math/angles';
import { apply, applyTranspose, type Mat3 } from '../math/mat3';
import { cross, dot, normalize, type Vec3 } from '../math/vec3';
import type { JulianDate } from '../time/julian';
import { EARTH_OMEGA_RAD_S, WGS84_A_KM, WGS84_F } from '../units/constants';
import { celestialToTerrestrial } from './precessionNutation';

export interface GeodeticLocation {
  /** Latitude, degrees north. */
  latDeg: number;
  /** Longitude, degrees east. */
  lonDeg: number;
  /** Height above the WGS84 ellipsoid, metres. */
  heightM: number;
}

const E2 = WGS84_F * (2 - WGS84_F);

/**
 * Geodetic → Earth-fixed Cartesian (km), on WGS84 or, given its equatorial and polar radii
 * (km), another spheroid: the drawn Earth's are the IAU's, 0.4 m inside WGS84's.
 */
export function geodeticToItrs(
  loc: GeodeticLocation,
  spheroid?: { aKm: number; cKm: number },
): Vec3 {
  const a = spheroid?.aKm ?? WGS84_A_KM;
  const e2 = spheroid ? 1 - (spheroid.cKm / spheroid.aKm) ** 2 : E2;
  const phi = loc.latDeg * DEG;
  const lam = loc.lonDeg * DEG;
  const h = loc.heightM / 1000;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const n = a / Math.sqrt(1 - e2 * sp * sp);
  return [(n + h) * cp * Math.cos(lam), (n + h) * cp * Math.sin(lam), (n * (1 - e2) + h) * sp];
}

/** Earth-fixed Cartesian (km) → geodetic, by Bowring's iteration (sub-mm in 3 steps). */
export function itrsToGeodetic(r: Vec3): GeodeticLocation {
  const [x, y, z] = r;
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  let lat = Math.atan2(z, p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 5; i++) {
    const s = Math.sin(lat);
    const n = WGS84_A_KM / Math.sqrt(1 - E2 * s * s);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + h)));
  }
  return { latDeg: lat * RAD, lonDeg: lon * RAD, heightM: h * 1000 };
}

/** Local East/North/Up unit vectors in the Earth-fixed frame. */
export function enuBasisItrs(loc: GeodeticLocation): { east: Vec3; north: Vec3; up: Vec3 } {
  const phi = loc.latDeg * DEG;
  const lam = loc.lonDeg * DEG;
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const sl = Math.sin(lam);
  const cl = Math.cos(lam);
  return {
    east: [-sl, cl, 0],
    north: [-sp * cl, -sp * sl, cp],
    up: [cp * cl, cp * sl, sp],
  };
}

export interface ObserverState {
  /** GCRS geocentric position, km. */
  position: Vec3;
  /** GCRS velocity due to Earth rotation, km/s. */
  velocity: Vec3;
  /** GCRS → terrestrial rotation used. */
  c2t: Mat3;
  /** ENU basis expressed in GCRS. */
  east: Vec3;
  north: Vec3;
  up: Vec3;
}

/** Position, velocity and local frame of a ground observer in GCRS. */
export function observerState(
  loc: GeodeticLocation,
  ut1: JulianDate,
  tt: JulianDate,
): ObserverState {
  const c2t = celestialToTerrestrial(ut1, tt);
  const rItrs = geodeticToItrs(loc);
  const vItrs: Vec3 = cross([0, 0, EARTH_OMEGA_RAD_S], rItrs);
  const b = enuBasisItrs(loc);
  return {
    position: applyTranspose(c2t, rItrs),
    velocity: applyTranspose(c2t, vItrs),
    c2t,
    east: applyTranspose(c2t, b.east),
    north: applyTranspose(c2t, b.north),
    up: applyTranspose(c2t, b.up),
  };
}

export interface Horizontal {
  /** Altitude above the horizon, degrees. */
  altDeg: number;
  /** Azimuth from north through east, degrees [0, 360). */
  azDeg: number;
}

/** Direction (any frame matching the observer's basis, e.g. GCRS) → alt/az. */
export function toHorizontal(
  dir: Vec3,
  obs: Pick<ObserverState, 'east' | 'north' | 'up'>,
): Horizontal {
  const u = normalize(dir);
  const alt = Math.asin(Math.max(-1, Math.min(1, dot(u, obs.up))));
  const az = Math.atan2(dot(u, obs.east), dot(u, obs.north));
  return { altDeg: alt * RAD, azDeg: wrap360(az * RAD) };
}

/** Alt/az → unit direction in the observer's frame (GCRS when `obs` is from `observerState`). */
export function fromHorizontal(
  h: Horizontal,
  obs: Pick<ObserverState, 'east' | 'north' | 'up'>,
): Vec3 {
  const alt = h.altDeg * DEG;
  const az = h.azDeg * DEG;
  const ca = Math.cos(alt);
  const n = ca * Math.cos(az);
  const e = ca * Math.sin(az);
  const u = Math.sin(alt);
  return [
    n * obs.north[0] + e * obs.east[0] + u * obs.up[0],
    n * obs.north[1] + e * obs.east[1] + u * obs.up[1],
    n * obs.north[2] + e * obs.east[2] + u * obs.up[2],
  ];
}

/**
 * Atmospheric refraction (degrees) to add to a true (airless) altitude.
 * Saemundsson (1986, Sky & Telescope 72, 70) as given in Meeus, *Astronomical
 * Algorithms* ch. 16 — the model JPL Horizons uses, clamped at −1° as Horizons does.
 * `pressureHpa`/`temperatureC` scale it from standard conditions (1010 hPa, 10 °C).
 */
export function refractionDeg(trueAltDeg: number, pressureHpa = 1010, temperatureC = 10): number {
  if (trueAltDeg < -90 || trueAltDeg > 90) return 0;
  const h = Math.max(trueAltDeg, -1);
  const r = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
  return r * (pressureHpa / 1010) * (283 / (273 + temperatureC));
}

/** Refracted (apparent) altitude from a true altitude. */
export function apparentAltitude(
  trueAltDeg: number,
  pressureHpa?: number,
  temperatureC?: number,
): number {
  return trueAltDeg + refractionDeg(trueAltDeg, pressureHpa, temperatureC);
}

/** Rotate a GCRS vector into the terrestrial frame. */
export function gcrsToTerrestrial(c2t: Mat3, v: Vec3): Vec3 {
  return apply(c2t, v);
}
