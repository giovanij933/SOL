/**
 * Where a phone points, from the angles its motion sensors report (W3C DeviceOrientation
 * Event Specification).
 *
 * The device's frame: x to the right of the screen, y up the screen in its natural
 * (portrait) orientation, z out of the screen towards the person holding it. The Earth's
 * frame: x east, y north, z up. The angles are intrinsic Tait–Bryan angles Z-X'-Y'': the
 * device's frame is the Earth's rotated by α about z, then by β about the new x, then by γ
 * about the newest y, so a vector's Earth components are R = Rz(α)·Rx(β)·Ry(γ) times its
 * device components. α counts counter-clockwise seen from above, from north when the event
 * is absolute (`deviceorientationabsolute`, or iOS's `webkitCompassHeading` applied).
 *
 * The back camera looks along −z; the screen's up is device y turned by the screen's own
 * rotation (`screen.orientation.angle`: 90 when the phone lies on its right side in
 * landscape, its top to the left). Compasses find magnetic north: `trueAlpha` subtracts the
 * declination (east positive) so α counts from true north.
 *
 * Pure: no DOM.
 */

import { DEG, RAD } from '@/core/math/angles';
import type { Vec3 } from '@/core/math/vec3';

export interface DeviceAngles {
  readonly alphaDeg: number;
  readonly betaDeg: number;
  readonly gammaDeg: number;
}

/** The device-to-Earth rotation R (row-major), Earth = R · device. */
export function deviceToEarth(a: DeviceAngles): readonly number[] {
  const ca = Math.cos(a.alphaDeg * DEG);
  const sa = Math.sin(a.alphaDeg * DEG);
  const cb = Math.cos(a.betaDeg * DEG);
  const sb = Math.sin(a.betaDeg * DEG);
  const cg = Math.cos(a.gammaDeg * DEG);
  const sg = Math.sin(a.gammaDeg * DEG);
  // Rz(α) · Rx(β) · Ry(γ).
  return [
    ca * cg - sa * sb * sg,
    -sa * cb,
    ca * sg + sa * sb * cg,
    sa * cg + ca * sb * sg,
    ca * cb,
    sa * sg - ca * sb * cg,
    -cb * sg,
    sb,
    cb * cg,
  ];
}

/**
 * Where the back camera looks and which way is up on the screen, in the Earth's frame
 * (east, north, up), for a screen turned by `screenAngleDeg`.
 */
export function deviceView(a: DeviceAngles, screenAngleDeg: number): { forward: Vec3; up: Vec3 } {
  const R = deviceToEarth(a);
  const t = screenAngleDeg * DEG;
  // Screen up in device coordinates: device y turned clockwise (seen from the front) by t.
  const ux = Math.sin(t);
  const uy = Math.cos(t);
  return {
    forward: [-R[2]!, -R[5]!, -R[8]!],
    up: [R[0]! * ux + R[1]! * uy, R[3]! * ux + R[4]! * uy, R[6]! * ux + R[7]! * uy],
  };
}

/** Azimuth (from north through east) and altitude of an Earth-frame direction (degrees). */
export function horizontal(v: Vec3): { azDeg: number; altDeg: number } {
  const h = Math.hypot(v[0], v[1]);
  const az = Math.atan2(v[0], v[1]) * RAD;
  return { azDeg: az < 0 ? az + 360 : az, altDeg: Math.atan2(v[2], h) * RAD };
}

/** α from true north, given α from magnetic north and the declination (east positive). */
export function trueAlpha(magneticAlphaDeg: number, declinationDeg: number): number {
  return wrap360(magneticAlphaDeg - declinationDeg);
}

/**
 * iOS reports α from an arbitrary start and, apart, the compass heading of the device
 * (clockwise from magnetic north). Their relation fixes the offset that makes α absolute:
 * the heading is 360° − α_absolute.
 */
export function iosAlphaOffset(alphaDeg: number, compassHeadingDeg: number): number {
  return wrap360(360 - compassHeadingDeg - alphaDeg);
}

/** Exponential smoothing of an angle (degrees) towards `target`, the short way round. */
export function smoothAngle(currentDeg: number, targetDeg: number, k: number): number {
  const d = ((((targetDeg - currentDeg) % 360) + 540) % 360) - 180;
  return wrap360(currentDeg + d * k);
}

export function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}
