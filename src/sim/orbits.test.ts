import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { addDays, Instant } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import {
  createJplSmallBodyProvider,
  parseSmallBodyChunk,
} from '@/ephemeris/providers/jplSmallBodies';
import { evaluateOrbitSamples, type OrbitJob } from './orbitJob';
import { eccentricAnomalyAtNormal, normalAngleAt, OrbitSampler } from './orbits';
import { World } from './world';

const catalog = getCatalog();
const world = new World(catalog, createEphemeris(catalog));
const now = Instant.fromIso('2025-12-19T00:00:00Z');
world.update(now);
const sampler = new OrbitSampler(world, createEphemeris(catalog));
sampler.sampleAll(now);
const path = (id: string) => sampler.paths.find((p) => p.body.id === id)!;
const radius = (rel: Float64Array, k: number) =>
  Math.hypot(rel[3 * k]!, rel[3 * k + 1]!, rel[3 * k + 2]!);

describe('OrbitSampler', () => {
  it('ends every closed path exactly at the sampled point (newest sample = now)', () => {
    for (const id of ['earth', 'moon', 'titan', 'mars', 'halley']) {
      const p = path(id);
      expect(p.closed).toBe(true);
      const N = p.count - 1;
      expect(p.t[N]).toBe(0);
      const s = p.subject.state;
      const ps = p.parent.state;
      for (let j = 0; j < 3; j++) expect(p.rel[3 * N + j]).toBeCloseTo(s[j]! - ps[j]!, 3);
    }
  });

  it('draws heliocentric planets with moons through their system barycentre', () => {
    expect(path('earth').subject.id).toBe('emb');
    expect(path('jupiter').subject.id).toBe('jupiter-barycentre');
    expect(path('mercury').subject.id).toBe('mercury');
    // Moons are sampled relative to their planet's centre.
    expect(path('moon').subject.id).toBe('moon');
    expect(path('moon').parent.id).toBe('earth');
  });

  it('gets a full path for orbits longer than the ephemeris span', () => {
    // Eris (P ≈ 559 yr, elements about the SSB) needs the Sun before 1600, where the
    // baseline ephemeris stops: the osculating conic fills in. Hale–Bopp (P ≈ 2,500 yr) is
    // two-body about the Sun, so its own provider answers directly at any date.
    for (const id of ['eris', 'hale-bopp']) {
      const p = path(id);
      expect(p.count).toBe(289);
      expect(p.closed).toBe(true);
    }
    expect(sampler.conicPaths.has('eris')).toBe(true);
    expect(sampler.conicPaths.has('hale-bopp')).toBe(false);
    expect(sampler.conicPaths.has('earth')).toBe(false);
  });

  it('covers one period with samples on the real path', () => {
    const earth = path('earth');
    // The Earth–Moon barycentre's osculating period: the sidereal year (365.256 d) up to
    // planetary perturbations (Jupiter, Venus) of a few hundredths of a day.
    expect(Math.abs(earth.spanDays - 365.256)).toBeLessThan(0.05);
    for (let k = 0; k < earth.count; k++) {
      const r = radius(earth.rel, k) / AU_KM;
      expect(r).toBeGreaterThan(0.983);
      expect(r).toBeLessThan(1.017);
    }
    // The Moon's real path, not a conic: distances span perigee to apogee.
    const moon = path('moon');
    let lo = Infinity;
    let hi = 0;
    for (let k = 0; k < moon.count; k++) {
      lo = Math.min(lo, radius(moon.rel, k));
      hi = Math.max(hi, radius(moon.rel, k));
    }
    expect(lo).toBeGreaterThan(355_000);
    expect(hi).toBeLessThan(407_000);
    expect(hi - lo).toBeGreaterThan(20_000);
  });

  it('samples a hyperbolic visitor as an open arc through perihelion', () => {
    const p = path('3i-atlas');
    expect(p.closed).toBe(false);
    let q = Infinity;
    for (let k = 0; k < p.count; k++) q = Math.min(q, radius(p.rel, k));
    // Perihelion 1.356 au; the sampled arc must reach within 1 % of it.
    expect(q / AU_KM).toBeGreaterThan(1.34);
    expect(q / AU_KM).toBeLessThan(1.37);
    expect(p.t[0]!).toBeLessThan(0);
    expect(p.t[p.count - 1]!).toBeGreaterThan(0);
  });

  it('plans a near-parabolic arc around the real perihelion, decades away', () => {
    // NEOWISE (e = 0.99913) seen from 1997, 23 years before perihelion. Treating it as a
    // hyperbola with e → 1 put "perihelion" at the current date and drew a jagged stub.
    const then = Instant.fromIso('1997-03-20T00:00:00Z');
    const w = new World(catalog, createEphemeris(catalog));
    w.update(then);
    const s = new OrbitSampler(w, createEphemeris(catalog));
    s.sampleAll(then);
    const p = s.paths.find((x) => x.body.id === 'neowise')!;
    expect(p.closed).toBe(false);
    let kMin = 0;
    for (let k = 1; k < p.count; k++) {
      expect(p.t[k]!).toBeGreaterThan(p.t[k - 1]!);
      if (radius(p.rel, k) < radius(p.rel, kMin)) kMin = k;
    }
    expect(radius(p.rel, kMin) / AU_KM / 0.294934).toBeCloseTo(1, 2);
    const jd = p.anchor!.jd1 + p.anchor!.jd2 + p.t[kMin]!;
    expect(Math.abs(jd - 2459034.1265)).toBeLessThan(0.5);
  });

  it('hands jobs to a worker backend in priority order and accepts only current results', () => {
    const w = new World(catalog, createEphemeris(catalog));
    w.update(now);
    const s2 = new OrbitSampler(w, createEphemeris(catalog));
    const jobs: OrbitJob[] = [];
    s2.focusId = 'saturn';
    s2.setBackend({ submit: (batch) => jobs.push(...batch) });
    expect(s2.work(now, 5)).toBe(0);
    expect(jobs.length).toBe(s2.paths.filter((p) => p.subject.available).length);
    // Saturn's system first.
    const first = s2.paths[jobs[0]!.key]!;
    expect(first.body.id === 'saturn' || first.parent.id === 'saturn').toBe(true);
    // Nothing is resubmitted while jobs are in flight.
    s2.work(now, 5);
    expect(jobs.length).toBe(s2.paths.filter((p) => p.subject.available).length);
    const eph = createEphemeris(catalog);
    for (const job of jobs) {
      const rel = new Float64Array(3 * job.plan.length);
      const conicSamples = evaluateOrbitSamples(eph, job, rel);
      // A stale generation is ignored; the current one commits.
      s2.receive({ key: job.key, gen: job.gen - 1, rel, conicSamples });
      expect(s2.paths[job.key]!.count).toBe(0);
      s2.receive({ key: job.key, gen: job.gen, rel, conicSamples });
      expect(s2.paths[job.key]!.count).toBe(job.plan.length);
    }
    const a = s2.paths.find((p) => p.body.id === 'titan')!;
    const b = path('titan');
    for (let k = 0; k < a.count * 3; k++) expect(a.rel[k]).toBeCloseTo(b.rel[k]!, 6);
  });

  it('resamples incrementally within a time budget without hiding the old path', () => {
    const later = now.plusDays(30);
    world.update(later);
    const moon = path('moon');
    const before = moon.count;
    sampler.work(later, 0.05);
    expect(moon.count).toBe(before);
    for (let i = 0; i < 500 && sampler.paths.some((p) => p.pending); i++) sampler.work(later, 5);
    expect(moon.pending).toBeNull();
    expect(moon.anchor!.jd1 + moon.anchor!.jd2).toBeCloseTo(later.tdb.jd1 + later.tdb.jd2, 9);
  });
});

describe('normal-angle sampling', () => {
  it('inverts and agrees with tan E = (b/a) tan ψ', () => {
    for (const ratio of [1, 0.6, 0.0999, 0.01]) {
      for (let psi = -7; psi <= 7; psi += 0.173) {
        const E = eccentricAnomalyAtNormal(psi, ratio);
        expect(normalAngleAt(E, ratio)).toBeCloseTo(psi, 12);
        if (Math.abs(Math.cos(psi)) > 1e-3)
          expect(Math.tan(E)).toBeCloseTo(ratio * Math.tan(psi), 9);
      }
      expect(eccentricAnomalyAtNormal(Math.PI, ratio)).toBeCloseTo(Math.PI, 14);
      expect(eccentricAnomalyAtNormal(2 * Math.PI, ratio)).toBeCloseTo(2 * Math.PI, 14);
    }
  });

  it('turns the tangent by a bounded angle per segment, even for Hale–Bopp', () => {
    // e = 0.995: uniform eccentric anomaly would turn ~25° per segment at perihelion.
    const e = 0.995;
    const ratio = Math.sqrt(1 - e * e);
    const N = 288;
    let maxTurn = 0;
    let prev: number | null = null;
    for (let k = 0; k <= N; k++) {
      const E = eccentricAnomalyAtNormal(-Math.PI + (2 * Math.PI * k) / N, ratio);
      const dir = Math.atan2(ratio * Math.cos(E), -Math.sin(E)); // tangent of (cos E, b/a sin E)
      if (prev !== null) {
        let d = Math.abs(dir - prev);
        if (d > Math.PI) d = 2 * Math.PI - d;
        maxTurn = Math.max(maxTurn, d);
      }
      prev = dir;
    }
    expect((maxTurn * 180) / Math.PI).toBeLessThan(1.3);
  });
});

describe('small bodies placed from JPL Horizons’ chunks (ADR-0019)', () => {
  // Halley at its 1910 perihelion, where its two-body elements (osculating in 1986) put it
  // 1.8 AU from where Horizons does: sampled from them, its line spiked out to the comet.
  const t = Instant.fromIso('1910-04-20T12:00:00Z');
  const sb = createJplSmallBodyProvider();
  const chunk = readFileSync(new URL('../../public/data/smallbodies/sb-05.bin', import.meta.url));
  sb.add(
    parseSmallBodyChunk(chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength)),
  );
  const eph = createEphemeris(catalog, { precision: [sb] });
  const w = new World(catalog, eph);
  w.update(t);
  const s = new OrbitSampler(w, createEphemeris(catalog));
  s.sampleAll(t);
  const halley = s.paths.find((p) => p.body.id === 'halley')!;

  it('follow the osculating orbit through where the chunk puts them', () => {
    expect(eph.sourceOf('halley', t.tdb).provider).toBe('jpl-small-bodies');
    expect(halley.conicOnly).toBe(true);
    expect(s.conicPaths.has('halley')).toBe(false);
    const N = halley.count - 1;
    const here = eph.relativeState('halley', 'sun', t.tdb);
    for (let j = 0; j < 3; j++) expect(halley.rel[3 * N + j]).toBeCloseTo(here[j]!, 3);
    // Along the trail near the comet the line stays on Horizons' path: the planets barely
    // move the orbit in a few days (measured 6e-8 of its distance from the Sun, 5 km).
    const r = Math.hypot(here[0]!, here[1]!, here[2]!);
    let worst = 0;
    for (let k = N - 10; k < N; k++) {
      const there = eph.relativeState('halley', 'sun', addDays(t.tdb, halley.t[k]!));
      const d = Math.hypot(
        halley.rel[3 * k]! - there[0]!,
        halley.rel[3 * k + 1]! - there[1]!,
        halley.rel[3 * k + 2]! - there[2]!,
      );
      worst = Math.max(worst, d / r);
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('is replanned as the clock moves either way, and planets keep their sampled paths', () => {
    expect(s.paths.find((p) => p.body.id === 'jupiter')!.conicOnly).toBe(false);
    // Back along the trail by a whole spacing: a conic path is replanned, unlike the others.
    const back = t.plusSeconds(-1.01 * halley.spacingDays * 86400);
    w.update(back);
    const before = halley.anchor;
    s.work(back, 50);
    while (halley.pending) s.work(back, 50);
    expect(halley.anchor).not.toBe(before);
  });
});
