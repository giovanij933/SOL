/**
 * Camera controller, float64 throughout.
 *
 * The camera is defined relative to a focused body ("target") by spherical coordinates in
 * a *mode frame*:
 *   orbit — ecliptic J2000 axes: the view stays fixed against the stars;
 *   track — x toward the target's parent (the Sun for planets), z along the orbit normal:
 *           the lit phase of the target stays steady as it orbits;
 *   lock  — the target's body-fixed frame: the camera turns with the surface.
 * `altitude` is measured above the target's (displayed) surface along the view line, so
 * zooming slows smoothly down to 1 m. `tilt` swings the view from the target's centre
 * towards the horizon.
 *
 * Fly-to uses the van Wijk & Nuij (2003) optimal zoom-and-pan path, which keeps perceived
 * speed constant across the 10⁻³ … 10¹¹ km range: the camera pulls back, pans and pushes in.
 */

import { activeHeadKm } from './comets';
import type { SpaceMode } from './store';
import type { BodyRuntime, World } from './world';
import type { ScaleModel } from './scale';
import { ICRF_TO_ECLIPTIC } from '@/core/frames';
import type { Mat3 } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';
import { cross, dot, normalize, norm, scale, add, sub } from '@/core/math/vec3';

export interface CameraPose {
  /** SSB-relative ICRF km. */
  readonly position: Vec3;
  /** Unit vectors in ICRF. */
  readonly forward: Vec3;
  readonly up: Vec3;
  /** Vertical field of view, radians. */
  readonly fovY: number;
  /** Altitude above the target's displayed surface, km (≥ MIN_ALTITUDE_KM). */
  readonly altitudeKm: number;
  /** Distance from the camera to the target's centre, km. */
  readonly targetDistanceKm: number;
}

/**
 * Viewing distance for an active comet, in radii of its head: the head spans about 4° and
 * the near part of its tails runs across the view (Hale–Bopp in 1997 from 9 × 10⁷ km,
 * Halley in 1986 from 3 × 10⁶ km).
 */
export const COMET_FRAMING_HEADS = 30;
/** 1 m: the closest the camera may approach a surface. */
export const MIN_ALTITUDE_KM = 1e-3;
/** ~670 AU: farthest zoom. */
export const MAX_DISTANCE_KM = 1e11;

const EL_LIMIT = (89.999 * Math.PI) / 180;
const TAU = 2 * Math.PI;

interface Spherical {
  az: number;
  el: number;
  /** log(altitude km) */
  logAlt: number;
  tilt: number;
}

interface Flight {
  from: BodyRuntime;
  to: BodyRuntime;
  /** Seconds elapsed and total. */
  t: number;
  duration: number;
  /** van Wijk–Nuij parameters. */
  w0: number;
  w1: number;
  /** Pan distance at the start (km). */
  D: number;
  rho: number;
  r0: number;
  S: number;
  pureZoom: boolean;
  /** Start and end offset directions (unit, ICRF): camera relative to the anchor. */
  dir0: Vec3;
  dir1: Vec3;
  up0: Vec3;
  tilt0: number;
  /**
   * The start anchor is `from`'s displayed centre plus this offset (non-zero when a flight
   * is redirected mid-way), so the anchor keeps following the moving origin body.
   */
  fromOffset: Vec3;
}

export interface FlyOptions {
  /** Seconds; computed from the path length when omitted. */
  duration?: number;
  /** Jump without animating (prefers-reduced-motion). */
  instant?: boolean;
  /** Arrive along this ICRF unit vector from the target's centre (default: sunward of the way in). */
  direction?: Vec3;
  /** Arrive this far from the target's centre, km (default: its framing distance). */
  distanceKm?: number;
}

export class CameraController {
  fovY = (50 * Math.PI) / 180;
  /** Seconds for orbit/zoom smoothing; 0 disables inertia. */
  smoothing = 0.09;
  private _target: BodyRuntime;
  private _mode: SpaceMode = 'orbit';
  private cur: Spherical;
  private goal: Spherical;
  private flight: Flight | null = null;
  private last: CameraPose | null = null;
  /** Callbacks for flight start/end (UI state). */
  onFlightChange: ((flying: boolean) => void) | null = null;

  constructor(
    private readonly world: World,
    private readonly scaleModel: ScaleModel,
    target: BodyRuntime,
  ) {
    this._target = target;
    const s: Spherical = {
      az: (-60 * Math.PI) / 180,
      el: (18 * Math.PI) / 180,
      logAlt: Math.log(this.framingAltitude(target)),
      tilt: 0,
    };
    this.cur = { ...s };
    this.goal = { ...s };
    this.frameSunlit();
  }

  /**
   * Opening view of the target: `phaseDeg` away from the Sun direction (so the disk is mostly
   * lit, with the terminator in view), `elDeg` above the mode frame's equator.
   */
  frameSunlit(phaseDeg?: number, elDeg = 16): void {
    const b = this._target;
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    if (!sun || sun === b || !sun.available) return;
    // An active comet is seen side-on, its tails (pointing away from the Sun) at length.
    phaseDeg ??= this.activeCometHeadKm(b) !== null ? 90 : 50;
    const F = this.modeFrame(b);
    const toSun = sub(this.targetPos(sun), this.targetPos(b));
    const x = F[0] * toSun[0] + F[1] * toSun[1] + F[2] * toSun[2];
    const y = F[3] * toSun[0] + F[4] * toSun[1] + F[5] * toSun[2];
    const d = Math.PI / 180;
    this.flight = null;
    this.cur.az = this.goal.az = Math.atan2(y, x) + phaseDeg * d;
    this.cur.el = this.goal.el = elDeg * d;
    this.cur.tilt = this.goal.tilt = 0;
  }

  get target(): BodyRuntime {
    return this._target;
  }

  get mode(): SpaceMode {
    return this._mode;
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  get pose(): CameraPose | null {
    return this.last;
  }

  // ---------------------------------------------------------------------------------------
  // User input
  // ---------------------------------------------------------------------------------------

  /** Rotate around the target (radians). */
  orbitBy(dAz: number, dEl: number): void {
    if (this.flight) return;
    this.goal.az += dAz;
    this.goal.el = clamp(this.goal.el + dEl, -EL_LIMIT, EL_LIMIT);
  }

  /** Multiply the altitude by `factor` (< 1 zooms in). */
  zoomBy(factor: number): void {
    if (this.flight || !(factor > 0)) return;
    this.goal.logAlt = this.clampLogAlt(this.goal.logAlt + Math.log(factor));
  }

  /** Swing the view towards the horizon (positive) or back to the centre. */
  tiltBy(dTilt: number): void {
    if (this.flight) return;
    this.goal.tilt = clamp(this.goal.tilt + dTilt, 0, this.maxTilt());
  }

  /**
   * Place the camera directly (deep links, tests): altitude above the displayed surface (km),
   * azimuth/elevation in the current mode frame and tilt, all in degrees.
   */
  setView(v: { altitudeKm?: number; azDeg?: number; elDeg?: number; tiltDeg?: number }): void {
    this.flight = null;
    const d = Math.PI / 180;
    if (v.azDeg !== undefined) this.cur.az = this.goal.az = v.azDeg * d;
    if (v.elDeg !== undefined) this.cur.el = this.goal.el = clamp(v.elDeg * d, -EL_LIMIT, EL_LIMIT);
    if (v.tiltDeg !== undefined)
      this.cur.tilt = this.goal.tilt = clamp(v.tiltDeg * d, 0, this.maxTilt());
    if (v.altitudeKm !== undefined) {
      this.cur.logAlt = this.goal.logAlt = Math.log(Math.max(v.altitudeKm, MIN_ALTITUDE_KM));
    }
  }

  /**
   * Spherical view (degrees, km), for links: where the camera is now, or where it is
   * settling after a drag or a zoom (`goal`).
   */
  getView(which: 'current' | 'goal' = 'current'): {
    altitudeKm: number;
    azDeg: number;
    elDeg: number;
    tiltDeg: number;
  } {
    const s = which === 'goal' ? this.goal : this.cur;
    const r = 180 / Math.PI;
    return {
      altitudeKm: Math.exp(s.logAlt),
      azDeg: s.az * r,
      elDeg: s.el * r,
      tiltDeg: s.tilt * r,
    };
  }

  /** Re-frame the current target from the default distance. */
  resetView(): void {
    if (this.flight) return;
    this.goal.logAlt = this.clampLogAlt(Math.log(this.framingAltitude(this._target)));
    this.goal.tilt = 0;
  }

  setMode(mode: SpaceMode): void {
    if (mode === this._mode) return;
    // Keep the camera exactly where it is: re-express the offset in the new frame.
    const offset = this.last ? sub(this.last.position, this.targetPos(this._target)) : null;
    this._mode = mode;
    if (offset) this.adoptOffset(offset);
  }

  /** Change target without animation, keeping the camera's world position. */
  retarget(target: BodyRuntime): void {
    this.flight = null;
    const pos = this.last?.position;
    this._target = target;
    if (pos) this.adoptOffset(sub(pos, this.targetPos(target)));
  }

  /**
   * Put the camera at `position` (SSB-relative ICRF km), looking at `target` as the current
   * mode does, without animation; returns the pose (taking over from the sky view).
   */
  placeAt(target: BodyRuntime, position: Vec3): CameraPose {
    this.flight = null;
    this._target = target;
    this.cur.tilt = this.goal.tilt = 0;
    this.adoptOffset(sub(position, this.targetPos(target)));
    return (this.last = this.poseFromSpherical(this.cur));
  }

  flyTo(target: BodyRuntime, opts: FlyOptions = {}): void {
    const pose = this.last;
    if (!pose || opts.instant) {
      this._target = target;
      const dir = opts.direction ?? this.arrivalDirection(target, pose?.position ?? null);
      this.flight = null;
      this.cur.tilt = this.goal.tilt = 0;
      this.adoptOffset(scale(dir, opts.distanceKm ?? this.framingDistance(target)), true);
      return;
    }
    // Redirecting a flight starts from wherever its anchor is now.
    const from = this.flight ? this.flight.from : this._target;
    const anchor0 = this.flight ? this.anchorOfFlight(this.flight) : this.targetPos(from);
    const fromOffset = sub(anchor0, this.targetPos(from));
    const camOff = sub(pose.position, anchor0);
    const w0 = Math.max(norm(camOff), 1e-9);
    const w1 = opts.distanceKm ?? this.framingDistance(target);
    const dir0 = scale(camOff, 1 / w0);
    const dir1 = opts.direction ?? this.arrivalDirection(target, pose.position);
    const D = norm(sub(this.targetPos(target), anchor0));
    const rho = 1.3;
    const f = vanWijkNuij(w0, w1, D, rho);
    const duration = opts.duration ?? clamp(0.45 * f.S, 1.2, 6.5);
    const wasFlying = this.flight !== null;
    this.flight = {
      from,
      to: target,
      t: 0,
      duration,
      w0,
      w1,
      D,
      rho,
      r0: f.r0,
      S: f.S,
      pureZoom: f.pureZoom,
      dir0,
      dir1,
      up0: pose.up,
      tilt0: this.cur.tilt,
      fromOffset,
    };
    if (!wasFlying) this.onFlightChange?.(true);
  }

  cancelFlight(): void {
    if (!this.flight || !this.last) return;
    const target = this.flight.to;
    const pos = this.last.position;
    this.flight = null;
    this._target = target;
    this.adoptOffset(sub(pos, this.targetPos(target)));
    this.onFlightChange?.(false);
  }

  // ---------------------------------------------------------------------------------------
  // Per frame
  // ---------------------------------------------------------------------------------------

  update(dtReal: number): CameraPose {
    if (this.flight) return (this.last = this.updateFlight(dtReal));
    const k = this.smoothing > 0 ? 1 - Math.exp(-dtReal / this.smoothing) : 1;
    // Keep the altitude goal valid if the target's displayed radius changed.
    this.goal.logAlt = this.clampLogAlt(this.goal.logAlt);
    this.cur.az += (this.goal.az - this.cur.az) * k;
    this.cur.el += (this.goal.el - this.cur.el) * k;
    this.cur.logAlt += (this.goal.logAlt - this.cur.logAlt) * k;
    this.cur.tilt += (this.goal.tilt - this.cur.tilt) * k;
    return (this.last = this.poseFromSpherical(this.cur));
  }

  // ---------------------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------------------

  /** Displayed centre of a body (readable scale applied). */
  targetPos(b: BodyRuntime): Vec3 {
    const p = this.scaleModel.displayPos;
    const o = 3 * b.index;
    return [p[o]!, p[o + 1]!, p[o + 2]!];
  }

  /** Rows = frame axes in ICRF. */
  modeFrame(b: BodyRuntime, mode: SpaceMode = this._mode): Mat3 {
    if (mode === 'lock' && b.icrfToBody) return b.icrfToBody;
    if (mode === 'track' && b.parent && b.parent.available) {
      const s = b.state;
      const p = b.parent.state;
      const r: Vec3 = [s[0]! - p[0]!, s[1]! - p[1]!, s[2]! - p[2]!];
      const v: Vec3 = [s[3]! - p[3]!, s[4]! - p[4]!, s[5]! - p[5]!];
      const h = cross(r, v);
      if (norm(h) > 0 && norm(r) > 0) {
        const x = normalize(scale(r, -1));
        const z = normalize(h);
        const y = cross(z, x);
        return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]];
      }
    }
    return ICRF_TO_ECLIPTIC;
  }

  /**
   * Radius (km) of the displayed surface of `b` along ICRF direction `dir` (unit), with the
   * body magnified `S` times (default: as drawn now).
   */
  surfaceRadius(
    b: BodyRuntime,
    dir: Vec3 | null,
    S = this.scaleModel.radiusScale[b.index]!,
  ): number {
    if (!b.radiiKm) return b.meanRadiusKm * S;
    if (!dir || !b.icrfToBody) return b.meanRadiusKm * S;
    const m = b.icrfToBody;
    const x = m[0] * dir[0] + m[1] * dir[1] + m[2] * dir[2];
    const y = m[3] * dir[0] + m[4] * dir[1] + m[5] * dir[2];
    const z = m[6] * dir[0] + m[7] * dir[1] + m[8] * dir[2];
    const [a, bb, c] = b.radiiKm;
    return S / Math.sqrt((x / a) ** 2 + (y / bb) ** 2 + (z / c) ** 2);
  }

  /**
   * Default viewing distance from a body's centre: its disk spans ~40 % of the view height.
   * An active comet is framed by its head instead (`COMET_FRAMING_HEADS`).
   *
   * Framed at its true size: readable scale magnifies a body only while it would look
   * smaller than θmin (sim/scale.ts), far below this framing's 0.2·fovY, so at this distance
   * every body is drawn true to size. Framing with the magnification of the moment, which is
   * the one seen from wherever the camera is before it flies, sent the camera where the
   * body shrinks back to a few pixels: 31 million km from Earth after a flight from Saturn.
   */
  framingDistance(b: BodyRuntime): number {
    const head = this.activeCometHeadKm(b);
    if (head !== null) return COMET_FRAMING_HEADS * head;
    const R = b.meanRadiusKm;
    if (R <= 0) return 2e6;
    return R / Math.sin(0.2 * this.fovY);
  }

  /** Altitude of the default framing above the mean surface, as drawn from there. */
  private framingAltitude(b: BodyRuntime): number {
    const d = this.framingDistance(b);
    const S = this.scaleModel.magnificationAt(b.index, d);
    return Math.max(d - Math.max(b.meanRadiusKm, 0) * S, MIN_ALTITUDE_KM);
  }

  /** If `b` is a comet active now, with a head and tails, its head's radius (km); else null. */
  private activeCometHeadKm(b: BodyRuntime): number | null {
    const law = b.body.magnitude;
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    if (law?.model !== 'comet' || !b.available || !sun?.available) return null;
    const s = b.state;
    const u = sun.state;
    return activeHeadKm(law, Math.hypot(s[0]! - u[0]!, s[1]! - u[1]!, s[2]! - u[2]!));
  }

  private maxTilt(): number {
    return (95 * Math.PI) / 180;
  }

  private clampLogAlt(logAlt: number): number {
    const R = this.surfaceRadius(this._target, this.last ? this.offsetDir() : null);
    const maxAlt = Math.max(MAX_DISTANCE_KM - R, MIN_ALTITUDE_KM * 10);
    return clamp(logAlt, Math.log(MIN_ALTITUDE_KM), Math.log(maxAlt));
  }

  private offsetDir(): Vec3 {
    const F = this.modeFrame(this._target);
    return frameToIcrf(F, sphericalUnit(this.cur.az, this.cur.el));
  }

  private poseFromSpherical(s: Spherical): CameraPose {
    const b = this._target;
    const F = this.modeFrame(b);
    const u = frameToIcrf(F, sphericalUnit(s.az, s.el));
    const eEl = frameToIcrf(F, [
      -Math.sin(s.el) * Math.cos(s.az),
      -Math.sin(s.el) * Math.sin(s.az),
      Math.cos(s.el),
    ]);
    const R = this.surfaceRadius(b, u);
    const dist = R + Math.exp(s.logAlt);
    const centre = this.targetPos(b);
    const position = add(centre, scale(u, dist));
    const f0 = scale(u, -1);
    const ct = Math.cos(s.tilt);
    const st = Math.sin(s.tilt);
    const forward = normalize(add(scale(f0, ct), scale(eEl, st)));
    const up = normalize(add(scale(f0, -st), scale(eEl, ct)));
    return {
      position,
      forward,
      up,
      fovY: this.fovY,
      altitudeKm: dist - R,
      targetDistanceKm: dist,
    };
  }

  /**
   * Re-express an offset from the target's centre as the camera's spherical position. The
   * altitude is measured from the surface as drawn now, or, with `arriving`, as it will be
   * drawn once the scale has followed the camera there: a jump from far away would otherwise
   * measure it from a surface magnified for the old viewpoint (Saturn's, seen from Earth,
   * lies beyond the framing distance, and the camera landed 1 m above its clouds).
   */
  private adoptOffset(offset: Vec3, arriving = false): void {
    const b = this._target;
    const F = this.modeFrame(b);
    const local: Vec3 = [
      F[0] * offset[0] + F[1] * offset[1] + F[2] * offset[2],
      F[3] * offset[0] + F[4] * offset[1] + F[5] * offset[2],
      F[6] * offset[0] + F[7] * offset[1] + F[8] * offset[2],
    ];
    const r = Math.max(norm(local), 1e-12);
    const el = clamp(Math.asin(clamp(local[2] / r, -1, 1)), -EL_LIMIT, EL_LIMIT);
    let az = Math.atan2(local[1], local[0]);
    // Keep azimuth continuous with the current value (no spin when re-expressing).
    az += TAU * Math.round((this.cur.az - az) / TAU);
    const u = frameToIcrf(F, sphericalUnit(az, el));
    const S = arriving ? this.scaleModel.magnificationAt(b.index, r) : undefined;
    const R = this.surfaceRadius(b, u, S);
    const logAlt = Math.log(Math.max(r - R, MIN_ALTITUDE_KM));
    this.cur = { az, el, logAlt, tilt: this.cur.tilt };
    this.goal = { ...this.cur };
  }

  /** Approach direction: from where the camera is, swung towards the Sun so the body is lit. */
  private arrivalDirection(target: BodyRuntime, from: Vec3 | null): Vec3 {
    const c = this.targetPos(target);
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    let dir: Vec3 = from ? normalize(sub(from, c)) : [0, 0, 1];
    if (!Number.isFinite(dir[0])) dir = [0, 0, 1];
    if (sun && sun !== target && sun.available) {
      const toSun = normalize(sub(this.targetPos(sun), c));
      if (this.activeCometHeadKm(target) !== null) {
        // Side-on to the Sun–comet line: the tails, pointing away from the Sun, at length.
        const side = sub(dir, scale(toSun, dot(dir, toSun)));
        dir = norm(side) > 1e-6 ? normalize(side) : perpendicular(toSun);
      } else {
        // 35 % of the way to the sunward direction: a gibbous, three-dimensional view.
        const blended = add(scale(dir, 0.65), scale(toSun, 0.35));
        if (norm(blended) > 1e-6) dir = normalize(blended);
      }
    }
    // Lift slightly out of the ecliptic for depth.
    const north = frameToIcrf(ICRF_TO_ECLIPTIC, [0, 0, 1]);
    const lifted = normalize(add(dir, scale(north, 0.25)));
    return lifted;
  }

  private anchorOfFlight(f: Flight): Vec3 {
    const a = add(this.targetPos(f.from), f.fromOffset);
    const b = this.targetPos(f.to);
    const u = flightPan(f, f.t / f.duration);
    return add(a, scale(sub(b, a), u));
  }

  private updateFlight(dtReal: number): CameraPose {
    const f = this.flight!;
    f.t = Math.min(f.t + dtReal, f.duration);
    const x = f.t / f.duration;
    const anchor = this.anchorOfFlight(f);
    const target = f.to;
    // Final distance and direction track the destination's current size and position.
    const w = flightWidth(f, x);
    const dir = slerp(f.dir0, f.dir1, smootherstep(x));
    const position = add(anchor, scale(dir, w));
    const tilt = f.tilt0 * (1 - smootherstep(Math.min(x / 0.35, 1)));
    const f0 = scale(dir, -1);
    // Up: blend the starting up with the destination frame's north, orthogonalised.
    const F = this.modeFrame(target);
    const north = frameToIcrf(F, [0, 0, 1]);
    const upBlend = add(scale(f.up0, 1 - smootherstep(x)), scale(north, smootherstep(x)));
    let up = sub(upBlend, scale(f0, dot(upBlend, f0)));
    if (norm(up) < 1e-9) up = perpendicular(f0);
    up = normalize(up);
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    const forward = normalize(add(scale(f0, ct), scale(up, st)));
    const upT = normalize(add(scale(f0, -st), scale(up, ct)));
    const centre = this.targetPos(target);
    const targetDistanceKm = norm(sub(position, centre));
    const pose: CameraPose = {
      position,
      forward,
      up: upT,
      fovY: this.fovY,
      altitudeKm: Math.max(targetDistanceKm - this.surfaceRadius(target, null), 0),
      targetDistanceKm,
    };
    if (f.t >= f.duration) {
      this.flight = null;
      this._target = target;
      this.cur.tilt = this.goal.tilt = 0;
      this.adoptOffset(sub(position, centre));
      this.onFlightChange?.(false);
      return this.poseFromSpherical(this.cur);
    }
    return pose;
  }
}

// -----------------------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------------------

export interface VanWijkNuij {
  r0: number;
  r1: number;
  /** Path length in the paper's units (proportional to a good duration). */
  S: number;
  pureZoom: boolean;
}

/**
 * van Wijk & Nuij, "Smooth and efficient zooming and panning" (IEEE InfoVis 2003), eq. 9.
 * w0, w1: initial/final view widths (here: camera distances); u1: pan distance; ρ: zoom/pan
 * trade-off (√2 is the paper's recommendation; lower pans more, higher zooms out more).
 */
export function vanWijkNuij(w0: number, w1: number, u1: number, rho: number): VanWijkNuij {
  const rho2 = rho * rho;
  const rho4 = rho2 * rho2;
  if (u1 < 1e-9 * Math.max(w0, w1)) {
    const S = Math.abs(Math.log(w1 / w0)) / rho;
    return { r0: 0, r1: 0, S, pureZoom: true };
  }
  const b0 = (w1 * w1 - w0 * w0 + rho4 * u1 * u1) / (2 * w0 * rho2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * u1 * u1) / (2 * w1 * rho2 * u1);
  // ln(√(b²+1) − b) = −asinh(b), which does not cancel for large b.
  const r0 = -Math.asinh(b0);
  const r1 = -Math.asinh(b1);
  return { r0, r1, S: (r1 - r0) / rho, pureZoom: false };
}

/**
 * Pan fraction u(s)/u1 along the van Wijk–Nuij path, written as
 * w0/(ρ²u1) · sinh(ρs)/cosh(ρs + r0) (equal to the paper's cosh r0·tanh(ρs+r0) − sinh r0
 * form, without its cancellation for large |r0|).
 */
function flightPan(f: Flight, x: number): number {
  const e = smootherstep(x);
  if (f.pureZoom) return e;
  const s = e * f.S;
  return clamp(
    (f.w0 / (f.rho * f.rho * f.D)) * (Math.sinh(f.rho * s) / Math.cosh(f.rho * s + f.r0)),
    0,
    1,
  );
}

/** View width (camera distance to the anchor) along the path. */
function flightWidth(f: Flight, x: number): number {
  const e = smootherstep(x);
  if (f.pureZoom) return f.w0 * Math.exp(Math.log(f.w1 / f.w0) * e);
  const s = e * f.S;
  return (f.w0 * Math.cosh(f.r0)) / Math.cosh(f.rho * s + f.r0);
}

function sphericalUnit(az: number, el: number): Vec3 {
  const ce = Math.cos(el);
  return [ce * Math.cos(az), ce * Math.sin(az), Math.sin(el)];
}

/** Frame rows are the frame's axes in ICRF: v_icrf = Fᵀ v_frame. */
function frameToIcrf(F: Mat3, v: Vec3): Vec3 {
  return [
    F[0] * v[0] + F[3] * v[1] + F[6] * v[2],
    F[1] * v[0] + F[4] * v[1] + F[7] * v[2],
    F[2] * v[0] + F[5] * v[1] + F[8] * v[2],
  ];
}

function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const c = clamp(dot(a, b), -1, 1);
  const theta = Math.acos(c);
  if (theta < 1e-6) return normalize(add(scale(a, 1 - t), scale(b, t)));
  if (Math.PI - theta < 1e-6) {
    // Opposite: rotate about any perpendicular axis.
    const p = perpendicular(a);
    return normalize(add(scale(a, Math.cos(Math.PI * t)), scale(p, Math.sin(Math.PI * t))));
  }
  const s = Math.sin(theta);
  return add(scale(a, Math.sin((1 - t) * theta) / s), scale(b, Math.sin(t * theta) / s));
}

function perpendicular(v: Vec3): Vec3 {
  const a: Vec3 = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return normalize(cross(v, a));
}

function smootherstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
