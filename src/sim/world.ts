/**
 * World: the per-frame physical state of every catalogue body.
 *
 * `update(instant)` evaluates the composite ephemeris for every body (SSB-relative,
 * ICRF, km and km/s, float64) and its orientation (IAU WGCCRE models; Earth from IAU 2006/
 * 2000B precession-nutation and the Earth rotation angle). Everything downstream (camera,
 * renderer, HUD, info panel) reads from here, so a frame sees one consistent instant.
 *
 * Pure: no DOM, no three.js. Runs in a worker as well as on the main thread.
 */

import type { Body, Catalog } from '@/catalog';
import { celestialToTerrestrial, evaluateRotation, type RotationModel } from '@/core/frames';
import type { Mat3 } from '@/core/math/mat3';
import { daysSinceJ2000, type Instant } from '@/core/time';
import { rotationModelOf } from '@/ephemeris/fromCatalog';
import type { CompositeEphemeris } from '@/ephemeris/composite';
import { EphemerisUnavailableError } from '@/ephemeris/composite';
import { newState, type BodyId, type State6 } from '@/ephemeris/types';

export interface BodyRuntime {
  readonly id: BodyId;
  readonly body: Body;
  readonly index: number;
  readonly parent: BodyRuntime | null;
  /** Ellipsoid semi-axes (km) along body-fixed x, y, z; null for point-like bodies. */
  readonly radiiKm: readonly [number, number, number] | null;
  /** Mean radius (km), 0 when unknown. */
  readonly meanRadiusKm: number;
  /** Outer edge of the body's rings (km), 0 without rings. */
  readonly ringOuterKm: number;
  /** GM of the body (km³/s²), or of its system for a system primary. */
  readonly gm: number | null;
  readonly rotation: RotationModel | null;
  /** Whether the body is drawn (barycentres are not). */
  readonly renderable: boolean;

  /** Per-frame: SSB-relative state (ICRF km, km/s). Valid when `available`. */
  readonly state: State6;
  available: boolean;
  /** Per-frame: ICRF → body-fixed rotation, or null when no rotation model exists. */
  icrfToBody: Mat3 | null;
}

const EARTH_ID = 'earth';

export class World {
  readonly bodies: readonly BodyRuntime[];
  private readonly byId: Map<BodyId, BodyRuntime>;
  private _instant: Instant | null = null;

  constructor(
    readonly catalog: Catalog,
    readonly ephemeris: CompositeEphemeris,
  ) {
    const list: BodyRuntime[] = [];
    const byId = new Map<BodyId, BodyRuntime>();
    // Parents come before children in the catalogue files except across files, so resolve
    // parents in a second pass.
    const parents: (string | undefined)[] = [];
    for (const body of catalog.bodies) {
      const shape = body.shape;
      const radii: [number, number, number] | null = shape
        ? shape.triaxialKm
          ? [shape.triaxialKm[0], shape.triaxialKm[1], shape.triaxialKm[2]]
          : [shape.equatorialKm, shape.equatorialKm, shape.polarKm]
        : null;
      const rt = {
        id: body.id,
        body,
        index: list.length,
        parent: null as BodyRuntime | null,
        radiiKm: radii,
        meanRadiusKm: shape?.meanKm ?? 0,
        ringOuterKm: body.render.rings?.outerKm.value ?? 0,
        gm: body.system?.gm.value ?? body.gm?.value ?? null,
        rotation: body.rotation ? rotationModelOf(body.rotation) : null,
        renderable: body.kind !== 'barycentre',
        state: newState(),
        available: false,
        icrfToBody: null as Mat3 | null,
      };
      list.push(rt);
      byId.set(body.id, rt);
      parents.push(body.parent);
    }
    list.forEach((rt, i) => {
      const p = parents[i];
      (rt as { parent: BodyRuntime | null }).parent = p ? (byId.get(p) ?? null) : null;
    });
    this.bodies = list;
    this.byId = byId;
  }

  get instant(): Instant {
    if (!this._instant) throw new Error('World.update() has not run yet');
    return this._instant;
  }

  has(id: BodyId): boolean {
    return this.byId.has(id);
  }

  get(id: BodyId): BodyRuntime {
    const b = this.byId.get(id);
    if (!b) throw new Error(`Unknown body "${id}"`);
    return b;
  }

  /** Recompute every body's state and orientation at `instant`. */
  update(instant: Instant): void {
    this._instant = instant;
    const tdb = instant.tdb;
    const d = daysSinceJ2000(tdb);
    for (const rt of this.bodies) {
      try {
        this.ephemeris.baryState(rt.id, tdb, rt.state);
        rt.available = true;
      } catch (e) {
        if (!(e instanceof EphemerisUnavailableError)) throw e;
        rt.available = false;
        continue;
      }
      if (rt.id === EARTH_ID) {
        rt.icrfToBody = celestialToTerrestrial(instant.ut1, instant.tt);
      } else if (rt.rotation) {
        rt.icrfToBody = evaluateRotation(rt.rotation, d).icrfToBody;
      } else {
        rt.icrfToBody = null;
      }
    }
  }

  /** Position of `id` (SSB-relative ICRF km) as a fresh array, for non-hot paths. */
  positionOf(id: BodyId): [number, number, number] {
    const s = this.get(id).state;
    return [s[0]!, s[1]!, s[2]!];
  }

  /** Distance (km) between two bodies' centres at the current instant. */
  distanceKm(a: BodyId, b: BodyId): number {
    const sa = this.get(a).state;
    const sb = this.get(b).state;
    return Math.hypot(sa[0]! - sb[0]!, sa[1]! - sb[1]!, sa[2]! - sb[2]!);
  }

  /** Speed (km/s) of `a` relative to `b`. */
  relativeSpeedKmS(a: BodyId, b: BodyId): number {
    const sa = this.get(a).state;
    const sb = this.get(b).state;
    return Math.hypot(sa[3]! - sb[3]!, sa[4]! - sb[4]!, sa[5]! - sb[5]!);
  }
}
