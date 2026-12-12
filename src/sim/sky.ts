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

  get pose(): CameraPose | null {
    return this.last;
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
    if (look.azDeg !== undefined) this.cur.az = this.goal.az = look.azDeg * DEG;
    if (look.altDeg !== undefined) this.cur.alt = this.goal.alt = clampAlt(look.altDeg * DEG);
    if (look.fovDeg !== undefined) this.cur.logFov = this.goal.logFov = clampLogFov(look.fovDeg);
  }

  /** Turn the view (radians): positive `dAz` towards the east, positive `dAlt` upwards. */
  lookBy(dAz: number, dAlt: number): void {
    if (this.path) return;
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
    const v = lookVectors(f, this.cur.az, this.cur.alt);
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
    this.cur.az += (this.goal.az - this.cur.az) * k;
    this.cur.alt += (this.goal.alt - this.cur.alt) * k;
    this.cur.logFov += (this.goal.logFov - this.cur.logFov) * k;
    return (this.last = this.groundPose(earth));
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
