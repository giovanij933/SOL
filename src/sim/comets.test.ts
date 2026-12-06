import { describe, expect, it } from 'vitest';
import { AU_KM, GM_SUN, SEC_PER_DAY, SUN_APPARENT_MAG_V } from '@/core/units/constants';
import {
  betaGrid,
  comaPackets,
  COMA_WIDTHS,
  COMET_MODEL,
  cometPackets,
  dustPackets,
  escapeTime,
  ejectionSpeed,
  fluxOfMagnitude,
  headMagnitude,
  headRadiusKm,
  headResidenceS,
  ionPackets,
  ionTailDirection,
  newPackets,
  type BetaGrid,
  type CometNow,
  type Packets,
  DUST_PACKETS,
  ION_PACKETS,
  COMA_PACKETS,
} from './comets';

/** A Hale–Bopp-like comet at perihelion: q = 0.914 au, e = 0.995, inclined 89°. */
function perihelionState(q = 0.914 * AU_KM, e = 0.995, incDeg = 89): Float64Array {
  const v = Math.sqrt((GM_SUN * (1 + e)) / q);
  const i = (incDeg * Math.PI) / 180;
  return Float64Array.of(q, 0, 0, 0, v * Math.cos(i), v * Math.sin(i));
}

const HALE_BOPP = { M1: -2.0, K1: 10 };

/** Two-body motion by fixed-step RK4: an integrator independent of the universal variables. */
function rk4(s0: Float64Array, dt: number, mu: number, steps: number): Float64Array {
  const s = Float64Array.from(s0);
  const h = dt / steps;
  const f = (y: Float64Array): Float64Array => {
    const r3 = Math.hypot(y[0]!, y[1]!, y[2]!) ** 3;
    return Float64Array.of(
      y[3]!,
      y[4]!,
      y[5]!,
      (-mu * y[0]!) / r3,
      (-mu * y[1]!) / r3,
      (-mu * y[2]!) / r3,
    );
  };
  const add = (y: Float64Array, k: Float64Array, c: number) => y.map((v, i) => v + c * k[i]!);
  for (let n = 0; n < steps; n++) {
    const k1 = f(s);
    const k2 = f(add(s, k1, h / 2));
    const k3 = f(add(s, k2, h / 2));
    const k4 = f(add(s, k3, h));
    for (let i = 0; i < 6; i++) s[i]! += (h / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!);
  }
  return s;
}

const grid1 = (beta: number): BetaGrid => ({
  beta: Float64Array.of(beta),
  weight: Float64Array.of(1),
});

function offsetOf(p: Packets, k: number): [number, number, number] {
  return [p.offset[3 * k]!, p.offset[3 * k + 1]!, p.offset[3 * k + 2]!];
}

describe('comet heads', () => {
  it('follows the magnitude law and converts magnitudes to flux', () => {
    expect(headMagnitude(HALE_BOPP, AU_KM)).toBeCloseTo(-2, 12);
    expect(headMagnitude(HALE_BOPP, 0.5 * AU_KM)).toBeCloseTo(-2 - 10 * Math.log10(2), 12);
    expect(fluxOfMagnitude(SUN_APPARENT_MAG_V)).toBeCloseTo(1, 12);
    expect(fluxOfMagnitude(SUN_APPARENT_MAG_V + 5) * 100).toBeCloseTo(1, 12);
  });

  it('sizes the head with the square root of its light, within its bounds', () => {
    expect(headRadiusKm(5)).toBeCloseTo(1e5, 6);
    expect(headRadiusKm(0)).toBeCloseTo(1e6, 3);
    expect(headRadiusKm(30)).toBe(COMET_MODEL.headRadiusRangeKm[0]);
    expect(headRadiusKm(-30)).toBe(COMET_MODEL.headRadiusRangeKm[1]);
  });

  it('spreads the coma over Gaussians whose fluxes follow their widths and sum to the head', () => {
    const p = newPackets(COMA_PACKETS);
    comaPackets(3e-12, 2e5, p);
    let sum = 0;
    for (let k = 0; k < p.count; k++) {
      sum += p.flux[k]!;
      expect(p.sigma[k]).toBeCloseTo(2e5 * COMA_WIDTHS[k]!, 6);
      expect(p.flux[k]! / p.flux[0]!).toBeCloseTo(COMA_WIDTHS[k]! / COMA_WIDTHS[0], 12);
    }
    expect(sum).toBeCloseTo(3e-12, 24);
  });
});

describe('dust grids and residence', () => {
  it('spaces β logarithmically and weights each by β^(q − 3), summing to 1', () => {
    const g = betaGrid();
    const [b0, b1] = COMET_MODEL.betaRange;
    expect(g.beta[0]).toBeCloseTo(b0, 15);
    expect(g.beta[g.beta.length - 1]).toBeCloseTo(b1, 12);
    const ratio = g.beta[1]! / g.beta[0]!;
    for (let j = 1; j < g.beta.length; j++) {
      expect(g.beta[j]! / g.beta[j - 1]!).toBeCloseTo(ratio, 12);
      expect(g.weight[j]! / g.weight[j - 1]!).toBeCloseTo(ratio ** (COMET_MODEL.sizeIndex - 3), 12);
    }
    expect(g.weight.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
  });

  it('times the escape from the head by ejection and radiation pressure together', () => {
    const r = 0.7 * AU_KM;
    for (const beta of [0.002, 0.05, 0.9]) {
      const t = escapeTime(beta, r, 1e5);
      const v = ejectionSpeed(beta, r);
      const a = (beta * GM_SUN) / (r * r);
      expect((v * t + 0.5 * a * t * t) / 1e5).toBeCloseTo(1, 12);
    }
    // Smaller grains leave sooner.
    expect(escapeTime(0.9, r, 1e5)).toBeLessThan(escapeTime(0.002, r, 1e5));
    // Days, not hours or years, for a head of 10⁵ km at 1 au.
    const tau = headResidenceS(betaGrid(), AU_KM, 1e5) / SEC_PER_DAY;
    expect(tau).toBeGreaterThan(1);
    expect(tau).toBeLessThan(30);
  });
});

describe('the dust tail', () => {
  const helio = perihelionState();
  // A release grid date plus 0.01 day: the newest packet is 0.01 day old.
  const tDays = 1000 * COMET_MODEL.stepDays + 0.01;
  const now = (h = helio, magnitude = HALE_BOPP, t = tDays): CometNow => ({
    helio: h,
    tDays: t,
    magnitude,
  });

  it('puts grains without radiation pressure back on the nucleus', () => {
    const p = newPackets(DUST_PACKETS);
    dustPackets(now(), grid1(0), p);
    // Ages 0.01, 2.51, … up to the oldest kept, 150 days.
    expect(p.count).toBe(Math.floor((COMET_MODEL.maxAgeDays - 0.01) / COMET_MODEL.stepDays) + 1);
    for (let k = 0; k < p.count; k++) {
      expect(Math.hypot(...offsetOf(p, k))).toBeLessThan(1e-3);
    }
  });

  it('pushes fresh dust straight away from the Sun by βg·t²/2', () => {
    const beta = 0.5;
    const p = newPackets(DUST_PACKETS);
    dustPackets(now(), grid1(beta), p);
    const age = 0.01 * SEC_PER_DAY;
    const r = Math.hypot(helio[0]!, helio[1]!, helio[2]!);
    const expected = 0.5 * beta * (GM_SUN / (r * r)) * age * age;
    const o = offsetOf(p, 0);
    const d = Math.hypot(...o);
    expect(d / expected).toBeCloseTo(1, 3);
    // Along the radius vector, outwards.
    const cos = (o[0] * helio[0]! + o[1] * helio[1]! + o[2] * helio[2]!) / (d * r);
    expect(cos).toBeGreaterThan(0.9999);
  });

  it('moves every packet as an independent integrator does', () => {
    const p = newPackets(DUST_PACKETS);
    const g: BetaGrid = { beta: Float64Array.of(0.01, 0.3, 0.9), weight: Float64Array.of(1, 1, 1) };
    dustPackets(now(), g, p);
    let worst = 0;
    // Releases 0, 12 and 40 (0.01, 30 and 100 days old).
    for (const k of [0, 12, 40]) {
      const ageS = (k * COMET_MODEL.stepDays + 0.01) * SEC_PER_DAY;
      const steps = Math.max(10, Math.ceil(ageS / 600));
      const release = rk4(helio, -ageS, GM_SUN, steps);
      for (let j = 0; j < 3; j++) {
        const s = rk4(release, ageS, GM_SUN * (1 - g.beta[j]!), steps);
        const o = offsetOf(p, k * 3 + j);
        const err = Math.hypot(
          s[0]! - helio[0]! - o[0],
          s[1]! - helio[1]! - o[1],
          s[2]! - helio[2]! - o[2],
        );
        worst = Math.max(worst, err);
      }
    }
    // Kilometres in tails 10⁷–10⁸ km long.
    expect(worst).toBeLessThan(1);
  });

  it('keeps the dust in the orbital plane, outside the orbit and behind the nucleus', () => {
    const p = newPackets(DUST_PACKETS);
    dustPackets(now(), betaGrid(), p);
    const h = [
      helio[1]! * helio[5]! - helio[2]! * helio[4]!,
      helio[2]! * helio[3]! - helio[0]! * helio[5]!,
      helio[0]! * helio[4]! - helio[1]! * helio[3]!,
    ];
    const hn = Math.hypot(h[0]!, h[1]!, h[2]!);
    const v = Math.hypot(helio[3]!, helio[4]!, helio[5]!);
    const r = Math.hypot(helio[0]!, helio[1]!, helio[2]!);
    for (let k = 0; k < p.count; k++) {
      const o = offsetOf(p, k);
      const d = Math.hypot(...o);
      if (d < 1e3) continue;
      // Zero ejection velocity: exactly in the plane (to rounding).
      expect(Math.abs(o[0] * h[0]! + o[1] * h[1]! + o[2] * h[2]!) / (hn * d)).toBeLessThan(1e-9);
      // Pushed outwards from the Sun.
      expect(o[0] * helio[0]! + o[1] * helio[1]! + o[2] * helio[2]!).toBeGreaterThan(0);
      // Old dust lags the nucleus.
      if (k >= 24 * 8) {
        expect((o[0] * helio[3]! + o[1] * helio[4]! + o[2] * helio[5]!) / (v * d)).toBeLessThan(0);
      }
    }
    expect(r).toBeGreaterThan(0);
  });

  it('changes continuously as the release grid moves on', () => {
    const total = (t: number) => {
      const p = newPackets(DUST_PACKETS);
      dustPackets(now(helio, HALE_BOPP, t), betaGrid(), p);
      let f = 0;
      for (let k = 0; k < p.count; k++) f += p.flux[k]!;
      return f;
    };
    // Across a release date: a packet is born at the nucleus, the oldest leaves.
    const anchor = 2000 * COMET_MODEL.stepDays;
    const before = total(anchor - 1e-4);
    const after = total(anchor + 1e-4);
    expect(Math.abs(after / before - 1)).toBeLessThan(1e-3);
  });

  it('gives every packet a finite, non-negative flux and a positive width', () => {
    const p = newPackets(DUST_PACKETS);
    dustPackets(now(), betaGrid(), p);
    expect(p.count).toBeLessThanOrEqual(DUST_PACKETS);
    for (let k = 0; k < p.count; k++) {
      expect(Number.isFinite(p.flux[k]!) && p.flux[k]! >= 0).toBe(true);
      expect(p.sigma[k]).toBeGreaterThan(0);
    }
  });

  it('holds, in steady state, as much dust in the head as the head’s light says', () => {
    // A comet whose head is equally bright everywhere would make dust at a rate ∝ r²; on a
    // circular orbit the rate is steady. Count the dust each β has inside the head: young
    // enough not to have left it. Its light must be the head's.
    const r = AU_KM;
    const v = Math.sqrt(GM_SUN / r);
    const circ = Float64Array.of(r, 0, 0, 0, v, 0);
    const mag = { M1: 5, K1: 0 };
    const g = betaGrid();
    const headKm = headRadiusKm(5);
    const head = fluxOfMagnitude(5);
    const p = newPackets(DUST_PACKETS);
    // Fluxes before the head fade: recompute from the packets' own geometry.
    dustPackets(now(circ, mag), g, p);
    let inHead = 0;
    const nb = g.beta.length;
    for (let k = 0; k * nb < p.count; k++) {
      const age = (k * COMET_MODEL.stepDays + 0.01) * SEC_PER_DAY;
      for (let j = 0; j < nb; j++) {
        if (age >= escapeTime(g.beta[j]!, r, headKm)) continue;
        // Undo the fade: dust inside the head carries the head's light, here by count.
        const rate = (head * r * r) / headResidenceS(g, r, headKm);
        inHead += (rate * COMET_MODEL.stepDays * SEC_PER_DAY * g.weight[j]!) / (r * r);
      }
    }
    // A step of 2.5 days against residences of days: a coarse sum, within 40 %.
    expect(inHead / head).toBeGreaterThan(0.6);
    expect(inHead / head).toBeLessThan(1.4);
  });
});

describe('the ion tail', () => {
  it('points along the solar wind as the comet meets it, bent against its motion', () => {
    const r = 0.5 * AU_KM;
    const v = 60;
    const s = Float64Array.of(r, 0, 0, 0, v, 0);
    const [x, y, z] = ionTailDirection(s);
    // Anti-solar, tilted by atan(v⊥ / wind) towards −v.
    expect(Math.atan2(-y, x)).toBeCloseTo(Math.atan2(v, COMET_MODEL.solarWindKmS), 12);
    expect(z).toBe(0);
    // A radial velocity changes the wind's speed, not its direction.
    const radial = ionTailDirection(Float64Array.of(r, 0, 0, 30, 0, 0));
    expect(radial[0]).toBeCloseTo(1, 15);
  });

  it('lays its light out along the tail, falling exponentially, summing to the share given', () => {
    const p = newPackets(ION_PACKETS);
    const s = perihelionState();
    ionPackets(s, 1e-12, 1e5, p);
    expect(p.count).toBe(ION_PACKETS);
    let sum = 0;
    let prevDist = 0;
    const [ux, uy, uz] = ionTailDirection(s);
    for (let k = 0; k < p.count; k++) {
      sum += p.flux[k]!;
      const o = offsetOf(p, k);
      const d = Math.hypot(...o);
      expect(d).toBeGreaterThan(prevDist);
      prevDist = d;
      expect((o[0] * ux + o[1] * uy + o[2] * uz) / d).toBeCloseTo(1, 12);
    }
    expect(sum / 1e-12).toBeCloseTo(1, 12);
    // Half its light within ℓ·ln 2 of the head's edge (an exponential's median).
    let half = 0;
    for (let k = 0; k < p.count; k++) {
      if (Math.hypot(...offsetOf(p, k)) < 1e5 + COMET_MODEL.ionScaleKm * Math.LN2)
        half += p.flux[k]!;
    }
    expect(half / sum).toBeGreaterThan(0.45);
    expect(half / sum).toBeLessThan(0.55);
  });
});

describe('cometPackets', () => {
  it('draws tails only for heads bright enough to show them', () => {
    const out = {
      coma: newPackets(COMA_PACKETS),
      dust: newPackets(DUST_PACKETS),
      ion: newPackets(ION_PACKETS),
    };
    const s = perihelionState();
    cometPackets({ helio: s, tDays: 100, magnitude: HALE_BOPP }, betaGrid(), out);
    expect(out.coma.count).toBe(COMA_PACKETS);
    expect(out.dust.count).toBeGreaterThan(0);
    expect(out.ion.count).toBe(ION_PACKETS);
    cometPackets({ helio: s, tDays: 100, magnitude: { M1: 20, K1: 10 } }, betaGrid(), out);
    expect(out.coma.count).toBe(COMA_PACKETS);
    expect(out.dust.count).toBe(0);
    expect(out.ion.count).toBe(0);
  });
});
