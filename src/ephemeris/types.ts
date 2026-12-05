/**
 * Ephemeris interfaces.
 *
 * Conventions (see ADR-0003):
 * - Positions in km, velocities in km/s, axes ICRF (≈ J2000 mean equator and equinox).
 * - Time argument is TDB as a two-part Julian date.
 * - Every state is *geometric* (no light-time or aberration); apparent places are derived in
 *   `ephemeris/apparent.ts`.
 */

import type { JulianDate } from '@/core/time';

/** Catalogue id of a body or barycentre, e.g. `earth`, `titan`, `jupiter-barycentre`. */
export type BodyId = string;

/** The solar-system barycentre: the root of every chain. */
export const SSB: BodyId = 'ssb';

/**
 * Accuracy tier of the source that produced a state (ADR-0003).
 * P: JPL DE Chebyshev chunks · B: astronomy-engine · M: analytic satellite theories ·
 * K: two-body Kepler propagation of osculating elements.
 */
export type EphemerisTier = 'P' | 'B' | 'M' | 'K';

/** Six-element state: x, y, z (km), vx, vy, vz (km/s). */
export type State6 = Float64Array;

export const newState = (): State6 => new Float64Array(6);

/**
 * A source of relative states for a fixed set of bodies. Each body is reported relative to a
 * declared centre (the SSB, a barycentre, or a planet's centre); the composite ephemeris
 * chains them to the SSB.
 */
export interface EphemerisProvider {
  readonly id: string;
  readonly tier: EphemerisTier;
  /** Bodies this provider can compute, mapped to the centre each state is relative to. */
  readonly centres: ReadonlyMap<BodyId, BodyId>;
  /** Whether `body` is available at `tdb` (e.g. inside a loaded DE chunk). */
  covers(body: BodyId, tdb: JulianDate): boolean;
  /**
   * Write the state of `body` relative to its centre into `out` (ICRF, km, km/s).
   * Only called when `covers` is true.
   */
  state(body: BodyId, tdb: JulianDate, out: State6): void;
}

/** A planetary system: barycentre, primary body and the satellites that pull it around. */
export interface SystemDefinition {
  /** Barycentre id, e.g. `saturn-barycentre`. */
  readonly barycentre: BodyId;
  /** Primary body id, e.g. `saturn`. */
  readonly primary: BodyId;
  /** GM of the whole system (primary + satellites), km³/s². */
  readonly gmSystem: number;
  /** Satellites with GM (km³/s²); their states relative to the primary define its reflex. */
  readonly satellites: readonly { readonly id: BodyId; readonly gm: number }[];
}

/** Which provider answered for a body, for provenance badges in the UI. */
export interface StateSource {
  readonly provider: string;
  readonly tier: EphemerisTier;
}
