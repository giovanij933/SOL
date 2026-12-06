import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { activeHeadKm } from './comets';
import { ScaleModel } from './scale';
import { World } from './world';

const catalog = getCatalog();
const world = new World(catalog, createEphemeris(catalog));
world.update(Instant.fromIso('2025-06-01T00:00:00Z'));

const pos = (m: ScaleModel, id: string) => {
  const i = world.get(id).index;
  return [m.displayPos[3 * i]!, m.displayPos[3 * i + 1]!, m.displayPos[3 * i + 2]!];
};
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('ScaleModel', () => {
  // A camera 30 AU above the ecliptic: the "whole solar system" view.
  const far = [0, 0, 4.5e9];

  it('is the identity at β = 0 (true scale)', () => {
    const m = new ScaleModel(world);
    m.beta = 0;
    m.update(far);
    for (const b of world.bodies) {
      if (!b.available) continue;
      expect(m.radiusScale[b.index]).toBe(1);
      expect(dist(pos(m, b.id), [b.state[0]!, b.state[1]!, b.state[2]!])).toBe(0);
    }
  });

  it('never moves planets or the Sun, and keeps every moon outside its magnified primary', () => {
    const m = new ScaleModel(world);
    m.update(far);
    for (const b of world.bodies) {
      if (!b.available || !b.renderable) continue;
      const truePos = [b.state[0]!, b.state[1]!, b.state[2]!];
      if (!b.parent || b.parent.body.kind === 'star') {
        expect(dist(pos(m, b.id), truePos)).toBe(0);
        continue;
      }
      const p = b.parent;
      const centreGap = dist(pos(m, b.id), pos(m, p.id));
      const clearance = m.displayRadius(p.index) + m.displayRadius(b.index);
      expect(centreGap).toBeGreaterThan(clearance);
    }
  });

  it('keeps Saturn’s moons clear of its magnified rings', () => {
    const m = new ScaleModel(world);
    const saturn = world.get('saturn');
    for (const camera of [far, [saturn.state[0]! + 1.5e8, saturn.state[1]!, saturn.state[2]!]]) {
      m.update(camera);
      const rings = saturn.ringOuterKm * m.radiusScale[saturn.index]!;
      expect(rings).toBeGreaterThan(2 * m.displayRadius(saturn.index));
      let moons = 0;
      for (const b of world.bodies) {
        if (b.parent !== saturn || !b.available) continue;
        moons++;
        const gap = dist(pos(m, b.id), pos(m, 'saturn')) - m.displayRadius(b.index);
        expect(gap, b.id).toBeGreaterThan(rings);
      }
      expect(moons).toBeGreaterThanOrEqual(7);
    }
  });

  it('caps the Sun well inside Mercury’s perihelion', () => {
    const m = new ScaleModel(world);
    m.update([0, 0, 1.5e10]);
    const sun = world.get('sun');
    expect(m.displayRadius(sun.index)).toBeLessThan(0.25 * 46.0e6);
  });

  it('is exactly true scale for a close-up (Moon from 20 000 km)', () => {
    const m = new ScaleModel(world);
    const moon = world.get('moon');
    m.update([moon.state[0]! + 2e4, moon.state[1]!, moon.state[2]!]);
    expect(m.radiusScale[moon.index]).toBe(1);
    expect(m.radiusScale[world.get('earth').index]).toBe(1);
    expect(dist(pos(m, 'moon'), [moon.state[0]!, moon.state[1]!, moon.state[2]!])).toBe(0);
  });

  it('interpolates in log space with β', () => {
    const m = new ScaleModel(world);
    m.update(far);
    const full = m.radiusScale[world.get('jupiter').index]!;
    m.beta = 0.5;
    m.update(far);
    expect(m.radiusScale[world.get('jupiter').index]).toBeCloseTo(Math.sqrt(full), 9);
  });
  /** Halley at `iso`, its head's radius if it is active, and a scale model of that world. */
  const halleyAt = (iso: string) => {
    const w = new World(catalog, createEphemeris(catalog));
    w.update(Instant.fromIso(iso));
    const halley = w.get('halley');
    const sun = w.get('sun');
    const h = halley.state;
    const r = Math.hypot(h[0]! - sun.state[0]!, h[1]! - sun.state[1]!, h[2]! - sun.state[2]!);
    const law = halley.body.magnitude;
    if (law?.model !== 'comet') throw new Error('Halley has no comet magnitude law');
    return { halley, h, head: activeHeadKm(law, r), m: new ScaleModel(w) };
  };

  it('keeps an active comet’s magnified nucleus well inside its head (Halley, March 1986)', () => {
    const { halley, h, head: active, m } = halleyAt('1986-03-10T00:00:00Z');
    if (active === null) throw new Error('Halley is not active in March 1986');
    const head = active;
    for (const dKm of [6e7, 3e6, 1e5, 1e3]) {
      m.update([h[0]! + dKm, h[1]!, h[2]!]);
      const uncapped = Math.max((dKm * m.params.thetaMin) / halley.meanRadiusKm, 1);
      const shown = m.displayRadius(halley.index);
      // Within the cap, at least true size, and the readable size wherever that fits.
      expect(shown).toBeLessThanOrEqual(m.params.nucleusInHead * head * (1 + 1e-12));
      expect(m.radiusScale[halley.index]).toBeGreaterThanOrEqual(1);
      expect(shown).toBeCloseTo(
        Math.min(uncapped, (m.params.nucleusInHead * head) / halley.meanRadiusKm) *
          halley.meanRadiusKm,
        6,
      );
    }
    // From 0.4 au the readable size (0.004 rad, 240,000 km) would be wider than the head.
    expect(6e7 * m.params.thetaMin).toBeGreaterThan(head);
  });

  it('magnifies an inactive comet’s nucleus like any small body (Halley near aphelion)', () => {
    const { halley, h, head, m } = halleyAt('2026-12-06T00:00:00Z');
    expect(head).toBeNull();
    for (const dKm of [6e7, 2e6, 1e3]) {
      m.update([h[0]! + dKm, h[1]!, h[2]!]);
      const readable = (dKm * m.params.thetaMin) / halley.meanRadiusKm;
      expect(m.radiusScale[halley.index]).toBeCloseTo(
        Math.min(Math.max(readable, 1), m.params.bodyMax),
        9,
      );
    }
  });
});
