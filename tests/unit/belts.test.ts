/**
 * The belt data as shipped and as the twin reads it: the reference fixture's encoded orbits
 * against its unquantised elements, the twin against the K tier's universal-variable
 * propagator, and the tier files' framing.
 */
import { describe, expect, it } from 'vitest';
import {
  ANGLE_STEP,
  BELT_CLASSES,
  BELT_K,
  beltElements,
  beltPosition,
  KEPLER_STEPS,
  splitDays,
  type BeltOrbits,
} from '@/core/belts';
import { icrfToEcliptic } from '@/core/frames/ecliptic';
import { DEG, wrapPi } from '@/core/math/angles';
import { sinCos32 } from '@/core/math/sinCos32';
import { makeJD } from '@/core/time';
import { AU_KM, GM_SUN } from '@/core/units/constants';
import { fromMeanAnomaly, perihelionState } from '@/ephemeris/kepler/elements';
import { propagateUniversal } from '@/ephemeris/kepler/universal';
import { referenceOrbits, shippedTier } from '../helpers/belts';

const wrap = (x: number) => Math.abs(wrapPi(x));

describe('belt reference orbits', () => {
  const { ref, orbits } = referenceOrbits();

  it('decode to the MPC’s elements within one quantisation step', () => {
    expect(orbits.count).toBe(ref.ids.length);
    expect(orbits.epoch.jd1 + orbits.epoch.jd2).toBe(ref.epochJdTt);
    ref.elements.forEach((raw, k) => {
      const el = beltElements(orbits, k);
      expect(el.aAu).toBe(Math.fround(raw.aAu));
      expect(Math.abs(el.e - raw.e)).toBeLessThanOrEqual(0.5 / 65535);
      expect(Math.abs(el.i - raw.iDeg * DEG)).toBeLessThanOrEqual((0.5 * Math.PI) / 65535);
      expect(wrap(el.node - raw.nodeDeg * DEG)).toBeLessThanOrEqual(ANGLE_STEP / 2 + 1e-12);
      expect(wrap(el.peri - raw.periDeg * DEG)).toBeLessThanOrEqual(ANGLE_STEP / 2 + 1e-12);
      expect(wrap(el.m0 - raw.mDeg * DEG)).toBeLessThanOrEqual(ANGLE_STEP / 2 + 1e-12);
      expect(Math.abs(el.h - raw.h)).toBeLessThanOrEqual(1 / 16);
      expect(BELT_CLASSES[el.cls]).toBe(ref.classes[k]);
    });
    expect(ref.classes).toEqual([
      'main-belt',
      'main-belt',
      'main-belt',
      'main-belt',
      'near-earth',
      'trans-neptunian',
    ]);
  });

  it('the twin agrees with the K tier’s propagator from the same elements, 1900–2100', () => {
    const epoch = makeJD(ref.epochJdTt);
    const out = new Float64Array(6);
    let worst = 0;
    for (let k = 0; k < orbits.count; k++) {
      const el = beltElements(orbits, k);
      const kt = fromMeanAnomaly({
        aKm: el.aAu * AU_KM,
        e: el.e,
        i: el.i,
        node: el.node,
        peri: el.peri,
        meanAnomaly: el.m0,
        epoch,
        mu: GM_SUN,
      });
      const s0 = perihelionState(kt);
      const sinceTp = (epoch.jd1 - kt.tp.jd1 + (epoch.jd2 - kt.tp.jd2)) * 86400;
      for (let days = -41_300; days <= 31_800; days += 997) {
        propagateUniversal(s0, sinceTp + days * 86400, GM_SUN, out);
        const want = icrfToEcliptic([out[0]!, out[1]!, out[2]!]);
        const got = beltPosition(el, days).map((v) => v * AU_KM);
        const err = Math.hypot(got[0]! - want[0], got[1]! - want[1], got[2]! - want[2]);
        worst = Math.max(worst, err / Math.hypot(...want));
      }
    }
    // Two exact solutions of one orbit: rounding only.
    expect(worst).toBeLessThan(1e-10);
  });
});

describe('shipped belt tiers', () => {
  it('hold their counts, one epoch and the brightest first', () => {
    let lastH = -Infinity;
    for (const [k, count] of [
      [0, 30_000],
      [1, 120_000],
    ] as const) {
      const b = shippedTier(k);
      expect(b.count).toBe(count);
      // The MPC's standard epoch, the reference orbits' too (they come from the same file).
      expect(b.epoch.jd1 + b.epoch.jd2).toBe(referenceOrbits().ref.epochJdTt);
      let sorted = true;
      for (let j = 0; j < b.count; j++) {
        const el = beltElements(b, j);
        if (el.h < lastH) sorted = false;
        lastH = el.h;
        if (!(el.aAu > 0 && el.e < 0.995 && el.cls < BELT_CLASSES.length)) {
          throw new Error(`orbit ${j} of tier ${k} is out of range`);
        }
      }
      expect(sorted).toBe(true);
    }
  });
});

const f = Math.fround;
const TAU32 = f(2 * Math.PI);
const TURN32 = f((65535 / 65536) * 2 * Math.PI);
const PI32 = f(Math.PI);
const K32 = f(BELT_K);

/**
 * The vertex shader's arithmetic (render/belts.ts, centreNode), operation for operation, in
 * float32: heliocentric ecliptic au. A unit attribute is u/65535 rounded; the cube root
 * stands for the GPU's pow (the Newton steps absorb its error).
 */
function shaderF32(b: BeltOrbits, k: number, days: number): [number, number, number] {
  const unorm = (u: number) => f(u / 65535);
  const a = b.a[k]!;
  const e = unorm(b.elements[4 * k]!);
  const inc = f(unorm(b.elements[4 * k + 1]!) * PI32);
  const node = f(unorm(b.elements[4 * k + 2]!) * TURN32);
  const peri = f(unorm(b.elements[4 * k + 3]!) * TURN32);
  const [hi, lo] = splitDays(days).map(f) as [number, number];
  const n = f(K32 / f(a * f(Math.sqrt(a))));
  const uM = Math.round(f(unorm(b.anomalyStyle[2 * k]!) * 65535));
  const m0 = f((uM >= 32768 ? uM - 65536 : uM) * f(ANGLE_STEP));
  const whole = f(n * hi);
  const wrapped = f(whole - f(Math.round(f(whole / TAU32)) * TAU32));
  let M = f(f(m0 + wrapped) + f(n * lo));
  M = f(M - f(Math.round(f(M / TAU32)) * TAU32));
  const den = f(f(e * 4) + 0.5);
  const alpha = f(f(1 - e) / den);
  const beta = f(f(M * 0.5) / den);
  const sb = beta >= 0 ? 1 : -1;
  const z3 = f(beta + f(sb * f(Math.sqrt(f(f(beta * beta) + f(f(alpha * alpha) * alpha))))));
  const z = Math.sign(z3) * f(Math.cbrt(Math.abs(z3)));
  const s0 = f(z - f(alpha / z));
  const s0sq = f(s0 * s0);
  const s = f(s0 - f(f(f(f(s0sq * s0sq) * s0) * f(0.078)) / f(e + 1)));
  let E = f(M + f(e * f(f(s * 3) - f(f(f(s * s) * s) * 4))));
  for (let j = 0; j < KEPLER_STEPS; j++) {
    const [sE, cE] = sinCos32(E);
    E = f(E - f(f(f(E - f(e * sE)) - M) / f(1 - f(e * cE))));
  }
  const [sE, cE] = sinCos32(E);
  const x = f(a * f(cE - e));
  const y = f(f(a * f(Math.sqrt(f(1 - f(e * e))))) * sE);
  const [sO, cO] = sinCos32(node);
  const [sw, cw] = sinCos32(peri);
  const [si, ci] = sinCos32(inc);
  return [
    f(f(x * f(f(cO * cw) - f(f(sO * sw) * ci))) - f(y * f(f(cO * sw) + f(f(sO * cw) * ci)))),
    f(f(x * f(f(sO * cw) + f(f(cO * sw) * ci))) + f(y * f(f(f(cO * cw) * ci) - f(sO * sw)))),
    f(f(x * f(sw * si)) + f(y * f(cw * si))),
  ];
}

describe('the float32 shader against its float64 twin (ADR-0012)', () => {
  /**
   * Measured once over every shipped orbit at these six dates: 48 068 km at most, a detached
   * object on a 2,660 au orbit with e = 0.986, in 2050; 20 594 km for the main belt (1900).
   * At 2026-12, half a year from the epoch: 629 km for the main belt, 18 811 km for the
   * trans-Neptunian objects. Before the mean anomaly was carried in [−π, π]: 206 000 km
   * (Sedna near perihelion). The test takes every orbit beyond 30 au, where the worst are,
   * and a sample of the others.
   */
  const DATES = [2415020.5, 2433282.5, 2451544.5, 2461380.5, 2469807.5, 2488068.5];

  it('keeps the dots within 60 000 km of the twin, 1900–2100', () => {
    let worst = 0;
    for (const [tierK, stride] of [
      [0, 3],
      [1, 15],
    ] as const) {
      const b = shippedTier(tierK);
      const epoch = b.epoch.jd1 + b.epoch.jd2;
      for (const jd of DATES) {
        for (let k = 0; k < b.count; k++) {
          if (k % stride !== 0 && !(b.a[k]! > 30)) continue;
          const g = shaderF32(b, k, jd - epoch);
          const t = beltPosition(beltElements(b, k), jd - epoch);
          worst = Math.max(worst, Math.hypot(g[0] - t[0], g[1] - t[1], g[2] - t[2]) * AU_KM);
        }
      }
    }
    expect(worst).toBeLessThan(60_000);
  });
});
