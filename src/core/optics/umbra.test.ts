/**
 * Sunlight bent into Earth's umbra (umbra.ts): the standard atmosphere and refractivity it
 * rests on, the ray tracing against the refraction model the sky uses, the integral against
 * conservation of energy and the airless limit, and the umbra it gives against what
 * eclipses show (Danjon's scale; the shadow's enlargement).
 */
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math/vec3';
import { refractionDeg } from '@/core/frames/topocentric';
import type { AtmosphereInputs } from './atmosphere';
import { sunVisibleFraction } from './eclipse';
import {
  AIRLESS,
  buildUmbraTable,
  earthLimbMedium,
  limbRays,
  refractedLight,
  ringOverDisk,
  standardAirRefractivity,
  standardAtmosphere,
  umbraLightAt,
  UMBRA_MODEL,
  type LimbRays,
} from './umbra';

// The catalogue's Earth (earth.json): Rayleigh at 680/550/440 nm (Hansen & Travis 1974),
// clean-continental aerosol, 300 DU of ozone in a tent 10–40 km up.
const EARTH_AIR: AtmosphereInputs = {
  rayleighOpticalDepth: [0.0411, 0.0973, 0.2428],
  rayleighScaleHeightKm: 8,
  mie: {
    opticalDepth: [0.0507, 0.064, 0.0818],
    singleScatteringAlbedo: 0.9,
    asymmetry: 0.8,
    scaleHeightKm: 1.2,
  },
  ozone: { opticalDepth: [0.01081, 0.02657, 0.0009782], centreKm: 25, halfWidthKm: 15 },
};
const R = 6371;
const D = 384_400;
const A = 0.2666 * (Math.PI / 180);
const ARCMIN = Math.PI / (180 * 60);
const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];

const earth = limbRays(earthLimbMedium(EARTH_AIR), R);
const b = Math.asin(R / D);
const bTop = Math.asin((R + UMBRA_MODEL.topKm) / D);

function lightAt(rays: LimbRays, d: number[], distance = D, a = A): Vec3[] {
  const f = refractedLight(rays, distance, a, d);
  return d.map((_, j) => [f[3 * j]!, f[3 * j + 1]!, f[3 * j + 2]!]);
}
const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

describe('the air the rays cross', () => {
  it('follows the US Standard Atmosphere 1976: continuous layers, the right column', () => {
    // Each layer's law reaches the next layer's base pressure: no typo in the table.
    const bases = [11, 20, 32, 47, 51, 71];
    for (const H of bases) {
      const z = (6356.766 * H) / (6356.766 - H);
      const below = standardAtmosphere(z - 1e-7).density;
      const above = standardAtmosphere(z + 1e-7).density;
      expect(Math.abs(above / below - 1), `${H} km`).toBeLessThan(1e-5);
    }
    expect(standardAtmosphere(0).density).toBeCloseTo(1, 12);
    // The column of air over sea level's density: p₀/(g₀ρ₀) = 8.434 km, a little more as g
    // falls off with height.
    let col = 0;
    for (let z = 0; z < 120; z += 0.005) col += standardAtmosphere(z + 0.0025).density * 0.005;
    expect(col).toBeGreaterThan(8.434);
    expect(col).toBeLessThan(8.47);
    // d ln ρ/dz against a difference quotient.
    for (const z of [3, 15, 25, 40, 60]) {
      const num =
        (Math.log(standardAtmosphere(z + 1e-4).density) -
          Math.log(standardAtmosphere(z - 1e-4).density)) /
        2e-4;
      expect(standardAtmosphere(z).dLnDensity).toBeCloseTo(num, 6);
    }
  });

  it("has standard air's refractivity (Edlén 1966)", () => {
    // 2.7652·10⁻⁴ at the helium–neon laser's 633 nm; less towards the red.
    expect(standardAirRefractivity(633) * 1e4).toBeCloseTo(2.7652, 3);
    expect(standardAirRefractivity(680)).toBeLessThan(standardAirRefractivity(550));
    expect(standardAirRefractivity(550)).toBeLessThan(standardAirRefractivity(440));
  });
});

describe('rays grazing the limb', () => {
  it('bend twice as much as a horizontal ray is refracted at the ground', () => {
    // A ray grazing the ground is bent on the way in and again on the way out: twice the
    // refraction at the horizon (Sæmundsson's, at the standard atmosphere's 1013.25 hPa and
    // 15 °C, for a true altitude whose apparent altitude is 0).
    let h = -0.5;
    for (let i = 0; i < 20; i++) h = -refractionDeg(h, 1013.25, 15);
    const twice = 2 * -h * (Math.PI / 180);
    const delta = earth.deviation[1][0]!;
    expect(delta / ARCMIN).toBeGreaterThan(60);
    expect(Math.abs(delta / twice - 1)).toBeLessThan(0.05);
    // Less in the red than in the blue (dispersion), and falling off with height: not
    // steadily, as the density falls off faster above the tropopause (11 km) than below.
    expect(earth.deviation[0][0]!).toBeLessThan(earth.deviation[2][0]!);
    const at = (km: number) => earth.deviation[1][earth.heightsKm.findIndex((h) => h >= km)]!;
    expect(at(30)).toBeLessThan(at(20));
    expect(at(20)).toBeLessThan(at(5));
    expect(at(5)).toBeLessThan(at(0));
  });

  it('are dimmed most near the ground and in the blue, and by ozone higher up', () => {
    const at = (km: number) => {
      const i = earth.heightsKm.findIndex((h) => h >= km);
      return [0, 1, 2].map((c) => earth.transmittance[c as 0 | 1 | 2][i]!);
    };
    const g0 = at(0);
    const g10 = at(10);
    const g25 = at(25);
    expect(g0[1]!).toBeLessThan(1e-8);
    expect(g10[0]!).toBeGreaterThan(g10[1]!);
    expect(g10[1]!).toBeGreaterThan(g10[2]!);
    // At 25 km ozone's Chappuis band takes more green than molecules take blue.
    expect(g25[2]!).toBeGreaterThan(g25[1]!);
    expect(at(UMBRA_MODEL.topKm)).toEqual([1, 1, 1]);
  });
});

describe('the light brought into the shadow', () => {
  it('conserves energy: what crosses the ring of air reaches the plane behind', () => {
    const n = 800;
    const dMax = bTop + A;
    const ds = Array.from({ length: n + 1 }, (_, j) => (dMax * j) / n);
    const f = lightAt(earth, ds);
    for (let c = 0; c < 3; c++) {
      let atMoon = 0;
      for (let j = 0; j <= n; j++)
        atMoon += (j === 0 || j === n ? 0.5 : 1) * f[j]![c]! * 2 * Math.PI * ds[j]!;
      atMoon *= (dMax / n) * D * D;
      const p = earth.impactKm[c as 0 | 1 | 2];
      const h = earth.heightsKm;
      let through = 0;
      for (let i = 1; i < h.length; i++) {
        const g = (k: number) =>
          earth.transmittance[c as 0 | 1 | 2][k]! *
          2 *
          Math.PI *
          p[k]! *
          earth.dImpact[c as 0 | 1 | 2][k]!;
        through += 0.5 * (g(i) + g(i - 1)) * (h[i]! - h[i - 1]!);
      }
      expect(Math.abs(atMoon / through - 1), `channel ${c}`).toBeLessThan(2e-3);
    }
  });

  it('without air, fills in exactly the plain planet’s shadow past the planet with its air', () => {
    const airless = limbRays(AIRLESS, R);
    for (const dArc of [0, 20, 40.5, 41.2, 42, 50, 57, 65, 72]) {
      const d = dArc * ARCMIN;
      const [f] = lightAt(airless, [d]);
      const total = f![1] + sunVisibleFraction(A, bTop, d);
      // sunVisibleFraction is good to 4·10⁻⁴ (eclipse.ts); this integral, against a
      // brute-force sum over the disk, to 2·10⁻⁵ at 57′.
      expect(Math.abs(total - sunVisibleFraction(A, b, d)), `${dArc}′`).toBeLessThan(1e-3);
    }
  });

  it('does not depend on where the air is cut off', () => {
    const low = limbRays(earthLimbMedium(EARTH_AIR), R, 60);
    const high = limbRays(earthLimbMedium(EARTH_AIR), R, 100);
    for (const dArc of [0, 20, 38, 41, 42, 45, 55, 70]) {
      const d = dArc * ARCMIN;
      const total = (rays: LimbRays) =>
        lum(lightAt(rays, [d])[0]!) + sunVisibleFraction(A, Math.asin((R + rays.topKm) / D), d);
      const t0 = total(low);
      expect(Math.abs(total(high) / t0 - 1), `${dArc}′`).toBeLessThan(0.01);
    }
  });

  it('turns the umbra copper: dark and red at the centre, brighter and bluer to the edge', () => {
    const edge = b - A; // the plain umbra's radius, 41′
    const ds = [0, 10, 20, 30, 35, 40].map((m) => m * ARCMIN);
    const f = lightAt(earth, ds);
    const y = f.map(lum);
    // Danjon's scale (L = 2–3): a dark, deep red centre; the outer umbra much brighter.
    expect(f[0]![0] / f[0]![1]).toBeGreaterThan(10);
    expect(f[0]![2] / f[0]![1]).toBeLessThan(0.01);
    for (let j = 1; j < y.length; j++) expect(y[j]!).toBeGreaterThan(y[j - 1]!);
    expect(y[5]! / y[0]!).toBeGreaterThan(10);
    // About 10⁻⁴ of sunlight at the centre: a central eclipse's Moon some 10 magnitudes
    // below the full Moon's.
    expect(y[0]!).toBeGreaterThan(2e-5);
    expect(y[0]!).toBeLessThan(3e-4);
    // Ozone's blue rim just inside the edge: blue back up to green there.
    const rim = lightAt(earth, [edge - 1 * ARCMIN])[0]!;
    expect(rim[2] / rim[1]).toBeGreaterThan(0.8);
  });

  it("puts the shadow's visible edge where eclipses do: 1/85 to 1/50 beyond the plain umbra", () => {
    // The edge the eye times craters against is where the light changes fastest in
    // proportion (Danjon 1951 measured 1/85 of the umbra's radius; Chauvenet's rule, used by
    // almanacs, 1/50). Direct light past the planet with its air plus the light through it.
    const edge = b - A;
    const ds = Array.from({ length: 241 }, (_, j) => edge + (j - 60) * 0.025 * ARCMIN);
    const f = lightAt(earth, ds);
    const total = ds.map((d, j) => lum(f[j]!) + sunVisibleFraction(A, bTop, d));
    let best = 0;
    let at = edge;
    for (let j = 1; j < ds.length - 1; j++) {
      const slope = (Math.log(total[j + 1]!) - Math.log(total[j - 1]!)) / (ds[j + 1]! - ds[j - 1]!);
      if (slope > best) {
        best = slope;
        at = ds[j]!;
      }
    }
    const enlargement = (at - edge) / edge;
    expect(enlargement).toBeGreaterThan(1 / 85);
    expect(enlargement).toBeLessThan(1 / 50);
  });
});

describe('the table the shaders read', () => {
  const table = buildUmbraTable(earth, D, A);

  it('spans the shadow from its axis to the first contact with the air, kinks on samples', () => {
    expect(table.xMin).toBeLessThanOrEqual(-b);
    expect(table.xMin).toBeGreaterThan(-b - 2 * ARCMIN);
    expect(table.xMax).toBeCloseTo(bTop - b + A, 12);
    const step = (table.xMax - table.xMin) / (table.samples - 1);
    const k = (2 * A) / step;
    expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-9);
    expect(umbraLightAt(table, table.xMax)).toEqual([0, 0, 0]);
  });

  it('reads within 2 % of the exact light wherever there is any to see', () => {
    let worst = 0;
    // From the shadow's axis (x = −b) out.
    for (let k = 0; k < 400; k++) {
      const x = -b + (table.xMax + b) * ((k + 0.37) / 400);
      const exact = lightAt(earth, [x + b])[0]!;
      const got = umbraLightAt(table, x);
      for (let c = 0; c < 3; c++) {
        if (exact[c]! < 1e-7) continue;
        worst = Math.max(worst, Math.abs(got[c]! / exact[c]! - 1));
      }
    }
    expect(worst).toBeLessThan(0.02);
  });
});

describe('ringOverDisk', () => {
  it('is the whole circle inside the disk and nothing outside it', () => {
    expect(ringOverDisk(0.001, 0, 0.004, [0, 0])).toBeCloseTo(2 * Math.PI, 12);
    expect(ringOverDisk(0.01, 0, 0.004)).toBe(0);
    expect(ringOverDisk(0.003, 0.0075, 0.004)).toBe(0);
  });

  it('matches a brute-force sum around the circle', () => {
    for (const [g, d] of [
      [0.003, 0.002],
      [0.012, 0.01],
      [0.0165, 0.012],
      [0.001, 0.0035],
    ] as const) {
      let s = 0;
      const n = 200_000;
      for (let k = 0; k < n; k++) {
        const phi = (2 * Math.PI * (k + 0.5)) / n;
        const rho = Math.hypot(g * Math.cos(phi) - d, g * Math.sin(phi)) / A;
        if (rho >= 1) continue;
        const m = 1 - Math.sqrt(1 - rho * rho);
        s += 1 - 0.47 * m - 0.23 * m * m;
      }
      s *= (2 * Math.PI) / n;
      expect(Math.abs(ringOverDisk(g, d, A) - s)).toBeLessThan(2e-3 * Math.max(s, 1));
    }
  });
});
