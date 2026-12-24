/**
 * Earth's main magnetic field from the World Magnetic Model 2025 (NOAA NCEI / BGS), for the
 * one thing the app needs it for: turning a phone compass's magnetic north into true north.
 *
 * The method is the WMM technical report's (Chulliat et al. 2025, §1.2): the geodetic place
 * is converted to geocentric spherical coordinates on the WGS 84 ellipsoid; the coefficients
 * are carried from the epoch with their yearly rates; the field is the gradient of the
 * spherical-harmonic potential of degree and order 12, with Schmidt semi-normalized associated
 * Legendre functions; and its components are rotated back to the geodetic north, east and
 * down. At the geographic poles the east component is taken in the limit (the report's
 * special case), so the declination there follows the convention of the grid's longitude.
 *
 * Checked against NOAA's 100 official test values (tests/accuracy/geomag.test.ts).
 *
 * Pure: no DOM, no three.js.
 */

import { DEG, RAD } from '@/core/math/angles';
import { WMM2025 } from './generated/wmm2025';

/** WGS 84 semi-major axis (km) and flattening. */
const A_KM = 6378.137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
/** The model's geomagnetic reference radius (km). */
const R_REF_KM = 6371.2;

export interface MagneticField {
  /** North, east and down components, geodetic (nT). */
  readonly xNt: number;
  readonly yNt: number;
  readonly zNt: number;
  /** Declination: magnetic north's angle east of true north (degrees). */
  readonly declDeg: number;
  /** Inclination: the field's angle below the horizontal (degrees). */
  readonly inclDeg: number;
  /** Horizontal and total intensity (nT). */
  readonly hNt: number;
  readonly fNt: number;
  /** False when `year` lies outside the model's span (2025.0–2030.0): extrapolated. */
  readonly valid: boolean;
}

const N = WMM2025.nMax;
/** Schmidt semi-normalization factors, index n * (N + 1) + m. */
const SCHMIDT = (() => {
  const s = new Float64Array((N + 1) * (N + 1));
  s[0] = 1;
  for (let n = 1; n <= N; n++) {
    s[n * (N + 1)] = (s[(n - 1) * (N + 1)]! * (2 * n - 1)) / n;
    for (let m = 1; m <= n; m++) {
      const k = m === 1 ? 2 : 1;
      s[n * (N + 1) + m] = s[n * (N + 1) + m - 1]! * Math.sqrt(((n - m + 1) * k) / (n + m));
    }
  }
  return s;
})();

/** The field at a geodetic place and height (km above the ellipsoid), at `year` (decimal). */
export function magneticField(
  latDeg: number,
  lonDeg: number,
  heightKm: number,
  year: number,
): MagneticField {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  // Geodetic → geocentric spherical.
  const sLat = Math.sin(lat);
  const cLat = Math.cos(lat);
  const rc = A_KM / Math.sqrt(1 - E2 * sLat * sLat);
  const p = (rc + heightKm) * cLat;
  const z = (rc * (1 - E2) + heightKm) * sLat;
  const r = Math.hypot(p, z);
  const latC = Math.asin(z / r);
  // Colatitude θ: cos θ = sin φ', sin θ = cos φ'.
  const ct = Math.sin(latC);
  const st = Math.cos(latC);

  // Gauss-normalized associated Legendre functions and their θ derivatives.
  const W = N + 1;
  const P = new Float64Array(W * W);
  const dP = new Float64Array(W * W);
  P[0] = 1;
  for (let n = 1; n <= N; n++) {
    for (let m = 0; m <= n; m++) {
      const i = n * W + m;
      if (n === m) {
        const j = (n - 1) * W + (m - 1);
        P[i] = st * P[j]!;
        dP[i] = st * dP[j]! + ct * P[j]!;
      } else {
        const j = (n - 1) * W + m;
        const k = n > 1 ? ((n - 1) * (n - 1) - m * m) / ((2 * n - 1) * (2 * n - 3)) : 0;
        const p2 = n > 1 && m <= n - 2 ? P[(n - 2) * W + m]! : 0;
        const dp2 = n > 1 && m <= n - 2 ? dP[(n - 2) * W + m]! : 0;
        P[i] = ct * P[j]! - k * p2;
        dP[i] = ct * dP[j]! - st * P[j]! - k * dp2;
      }
    }
  }

  const dt = year - WMM2025.epoch;
  let br = 0;
  let bt = 0;
  let bp = 0;
  /** Σ m (g sin mλ − h cos mλ) P / sin θ at the poles, from the limit of P / sin θ. */
  let bpPole = 0;
  const ar = R_REF_KM / r;
  let arPow = ar * ar;
  let idx = 0;
  // Gauss-normalized P_n^1 / sin θ, for the poles (recurrence on n at m = 1).
  let pole1 = 1;
  let pole2 = 0;
  for (let n = 1; n <= N; n++) {
    arPow *= ar;
    if (n > 1) {
      const k = ((n - 1) * (n - 1) - 1) / ((2 * n - 1) * (2 * n - 3));
      const next = ct * pole1 - k * pole2;
      pole2 = pole1;
      pole1 = next;
    }
    for (let m = 0; m <= n; m++, idx++) {
      const s = SCHMIDT[n * W + m]!;
      const g = (WMM2025.g[idx]! + dt * WMM2025.gDot[idx]!) * s;
      const h = (WMM2025.h[idx]! + dt * WMM2025.hDot[idx]!) * s;
      const cm = Math.cos(m * lon);
      const sm = Math.sin(m * lon);
      const i = n * W + m;
      const gh = g * cm + h * sm;
      br += arPow * (n + 1) * gh * P[i]!;
      bt -= arPow * gh * dP[i]!;
      bp += arPow * m * (g * sm - h * cm) * P[i]!;
      if (m === 1) bpPole += arPow * (g * sm - h * cm) * pole1;
    }
  }
  // Geocentric north, east, down.
  const xc = -bt;
  const yc = st > 1e-10 ? bp / st : ct > 0 ? bpPole : -bpPole;
  const zc = -br;
  // Rotate to geodetic.
  const psi = latC - lat;
  const xNt = xc * Math.cos(psi) - zc * Math.sin(psi);
  const zNt = xc * Math.sin(psi) + zc * Math.cos(psi);
  const yNt = yc;
  const hNt = Math.hypot(xNt, yNt);
  return {
    xNt,
    yNt,
    zNt,
    hNt,
    fNt: Math.hypot(hNt, zNt),
    declDeg: Math.atan2(yNt, xNt) * RAD,
    inclDeg: Math.atan2(zNt, hNt) * RAD,
    valid: year >= WMM2025.epoch && year <= WMM2025.validUntil,
  };
}

/** Decimal year of a Unix time (ms), as the WMM counts it (days of the calendar year). */
export function decimalYear(unixMs: number): number {
  const d = new Date(unixMs);
  const y = d.getUTCFullYear();
  const start = Date.UTC(y, 0, 1);
  const end = Date.UTC(y + 1, 0, 1);
  return y + (unixMs - start) / (end - start);
}
