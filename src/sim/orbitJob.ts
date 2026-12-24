/**
 * Orbit sampling job: evaluate a body's position relative to its centre at planned times.
 *
 * Pure (no DOM): runs inline on the main thread (tests, fallback) or in the orbit worker.
 * Samples the ephemeris wherever it is available; where it is not (a 559-year orbit reaching
 * back before the ephemeris starts, or a comet's element set outside its validity window),
 * the osculating conic through the anchor state fills in. A job marked `conicOnly` follows
 * that conic throughout: its body is placed from a chunk the sampler does not hold.
 */

import { addDays, type JulianDate } from '@/core/time';
import { EphemerisUnavailableError, type CompositeEphemeris } from '@/ephemeris/composite';
import { propagateUniversal } from '@/ephemeris/kepler/universal';
import { newState, type BodyId } from '@/ephemeris/types';

export interface OrbitJob {
  /** Path index in the sampler. */
  readonly key: number;
  /** Generation: results of superseded jobs are dropped. */
  readonly gen: number;
  /** Body whose path is sampled: the body itself, or its system barycentre. */
  readonly subject: BodyId;
  readonly centre: BodyId;
  readonly anchor: JulianDate;
  /** Sample times, days after `anchor` (TDB), ascending. */
  readonly plan: Float64Array;
  /** Subject − centre at `anchor` (km, km/s): start of the conic fallback. */
  readonly state0: Float64Array;
  /** Gravitational parameter of the conic (km³/s²). */
  readonly mu: number;
  /**
   * Follow the osculating conic through `state0` at every sample, not the sampler's
   * ephemeris: the world places the body from a precision chunk (JPL Horizons' small
   * bodies, ADR-0019) that the sampler's two-body elements can miss by AUs far from their
   * epoch, and the line must pass through the body.
   */
  readonly conicOnly: boolean;
}

export interface OrbitJobResult {
  readonly key: number;
  readonly gen: number;
  /** Positions, 3 per sample (km). */
  readonly rel: Float64Array;
  /** Samples that fell back to the conic where the ephemeris had none (not `conicOnly`). */
  readonly conicSamples: number;
}

/**
 * Evaluate samples [from, to) of `job` into `out` (3 per sample). Returns the number of
 * samples that fell back to the osculating conic (none for a `conicOnly` job, which follows
 * it by design).
 */
export function evaluateOrbitSamples(
  eph: CompositeEphemeris,
  job: OrbitJob,
  out: Float64Array,
  from = 0,
  to = job.plan.length,
): number {
  const s = newState();
  let conic = 0;
  for (let k = from; k < to; k++) {
    const days = job.plan[k]!;
    if (job.conicOnly) {
      propagateUniversal(job.state0, days * 86400, job.mu, s);
      out[3 * k] = s[0]!;
      out[3 * k + 1] = s[1]!;
      out[3 * k + 2] = s[2]!;
      continue;
    }
    try {
      eph.relativeState(job.subject, job.centre, addDays(job.anchor, days), s);
    } catch (e) {
      if (!(e instanceof EphemerisUnavailableError)) throw e;
      propagateUniversal(job.state0, days * 86400, job.mu, s);
      conic++;
    }
    out[3 * k] = s[0]!;
    out[3 * k + 1] = s[1]!;
    out[3 * k + 2] = s[2]!;
  }
  return conic;
}
