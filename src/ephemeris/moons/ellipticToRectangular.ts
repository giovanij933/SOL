/**
 * Port of Gajdosik's EllipticToRectangular (elliptic_to_rectangular.c, MIT), shared by
 * TASS 1.7, GUST86 and MarsSat.
 *
 * Elements: [n or a, λ (mean longitude), k = e·cos ϖ, h = e·sin ϖ, q = sin(i/2)·cos Ω,
 * p = sin(i/2)·sin Ω]. Output: [x, y, z, vx, vy, vz] in the theory's frame (AU, AU/day).
 */

const TWO_PI = 2 * Math.PI;

function ellipticToRectangular(
  a: number,
  n: number,
  elem: ArrayLike<number>,
  dt: number,
  out: Float64Array,
): void {
  const k = elem[2]!;
  const h = elem[3]!;
  const q = elem[4]!;
  const p = elem[5]!;
  const L = (elem[1]! + n * dt) % TWO_PI;
  // Kepler's equation in eccentric longitude, by Newton iteration (as in the C source).
  let Le = L - k * Math.sin(L) + h * Math.cos(L);
  for (;;) {
    const cLe = Math.cos(Le);
    const sLe = Math.sin(Le);
    const dLe = (L - Le + k * sLe - h * cLe) / (1 - k * cLe - h * sLe);
    Le += dLe;
    if (Math.abs(dLe) <= 1e-14) break;
  }
  const cLe = Math.cos(Le);
  const sLe = Math.sin(Le);
  const dlf = -k * sLe + h * cLe;
  const phi = Math.sqrt(1 - k * k - h * h);
  const psi = 1 / (1 + phi);
  const x1 = a * (cLe - k - psi * dlf * h);
  const y1 = a * (sLe - h + psi * dlf * k);
  const q2 = q * q;
  const p2 = p * p;
  const dwho = 2 * Math.sqrt(1 - q2 - p2);
  const rtp = 1 - p2 - p2;
  const rtq = 1 - q2 - q2;
  const rdg = 2 * p * q;
  out[0] = x1 * rtp + y1 * rdg;
  out[1] = x1 * rdg + y1 * rtq;
  out[2] = (-x1 * p + y1 * q) * dwho;
  const rsam1 = -k * cLe - h * sLe;
  const hh = (a * n) / (1 + rsam1);
  const vx1 = hh * (-sLe - psi * rsam1 * h);
  const vy1 = hh * (cLe + psi * rsam1 * k);
  out[3] = vx1 * rtp + vy1 * rdg;
  out[4] = vx1 * rdg + vy1 * rtq;
  out[5] = (-vx1 * p + vy1 * q) * dwho;
}

/** Elements whose first entry is the mean motion n (TASS, GUST86). */
export function ellipticToRectangularN(
  mu: number,
  elem: ArrayLike<number>,
  dt: number,
  out: Float64Array,
): void {
  const n = elem[0]!;
  const a = Math.cbrt(mu / (n * n));
  ellipticToRectangular(a, n, elem, dt, out);
}

/** Elements whose first entry is the semi-major axis a (MarsSat). */
export function ellipticToRectangularA(
  mu: number,
  elem: ArrayLike<number>,
  dt: number,
  out: Float64Array,
): void {
  const a = elem[0]!;
  const n = Math.sqrt(mu / (a * a * a));
  ellipticToRectangular(a, n, elem, dt, out);
}

/** Apply a row-major 3×3 matrix to position and velocity of a 6-vector, in place. */
export function rotate6(m: ArrayLike<number>, v: Float64Array): void {
  for (let off = 0; off < 6; off += 3) {
    const x = v[off]!;
    const y = v[off + 1]!;
    const z = v[off + 2]!;
    v[off] = m[0]! * x + m[1]! * y + m[2]! * z;
    v[off + 1] = m[3]! * x + m[4]! * y + m[5]! * z;
    v[off + 2] = m[6]! * x + m[7]! * y + m[8]! * z;
  }
}
