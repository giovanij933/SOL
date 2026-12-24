import * as Astronomy from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import { celestialToTerrestrial, enuBasisItrs, toHorizontal } from '@/core/frames';
import { apply } from '@/core/math/mat3';
import { frameFromQuat, quatFromFrame, slerpQuat } from '@/core/math/quat';
import { cross, dot, norm, normalize, sub, type Vec3 } from '@/core/math/vec3';
import { Instant } from '@/core/time';
import { astroTime } from '@/ephemeris/providers/astronomyEngine';
import type { CameraPose } from './camera';
import {
  EYE_HEIGHT_M,
  FOV_MAX_DEG,
  FOV_MIN_DEG,
  lookVectors,
  skyFrame,
  SkyView,
  verticalFov,
  type EarthNow,
} from './sky';

// The drawn Earth's radii (IAU 2015, catalogue).
const A = 6378.1366;
const C = 6356.7519;
const CENTRE: Vec3 = [1.4e8, -2.1e7, 5.3e6];
const DEG = Math.PI / 180;

function earthAt(iso: string): EarthNow {
  const t = Instant.fromIso(iso);
  return { centre: CENTRE, icrfToEarth: celestialToTerrestrial(t.ut1, t.tt), aKm: A, cKm: C };
}

const PLACES = [
  { latDeg: 0, lonDeg: 0 },
  { latDeg: 48.853, lonDeg: 2.349 },
  { latDeg: -33.868, lonDeg: 151.207 },
  { latDeg: 78.223, lonDeg: 15.627 },
  { latDeg: -77.846, lonDeg: 166.676 },
  { latDeg: 90, lonDeg: 0 },
];

/** Angle between two vectors, exact near 0 (acos is not: it cannot resolve 2 × 10⁻⁸ rad). */
const angle = (a: Vec3, b: Vec3) => Math.atan2(norm(cross(a, b)), dot(a, b));

describe('the sky view frame', () => {
  const earth = earthAt('2026-12-11T19:00:00Z');

  it('puts the eye 1.7 m above the drawn ellipsoid, along its normal', () => {
    for (const place of PLACES) {
      const f = skyFrame(place, earth);
      const p = apply(earth.icrfToEarth, sub(f.eye, CENTRE));
      const n = enuBasisItrs({ ...place, heightM: 0 }).up;
      const h = EYE_HEIGHT_M / 1000;
      const foot: Vec3 = [p[0] - n[0] * h, p[1] - n[1] * h, p[2] - n[2] * h];
      const level = (foot[0] ** 2 + foot[1] ** 2) / A ** 2 + foot[2] ** 2 / C ** 2;
      // Relative to a centre 1.4 × 10⁸ km away, float64 holds the eye to 0.03 mm: 1e-11 of
      // the radius is 0.06 mm.
      expect(Math.abs(level - 1)).toBeLessThan(1e-11);
    }
  });

  it('is orthonormal and right-handed: east × north = up', () => {
    for (const place of PLACES) {
      const f = skyFrame(place, earth);
      for (const v of [f.east, f.north, f.up]) expect(norm(v)).toBeCloseTo(1, 14);
      expect(dot(f.east, f.north)).toBeCloseTo(0, 14);
      expect(dot(f.east, f.up)).toBeCloseTo(0, 14);
      const c = cross(f.east, f.north);
      expect(angle(c, f.up)).toBeLessThan(1e-12);
    }
  });

  it('agrees with astronomy-engine’s horizon frame to 0.1″', () => {
    // astronomy-engine turns J2000 mean-equator vectors into the horizon frame with its own
    // precession, nutation and sidereal time (our ΔT installed). Ours: IAU 2006/2000B from
    // GCRS, whose frame bias (0.02″) is the one known difference.
    let worst = 0;
    for (const iso of ['1950-03-01T04:00:00Z', '2026-12-11T19:00:00Z', '2099-07-04T22:30:00Z']) {
      const e = earthAt(iso);
      const time = astroTime(Instant.fromIso(iso).tdb);
      for (const place of PLACES.slice(0, 5)) {
        const f = skyFrame(place, e);
        const rot = Astronomy.Rotation_EQJ_HOR(
          time,
          new Astronomy.Observer(place.latDeg, place.lonDeg, 0),
        );
        for (let k = 0; k < 12; k++) {
          const dir = normalize([Math.cos(k * 1.7), Math.sin(k * 2.3), Math.cos(k * 0.9) - 0.2]);
          const ours = toHorizontal(dir, f);
          const v = Astronomy.RotateVector(rot, new Astronomy.Vector(dir[0], dir[1], dir[2], time));
          const theirs = Astronomy.HorizonFromVector(v, '');
          const dAlt = ours.altDeg - theirs.lat;
          let dAz = ours.azDeg - theirs.lon;
          dAz -= 360 * Math.round(dAz / 360);
          const sep = Math.hypot(dAlt, dAz * Math.cos(ours.altDeg * DEG)) * 3600;
          worst = Math.max(worst, sep);
        }
      }
    }
    expect(worst).toBeLessThan(0.1);
  });

  it('looks where asked, with up on the screen towards the zenith', () => {
    const f = skyFrame(PLACES[1]!, earth);
    for (let az = 0; az < 360; az += 37) {
      for (const alt of [-90, -45, -5, 0, 12, 60, 89, 90]) {
        const v = lookVectors(f, az * DEG, alt * DEG);
        const h = toHorizontal(v.forward, f);
        expect(h.altDeg).toBeCloseTo(alt, 9);
        if (Math.abs(alt) < 90)
          expect(Math.abs(((h.azDeg - az + 540) % 360) - 180)).toBeLessThan(1e-9);
        expect(norm(v.up)).toBeCloseTo(1, 14);
        expect(dot(v.up, v.forward)).toBeCloseTo(0, 14);
        // Level: up has no component along the horizontal right-hand direction.
        const right = cross(v.forward, v.up);
        expect(dot(right, f.up)).toBeCloseTo(0, 12);
        expect(dot(v.up, f.up)).toBeGreaterThanOrEqual(-1e-12);
      }
    }
  });
});

describe('the field of view', () => {
  it('spans the shorter side', () => {
    expect(verticalFov(70 * DEG, 16 / 9)).toBeCloseTo(70 * DEG, 12);
    const portrait = verticalFov(70 * DEG, 390 / 844);
    const horizontal = 2 * Math.atan(Math.tan(portrait / 2) * (390 / 844));
    expect(horizontal).toBeCloseTo(70 * DEG, 12);
  });

  it('zooms within its limits', () => {
    const v = new SkyView();
    v.smoothing = 0;
    v.zoomBy(1e-6);
    expect(v.getGoal().fovDeg).toBeCloseTo(FOV_MIN_DEG, 9);
    v.zoomBy(1e9);
    expect(v.getGoal().fovDeg).toBeCloseTo(FOV_MAX_DEG, 9);
  });
});

describe('looking around', () => {
  const earth = earthAt('2026-12-11T19:00:00Z');

  it('turns the shorter way round', () => {
    const v = new SkyView();
    v.smoothing = 0;
    v.setLook({ azDeg: 350, altDeg: 10 });
    v.turnTo({ azDeg: 10 });
    v.update(0.1, earth);
    expect(v.getLook().azDeg).toBeCloseTo(10, 9);
    // Through north, not back round through south.
    v.setLook({ azDeg: 350 });
    v.smoothing = 0.09;
    v.turnTo({ azDeg: 10 });
    v.update(0.05, earth);
    const az = v.getLook().azDeg;
    expect(az > 350 || az < 10).toBe(true);
  });

  it('drags the sky with the pointer at the centre of the view', () => {
    const v = new SkyView();
    v.smoothing = 0;
    v.place = PLACES[1]!;
    v.setViewport(800, 600);
    v.setLook({ azDeg: 180, altDeg: 0, fovDeg: 60 });
    const before = v.update(0, earth);
    // A point 100 px right of the centre…
    const t = Math.tan(before.fovY / 2);
    const right = normalize(cross(before.forward, before.up));
    const ray = (dxPx: number, pose: CameraPose): Vec3 => {
      const k = (dxPx / 300) * t;
      const r = normalize(cross(pose.forward, pose.up));
      return normalize([
        pose.forward[0] + k * r[0],
        pose.forward[1] + k * r[1],
        pose.forward[2] + k * r[2],
      ]);
    };
    const p = ray(4, before);
    expect(norm(right)).toBeCloseTo(1, 12);
    // …dragged 4 px left comes to the centre (exact to second order in the angle: a drag
    // is many such small moves).
    v.dragBy(-4, 0, 600);
    const after = v.update(0, earth);
    expect(angle(after.forward, p) / DEG).toBeLessThan(1e-4);
  });
});

describe('arriving and leaving', () => {
  const earth = earthAt('2026-12-11T19:00:00Z');
  const place = PLACES[1]!;

  function spacePose(): CameraPose {
    // 20,000 km above the place, looking down.
    const f = skyFrame(place, earth, 2e7);
    return {
      position: f.eye,
      forward: [-f.up[0], -f.up[1], -f.up[2]],
      up: f.north,
      fovY: 50 * DEG,
      altitudeKm: 2e4,
      targetDistanceKm: 2.6e4,
    };
  }

  function run(v: SkyView, e: EarthNow): CameraPose[] {
    const poses: CameraPose[] = [];
    for (let i = 0; i < 2000 && v.moving; i++) poses.push(v.update(1 / 60, e));
    return poses;
  }

  it('descends to the ground pose, smoothly and never below the ground', () => {
    const v = new SkyView();
    v.place = place;
    v.setLook({ azDeg: 200, altDeg: 25, fovDeg: 70 });
    const start = spacePose();
    v.arrive(start, earth);
    expect(v.moving).toBe(true);
    const poses = run(v, earth);
    expect(v.moving).toBe(false);
    expect(poses.length).toBeGreaterThan(100);
    // First step close to the start; the last is the ground pose.
    expect(norm(sub(poses[0]!.position, start.position)) / 2e4).toBeLessThan(0.01);
    const ground = v.groundPose(earth);
    const last = poses[poses.length - 1]!;
    expect(norm(sub(last.position, ground.position))).toBeLessThan(1e-9);
    expect(angle(last.forward, ground.forward)).toBeLessThan(1e-9);
    for (let i = 1; i < poses.length; i++) {
      const a = poses[i - 1]!;
      const b = poses[i]!;
      expect(b.altitudeKm).toBeGreaterThan(0);
      // No jumps: at 60 frames a second each moves less than a fifth of the altitude (the
      // descent peaks near 6 e-folds a second) and turns less than 3°.
      expect(norm(sub(b.position, a.position))).toBeLessThan(0.2 * a.altitudeKm + 1e-6);
      expect(angle(a.forward, b.forward) / DEG).toBeLessThan(3);
    }
  });

  it('climbs back to the given pose', () => {
    const v = new SkyView();
    v.place = place;
    v.smoothing = 0;
    v.setLook({ azDeg: 90, altDeg: 10, fovDeg: 70 });
    v.update(0, earth);
    const target = spacePose();
    let ended = '';
    v.onPathEnd = (k) => (ended = k);
    v.depart(target, earth);
    const poses = run(v, earth);
    expect(ended).toBe('depart');
    const last = poses[poses.length - 1]!;
    expect(norm(sub(last.position, target.position))).toBeLessThan(1e-6);
    expect(angle(last.forward, target.forward)).toBeLessThan(1e-9);
    expect(angle(last.up, target.up)).toBeLessThan(1e-9);
  });
});

describe('quaternions', () => {
  it('round-trip a camera frame and interpolate along the shorter arc', () => {
    const f = normalize([0.3, -0.5, 0.8]);
    const u0 = normalize(cross(cross(f, [0, 0, 1]), f));
    const q = quatFromFrame(f, u0);
    const back = frameFromQuat(q);
    expect(angle(back.forward, f)).toBeLessThan(1e-12);
    expect(angle(back.up, u0)).toBeLessThan(1e-12);
    const q2 = quatFromFrame([0, 0, -1], [0, 1, 0]);
    const mid = frameFromQuat(slerpQuat(q, q2, 0.5));
    const end = frameFromQuat(q2);
    // Halfway in angle.
    expect(angle(mid.forward, f)).toBeCloseTo(angle(mid.forward, end.forward), 9);
  });
});

describe('pointing the phone', () => {
  const earth = earthAt('2026-12-11T19:00:00Z');
  const place = PLACES[1]!;
  // East, north and up at the place, in ICRF.
  const frame = skyFrame(place, earth);
  const enu = (v: Vec3): Vec3 => [dot(v, frame.east), dot(v, frame.north), dot(v, frame.up)];

  it('looks where the phone faces, its screen’s up included', () => {
    const v = new SkyView();
    v.smoothing = 0;
    v.place = place;
    v.setLook({ azDeg: 0, altDeg: 0 });
    // Facing south-east, 30° up, the phone tilted 20° to the right.
    const f = lookVectors(
      { east: [1, 0, 0], north: [0, 1, 0], up: [0, 0, 1] },
      135 * DEG,
      30 * DEG,
    );
    const right = normalize(cross(f.forward, f.up));
    const c = Math.cos(20 * DEG);
    const s = Math.sin(20 * DEG);
    const up: Vec3 = [
      f.up[0] * c + right[0] * s,
      f.up[1] * c + right[1] * s,
      f.up[2] * c + right[2] * s,
    ];
    v.point(f.forward, up);
    expect(v.pointing).toBe(true);
    const pose = v.update(0.016, earth);
    expect(angle(enu(pose.forward), f.forward)).toBeLessThan(1e-9);
    expect(angle(enu(pose.up), up)).toBeLessThan(1e-9);
    expect(v.getLook().azDeg).toBeCloseTo(135, 7);
    expect(v.getLook().altDeg).toBeCloseTo(30, 7);
  });

  it('turns smoothly from the view it had, and through the zenith without spinning', () => {
    const v = new SkyView();
    v.place = place;
    v.setLook({ azDeg: 0, altDeg: 80 });
    v.update(0, earth);
    // The phone straight up, its top to the south: past the zenith from the view's side.
    v.point([0, 0, 1], [0, -1, 0]);
    let prev = v.update(0, earth).forward;
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      const pose = v.update(1 / 60, earth);
      worst = Math.max(worst, angle(prev, pose.forward));
      prev = pose.forward;
    }
    // About 10° in all, in steps no larger than the first: no jumps.
    expect(worst / DEG).toBeLessThan(2);
    expect(angle(enu(prev), [0, 0, 1]) / DEG).toBeLessThan(0.01);
  });

  it('turns its heading with sideways drags, and level again when it stops', () => {
    const v = new SkyView();
    v.smoothing = 0;
    v.place = place;
    v.setViewport(800, 600);
    v.setLook({ azDeg: 0, altDeg: 0, fovDeg: 60 });
    v.point([0, 1, 0], [0, 0, 1]);
    v.update(0, earth);
    // Dragging the sky to the left turns the view to the right (east), as without the phone.
    v.dragBy(-100, 50, 600);
    v.update(0, earth);
    const look = v.getLook();
    expect(look.azDeg).toBeGreaterThan(5);
    expect(look.altDeg).toBeCloseTo(0, 9);
    // Explicit turns do not move it either: the phone decides.
    v.turnTo({ azDeg: 200, altDeg: 40, fovDeg: 30 });
    v.update(0, earth);
    expect(v.getLook().azDeg).toBeCloseTo(look.azDeg, 9);
    expect(v.getLook().fovDeg).toBeCloseTo(30, 9);
    // Stopping levels the view where it faces and hands it back to the ordinary look.
    v.point([0, 1, 0], [Math.sin(0.3), 0, Math.cos(0.3)]);
    v.update(0, earth);
    v.stopPointing();
    expect(v.pointing).toBe(false);
    const pose = v.update(0, earth);
    expect(angle(enu(pose.up), [0, 0, 1])).toBeLessThan(1e-9);
    v.turnTo({ azDeg: 90 });
    v.update(0, earth);
    expect(v.getLook().azDeg).toBeCloseTo(90, 9);
  });
});
