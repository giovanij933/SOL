/**
 * Two-body propagation: universal variables vs an independent anomaly-based solution, for
 * every kind of conic (circular … 3I/ATLAS-like hyperbola), plus conservation laws and
 * element round trips.
 */
import { describe, expect, it } from 'vitest';
import { makeJD } from '@/core/time';
import { perihelionState, stateToElements, type CometaryElements } from './elements';
import { propagateUniversal, stumpff } from './universal';

const MU = 1.32712440041279419e11; // Sun, km³/s²
const AU = 149_597_870.7;

/** Reference: perifocal position at time t after perihelion via the classical anomalies. */
function reference(q: number, e: number, t: number, mu: number): [number, number] {
  let nu: number;
  if (Math.abs(e - 1) < 1e-15) {
    // Barker: D + D³/3 = B with B = t·√(μ/(2q³)), D = tan(ν/2). Cardano for D³ + 3D − 3B = 0:
    // D = y − 1/y with y = ∛(w + √(w² + 1)), w = 3B/2.
    const w = 1.5 * t * Math.sqrt(mu / (2 * q * q * q));
    const y = Math.cbrt(w + Math.sqrt(w * w + 1));
    nu = 2 * Math.atan(y - 1 / y);
  } else if (e < 1) {
    const a = q / (1 - e);
    const m = Math.sqrt(mu / a ** 3) * t;
    let E = e < 0.8 ? m : Math.PI * Math.sign(m || 1) + m;
    for (let i = 0; i < 200; i++) {
      const d = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-16 * Math.max(1, Math.abs(E))) break;
    }
    nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  } else {
    const a = q / (e - 1);
    const m = Math.sqrt(mu / a ** 3) * t;
    let H = Math.asinh(m / e);
    for (let i = 0; i < 200; i++) {
      const d = (e * Math.sinh(H) - H - m) / (e * Math.cosh(H) - 1);
      H -= d;
      if (Math.abs(d) < 1e-16 * Math.max(1, Math.abs(H))) break;
    }
    nu = 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2));
  }
  const r = (q * (1 + e)) / (1 + e * Math.cos(nu));
  return [r * Math.cos(nu), r * Math.sin(nu)];
}

/** Planar orbit in the x–y plane starting at perihelion on +x. */
function periState(q: number, e: number, mu: number): Float64Array {
  return Float64Array.of(q, 0, 0, 0, Math.sqrt((mu * (1 + e)) / q), 0);
}

const energy = (s: ArrayLike<number>, mu: number) =>
  (s[3]! ** 2 + s[4]! ** 2 + s[5]! ** 2) / 2 - mu / Math.hypot(s[0]!, s[1]!, s[2]!);
const angMom = (s: ArrayLike<number>) => [
  s[1]! * s[5]! - s[2]! * s[4]!,
  s[2]! * s[3]! - s[0]! * s[5]!,
  s[0]! * s[4]! - s[1]! * s[3]!,
];

describe('Stumpff functions', () => {
  it('series and closed forms agree across the switch at |z| = 1', () => {
    for (const z of [1 - 1e-12, 1, 1 + 1e-12, -1 + 1e-12, -1, -1 - 1e-12]) {
      const a = stumpff(z);
      const sz = Math.sqrt(Math.abs(z));
      const c = z > 0 ? (1 - Math.cos(sz)) / z : (Math.cosh(sz) - 1) / -z;
      const s = z > 0 ? (sz - Math.sin(sz)) / sz ** 3 : (Math.sinh(sz) - sz) / sz ** 3;
      expect(Math.abs(a.c - c) / c).toBeLessThan(1e-14);
      expect(Math.abs(a.s - s) / s).toBeLessThan(1e-14);
    }
  });

  it('has the right limits at z = 0', () => {
    expect(stumpff(0)).toEqual({ c: 0.5, s: 1 / 6 });
  });
});

describe('universal-variable propagation', () => {
  const cases: [string, number, number][] = [
    ['circular', 1 * AU, 0],
    ['Earth-like', 0.983 * AU, 0.0167],
    ['Ceres-like', 2.55 * AU, 0.08],
    ['Halley-like', 0.587 * AU, 0.967],
    ['near-parabolic (Hale–Bopp)', 0.914 * AU, 0.995],
    ['parabolic', 1 * AU, 1],
    ['ʻOumuamua-like', 0.256 * AU, 1.2],
    ['2I/Borisov-like', 2.0 * AU, 3.36],
    ['3I/ATLAS-like', 1.356 * AU, 6.14],
  ];
  const DAY = 86400;
  const spans = [-3650, -400, -37.5, -1, 1e-6, 0.5, 17, 365.25, 4000, 30000].map((d) => d * DAY);

  it.each(cases)('%s: matches the anomaly-based solution', (_n, q, e) => {
    const s0 = periState(q, e, MU);
    const out = new Float64Array(6);
    for (const dt of spans) {
      propagateUniversal(s0, dt, MU, out);
      const [x, y] = reference(q, e, dt, MU);
      const r = Math.hypot(x, y);
      // 1e-11 relative: a few metres at 1 AU, well below every tier's error.
      expect(Math.hypot(out[0]! - x, out[1]! - y) / r, `dt=${dt / DAY} d`).toBeLessThan(1e-11);
      expect(Math.abs(out[2]!)).toBe(0);
    }
  });

  it.each(cases)('%s: conserves energy and angular momentum, and runs backwards', (_n, q, e) => {
    // A tilted orbit so all three axes are exercised.
    const el: CometaryElements = {
      qKm: q,
      e,
      i: 0.7,
      node: 2.1,
      peri: 4.0,
      tp: makeJD(2451545),
      mu: MU,
    };
    const s0 = perihelionState(el);
    const e0 = energy(s0, MU);
    const h0 = angMom(s0);
    const fwd = new Float64Array(6);
    const back = new Float64Array(6);
    // Arcs of ~80 revolutions or far out on a hyperbola lose a few digits to cancellation in
    // the f, g functions; 1e-9 relative is ~0.15 km at 1 AU, orders of magnitude below the
    // K tier's physical (perturbation) error.
    for (const dt of spans) {
      propagateUniversal(s0, dt, MU, fwd);
      const dE = Math.abs(energy(fwd, MU) - e0) / Math.max(Math.abs(e0), MU / q);
      expect(dE).toBeLessThan(1e-12);
      const h = angMom(fwd);
      expect(
        Math.hypot(h[0]! - h0[0]!, h[1]! - h0[1]!, h[2]! - h0[2]!) / Math.hypot(...h0),
      ).toBeLessThan(1e-11);
      propagateUniversal(fwd, -dt, MU, back);
      expect(Math.hypot(back[0]! - s0[0]!, back[1]! - s0[1]!, back[2]! - s0[2]!) / q).toBeLessThan(
        1e-9,
      );
    }
  });

  it('converges in few iterations for typical steps', () => {
    const s0 = periState(1.356 * AU, 6.14, MU);
    const out = new Float64Array(6);
    expect(propagateUniversal(s0, 365 * DAY, MU, out)).toBeLessThan(12);
  });

  it('allows out to alias the input state', () => {
    const s = periState(1 * AU, 0.3, MU);
    const copy = Float64Array.from(s);
    const out = new Float64Array(6);
    propagateUniversal(copy, 1e6, MU, out);
    propagateUniversal(s, 1e6, MU, s);
    expect(Array.from(s)).toEqual(Array.from(out));
  });
});

describe('element conversions', () => {
  it.each([0.05, 0.6, 0.999, 1, 1.5, 6.14])(
    'cometary → state → elements round trip (e = %s)',
    (e) => {
      const el: CometaryElements = {
        qKm: 1.3 * AU,
        e,
        i: 2.9,
        node: 5.6,
        peri: 2.2,
        tp: makeJD(2460977.98),
        mu: MU,
      };
      const out = new Float64Array(6);
      propagateUniversal(perihelionState(el), 86400 * 40, MU, out);
      const back = stateToElements(out, MU);
      expect(Math.abs(back.qKm - el.qKm) / el.qKm).toBeLessThan(1e-11);
      expect(Math.abs(back.e - e)).toBeLessThan(1e-11);
      expect(Math.abs(back.i - el.i)).toBeLessThan(1e-11);
      expect(Math.abs(back.node - el.node)).toBeLessThan(1e-11);
      expect(Math.abs(back.peri - el.peri)).toBeLessThan(1e-9);
      expect(Math.abs(back.sincePeriS - 86400 * 40)).toBeLessThan(1e-3);
    },
  );
});
