import * as Astronomy from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { getCatalog } from '@/catalog';
import { toHorizontal } from '@/core/frames';
import { IDENTITY } from '@/core/math/mat3';
import { cross, dot, norm, sub, type Vec3 } from '@/core/math/vec3';
import { Instant } from '@/core/time';
import { C_KM_S } from '@/core/units/constants';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { astroTime } from '@/ephemeris/providers/astronomyEngine';
import { ApparentPlaces } from './apparent';
import { ScaleModel } from './scale';
import { EYE_HEIGHT_M, skyFrame, type EarthNow } from './sky';
import { World } from './world';

const catalog = getCatalog();
const world = new World(catalog, createEphemeris(catalog));
const scale = new ScaleModel(world);
// The sky view shows true scale.
scale.beta = 0;
const ARCSEC = Math.PI / 648000;

const angle = (a: Vec3, b: Vec3) => Math.atan2(norm(cross(a, b)), dot(a, b));

function earthNow(): EarthNow {
  const e = world.get('earth');
  const o = 3 * e.index;
  const d = scale.displayPos;
  const r = e.radiiKm!;
  return {
    centre: [d[o]!, d[o + 1]!, d[o + 2]!],
    icrfToEarth: e.icrfToBody ?? IDENTITY,
    aKm: r[0],
    cKm: r[2],
  };
}

function displayed(id: string): Vec3 {
  const o = 3 * world.get(id).index;
  const d = scale.displayPos;
  return [d[o]!, d[o + 1]!, d[o + 2]!];
}

const PARIS = { latDeg: 48.853, lonDeg: 2.349 };
const BODIES: [string, Astronomy.Body][] = [
  ['sun', Astronomy.Body.Sun],
  ['moon', Astronomy.Body.Moon],
  ['mercury', Astronomy.Body.Mercury],
  ['venus', Astronomy.Body.Venus],
  ['mars', Astronomy.Body.Mars],
  ['jupiter', Astronomy.Body.Jupiter],
  ['saturn', Astronomy.Body.Saturn],
  ['uranus', Astronomy.Body.Uranus],
  ['neptune', Astronomy.Body.Neptune],
];

/** Stand at `place` at `iso` and compute this frame's apparent places under air `k`. */
function standAt(iso: string, k: number) {
  const t = Instant.fromIso(iso);
  world.update(t);
  const e = world.get('earth').state;
  scale.update([e[0]! + 7000, e[1]!, e[2]!]);
  const f = skyFrame(PARIS, earthNow());
  const ap = new ApparentPlaces(world, scale);
  ap.apply(f.eye, 'earth', f.up, k);
  return { t, f, ap };
}

describe('apparent places from the ground (sim/apparent.ts)', () => {
  // The B tier is astronomy-engine's own ephemeris, so this compares the reductions alone:
  // its light time is iterated where ours is first order, and it leaves out the Earth's
  // turning in the aberration (0.3″ at the equator). Its refraction is compared in the mode
  // that holds the lift below −1°, as Horizons and ours do ('normal' tapers it to the nadir).
  it.each(['2026-12-11T19:00:00Z', '2026-12-12T07:30:00Z', '2027-06-21T21:15:00Z'])(
    'match astronomy-engine’s topocentric places to 1″ at %s',
    (iso) => {
      for (const [k, refraction] of [
        [1, 'jplhor'],
        [0, null],
      ] as const) {
        const { t, f } = standAt(iso, k);
        const obs = new Astronomy.Observer(PARIS.latDeg, PARIS.lonDeg, EYE_HEIGHT_M);
        const time = astroTime(t.tdb);
        for (const [id, body] of BODIES) {
          const eq = Astronomy.Equator(body, time, obs, true, true);
          const h = Astronomy.Horizon(time, obs, eq.ra, eq.dec, refraction as 'jplhor');
          if (h.altitude < -1) continue;
          const ours = toHorizontal(sub(displayed(id), f.eye), f);
          const u = (az: number, alt: number): Vec3 => {
            const a = (az * Math.PI) / 180;
            const e = (alt * Math.PI) / 180;
            return [Math.cos(e) * Math.sin(a), Math.cos(e) * Math.cos(a), Math.sin(e)];
          };
          const err = angle(u(ours.azDeg, ours.altDeg), u(h.azimuth, h.altitude)) / ARCSEC;
          expect(err, `${id} (k = ${k})`).toBeLessThan(1);
        }
      }
    },
  );

  it('keeps each place before refraction, and the eye’s velocity', () => {
    const { f, ap } = standAt('2026-12-11T16:40:00Z', 1);
    const sun = world.get('sun').index;
    const air: Vec3 = [ap.airless[3 * sun]!, ap.airless[3 * sun + 1]!, ap.airless[3 * sun + 2]!];
    const seen = sub(displayed('sun'), f.eye);
    const before = sub(air, f.eye);
    // Near sunset the air lifts the Sun by about half a degree, straight up.
    const lift =
      Math.asin(dot(seen, f.up) / norm(seen)) - Math.asin(dot(before, f.up) / norm(before));
    expect(lift / ARCSEC).toBeGreaterThan(600);
    expect(Math.abs(dot(cross(before, seen), f.up))).toBeLessThan(1e-9 * norm(seen) ** 2);
    // Earth's orbital speed and Paris's turning: 29–31 km/s.
    const v = norm(ap.beta) * C_KM_S;
    expect(v).toBeGreaterThan(29);
    expect(v).toBeLessThan(31);
    // The ground stays where it is.
    const earth = world.get('earth').index;
    expect(ap.airless[3 * earth]).toBe(scale.displayPos[3 * earth]);
    ap.clear();
    expect(ap.active).toBe(false);
    expect(ap.k).toBe(0);
  });

  it('reduces one body on demand as each frame does, without writing', () => {
    // A look chosen between frames (entering the sky from space) must aim where the next
    // frame will draw the body.
    const t = Instant.fromIso('2026-12-11T19:00:00Z');
    world.update(t);
    const e = world.get('earth').state;
    scale.update([e[0]! + 7000, e[1]!, e[2]!]);
    const f = skyFrame(PARIS, earthNow());
    const ap = new ApparentPlaces(world, scale);
    const saturn = world.get('saturn');
    const before = displayed('saturn');
    const seen = ap.seen(saturn, f.eye, 'earth', f.up, 1);
    expect(displayed('saturn')).toEqual(before);
    ap.apply(f.eye, 'earth', f.up, 1);
    const after = displayed('saturn');
    expect(angle(sub(seen, f.eye), sub(after, f.eye))).toBeLessThan(1e-15);
    expect(ap.seen(world.get('earth'), f.eye, 'earth', f.up, 1)).toEqual(displayed('earth'));
  });
});
