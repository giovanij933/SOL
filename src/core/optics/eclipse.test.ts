import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { makeAtmosphere, opticalDepthToSpace } from './atmosphere';
import {
  circleOverlap,
  coveredHalfAngle,
  ellipsoidVisibleFraction,
  SUN_LIMB_DARKENING,
  sunPastAtmosphere,
  sunVisibleFraction,
  uniformVisibleFraction,
} from './eclipse';

/** A small, deterministic pseudo-random sequence (mulberry32). */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Limb-darkened brightness at distance r from the centre of a disk of radius a. */
function brightness(r: number, a: number, [u1, u2] = SUN_LIMB_DARKENING): number {
  if (r >= a) return 0;
  const mu = Math.sqrt(1 - (r / a) ** 2);
  return 1 - u1 * (1 - mu) - u2 * (1 - mu) ** 2;
}

/** Brute force: the visible light on an n × n grid over the Sun's disk. */
function gridVisibleFraction(a: number, b: number, d: number, n = 1200, ld = SUN_LIMB_DARKENING) {
  let total = 0;
  let seen = 0;
  for (let j = 0; j < n; j++) {
    const y = a * ((2 * (j + 0.5)) / n - 1);
    for (let i = 0; i < n; i++) {
      const x = a * ((2 * (i + 0.5)) / n - 1);
      const w = brightness(Math.hypot(x, y), a, ld);
      if (w <= 0) continue;
      total += w;
      if (Math.hypot(x - d, y) >= b) seen += w;
    }
  }
  return seen / total;
}

describe('circle overlap', () => {
  it('is zero apart, the smaller disk when one contains the other', () => {
    expect(circleOverlap(1, 2, 3)).toBe(0);
    expect(circleOverlap(1, 2, 3.5)).toBe(0);
    expect(circleOverlap(1, 3, 1.5)).toBeCloseTo(Math.PI, 12);
    expect(circleOverlap(3, 1, 0)).toBeCloseTo(Math.PI, 12);
  });

  it('two unit circles a radius apart overlap by 2π/3 − √3/2', () => {
    expect(circleOverlap(1, 1, 1)).toBeCloseTo((2 * Math.PI) / 3 - Math.sqrt(3) / 2, 12);
  });

  it('is symmetric and matches a Monte Carlo estimate', () => {
    const rnd = random(7);
    for (let k = 0; k < 20; k++) {
      const a = 0.2 + rnd();
      const b = 0.2 + rnd();
      const d = (a + b) * rnd();
      expect(circleOverlap(a, b, d)).toBeCloseTo(circleOverlap(b, a, d), 12);
      // Points uniform in the square around the first circle.
      let hits = 0;
      const n = 200_000;
      for (let i = 0; i < n; i++) {
        const x = a * (2 * rnd() - 1);
        const y = a * (2 * rnd() - 1);
        if (x * x + y * y < a * a && (x - d) ** 2 + y * y < b * b) hits++;
      }
      const mc = (hits / n) * 4 * a * a;
      expect(Math.abs(circleOverlap(a, b, d) - mc)).toBeLessThan(0.01 * Math.PI * a * a);
    }
  });
});

describe('the visible fraction of the Sun', () => {
  const a = 0.00465; // the Sun from 1 au

  it('is 1 with nothing in front, 0 in totality, the annulus in an annular eclipse', () => {
    expect(sunVisibleFraction(a, 0.9 * a, 2 * a)).toBe(1);
    expect(sunVisibleFraction(a, 1.05 * a, 0.02 * a)).toBe(0);
    // Uniform disk: 1 − (b/a)².
    expect(uniformVisibleFraction(a, 0.5 * a, 0)).toBeCloseTo(0.75, 12);
  });

  it('without limb darkening, agrees with the exact uniform-disk overlap', () => {
    let worst = 0;
    for (const bRatio of [0.1, 0.5, 0.97, 1, 1.03, 3, 200]) {
      for (let k = 0; k <= 40; k++) {
        const b = bRatio * a;
        const d = ((a + b) * k) / 40;
        const err = Math.abs(sunVisibleFraction(a, b, d, [0, 0]) - uniformVisibleFraction(a, b, d));
        worst = Math.max(worst, err);
      }
    }
    // Measured: 3.9·10⁻⁴, near-grazing (b = 0.97a, d = 0.93a).
    expect(worst).toBeLessThan(5e-4);
  });

  it('with limb darkening, agrees with brute-force integration over the disk', () => {
    for (const [b, d] of [
      [0.5 * a, 0], // centred, annular: the bright centre is gone
      [0.5 * a, 0.7 * a],
      [1.02 * a, 0.5 * a], // the Moon, half-way to totality
      [1.02 * a, 1.9 * a], // first contact just past
      [50 * a, 50.3 * a], // a planet's limb, a large disk's edge
    ] as const) {
      const got = sunVisibleFraction(a, b, d);
      const want = gridVisibleFraction(a, b, d);
      expect(Math.abs(got - want), `b ${b / a}a, d ${d / a}a`).toBeLessThan(2e-3);
    }
  });

  it('a centred occulter takes more light than area: the centre is brightest', () => {
    const uniform = uniformVisibleFraction(a, 0.5 * a, 0);
    const darkened = sunVisibleFraction(a, 0.5 * a, 0);
    expect(darkened).toBeLessThan(uniform - 0.03);
  });

  it('the last crescent before totality is dimmer than its area: the limb is dark', () => {
    const b = 1.02 * a;
    const d = 0.1 * a;
    expect(sunVisibleFraction(a, b, d)).toBeLessThan(0.7 * uniformVisibleFraction(a, b, d));
    expect(sunVisibleFraction(a, b, d)).toBeGreaterThan(0);
  });

  it('grows steadily as the occulter moves off', () => {
    let last = -1;
    for (let k = 0; k <= 60; k++) {
      const v = sunVisibleFraction(a, 1.02 * a, (2.02 * a * k) / 60);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
    expect(last).toBe(1);
  });

  it('a planet’s limb through the Sun’s centre hides about half of it', () => {
    // Earth from 400 km: 70° in radius, its edge almost straight across the Sun.
    const b = (70 * Math.PI) / 180;
    expect(sunVisibleFraction(a, b, b)).toBeCloseTo(0.5, 2);
  });

  it('covered arcs: none, all, or the chord’s angle', () => {
    expect(coveredHalfAngle(1, 0.5, 3)).toBe(0); // the occulter is out of reach
    expect(coveredHalfAngle(1, 0.2, 0.1)).toBe(0); // the ring encircles it
    expect(coveredHalfAngle(0.5, 2, 1)).toBe(Math.PI); // the ring is inside it
    // A unit ring and a unit occulter at distance 1 cross at ±60°.
    expect(coveredHalfAngle(1, 1, 1)).toBeCloseTo(Math.PI / 3, 12);
  });
});

/** Whether the ray from `o` along `dir` meets the ellipsoid with semi-axes `radii`, ahead. */
function hits(o: Vec3, dir: Vec3, radii: Vec3): boolean {
  const p = [o[0] / radii[0], o[1] / radii[1], o[2] / radii[2]];
  const q = [dir[0] / radii[0], dir[1] / radii[1], dir[2] / radii[2]];
  const qq = q[0]! ** 2 + q[1]! ** 2 + q[2]! ** 2;
  const pq = p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
  const pp = p[0]! ** 2 + p[1]! ** 2 + p[2]! ** 2;
  const disc = pq * pq - qq * (pp - 1);
  return disc >= 0 && -pq - Math.sqrt(disc) > 0;
}

const unit = (v: number[]): Vec3 => {
  const n = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / n, v[1]! / n, v[2]! / n];
};

/** Brute force: rays through an n × n grid over the limb-darkened Sun, tested one by one. */
function rayCastVisibleFraction(o: Vec3, sun: Vec3, a: number, radii: Vec3, n = 400): number {
  // Two directions across the Sun's disk.
  const e1 = unit(Math.abs(sun[2]) < 0.9 ? [-sun[1], sun[0], 0] : [0, -sun[2], sun[1]]);
  const e2: Vec3 = [
    sun[1] * e1[2] - sun[2] * e1[1],
    sun[2] * e1[0] - sun[0] * e1[2],
    sun[0] * e1[1] - sun[1] * e1[0],
  ];
  let total = 0;
  let seen = 0;
  for (let j = 0; j < n; j++) {
    const y = a * ((2 * (j + 0.5)) / n - 1);
    for (let i = 0; i < n; i++) {
      const x = a * ((2 * (i + 0.5)) / n - 1);
      const w = brightness(Math.hypot(x, y), a);
      if (w <= 0) continue;
      total += w;
      const dir = unit([0, 1, 2].map((k) => sun[k]! + x * e1[k]! + y * e2[k]!));
      if (!hits(o, dir, radii)) seen += w;
    }
  }
  return seen / total;
}

describe('the visible fraction behind an ellipsoid', () => {
  it('is the flat-circle result for a sphere', () => {
    const a = 0.00465;
    const R = 6371;
    const o: Vec3 = [0, 0, 10 * R];
    for (const deg of [0, 5.6, 5.74, 5.8, 6, 30]) {
      const t = (deg * Math.PI) / 180;
      const sun: Vec3 = [Math.sin(t), 0, -Math.cos(t)];
      const want = sunVisibleFraction(a, Math.asin(0.1), t);
      expect(ellipsoidVisibleFraction(o, sun, a, [R, R, R]), `${deg}°`).toBeCloseTo(want, 12);
    }
  });

  it('matches ray casting at a flattened limb', () => {
    // A camera 2000 km above the equator, the Sun setting behind the pole (the axis ratio
    // stretches angles most there) and behind the equator. Measured: ≤ 6·10⁻⁴, the ray
    // casting's own grid error; without the stretch of the Sun's radius, 0.027 for Saturn.
    const a = 0.004;
    for (const radii of [
      [6378, 6378, 6357], // Earth: f = 0.0034
      [60268, 60268, 54364], // Saturn: f = 0.098
    ] as const) {
      const o: Vec3 = [radii[0] + 2000, 0, 0];
      const r = o[0];
      for (const plane of ['polar', 'equatorial'] as const) {
        // The limb's angle from the nadir in that plane: the tangent to the ellipse with
        // semi-axes radii[0] (towards the camera) and c.
        const c = plane === 'polar' ? radii[2] : radii[1];
        const limb = Math.atan2(c * Math.sqrt(1 - (radii[0] / r) ** 2), r - radii[0] ** 2 / r);
        for (const off of [-0.7, -0.3, 0, 0.4, 0.8]) {
          // The Sun near the limb: `off` Sun radii from it (+ above), in that plane.
          const t = limb + off * a;
          const sun: Vec3 =
            plane === 'polar' ? [-Math.cos(t), 0, Math.sin(t)] : [-Math.cos(t), Math.sin(t), 0];
          const got = ellipsoidVisibleFraction(o, sun, a, radii);
          const want = rayCastVisibleFraction(o, sun, a, radii);
          expect(Math.abs(got - want), `f ${radii[2] / radii[0]}, ${plane}, ${off}`).toBeLessThan(
            1e-3,
          );
        }
      }
    }
  });

  it('decides exactly whether the Sun’s centre is hidden', () => {
    const rnd = random(11);
    const radii: Vec3 = [60268, 60268, 54364];
    let checked = 0;
    for (let k = 0; k < 4000; k++) {
      const o = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]).map(
        (x) => x * 60268 * (1.001 + 3 * rnd()),
      ) as unknown as Vec3;
      const sun = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
      // A Sun far smaller than the distance to the limb: hidden or not, nothing between.
      const v = ellipsoidVisibleFraction(o, sun, 1e-9, radii);
      expect(v === 0 || v === 1).toBe(true);
      expect(v === 0, `case ${k}`).toBe(hits(o, sun, radii));
      checked++;
    }
    expect(checked).toBe(4000);
  });

  it('shows the annulus from the axis of an annular eclipse, whatever the frame', () => {
    // The Moon 391,000 km away, the Sun exactly behind it: the observer on the shadow's axis,
    // where the direction across the limb is undefined and rounding noise picks one.
    const a = 4.66231e-3;
    const R = 1737.4;
    const annulus = sunVisibleFraction(a, Math.asin(R / 391_000), 0);
    expect(annulus).toBeGreaterThan(0.05);
    const rnd = random(31);
    for (let k = 0; k < 200; k++) {
      const sun = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
      const o: Vec3 = [-391_000 * sun[0], -391_000 * sun[1], -391_000 * sun[2]];
      expect(ellipsoidVisibleFraction(o, sun, a, [R, R, R])).toBeCloseTo(annulus, 9);
    }
  });

  it('hides everything from inside', () => {
    expect(ellipsoidVisibleFraction([10, 0, 0], [1, 0, 0], 0.004, [6378, 6378, 6357])).toBe(0);
  });
});

describe('the Sun past an atmosphere', () => {
  // The Earth-like atmosphere of atmosphere.test.ts.
  const AIR = makeAtmosphere({
    rayleighOpticalDepth: [0.0411, 0.0973, 0.2428],
    rayleighScaleHeightKm: 8,
    mie: {
      opticalDepth: [0.0507, 0.064, 0.0818],
      singleScatteringAlbedo: 0.9,
      asymmetry: 0.8,
      scaleHeightKm: 1.2,
    },
  });
  const R = 6371;
  const A = 0.00465;
  const DEG = Math.PI / 180;

  /**
   * Brute force: the disk on an n × n grid of flat angles (the planet's centre at the origin,
   * the Sun's at (d, 0)); a point's ray is blocked inside asin(R/r), else dimmed by its own
   * transmittance. Returns the light that arrives per channel and the visible fraction.
   */
  function bruteForce(r: number, a: number, d: number, n = 900) {
    const b = Math.asin(R / r);
    let total = 0;
    let seen = 0;
    const light = [0, 0, 0];
    for (let j = 0; j < n; j++) {
      const y = (((j + 0.5) / n) * 2 - 1) * a;
      for (let i = 0; i < n; i++) {
        const x = (((i + 0.5) / n) * 2 - 1) * a;
        const w = brightness(Math.hypot(x, y), a);
        if (w === 0) continue;
        total += w;
        const theta = Math.hypot(d + x, y);
        if (theta < b) continue;
        seen += w;
        const tau = opticalDepthToSpace(AIR, r, -Math.cos(theta), R);
        for (let c = 0; c < 3; c++) light[c] = light[c]! + w * Math.exp(-tau[c]!);
      }
    }
    return { visible: seen / total, light: light.map((l) => l / total) };
  }

  // Observer's height above the ground (km) and the Sun's centre above the limb (in units
  // of its radius; negative: below it).
  const cases: [string, number, number][] = [
    ['from low orbit, half set', 400, 0],
    ['from low orbit, a third set', 400, 0.3],
    ['from low orbit, just above the limb', 400, 1.3],
    ['from low orbit, mostly set', 400, -0.6],
    ['from 30 000 km, half set', 30_000, 0],
    ['from 30 000 km, mostly set', 30_000, -0.7],
    ['from the Moon, half set', 378_000, 0],
    ['from the ground, on the horizon', 0.002, 0],
    ['from the ground, a diameter up', 0.002, 2],
  ];
  for (const [name, heightKm, above] of cases) {
    it(`matches a brute-force sum over the disk: ${name}`, () => {
      const r = R + heightKm;
      const d = Math.asin(R / r) + above * A;
      const got = sunPastAtmosphere(AIR, r, R, A, d);
      const want = bruteForce(r, A, d);
      expect(got.visible).toBeCloseTo(sunVisibleFraction(A, Math.asin(R / r), d), 12);
      for (let c = 0; c < 3; c++) {
        // The grid's own error at the planet's edge is about 10⁻³.
        expect(Math.abs(got.visible * got.transmittance[c]! - want.light[c]!)).toBeLessThan(2e-3);
      }
    });
  }

  it('a Sun half set behind the limb from orbit is half seen through clear air', () => {
    // The ray to its centre grazes the ground: through the whole atmosphere, nearly black.
    const r = R + 30_000;
    const d = Math.asin(R / r);
    const centre = opticalDepthToSpace(AIR, r, -Math.cos(d + 1e-9), R);
    expect(Math.exp(-centre[0])).toBeLessThan(1e-3);
    const got = sunPastAtmosphere(AIR, r, R, A, d);
    expect(got.visible).toBeCloseTo(0.5, 2);
    // The disk spans 170 km of height above the limb; the lowest ~40 km are dimmed.
    for (const t of got.transmittance) {
      expect(t).toBeGreaterThan(0.6);
      expect(t).toBeLessThan(0.95);
    }
    // Redder than it is blue.
    expect(got.transmittance[0]).toBeGreaterThan(got.transmittance[2]);
  });

  it('fades steadily as the Sun sets, and is clear once above the air', () => {
    const r = R + 400;
    const b = Math.asin(R / r);
    let last = -1;
    for (let k = -12; k <= 12; k++) {
      const got = sunPastAtmosphere(AIR, r, R, A, b + (k / 10) * A);
      const g = got.visible * got.transmittance[1];
      expect(g).toBeGreaterThanOrEqual(last);
      last = g;
    }
    // From the ISS the air's top (80 km) is 3.4° above the limb.
    const clear = sunPastAtmosphere(AIR, r, R, A, b + 4 * DEG);
    expect(clear.visible).toBe(1);
    expect(clear.transmittance).toEqual([1, 1, 1]);
  });

  it('without air there is only the planet', () => {
    const thin = makeAtmosphere({
      rayleighOpticalDepth: [1e-12, 1e-12, 1e-12],
      rayleighScaleHeightKm: 8,
    });
    const r = R + 2000;
    const d = Math.asin(R / r) + 0.2 * A;
    const got = sunPastAtmosphere(thin, r, R, A, d);
    expect(got.visible).toBeCloseTo(sunVisibleFraction(A, Math.asin(R / r), d), 12);
    for (const t of got.transmittance) expect(t).toBeCloseTo(1, 9);
  });

  it('hides the Sun behind the planet and from inside it', () => {
    const r = R + 400;
    const hidden = sunPastAtmosphere(AIR, r, R, A, Math.asin(R / r) - 2 * A);
    expect(hidden.visible).toBe(0);
    expect(hidden.transmittance[1]).toBeLessThan(1e-3);
    expect(sunPastAtmosphere(AIR, R - 1, R, A, 1).visible).toBe(0);
  });
});
