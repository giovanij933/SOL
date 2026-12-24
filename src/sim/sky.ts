/**
 * Sky view: the camera stands at the observer's place on Earth and looks around the sky.
 *
 * Where. The eye is EYE_HEIGHT_M above the drawn Earth (the IAU ellipsoid, without terrain)
 * at the place's geodetic latitude and longitude. The place's own height is not used: the
 * ground is a smooth ellipsoid, so a town at 1,600 m would float above it and its horizon
 * would dip by 1.3°. Earth turns as drawn (`World`: IAU 2006/2000B precession-nutation and
 * the Earth rotation angle from UT1), so the ground under the eye and the sky above it turn
 * together.
 *
 * Looking. The centre of the view has an azimuth (from north through east) and an altitude
 * in the local horizon frame, whose zenith is the ellipsoid's normal; the field of view
 * spans the screen's shorter side. Up on the screen is the direction of increasing altitude,
 * so the horizon stays level, including looking straight up or down. Each is smoothed like
 * the space camera's controls.
 *
 * Pointing. A phone's orientation can drive the look instead (`point`, from
 * app/pointing.ts): the direction its back camera faces and its screen's up, in the local
 * east-north-up frame, followed with the same smoothing as a quaternion (az/alt angles
 * would spin at the zenith), so the horizon tilts as the phone does. Sideways drags then
 * turn the heading the sensors give (`headingOffset`), to line the view up with the sky when
 * the compass is off; `stopPointing` turns the view back level from wherever it is.
 *
 * Arriving and leaving. From a pose in space above the place the camera descends on a path
 * logarithmic in altitude (the same perceived speed at 20,000 km and at 2 m) while it turns
 * from the ground to the sky in the last part; leaving reverses this. Paths are computed in
 * Earth's frame, so they turn with the ground.
 *
 * Pure: no DOM, no three.js.
 */

import { DEG, RAD } from '@/core/math/angles';
import { applyTranspose, apply, type Mat3 } from '@/core/math/mat3';
import { frameFromQuat, quatFromFrame, slerpQuat, type Quat } from '@/core/math/quat';
import { add, dot, norm, scale, sub, type Vec3 } from '@/core/math/vec3';
import { enuBasisItrs, geodeticToItrs, toHorizontal } from '@/core/frames/topocentric';
import type { CameraPose } from './camera';

/** Height of the eye above the ground (m). */
export const EYE_HEIGHT_M = 1.7;
/** Field of view across the screen's shorter side (degrees). */
export const FOV_MIN_DEG = 0.5;
export const FOV_MAX_DEG = 120;
export const FOV_DEFAULT_DEG = 70;
/** The vertical field never exceeds this (a tall phone screen in portrait). */
const FOV_Y_MAX_DEG = 150;
/** Shortest and longest arrival or departure (s). */
const PATH_MIN_S = 2;
const PATH_MAX_S = 5;

export interface SkyLook {
  /** Azimuth of the view's centre, from north through east (degrees). */
  readonly azDeg: number;
  /** Altitude of the view's centre (degrees). */
  readonly altDeg: number;
  /** Field of view across the screen's shorter side (degrees). */
  readonly fovDeg: number;
}

/** Earth as drawn this frame. */
export interface EarthNow {
  /** Displayed centre, SSB-relative ICRF (km). */
  readonly centre: Vec3;
  /** ICRF → Earth-fixed rotation. */
  readonly icrfToEarth: Mat3;
  /** Displayed equatorial and polar radii (km). */
  readonly aKm: number;
  readonly cKm: number;
}

/** The observer's eye and local horizon frame. */
export interface SkyFrame {
  /** The eye, SSB-relative ICRF (km). */
  readonly eye: Vec3;
  readonly east: Vec3;
  readonly north: Vec3;
  /** The zenith: the ellipsoid's normal. */
  readonly up: Vec3;
}

export interface Geodetic {
  readonly latDeg: number;
  readonly lonDeg: number;
}

/** The eye `eyeHeightM` above the drawn ellipsoid at `place`, and its horizon frame. */
export function skyFrame(place: Geodetic, earth: EarthNow, eyeHeightM = EYE_HEIGHT_M): SkyFrame {
  const loc = { latDeg: place.latDeg, lonDeg: place.lonDeg, heightM: eyeHeightM };
  const p = geodeticToItrs(loc, { aKm: earth.aKm, cKm: earth.cKm });
  const b = enuBasisItrs(loc);
  const M = earth.icrfToEarth;
  return {
    eye: add(earth.centre, applyTranspose(M, p)),
    east: applyTranspose(M, b.east),
    north: applyTranspose(M, b.north),
    up: applyTranspose(M, b.up),
  };
}

/** Unit vector at azimuth `az` and altitude `alt` (radians), and the direction up the screen. */
export function lookVectors(
  f: Pick<SkyFrame, 'east' | 'north' | 'up'>,
  az: number,
  alt: number,
): { forward: Vec3; up: Vec3 } {
  const ca = Math.cos(alt);
  const sa = Math.sin(alt);
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  const comb = (n: number, e: number, u: number): Vec3 => [
    n * f.north[0] + e * f.east[0] + u * f.up[0],
    n * f.north[1] + e * f.east[1] + u * f.up[1],
    n * f.north[2] + e * f.east[2] + u * f.up[2],
  ];
  // The derivative of the forward vector with respect to altitude.
  return { forward: comb(ca * cz, ca * sz, sa), up: comb(-sa * cz, -sa * sz, ca) };
}

/** Vertical field of view (radians) for a field `fov` across the shorter side. */
export function verticalFov(fov: number, aspect: number): number {
  if (!(aspect < 1)) return fov;
  return Math.min(2 * Math.atan(Math.tan(fov / 2) / aspect), FOV_Y_MAX_DEG * DEG);
}

/** The local east-north-up axes, as a frame for `lookVectors`. */
const ENU = { east: [1, 0, 0], north: [0, 1, 0], up: [0, 0, 1] } as const satisfies Pick<
  SkyFrame,
  'east' | 'north' | 'up'
>;

interface Device {
  /** Where the phone faces and its screen's up (east, north, up), as last reported. */
  forward: Vec3;
  up: Vec3;
  /** The orientation shown, approaching the phone's. */
  q: Quat;
  /** Turning back level (pointing ended): `q` approaches `level` instead. */
  level: Quat | null;
}

interface Look {
  az: number;
  alt: number;
  logFov: number;
}

/** A pose in Earth's frame: the eye relative to Earth's centre, and the camera's rotation. */
interface FixedPose {
  pos: Vec3;
  q: Quat;
}

interface Path {
  kind: 'arrive' | 'depart';
  t: number;
  duration: number;
  from: FixedPose;
  /** Fixed for a departure; for an arrival, the ground pose of the moment. */
  to: FixedPose | null;
  fovY0: number;
  fovY1: number;
}

export class SkyView {
  place: Geodetic = { latDeg: 0, lonDeg: 0 };
  /** Seconds for look smoothing; 0 disables inertia. */
  smoothing = 0.09;
  /** Called when an arrival or departure ends. */
  onPathEnd: ((kind: 'arrive' | 'depart') => void) | null = null;
  private cur: Look = { az: Math.PI, alt: 20 * DEG, logFov: Math.log(FOV_DEFAULT_DEG * DEG) };
  private goal: Look = { ...this.cur };
  private aspect = 16 / 9;
  private path: Path | null = null;
  private last: CameraPose | null = null;
  private device: Device | null = null;
  /** Radians added to the azimuth the phone reports (sideways drags while pointing). */
  headingOffset = 0;

  get pose(): CameraPose | null {
    return this.last;
  }

  /** The phone's orientation drives the look. */
  get pointing(): boolean {
    return this.device !== null && this.device.level === null;
  }

  /**
   * Follow the phone: it faces `forward` with its screen's `up` (east, north, up). The view
   * turns there from where it is with the usual smoothing.
   */
  point(forward: Vec3, up: Vec3): void {
    if (!this.device || this.device.level) {
      const q = this.device?.q ?? this.levelQuat(this.cur.az, this.cur.alt);
      this.device = { forward, up, q, level: null };
      return;
    }
    this.device.forward = forward;
    this.device.up = up;
  }

  /** Stop following the phone: the view turns level where it faces. */
  stopPointing(): void {
    const d = this.device;
    if (!d || d.level) return;
    const f = frameFromQuat(d.q).forward;
    const az = Math.atan2(f[0], f[1]);
    const alt = Math.atan2(f[2], Math.hypot(f[0], f[1]));
    d.level = this.levelQuat(az, alt);
  }

  private levelQuat(az: number, alt: number): Quat {
    const v = lookVectors(ENU, az, alt);
    return quatFromFrame(v.forward, v.up);
  }

  /** The phone's reported frame turned by the heading offset, as a quaternion. */
  private deviceGoal(d: Device): Quat {
    const c = Math.cos(this.headingOffset);
    const s = Math.sin(this.headingOffset);
    // A turn towards the east by the offset: clockwise seen from above.
    const turn = (v: Vec3): Vec3 => [v[0] * c + v[1] * s, -v[0] * s + v[1] * c, v[2]];
    return quatFromFrame(turn(d.forward), turn(d.up));
  }

  /** An arrival or departure is running. */
  get moving(): boolean {
    return this.path !== null;
  }

  setViewport(width: number, height: number): void {
    if (width > 0 && height > 0) this.aspect = width / height;
  }

  /** Current look (degrees). */
  getLook(): SkyLook {
    return {
      azDeg: (((this.cur.az * RAD) % 360) + 360) % 360,
      altDeg: this.cur.alt * RAD,
      fovDeg: Math.exp(this.cur.logFov) * RAD,
    };
  }

  /** The look being approached (degrees). */
  getGoal(): SkyLook {
    return {
      azDeg: (((this.goal.az * RAD) % 360) + 360) % 360,
      altDeg: this.goal.alt * RAD,
      fovDeg: Math.exp(this.goal.logFov) * RAD,
    };
  }

  /** Set the look at once (deep links, tests); omitted parts are kept. */
  setLook(look: Partial<SkyLook>): void {
    if (look.azDeg !== undefined || look.altDeg !== undefined) this.device = null;
    if (look.azDeg !== undefined) this.cur.az = this.goal.az = look.azDeg * DEG;
    if (look.altDeg !== undefined) this.cur.alt = this.goal.alt = clampAlt(look.altDeg * DEG);
    if (look.fovDeg !== undefined) this.cur.logFov = this.goal.logFov = clampLogFov(look.fovDeg);
  }

  /** Turn the view (radians): positive `dAz` towards the east, positive `dAlt` upwards. */
  lookBy(dAz: number, dAlt: number): void {
    if (this.path) return;
    if (this.pointing) {
      // The phone sets where the view looks; sideways turns line its compass up.
      this.headingOffset += dAz;
      return;
    }
    this.goal.az += dAz;
    this.goal.alt = clampAlt(this.goal.alt + dAlt);
  }

  /**
   * Drag the sky by (dx, dy) CSS pixels on a view `heightPx` tall: what is under the pointer
   * stays under it (exactly at the centre of the view).
   */
  dragBy(dxPx: number, dyPx: number, heightPx: number): void {
    if (!(heightPx > 0)) return;
    const radPerPx = (2 * Math.tan(this.fovY() / 2)) / heightPx;
    const k = Math.max(Math.cos(this.goal.alt), 0.15);
    this.lookBy(-dxPx * (radPerPx / k), dyPx * radPerPx);
  }

  /** Multiply the field of view by `factor` (< 1 zooms in). */
  zoomBy(factor: number): void {
    if (this.path || !(factor > 0)) return;
    this.goal.logFov = clampLogFov(Math.exp(this.goal.logFov + Math.log(factor)) * RAD);
  }

  /** Turn smoothly to `look` (the shorter way round); omitted parts are kept. */
  turnTo(look: Partial<SkyLook>): void {
    if (this.pointing) {
      // Only the field of view: the phone decides where the view looks.
      if (look.fovDeg !== undefined) this.goal.logFov = clampLogFov(look.fovDeg);
      return;
    }
    if (look.azDeg !== undefined) {
      const az = look.azDeg * DEG;
      this.goal.az += Math.atan2(Math.sin(az - this.goal.az), Math.cos(az - this.goal.az));
    }
    if (look.altDeg !== undefined) this.goal.alt = clampAlt(look.altDeg * DEG);
    if (look.fovDeg !== undefined) this.goal.logFov = clampLogFov(look.fovDeg);
  }

  /** Turn smoothly to centre `dir` (ICRF, any length), keeping the field of view. */
  lookAt(dir: Vec3, frame: SkyFrame): void {
    const h = toHorizontal(dir, frame);
    this.turnTo({ azDeg: h.azDeg, altDeg: h.altDeg });
  }

  /** Vertical field of view now (radians). */
  fovY(): number {
    return verticalFov(Math.exp(this.cur.logFov), this.aspect);
  }

  /** Ground pose for the current look. */
  groundPose(earth: EarthNow): CameraPose {
    const f = skyFrame(this.place, earth);
    let v = lookVectors(f, this.cur.az, this.cur.alt);
    if (this.device) {
      const d = frameFromQuat(this.device.q);
      const toSky = (e: Vec3): Vec3 => [
        e[0] * f.east[0] + e[1] * f.north[0] + e[2] * f.up[0],
        e[0] * f.east[1] + e[1] * f.north[1] + e[2] * f.up[1],
        e[0] * f.east[2] + e[1] * f.north[2] + e[2] * f.up[2],
      ];
      v = { forward: toSky(d.forward), up: toSky(d.up) };
    }
    return {
      position: f.eye,
      forward: v.forward,
      up: v.up,
      fovY: this.fovY(),
      altitudeKm: EYE_HEIGHT_M / 1000,
      targetDistanceKm: norm(sub(f.eye, earth.centre)),
    };
  }

  /** Begin descending from `from` (a pose in space) to the ground, looking as now. */
  arrive(from: CameraPose, earth: EarthNow): void {
    const start = toFixed(from, earth);
    const ground = toFixed(this.groundPose(earth), earth);
    this.path = {
      kind: 'arrive',
      t: 0,
      duration: pathDuration(start.pos, ground.pos, earth),
      from: start,
      to: null,
      fovY0: from.fovY,
      fovY1: this.fovY(),
    };
  }

  /** Begin climbing from the ground to `to` (a pose in space), turning to match it. */
  depart(to: CameraPose, earth: EarthNow): void {
    const ground = this.last ?? this.groundPose(earth);
    const start = toFixed(ground, earth);
    const end = toFixed(to, earth);
    this.path = {
      kind: 'depart',
      t: 0,
      duration: pathDuration(end.pos, start.pos, earth),
      from: start,
      to: end,
      fovY0: ground.fovY,
      fovY1: to.fovY,
    };
  }

  /** Skip a running arrival or departure to its end. */
  finishPath(earth: EarthNow): void {
    const p = this.path;
    if (!p) return;
    p.t = p.duration;
    this.update(0, earth);
  }

  update(dtReal: number, earth: EarthNow): CameraPose {
    const p = this.path;
    if (p) {
      p.t = Math.min(p.t + dtReal, p.duration);
      const pose = this.pathPose(p, earth);
      if (p.t >= p.duration) {
        this.path = null;
        this.last = pose;
        this.onPathEnd?.(p.kind);
        return p.kind === 'arrive' ? (this.last = this.groundPose(earth)) : pose;
      }
      return (this.last = pose);
    }
    const k = this.smoothing > 0 ? 1 - Math.exp(-dtReal / this.smoothing) : 1;
    if (this.device) this.followDevice(this.device, k);
    this.cur.az += (this.goal.az - this.cur.az) * k;
    this.cur.alt += (this.goal.alt - this.cur.alt) * k;
    this.cur.logFov += (this.goal.logFov - this.cur.logFov) * k;
    return (this.last = this.groundPose(earth));
  }

  /** Turn the shown orientation towards the phone's (or level), and keep az/alt in step. */
  private followDevice(d: Device, k: number): void {
    const goal = d.level ?? this.deviceGoal(d);
    d.q = slerpQuat(d.q, goal, k);
    const f = frameFromQuat(d.q).forward;
    const az = Math.atan2(f[0], f[1]);
    const alt = Math.atan2(f[2], Math.hypot(f[0], f[1]));
    // The azimuth unwrapped next to the old one, so smoothing never goes the long way.
    const unwrapped =
      this.cur.az + Math.atan2(Math.sin(az - this.cur.az), Math.cos(az - this.cur.az));
    this.cur.az = this.goal.az = unwrapped;
    this.cur.alt = this.goal.alt = alt;
    if (d.level) {
      const dot = Math.abs(
        d.q[0] * goal[0] + d.q[1] * goal[1] + d.q[2] * goal[2] + d.q[3] * goal[3],
      );
      if (dot > 1 - 1e-9) this.device = null;
    }
  }

  private pathPose(p: Path, earth: EarthNow): CameraPose {
    const s = p.t / p.duration;
    const to = p.to ?? toFixed(this.groundPose(earth), earth);
    // Arriving: across first, high up; down all the way; turn to the sky at the end.
    // Departing: the reverse, so every move runs backwards.
    const arriving = p.kind === 'arrive';
    const u = arriving ? s : 1 - s;
    const space = arriving ? p.from : to;
    const ground = arriving ? to : p.from;
    const across = smootherstep(Math.min(u / 0.6, 1));
    const down = smootherstep(u);
    const turn = smootherstep(Math.min(Math.max((u - 0.4) / 0.6, 0), 1));
    const pos = geocentricPath(space.pos, ground.pos, across, down, earth);
    const q = slerpQuat(space.q, ground.q, turn);
    const { forward, up } = frameFromQuat(q);
    const M = earth.icrfToEarth;
    const position = add(earth.centre, applyTranspose(M, pos));
    const fov0 = arriving ? p.fovY0 : p.fovY1;
    const fov1 = arriving ? p.fovY1 : p.fovY0;
    const dist = norm(pos);
    return {
      position,
      forward: applyTranspose(M, forward),
      up: applyTranspose(M, up),
      fovY: Math.exp(Math.log(fov0) + (Math.log(fov1) - Math.log(fov0)) * turn),
      altitudeKm: Math.max(dist - ellipsoidRadius(scale(pos, 1 / dist), earth), 1e-6),
      targetDistanceKm: dist,
    };
  }
}

function clampAlt(alt: number): number {
  return Math.min(Math.max(alt, -Math.PI / 2), Math.PI / 2);
}

function clampLogFov(fovDeg: number): number {
  return Math.log(Math.min(Math.max(fovDeg, FOV_MIN_DEG), FOV_MAX_DEG) * DEG);
}

function smootherstep(x: number): number {
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Radius (km) of the drawn ellipsoid along unit Earth-fixed direction `u`. */
function ellipsoidRadius(u: Vec3, earth: EarthNow): number {
  const a = earth.aKm;
  const c = earth.cKm;
  return 1 / Math.sqrt((u[0] / a) ** 2 + (u[1] / a) ** 2 + (u[2] / c) ** 2);
}

/** A pose in Earth's frame. */
function toFixed(pose: CameraPose, earth: EarthNow): FixedPose {
  const M = earth.icrfToEarth;
  return {
    pos: apply(M, sub(pose.position, earth.centre)),
    q: quatFromFrame(apply(M, pose.forward), apply(M, pose.up)),
  };
}

/**
 * Point on the way between `space` and `ground` (Earth-fixed, km): its direction from
 * Earth's centre `across` of the way round, its altitude above the ellipsoid `down` of the
 * way in logarithm.
 */
function geocentricPath(
  space: Vec3,
  ground: Vec3,
  across: number,
  down: number,
  earth: EarthNow,
): Vec3 {
  const r0 = norm(space);
  const r1 = norm(ground);
  const u0 = scale(space, 1 / r0);
  const u1 = scale(ground, 1 / r1);
  const h0 = Math.max(r0 - ellipsoidRadius(u0, earth), 1e-6);
  const h1 = Math.max(r1 - ellipsoidRadius(u1, earth), 1e-6);
  const c = Math.min(Math.max(dot(u0, u1), -1), 1);
  const th = Math.acos(c);
  let u: Vec3;
  if (th < 1e-9) u = u1;
  else {
    const s = Math.sin(th);
    const a = Math.sin((1 - across) * th) / s;
    const b = Math.sin(across * th) / s;
    u = add(scale(u0, a), scale(u1, b));
  }
  const h = Math.exp(Math.log(h0) + (Math.log(h1) - Math.log(h0)) * down);
  return scale(u, ellipsoidRadius(u, earth) + h);
}

/** Seconds for a path between altitudes: 0.3 s per e-fold, within limits. */
function pathDuration(space: Vec3, ground: Vec3, earth: EarthNow): number {
  const h = (p: Vec3) => Math.max(norm(p) - ellipsoidRadius(scale(p, 1 / norm(p)), earth), 1e-6);
  const folds = Math.abs(Math.log(h(space) / h(ground)));
  return Math.min(Math.max(0.3 * folds, PATH_MIN_S), PATH_MAX_S);
}
