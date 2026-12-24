import { describe, expect, it } from 'vitest';
import { cross, dot, norm, type Vec3 } from '@/core/math/vec3';
import {
  deviceToEarth,
  deviceView,
  horizontal,
  iosAlphaOffset,
  smoothAngle,
  trueAlpha,
} from './device';

const close = (a: Vec3, b: Vec3, eps = 1e-12) => {
  for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i]!, -Math.log10(eps));
};

describe('where the phone points', () => {
  it('lying flat, face up: the camera looks down, the top of the screen north', () => {
    const v = deviceView({ alphaDeg: 0, betaDeg: 0, gammaDeg: 0 }, 0);
    close(v.forward, [0, 0, -1]);
    close(v.up, [0, 1, 0]);
  });

  it('held upright: the camera looks at the horizon, up is the zenith', () => {
    const v = deviceView({ alphaDeg: 0, betaDeg: 90, gammaDeg: 0 }, 0);
    close(v.forward, [0, 1, 0]);
    close(v.up, [0, 0, 1]);
    // α counts counter-clockwise: 90° faces west.
    const w = horizontal(deviceView({ alphaDeg: 90, betaDeg: 90, gammaDeg: 0 }, 0).forward);
    expect(w.azDeg).toBeCloseTo(270, 9);
    expect(w.altDeg).toBeCloseTo(0, 9);
  });

  it('tipped back past upright: the camera looks up', () => {
    const h = horizontal(deviceView({ alphaDeg: 30, betaDeg: 135, gammaDeg: 0 }, 0).forward);
    expect(h.altDeg).toBeCloseTo(45, 9);
    expect(h.azDeg).toBeCloseTo(330, 9);
  });

  it('in landscape (top to the left), the screen’s up is the device’s right side', () => {
    // Device x up, y west, z south: the camera faces north.
    const v = deviceView({ alphaDeg: 90, betaDeg: 0, gammaDeg: -90 }, 90);
    close(v.forward, [0, 1, 0]);
    close(v.up, [0, 0, 1]);
    // Upside down in landscape the other way (top to the right).
    const u = deviceView({ alphaDeg: -90, betaDeg: 0, gammaDeg: 90 }, 270);
    close(u.forward, [0, 1, 0]);
    close(u.up, [0, 0, 1]);
  });

  it('gives an orthonormal frame for any angles', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 500; i++) {
      const a = { alphaDeg: 180 + 180 * rnd(), betaDeg: 180 * rnd(), gammaDeg: 90 * rnd() };
      const R = deviceToEarth(a);
      // Rows orthonormal.
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) {
          const d =
            R[3 * r]! * R[3 * c]! + R[3 * r + 1]! * R[3 * c + 1]! + R[3 * r + 2]! * R[3 * c + 2]!;
          expect(d).toBeCloseTo(r === c ? 1 : 0, 12);
        }
      const v = deviceView(a, [0, 90, 180, 270][i % 4]!);
      expect(norm(v.forward)).toBeCloseTo(1, 12);
      expect(norm(v.up)).toBeCloseTo(1, 12);
      expect(dot(v.forward, v.up)).toBeCloseTo(0, 12);
      expect(norm(cross(v.forward, v.up))).toBeCloseTo(1, 12);
    }
  });
});

describe('north', () => {
  it('turns magnetic α into true α by the declination', () => {
    // Magnetic north 10° east of true north: a phone whose top faces magnetic north faces
    // azimuth 10°, which is α = −10° (350°) from true north.
    expect(trueAlpha(0, 10)).toBeCloseTo(350, 12);
    const h = horizontal(
      deviceView({ alphaDeg: trueAlpha(0, 10), betaDeg: 90, gammaDeg: 0 }, 0).forward,
    );
    expect(h.azDeg).toBeCloseTo(10, 9);
  });

  it('makes iOS’s relative α absolute from its compass heading', () => {
    // The phone faces heading 40° (clockwise); its relative α happens to read 100°.
    const off = iosAlphaOffset(100, 40);
    const h = horizontal(deviceView({ alphaDeg: 100 + off, betaDeg: 90, gammaDeg: 0 }, 0).forward);
    expect(h.azDeg).toBeCloseTo(40, 9);
  });

  it('smooths angles the short way round', () => {
    expect(smoothAngle(350, 10, 0.5)).toBeCloseTo(0, 12);
    expect(smoothAngle(10, 350, 0.5)).toBeCloseTo(0, 12);
    expect(smoothAngle(90, 100, 1)).toBeCloseTo(100, 12);
  });
});
