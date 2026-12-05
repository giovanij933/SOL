import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { Instant } from '@/core/time';
import { createEphemeris } from '@/ephemeris/fromCatalog';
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
});
