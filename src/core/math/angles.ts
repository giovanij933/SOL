export const TAU = 2 * Math.PI;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
/** Arcseconds → radians. */
export const ARCSEC = Math.PI / 648000;
/** Arcseconds in a full turn. */
export const TURN_ARCSEC = 1296000;

/** Normalise an angle to [0, 2π). */
export function wrapTwoPi(a: number): number {
  const r = a % TAU;
  return r < 0 ? r + TAU : r;
}

/** Normalise an angle to (−π, π]. */
export function wrapPi(a: number): number {
  const r = wrapTwoPi(a);
  return r > Math.PI ? r - TAU : r;
}

/** Normalise degrees to [0, 360). */
export function wrap360(d: number): number {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}

/** Normalise degrees to (−180, 180]. */
export function wrap180(d: number): number {
  const r = wrap360(d);
  return r > 180 ? r - 360 : r;
}
