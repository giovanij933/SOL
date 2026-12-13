import { describe, expect, it } from 'vitest';
import { dot as dot3, type Vec3 } from '@/core/math/vec3';
import {
  atmosphereSegment,
  erfcxApprox,
  integrateSegment,
  lightTransmittance,
  makeAtmosphere,
  miePhase,
  opticalDepthToSpace,
  ozoneCumulative,
  ozoneDensity,
  ozoneSegmentColumn,
  ozoneVerticalDepth,
  rayleighPhase,
  sampleSkyTable,
  scaleAtmosphere,
  secondLightDir,
  segmentNodes,
  segmentNodeU,
  skyTableAt,
  skyTableUv,
  slantColumn,
  STEPS,
  sunTransmittance,
  sunVisibility,
  withSkyTable,
  type Atmosphere,
  type SecondLight,
  type AtmosphereInputs,
  type SkyTable,
} from './atmosphere';

// An Earth-like atmosphere: Rayleigh optical depths at 680/550/440 nm from Hansen & Travis
// (1974) with an 8 km scale height; clean-continental aerosols (τ 0.064 at 550 nm).
const EARTH_INPUTS: AtmosphereInputs = {
  rayleighOpticalDepth: [0.0411, 0.0973, 0.2428],
  rayleighScaleHeightKm: 8,
  mie: {
    opticalDepth: [0.0507, 0.064, 0.0818],
    singleScatteringAlbedo: 0.9,
    asymmetry: 0.8,
    scaleHeightKm: 1.2,
  },
};
const EARTH = makeAtmosphere(EARTH_INPUTS);
// The same with 300 DU of ozone in a tent 10–40 km up (the catalogue's values).
const OZONE_TAU: Vec3 = [0.01081, 0.02657, 0.0009782];
const EARTH_O3 = makeAtmosphere({
  ...EARTH_INPUTS,
  ozone: { opticalDepth: OZONE_TAU, centreKm: 25, halfWidthKm: 15 },
});
const R = 6371;
const SPHERE: Vec3 = [R, R, R];
const SUN_RADIUS = 0.00465; // rad, at 1 au
const DEG = Math.PI / 180;

/** Unit vector at elevation `el` and azimuth `az` in the local frame at (0, 0, r): z up. */
function dir(elDeg: number, azDeg = 0): Vec3 {
  const e = elDeg * DEG;
  const a = azDeg * DEG;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

/** Brute force: ∫ e^{−(r′−R)/H} ds along the ray from radius r at cos zenith μ to space. */
function numericColumn(r: number, mu: number, H: number): number {
  const ds = H / 40;
  let sum = 0;
  let s = 0;
  let passedTangent = mu >= 0;
  for (;;) {
    const rp = Math.sqrt(r * r + s * s + 2 * r * s * mu);
    if (rp < R) return Infinity;
    const h = rp - R;
    if (!passedTangent && s > -r * mu) passedTangent = true;
    if (passedTangent && h > 40 * H) break;
    // Simpson on [s, s + ds].
    const f = (q: number) => Math.exp(-(Math.sqrt(r * r + q * q + 2 * r * q * mu) - R) / H);
    sum += (ds / 6) * (f(s) + 4 * f(s + ds / 2) + f(s + ds));
    s += ds;
  }
  return sum;
}

/** Brute force erfcx(y) = (2/√π)∫₀^∞ e^{−(2yu + u²)} du. */
function numericErfcx(y: number): number {
  const du = 1e-4;
  let sum = 0;
  for (let u = du / 2; u < 12; u += du) sum += Math.exp(-(2 * y * u + u * u)) * du;
  return (2 / Math.sqrt(Math.PI)) * sum;
}

function relErr(a: number, b: number): number {
  return Math.abs(a - b) / Math.abs(b);
}

function maxRelErr(a: Vec3, b: Vec3): number {
  return Math.max(relErr(a[0], b[0]), relErr(a[1], b[1]), relErr(a[2], b[2]));
}

/** Observer at height h (km) above the north pole of a sphere; Sun at elevation sunEl. */
function sky(
  atm: Atmosphere,
  hKm: number,
  view: Vec3,
  sunElDeg: number,
  sunAzDeg = 0,
  steps = STEPS,
) {
  const o: Vec3 = [0, 0, R + hKm];
  const sun = dir(sunElDeg, sunAzDeg);
  const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
  return integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1, steps);
}

describe('Chapman function approximation', () => {
  it('erfcx is exact at 0, asymptotically exact, and within 1.3 % between', () => {
    expect(erfcxApprox(0)).toBeCloseTo(1, 12);
    for (const y of [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 30]) {
      expect(relErr(erfcxApprox(y), numericErfcx(y))).toBeLessThan(0.013);
    }
  });

  it.each([
    [8, 0],
    [8, 5],
    [8, 20],
    [1.2, 0],
    [1.2, 3],
  ])('slant columns match brute-force integration (H = %s km, from %s km)', (H, h) => {
    const r = R + h;
    // From the zenith to just above the horizon, and below it while the ray clears the
    // ground by a few scale heights.
    const horizon = -Math.sqrt(1 - (R / r) ** 2);
    const mus = [1, 0.7, 0.4, 0.2, 0.1, 0.05, 0.02, 0.01, 0];
    for (let k = 1; k <= 3; k++) {
      const mu = horizon * (k / 4);
      // Tangent at least 2H above the ground.
      if (r * Math.sqrt(1 - mu * mu) - R > 2 * H) mus.push(mu);
    }
    for (const mu of mus) {
      const want = numericColumn(r, mu, H);
      expect(relErr(slantColumn(r, mu, R, H), want), `μ = ${mu}`).toBeLessThan(0.015);
    }
  });
});

describe('slant columns from space', () => {
  it.each([400, 36_000])('through the limb from %s km up match brute force', (h) => {
    // The line of sight to a Sun setting behind the limb, seen from orbit: the column
    // comes from around the tangent point, ahead of the camera.
    const H = 8;
    const r = R + h;
    for (const ht of [2 * H, 4 * H, 10 * H]) {
      const mu = -Math.sqrt(1 - ((R + ht) / r) ** 2);
      expect(relErr(slantColumn(r, mu, R, H), numericColumn(r, mu, H)), `${ht} km`).toBeLessThan(
        0.015,
      );
    }
  });
});

describe('phase functions', () => {
  const sphereMean = (p: (c: number) => number) => {
    let s = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) s += p(-1 + (2 * (i + 0.5)) / n);
    return (4 * Math.PI * s) / n; // ∫P dΩ = 2π∫P dcosθ, midpoint rule with width 2/n
  };
  it('are normalised over the sphere', () => {
    expect(sphereMean(rayleighPhase)).toBeCloseTo(1, 6);
    for (const g of [0, 0.5, 0.8]) expect(sphereMean((c) => miePhase(g, c))).toBeCloseTo(1, 3);
  });
  it('Cornette–Shanks peaks forward for g > 0 and reduces to Rayleigh-like for g = 0', () => {
    expect(miePhase(0.8, 1)).toBeGreaterThan(50 * miePhase(0.8, -1));
    expect(miePhase(0, 0.3)).toBeCloseTo(rayleighPhase(0.3), 12);
  });
});

describe('sunlight through the atmosphere', () => {
  it('at the zenith, is e^(−τ) of the vertical optical depth', () => {
    const t = sunTransmittance(EARTH, R, 1, R, SUN_RADIUS);
    expect(t[1]).toBeCloseTo(Math.exp(-(0.0973 + 0.064)), 3);
  });

  it('reddens the setting Sun: at 1° elevation red gets through 20× better than blue', () => {
    const t = sunTransmittance(EARTH, R + 0.01, Math.sin(1 * DEG), R, SUN_RADIUS);
    expect(t[0] / t[2]).toBeGreaterThan(20);
    // Still visible: about 3.4 magnitudes of extinction in red at an airmass of 26.
    expect(t[0]).toBeGreaterThan(0.02);
  });

  it('is cut off by the planet below the horizon, smoothly across the solar disk', () => {
    const r = R + 10;
    const muH = -Math.sqrt(1 - (R / r) ** 2);
    const dMu = (SUN_RADIUS * R) / r; // the Sun's radius, in μ, at the horizon
    expect(sunVisibility(r, muH, R, SUN_RADIUS)).toBeCloseTo(0.5, 9);
    expect(sunVisibility(r, muH - 1.01 * dMu, R, SUN_RADIUS)).toBe(0);
    expect(sunVisibility(r, muH + 1.01 * dMu, R, SUN_RADIUS)).toBe(1);
    expect(sunTransmittance(EARTH, r, muH - 0.1, R, SUN_RADIUS)).toEqual([0, 0, 0]);
  });
});

describe('single scattering along a view ray', () => {
  // [description, height (km), view, Sun elevation, Sun azimuth]
  const cases: [string, number, Vec3, number, number][] = [
    ['ground, zenith, Sun at 45°', 0.001, dir(90), 45, 0],
    ['ground, horizon at 90° from a Sun at 30°', 0.001, dir(0.5, 90), 30, 0],
    ['ground, towards a Sun 3° up', 0.001, dir(2, 0), 3, 0],
    ['orbit (400 km), nadir, Sun at 45°', 400, dir(-90), 45, 0],
    ['orbit (400 km), limb at 10 km, Sun abeam', 400, limbView(400, 10), 0, 90],
    ['ground, zenith, Sun 4° below the horizon', 0.001, dir(90), -4, 0],
    ['orbit (400 km), limb at 2 km, Sun abeam', 400, limbView(400, 2), 0, 90],
    ['ground, horizontal, Sun at 30°', 0.001, dir(0, 90), 30, 0],
  ];

  // Quadrature error of the 20 steps against 8000 (measured maxima: in-scatter 2.9 %
  // towards a Sun 3° up, optical depth 1.9 % on a limb ray 2 km above the ground, τ = 16).
  it.each(cases)('%s: the 20-step sum agrees with 8000 steps', (_, h, view, el, az) => {
    const coarse = sky(EARTH, h, view, el, az);
    const fine = sky(EARTH, h, view, el, az, 8000);
    expect(maxRelErr(coarse.inScatter, fine.inScatter)).toBeLessThan(0.04);
    const depth = (r: { transmittance: Vec3 }): Vec3 => [
      -Math.log(r.transmittance[0]),
      -Math.log(r.transmittance[1]),
      -Math.log(r.transmittance[2]),
    ];
    expect(maxRelErr(depth(coarse), depth(fine))).toBeLessThan(0.025);
  });

  it('agrees with brute force (numerically integrated sunlight, 4000 steps)', () => {
    for (const [o, view] of [
      [[0, 0, R + 0.001], dir(90)],
      [[0, 0, R + 400], dir(-90)],
    ] as [Vec3, Vec3][]) {
      const sun = dir(45);
      const seg = atmosphereSegment(o, view, SPHERE, EARTH.topKm)!;
      const got = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1);
      const want = bruteForce(EARTH, o, view, sun, seg.t0, seg.t1);
      expect(maxRelErr(got.inScatter, want)).toBeLessThan(0.02);
    }
  });

  it('makes a blue daytime sky of plausible brightness', () => {
    const z = sky(EARTH, 0.001, dir(90), 45).inScatter;
    expect(z[2] / z[0]).toBeGreaterThan(2.5);
    expect(z[2]).toBeGreaterThan(z[1]);
    // Clear zenith sky with the Sun at 45° is a few to ten percent of a white surface in
    // sunlight; single scattering is at the low end.
    expect(z[1]).toBeGreaterThan(0.02);
    expect(z[1]).toBeLessThan(0.2);
  });

  it('is brighter and whiter towards the horizon than at the zenith', () => {
    const z = sky(EARTH, 0.001, dir(90), 30).inScatter;
    const hz = sky(EARTH, 0.001, dir(3, 90), 30).inScatter;
    expect(hz[1]).toBeGreaterThan(z[1]);
    expect(hz[2] / hz[0]).toBeLessThan(z[2] / z[0]);
  });

  it('glows red-orange towards a setting Sun', () => {
    const s = sky(EARTH, 0.001, dir(1, 0), 1).inScatter;
    expect(s[0]).toBeGreaterThan(s[2]);
  });

  it('goes dark in Earth’s shadow after sunset', () => {
    const day = sky(EARTH, 0.001, dir(90), 10).inScatter[1];
    const dusk = sky(EARTH, 0.001, dir(90), -4).inScatter[1];
    const night = sky(EARTH, 0.001, dir(90), -20).inScatter[1];
    expect(dusk).toBeLessThan(day / 10);
    expect(dusk).toBeGreaterThan(0);
    expect(night).toBe(0);
  });

  it('measures heights from the ellipsoid: the polar sky equals the equatorial sky', () => {
    const radii: Vec3 = [6378.137, 6378.137, 6356.752];
    const run = (o: Vec3, up: Vec3, sun: Vec3) => {
      const seg = atmosphereSegment(o, up, radii, EARTH.topKm)!;
      return integrateSegment(EARTH, radii, sun, SUN_RADIUS, o, up, seg.t0, seg.t1).inScatter;
    };
    const pole = run([0, 0, radii[2] + 0.001], [0, 0, 1], dir(45));
    const equator = run(
      [radii[0] + 0.001, 0, 0],
      [1, 0, 0],
      [Math.cos(45 * DEG), 0, Math.sin(45 * DEG)],
    );
    expect(maxRelErr(pole, equator)).toBeLessThan(0.01);
  });

  it('is unchanged when the planet and its atmosphere are drawn S times larger', () => {
    const S = 1000;
    const big = scaleAtmosphere(EARTH, S);
    const radii: Vec3 = [R * S, R * S, R * S];
    const o: Vec3 = [0, 0, (R + 400) * S];
    const view = limbView(400, 10);
    const sun = dir(0, 90);
    const seg = atmosphereSegment(o, view, radii, big.topKm)!;
    const got = integrateSegment(big, radii, sun, SUN_RADIUS, o, view, seg.t0, seg.t1);
    const ref = sky(EARTH, 400, view, 0, 90);
    expect(maxRelErr(got.inScatter, ref.inScatter)).toBeLessThan(1e-6);
  });
});

/** Distance along o + t·d to radius r (the first crossing at or after t = 0), or NaN. */
function crossing(o: Vec3, d: Vec3, r: number, far = false): number {
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - r * r;
  const disc = b * b - c;
  if (disc < 0) return NaN;
  return far || c < 0 ? -b + Math.sqrt(disc) : -b - Math.sqrt(disc);
}

const depth = (r: { transmittance: Vec3 }): Vec3 => [
  -Math.log(r.transmittance[0]),
  -Math.log(r.transmittance[1]),
  -Math.log(r.transmittance[2]),
];

describe('split points', () => {
  const rays: [string, Vec3, Vec3][] = [
    ['from 400 km, 30° off nadir', [0, 0, R + 400], dir(-60)],
    ['from the ground, 30° up', [0, 0, R + 0.002], dir(30)],
    ['from 400 km, grazing 1 km up', [0, 0, R + 400], limbView(400, 1)],
  ];

  it('segmentNodeU inverts segmentNodes', () => {
    for (const [, o, d] of rays) {
      const seg = atmosphereSegment(o, d, SPHERE, EARTH.topKm)!;
      const node = segmentNodes(o, d, seg.t0, seg.t1);
      for (const u of [0, 0.05, 0.3, 0.5, 0.77, 1]) {
        expect(segmentNodeU(o, d, seg.t0, seg.t1, node(u))).toBeCloseTo(u, 9);
      }
    }
  });

  it('give nothing at the start and the whole segment at the end', () => {
    for (const [, o, d] of rays) {
      const seg = atmosphereSegment(o, d, SPHERE, EARTH.topKm)!;
      const sun = dir(40, 30);
      const r = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, d, seg.t0, seg.t1, STEPS, [
        seg.t0,
        seg.t1,
      ]);
      expect(r.splits[0]!.transmittance).toEqual([1, 1, 1]);
      expect(r.splits[0]!.inScatter).toEqual([0, 0, 0]);
      for (let k = 0; k < 3; k++) {
        expect(r.splits[1]!.transmittance[k]).toBeCloseTo(r.transmittance[k]!, 12);
        expect(r.splits[1]!.inScatter[k]).toBeCloseTo(r.inScatter[k]!, 12);
      }
    }
  });

  // Against 8000 steps up to the split. Measured maxima (on the grazing ray, whose nodes
  // crowd round the tangent point, far from the deck): in-scatter 1.6 %, optical depth 2.1 %;
  // the other two rays are within 0.5 % and 0.01 %.
  it.each(rays)('%s: the value at a cloud deck 5 km up matches integrating to it', (_, o, d) => {
    const seg = atmosphereSegment(o, d, SPHERE, EARTH.topKm)!;
    const ts = crossing(o, d, R + 5);
    expect(ts).toBeGreaterThan(seg.t0);
    expect(ts).toBeLessThan(seg.t1);
    const sun = dir(25, 60);
    const split = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, d, seg.t0, seg.t1, STEPS, [
      ts,
    ]).splits[0]!;
    const fine = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, d, seg.t0, ts, 8000);
    expect(maxRelErr(split.inScatter, fine.inScatter)).toBeLessThan(0.03);
    expect(maxRelErr(depth(split), depth(fine))).toBeLessThan(0.025);
  });

  // A limb pixel mixes ground and sky; the shader takes the ground's share from the ray
  // through the pixel centre, split at the tangent point (centre above the ground) or at the
  // ground (centre on it, the ray integrated on through the planet's edge). Rays 10 cm above
  // and below the ground, against 8000 steps; measured: in-scatter 2.0 %, optical depth 1.7 %.
  it('a ray grazing the ground, split at the tangent point, matches one that hits it', () => {
    const o: Vec3 = [0, 0, R + 400];
    const sun = dir(20, 90);
    const above = limbView(400, 1e-4);
    const segA = atmosphereSegment(o, above, SPHERE, EARTH.topKm)!;
    expect(segA.ground).toBe(false);
    const tTangent = -(o[0] * above[0] + o[1] * above[1] + o[2] * above[2]);
    const atTangent = integrateSegment(
      EARTH,
      SPHERE,
      sun,
      SUN_RADIUS,
      o,
      above,
      segA.t0,
      segA.t1,
      STEPS,
      [tTangent],
    ).splits[0]!;
    const below = limbView(400, -1e-4);
    const segB = atmosphereSegment(o, below, SPHERE, EARTH.topKm)!;
    expect(segB.ground).toBe(true);
    const hit = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, below, segB.t0, segB.t1, 8000);
    expect(maxRelErr(atTangent.inScatter, hit.inScatter)).toBeLessThan(0.03);
    expect(maxRelErr(depth(atTangent), depth(hit))).toBeLessThan(0.025);
  });

  it('a ray through the edge of the planet sees ground-level air there, not a blow-up', () => {
    const o: Vec3 = [0, 0, R + 400];
    const sun = dir(20, 90);
    const through = limbView(400, -0.5);
    const top = crossing(o, through, R + EARTH.topKm, true);
    const t0 = crossing(o, through, R + EARTH.topKm);
    const r = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, through, t0, top);
    const grazing = limbView(400, 0.01);
    const seg = atmosphereSegment(o, grazing, SPHERE, EARTH.topKm)!;
    const ref = integrateSegment(EARTH, SPHERE, sun, SUN_RADIUS, o, grazing, seg.t0, seg.t1);
    for (let k = 0; k < 3; k++) {
      expect(Number.isFinite(r.inScatter[k])).toBe(true);
      // The 2·√(2R·0.5 km) ≈ 160 km chord at ground density adds to a ≈ 570 km (Rayleigh)
      // and ≈ 220 km (aerosol) horizontal column: the depth grows, but by less than 2×.
      expect(depth(r)[k]).toBeGreaterThan(depth(ref)[k]!);
      expect(depth(r)[k]).toBeLessThan(2 * depth(ref)[k]!);
    }
  });
});

describe('the atmosphere segment', () => {
  it('starts at the camera inside the atmosphere and ends at the ground or the top', () => {
    const up = atmosphereSegment([0, 0, R + 1], [0, 0, 1], SPHERE, 80)!;
    expect(up.t0).toBe(0);
    expect(up.t1).toBeCloseTo(79, 6);
    expect(up.ground).toBe(false);
    const down = atmosphereSegment([0, 0, R + 1], [0, 0, -1], SPHERE, 80)!;
    expect(down.t1).toBeCloseTo(1, 6);
    expect(down.ground).toBe(true);
  });

  it('from space, runs from the top of the atmosphere to the ground', () => {
    const s = atmosphereSegment([0, 0, R + 1000], [0, 0, -1], SPHERE, 80)!;
    expect(s.t0).toBeCloseTo(920, 6);
    expect(s.t1).toBeCloseTo(1000, 6);
    expect(atmosphereSegment([0, 0, R + 1000], [0, 0, 1], SPHERE, 80)).toBeNull();
  });
});

/** View direction from height h (km) above the pole that grazes the sphere at height ht. */
function limbView(h: number, ht: number): Vec3 {
  // Tangent at radius R + ht: sin(depression from the horizontal) = (R + ht)/(R + h) …
  const el = -Math.acos((R + ht) / (R + h));
  return [Math.cos(el), 0, Math.sin(el)];
}

/** Reference: midpoint rule in 4000 steps, sunlight from brute-force slant columns. */
function bruteForce(a: Atmosphere, o: Vec3, d: Vec3, sun: Vec3, t0: number, t1: number): Vec3 {
  const n = 4000;
  const ds = (t1 - t0) / n;
  const cos = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2];
  const L = [0, 0, 0];
  const tau = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const t = t0 + ds * (i + 0.5);
    const p: Vec3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const r = Math.hypot(...p);
    const h = r - R;
    const mu = (p[0] * sun[0] + p[1] * sun[1] + p[2] * sun[2]) / r;
    const cR = numericColumn(r, mu, a.rayleigh.scaleHeightKm);
    const cM = numericColumn(r, mu, a.mie!.scaleHeightKm);
    const rhoR = Math.exp(-h / a.rayleigh.scaleHeightKm);
    const rhoM = Math.exp(-h / a.mie!.scaleHeightKm);
    for (let k = 0; k < 3; k++) {
      const eR = a.rayleigh.extinctionPerKm[k]!;
      const eM = a.mie!.extinctionPerKm[k]!;
      const sunT = Math.exp(-(eR * cR + eM * cM));
      const dTau = (eR * rhoR + eM * rhoM) * ds;
      const scatter =
        (a.rayleigh.scatteringPerKm[k]! * rhoR * rayleighPhase(cos) +
          a.mie!.scatteringPerKm[k]! * rhoM * miePhase(a.mie!.g, cos)) *
        ds;
      L[k]! += Math.exp(-(tau[k]! + dTau / 2)) * scatter * sunT;
      tau[k]! += dTau;
    }
  }
  return [L[0]! * Math.PI, L[1]! * Math.PI, L[2]! * Math.PI];
}

describe('ozone', () => {
  const c = 25;
  const w = 15;

  it('the tent holds the vertical optical depth given, and the top rises to clear it', () => {
    const t = ozoneVerticalDepth(EARTH_O3);
    for (let k = 0; k < 3; k++) expect(t[k]).toBeCloseTo(OZONE_TAU[k]!, 15);
    expect(ozoneVerticalDepth(EARTH)).toEqual([0, 0, 0]);
    expect(EARTH_O3.topKm).toBe(80); // 10 scale heights of 8 km clear the layer's 40 km
    const thin = makeAtmosphere({
      rayleighOpticalDepth: EARTH_INPUTS.rayleighOpticalDepth,
      rayleighScaleHeightKm: 3,
      ozone: { opticalDepth: OZONE_TAU, centreKm: 25, halfWidthKm: 15 },
    });
    expect(thin.topKm).toBe(40);
  });

  it('its cumulative column is the integral of the density: 0 below, w/2 at the peak, w above', () => {
    expect(ozoneCumulative(0, c, w)).toBe(0);
    expect(ozoneCumulative(c, c, w)).toBeCloseTo(w / 2, 12);
    expect(ozoneCumulative(100, c, w)).toBeCloseTo(w, 12);
    for (const h of [12, 20, 25, 31, 39.9]) {
      const n = 20000;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += ozoneDensity(((i + 0.5) / n) * h, c, w) * (h / n);
      expect(ozoneCumulative(h, c, w)).toBeCloseTo(sum, 6);
    }
  });

  it('a segment holds the exact column when its height changes linearly, either way', () => {
    expect(ozoneSegmentColumn(5, 45, c, w, 40)).toBeCloseTo(w, 12);
    expect(ozoneSegmentColumn(45, 5, c, w, 80)).toBeCloseTo(2 * w, 12);
    expect(ozoneSegmentColumn(25, 25, c, w, 7)).toBeCloseTo(7, 12);
    // Level segments switch to the density at the middle without a jump.
    const a = ozoneSegmentColumn(20, 20 + 1.0001e-3 * w, c, w, 1);
    const b = ozoneSegmentColumn(20, 20 + 0.9999e-3 * w, c, w, 1);
    expect(Math.abs(a - b)).toBeLessThan(1e-6);
  });

  it('dims a slant view ray as brute force does', () => {
    const view = dir(10);
    const got = sky(EARTH_O3, 0, view, 30).transmittance;
    const ref = sky(EARTH, 0, view, 30).transmittance;
    // The ozone's share of the optical depth along the ray, by brute force.
    const seg = atmosphereSegment([0, 0, R], view, SPHERE, EARTH_O3.topKm)!;
    const n = 200000;
    const ds = (seg.t1 - seg.t0) / n;
    let col = 0;
    for (let i = 0; i < n; i++) {
      const t = seg.t0 + (i + 0.5) * ds;
      const h = Math.hypot(view[0] * t, view[1] * t, R + view[2] * t) - R;
      col += ozoneDensity(h, c, w) * ds;
    }
    for (let k = 0; k < 3; k++) {
      const tauO3 = Math.log(ref[k]! / got[k]!);
      expect(relErr(tauO3, (OZONE_TAU[k]! / w) * col)).toBeLessThan(2e-3);
    }
  });

  it('dims sunlight by its vertical optical depth times the air mass given', () => {
    const t0 = opticalDepthToSpace(EARTH_O3, R, 0.5, R);
    const t2 = opticalDepthToSpace(EARTH_O3, R, 0.5, R, 2.5);
    for (let k = 0; k < 3; k++) expect(t2[k]! - t0[k]!).toBeCloseTo(2.5 * OZONE_TAU[k]!, 12);
    // Without a table there is no air mass: sunlight crosses no ozone.
    expect(sunTransmittance(EARTH_O3, R, 0.5, R, SUN_RADIUS)).toEqual(
      sunTransmittance(EARTH, R, 0.5, R, SUN_RADIUS),
    );
  });
});

/** A small table whose values are a known function of the sample's indices. */
function indexTable(width: number, height: number): SkyTable {
  const data = new Float32Array(width * height * 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++)
      for (let k = 0; k < 4; k++) data[4 * (j * width + i) + k] = k + 10 * i + 100 * j;
  return { width, height, data };
}

/** A smooth table: Ψ_ms brighter with the Sun higher and lower down; air mass ≥ 1. */
function smoothTable(width = 33, height = 17): SkyTable {
  const data = new Float32Array(width * height * 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const u = i / (width - 1);
      const v = j / (height - 1);
      const sunUp = Math.max(0, 2 * u - 1);
      const base = 4 * (j * width + i);
      data[base] = 0.02 * (0.2 + sunUp) * (1 - 0.5 * v);
      data[base + 1] = 0.03 * (0.2 + sunUp) * (1 - 0.5 * v);
      data[base + 2] = 0.04 * (0.2 + sunUp) * (1 - 0.5 * v);
      data[base + 3] = 1 + 10 * (1 - u) * (1 - v);
    }
  return { width, height, data };
}

describe('sky table', () => {
  it('maps heights and Sun angles to its axes, fine near the ground and the horizon', () => {
    expect(skyTableUv(0, -1)).toEqual([0, 0]);
    expect(skyTableUv(1, 1)).toEqual([1, 1]);
    expect(skyTableUv(0.25, 0)).toEqual([0.5, 0.5]);
    expect(skyTableUv(0.25, 0.25)[0]).toBeCloseTo(0.75, 12);
    expect(skyTableUv(0.25, -0.25)[0]).toBeCloseTo(0.25, 12);
    expect(skyTableUv(2, 3)).toEqual([1, 1]);
    expect(skyTableUv(-1, -3)).toEqual([0, 0]);
  });

  it('returns the samples at its nodes and blends linearly between them', () => {
    const t = indexTable(5, 3);
    expect(sampleSkyTable(t, 0, 0)).toEqual([0, 1, 2, 3]);
    expect(sampleSkyTable(t, 1, 1)).toEqual([240, 241, 242, 243]);
    expect(sampleSkyTable(t, 0.5, 0.5)).toEqual([120, 121, 122, 123]);
    const mid = sampleSkyTable(t, 0.375, 0.25); // x = 1.5, y = 0.5
    for (let k = 0; k < 4; k++) expect(mid[k]).toBeCloseTo(k + 15 + 50, 4);
    expect(sampleSkyTable(t, 2, -1)).toEqual([40, 41, 42, 43]); // clamped
    expect(skyTableAt(EARTH, 0, 1)).toBeNull();
    expect(skyTableAt(withSkyTable(EARTH, t), EARTH.topKm / 4, 0)).toEqual([120, 121, 122, 123]);
  });

  it('adds multiple scattering to the sky and ozone to the sunlight', () => {
    const view = dir(30, 180);
    const bare = sky(EARTH_O3, 0, view, 20);
    const zeros: SkyTable = { width: 2, height: 2, data: new Float32Array(16) };
    expect(sky(withSkyTable(EARTH_O3, zeros), 0, view, 20)).toEqual(bare);
    // Ozone alone (air mass from the table, no Ψ): sunlight loses about τ·m on its way in.
    const ozoneOnly: SkyTable = {
      width: 2,
      height: 2,
      data: new Float32Array([0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0, 3]),
    };
    const dimmed = sky(withSkyTable(EARTH_O3, ozoneOnly), 0, view, 20).inScatter;
    for (let k = 0; k < 3; k++) {
      expect(dimmed[k]! / bare.inScatter[k]!).toBeCloseTo(Math.exp(-3 * OZONE_TAU[k]!), 3);
    }
    const lit = sky(withSkyTable(EARTH_O3, smoothTable()), 0, view, 20);
    for (let k = 0; k < 3; k++) expect(lit.inScatter[k]).toBeGreaterThan(bare.inScatter[k]!);
    expect(lit.transmittance).toEqual(bare.transmittance);
  });

  it('with ozone and the table, the sky is unchanged when drawn S times larger', () => {
    const S = 1000;
    const atm = withSkyTable(EARTH_O3, smoothTable());
    const big = scaleAtmosphere(atm, S);
    const radii: Vec3 = [R * S, R * S, R * S];
    for (const [h, el, sunEl] of [
      [0, 20, 10],
      [30, 5, -3],
      [400, -19, 0], // a limb ray, grazing 31 km up
    ] as const) {
      const o: Vec3 = [0, 0, (R + h) * S];
      const view = dir(el, 90);
      const seg = atmosphereSegment(o, view, radii, big.topKm)!;
      const got = integrateSegment(big, radii, dir(sunEl), SUN_RADIUS, o, view, seg.t0, seg.t1);
      const ref = sky(atm, h, view, sunEl);
      expect(maxRelErr(got.inScatter, ref.inScatter)).toBeLessThan(1e-6);
      expect(maxRelErr(got.transmittance, ref.transmittance)).toBeLessThan(1e-6);
    }
  });
});

describe('a second light (the Moon)', () => {
  const atm = withSkyTable(EARTH_O3, smoothTable());
  const moon: SecondLight = {
    dir: dir(35, 120),
    angularRadius: 0.0045,
    weight: [3e-6, 2.4e-6, 1.9e-6],
  };
  const o: Vec3 = [0, 0, R + 0.002];

  it('adds its own scattering, as the Sun’s would be from its direction, times its weight', () => {
    for (const sunEl of [-30, -8, 20]) {
      for (const view of [dir(10, 100), dir(60, 300), dir(2, 120), dir(85, 0)]) {
        const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
        const sun = dir(sunEl, 0);
        const both = integrateSegment(
          atm,
          SPHERE,
          sun,
          SUN_RADIUS,
          o,
          view,
          seg.t0,
          seg.t1,
          STEPS,
          [],
          moon,
        );
        const alone = integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1);
        const asSun = integrateSegment(
          atm,
          SPHERE,
          moon.dir,
          moon.angularRadius,
          o,
          view,
          seg.t0,
          seg.t1,
        );
        for (let k = 0; k < 3; k++) {
          const want = alone.inScatter[k]! + moon.weight[k]! * asSun.inScatter[k]!;
          expect(both.inScatter[k]! / want, `sun ${sunEl}°, channel ${k}`).toBeCloseTo(1, 10);
          expect(both.transmittance[k]).toBe(alone.transmittance[k]);
        }
      }
    }
  });

  it('reaches the split points too', () => {
    const view = dir(-1.5, 120);
    const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
    const ts = (seg.t0 + seg.t1) / 3;
    const sun = dir(-25, 0);
    const both = integrateSegment(
      atm,
      SPHERE,
      sun,
      SUN_RADIUS,
      o,
      view,
      seg.t0,
      seg.t1,
      STEPS,
      [ts],
      moon,
    );
    const asSun = integrateSegment(
      atm,
      SPHERE,
      moon.dir,
      moon.angularRadius,
      o,
      view,
      seg.t0,
      seg.t1,
      STEPS,
      [ts],
    );
    const alone = integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1, STEPS, [
      ts,
    ]);
    for (let k = 0; k < 3; k++) {
      const want =
        alone.splits[0]!.inScatter[k]! + moon.weight[k]! * asSun.splits[0]!.inScatter[k]!;
      expect(both.splits[0]!.inScatter[k]! / want).toBeCloseTo(1, 10);
    }
  });

  it('is hidden below the horizon as the Sun is: only the table’s light remains', () => {
    const view = dir(30, 0);
    const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
    const sun = dir(-40, 0);
    const at = (el: number) =>
      integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1, STEPS, [], {
        ...moon,
        dir: dir(el, 180),
      }).inScatter[2];
    const night = integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1)
      .inScatter[2];
    expect(at(10)).toBeGreaterThan(night);
    // Well below the horizon only the multiply scattered light of the table remains, as for the Sun.
    const asSunBelow = integrateSegment(atm, SPHERE, dir(-20, 180), 0.0045, o, view, seg.t0, seg.t1)
      .inScatter[2];
    expect((at(-20) - night) / (moon.weight[2] * asSunBelow)).toBeCloseTo(1, 8);
  });

  it('seen from each point when it is near: as the distant light from far away', () => {
    const view = dir(40, 60);
    const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
    const sun = dir(-30, 0);
    const run = (light: SecondLight) =>
      integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1, STEPS, [], light)
        .inScatter;
    const far = run({
      ...moon,
      position: [moon.dir[0] * 1e9, moon.dir[1] * 1e9, moon.dir[2] * 1e9],
    });
    const distant = run(moon);
    for (let k = 0; k < 3; k++) expect(far[k]! / distant[k]!).toBeCloseTo(1, 5);
  });

  it('at the Moon’s distance, lights the air from where each point sees it', () => {
    // The Moon 384 400 km from the centre, 35° up as seen from the centre: from the
    // observer it stands 0.8° lower, and the sky's light follows that, not the centre's view.
    const p: Vec3 = [moon.dir[0] * 384_400, moon.dir[1] * 384_400, moon.dir[2] * 384_400];
    const near: SecondLight = { ...moon, position: p };
    const fromObserver = secondLightDir(near, o);
    const drop = Math.asin(dot3(moon.dir, [0, 0, 1])) - Math.asin(fromObserver[2]);
    expect(drop * (180 / Math.PI)).toBeGreaterThan(0.7);
    expect(drop * (180 / Math.PI)).toBeLessThan(0.9);
    // Low towards the Moon's azimuth, where its height matters most.
    const view = dir(3, 120);
    const seg = atmosphereSegment(o, view, SPHERE, atm.topKm)!;
    const sun = dir(-30, 0);
    const night = integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1)
      .inScatter[1];
    // The Moon's share of the sky's light along the ray (the Sun's twilight taken away).
    const share = (light: SecondLight) =>
      integrateSegment(atm, SPHERE, sun, SUN_RADIUS, o, view, seg.t0, seg.t1, STEPS, [], light)
        .inScatter[1] - night;
    const local = share({ ...moon, dir: fromObserver });
    const central = share(moon);
    // Over the hundred kilometres of air most of the light comes from, the Moon's direction
    // turns by 0.015°: the sky is lit as the observer sees the Moon, within 0.1 %, and
    // differs from the centre's view by percents.
    expect(share(near) / local).toBeCloseTo(1, 3);
    expect(Math.abs(share(near) / central - 1)).toBeGreaterThan(0.01);
  });

  it('crosses the air like sunlight: lightTransmittance is sunTransmittance for any disk', () => {
    for (const mu of [0.9, 0.2, 0, -0.01]) {
      const a = lightTransmittance(atm, R + 1, mu, R, SUN_RADIUS);
      const b = sunTransmittance(atm, R + 1, mu, R, SUN_RADIUS);
      expect(a).toEqual(b);
    }
  });
});
