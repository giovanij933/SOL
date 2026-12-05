/**
 * The app reads the star binaries the pipeline writes (format in
 * pipeline/src/orrery_pipeline/data/stars.py): known stars decode to their catalogue places,
 * proper motion moves them, and the name index points at the right records.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeStars, type StarRecord } from './stars';

const DEG = 180 / Math.PI;

function load(tier: number, epochYear = 2000): StarRecord[] {
  const b = readFileSync(new URL(`../../public/data/stars-${tier}.bin`, import.meta.url));
  return decodeStars(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), epochYear);
}

interface NameEntry {
  name: string;
  tier: number;
  index: number;
}
const names = (
  JSON.parse(
    readFileSync(new URL('../../public/data/star-names.json', import.meta.url), 'utf8'),
  ) as {
    names: NameEntry[];
  }
).names;

/** Angle between two directions, arcseconds (haversine: exact near the poles). */
function separationArcsec(ra1: number, dec1: number, ra2: number, dec2: number): number {
  const h =
    Math.sin((dec2 - dec1) / 2) ** 2 +
    Math.cos(dec1) * Math.cos(dec2) * Math.sin((ra2 - ra1) / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(h)) * DEG * 3600;
}

function named(name: string): StarRecord {
  const e = names.find((n) => n.name === name);
  if (!e) throw new Error(`${name} not in star-names.json`);
  return load(e.tier)[e.index]!;
}

describe('star catalogue', () => {
  it('decodes the naked-eye tier, brightest first', () => {
    const stars = load(0);
    expect(stars.length).toBeGreaterThan(8000);
    for (let i = 1; i < stars.length; i++)
      expect(stars[i]!.vmag).toBeGreaterThanOrEqual(stars[i - 1]!.vmag);
    expect(stars.at(-1)!.vmag).toBeLessThanOrEqual(6.5 + 0.025);
  });

  // J2000 places: SIMBAD (Hipparcos, ICRS) for the bright four, Yale BSC5 (0.1 s, 1″) for the
  // fast movers. Before the pipeline restored the 1/cos δ that HYG v4.1 dropped from its
  // epoch propagation (stars.py), Polaris was 0.39″ off and Groombridge 1830 7.7″.
  it.each([
    ['Sirius', [6, 45, 8.917], [-16, 42, 58.02], 0.15, -1.46],
    ['Vega', [18, 36, 56.336], [38, 47, 1.28], 0.15, 0.03],
    ['Polaris', [2, 31, 49.095], [89, 15, 50.79], 0.15, 1.98],
    ['Betelgeuse', [5, 55, 10.305], [7, 24, 25.43], 0.15, 0.42],
    ['Groombridge 1830', [11, 52, 58.8], [37, 43, 7], 1, 6.45],
    ['82 G. Eri', [3, 19, 55.7], [-43, 4, 11], 1, 4.27],
  ] as const)('%s is at its J2000 place', (name, [h, m, sec], [d, dm, ds], tolArcsec, vmag) => {
    const s = named(name);
    const ra = ((h + m / 60 + sec / 3600) * 15) / DEG;
    const dec = (Math.sign(d) * (Math.abs(d) + dm / 60 + ds / 3600)) / DEG;
    expect(separationArcsec(s.ra, s.dec, ra, dec)).toBeLessThan(tolArcsec);
    // Variable stars (Betelgeuse) and catalogue differences: 0.1 mag.
    expect(Math.abs(s.vmag - vmag)).toBeLessThan(0.1);
  });

  it('applies proper motion: Sirius moves 1.223″/yr south', () => {
    const a = load(0, 2000)[0]!;
    const b = load(0, 2100)[0]!;
    const mas = (rad: number) => rad * DEG * 3_600_000;
    // μδ = −1223.07 mas/yr, μα* = −546.01 mas/yr (Hipparcos); stored to 1 mas/yr.
    expect(mas(b.dec - a.dec) / 100).toBeCloseTo(-1223.07, 0);
    expect((mas(b.ra - a.ra) * Math.cos(a.dec)) / 100).toBeCloseTo(-546.01, 0);
  });

  it('rejects files that are not star catalogues', () => {
    expect(() => decodeStars(new Uint8Array(32).buffer, 2000)).toThrow(/Not a star file/);
  });
});
