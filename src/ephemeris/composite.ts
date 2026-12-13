/**
 * CompositeEphemeris: one entry point for every body, routing to the best available provider
 * and chaining relative states down to the solar-system barycentre (SSB).
 *
 * Resolution of body B at time t:
 *  1. The first provider (in priority order) that covers B gives B relative to some centre C;
 *     the result is bary(C) + state.
 *  2. Otherwise, if B is the primary of a planetary system S, its centre follows from the
 *     system barycentre and the satellites' reflex: B = bary(S) − Σᵢ (GMᵢ/GM_S)·ρᵢ, where
 *     ρᵢ are satellite states relative to B. (VSOP87 and DE planets beyond Mars are system
 *     barycentres; Horizons and the satellite theories refer to planet centres.)
 *
 * Results are memoised per instant, so a frame that asks for Saturn and its eight moons
 * evaluates TASS once and Saturn's centre once.
 */

import type { JulianDate } from '@/core/time';
import {
  newState,
  SSB,
  type BodyId,
  type EphemerisProvider,
  type State6,
  type StateSource,
  type SystemDefinition,
} from './types';

export class EphemerisUnavailableError extends Error {
  constructor(
    readonly body: BodyId,
    readonly tdb: JulianDate,
  ) {
    super(`No ephemeris covers "${body}" at TDB JD ${tdb.jd1 + tdb.jd2}`);
  }
}

interface Resolved {
  readonly state: State6;
  readonly source: StateSource;
}

const DERIVED: StateSource = { provider: 'system-barycentre', tier: 'M' };
const ROOT: StateSource = { provider: 'definition', tier: 'P' };

export class CompositeEphemeris {
  private readonly systemsByPrimary: Map<BodyId, SystemDefinition>;
  private cacheJd1 = NaN;
  private cacheJd2 = NaN;
  private readonly cache = new Map<BodyId, Resolved>();
  private readonly tmp = newState();

  constructor(
    private readonly providers: readonly EphemerisProvider[],
    systems: readonly SystemDefinition[],
  ) {
    this.systemsByPrimary = new Map(systems.map((s) => [s.primary, s]));
  }

  /** All body ids that some provider or system definition can produce. */
  knownBodies(): Set<BodyId> {
    const ids = new Set<BodyId>([SSB]);
    for (const p of this.providers) for (const id of p.centres.keys()) ids.add(id);
    for (const id of this.systemsByPrimary.keys()) ids.add(id);
    return ids;
  }

  /** Geometric SSB-relative state of `body` at `tdb` (ICRF km, km/s). */
  baryState(body: BodyId, tdb: JulianDate, out: State6 = newState()): State6 {
    out.set(this.resolve(body, tdb).state);
    return out;
  }

  /**
   * Position and velocity of `target` relative to `centre` (both geometric, same instant).
   * When the provider for `target` reports it relative to `centre` already (a satellite
   * theory and its planet, the Moon and Earth), that state is returned directly: no chain to
   * the SSB, no planet-centre reflex sum.
   */
  relativeState(target: BodyId, centre: BodyId, tdb: JulianDate, out: State6 = newState()): State6 {
    const direct = this.providerFor(target, tdb);
    if (direct && direct.centres.get(target) === centre) {
      direct.state(target, tdb, out);
      return out;
    }
    const a = this.resolve(target, tdb).state;
    const b = this.resolve(centre, tdb).state;
    for (let i = 0; i < 6; i++) out[i] = a[i]! - b[i]!;
    return out;
  }

  /** Forget the memoised states: a provider's coverage changed (a DE440 chunk arrived). */
  invalidate(): void {
    this.cache.clear();
    this.cacheJd1 = NaN;
    this.cacheJd2 = NaN;
  }

  /** Which provider and tier produced `body` at `tdb`. */
  sourceOf(body: BodyId, tdb: JulianDate): StateSource {
    return this.resolve(body, tdb).source;
  }

  /** Whether `body` can be computed at `tdb`. */
  available(body: BodyId, tdb: JulianDate): boolean {
    try {
      this.resolve(body, tdb);
      return true;
    } catch (e) {
      if (e instanceof EphemerisUnavailableError) return false;
      throw e;
    }
  }

  private resolve(body: BodyId, tdb: JulianDate, depth = 0): Resolved {
    if (tdb.jd1 !== this.cacheJd1 || tdb.jd2 !== this.cacheJd2) {
      this.cache.clear();
      this.cacheJd1 = tdb.jd1;
      this.cacheJd2 = tdb.jd2;
    }
    const hit = this.cache.get(body);
    if (hit) return hit;
    if (depth > 8) throw new Error(`Ephemeris chain too deep at "${body}" (cycle?)`);

    let resolved: Resolved | undefined;
    if (body === SSB) {
      resolved = { state: newState(), source: ROOT };
    } else {
      const provider = this.providerFor(body, tdb);
      if (provider) {
        const state = newState();
        provider.state(body, tdb, state);
        const centre = provider.centres.get(body)!;
        if (centre !== SSB) {
          const c = this.resolve(centre, tdb, depth + 1).state;
          for (let i = 0; i < 6; i++) state[i] = state[i]! + c[i]!;
        }
        resolved = { state, source: { provider: provider.id, tier: provider.tier } };
      } else {
        const system = this.systemsByPrimary.get(body);
        if (system) resolved = this.resolvePrimary(system, tdb, depth);
      }
    }
    if (!resolved) throw new EphemerisUnavailableError(body, tdb);
    this.cache.set(body, resolved);
    return resolved;
  }

  /** Planet centre = system barycentre − Σ μᵢ ρᵢ. */
  private resolvePrimary(system: SystemDefinition, tdb: JulianDate, depth: number): Resolved {
    const bary = this.resolve(system.barycentre, tdb, depth + 1);
    const state = newState();
    state.set(bary.state);
    for (const sat of system.satellites) {
      const p = this.providerFor(sat.id, tdb);
      // Only satellites given relative to this primary can define its reflex motion.
      if (!p || p.centres.get(sat.id) !== system.primary) continue;
      p.state(sat.id, tdb, this.tmp);
      const mu = sat.gm / system.gmSystem;
      for (let i = 0; i < 6; i++) state[i] = state[i]! - mu * this.tmp[i]!;
    }
    return { state, source: bary.source.tier === 'P' ? { ...DERIVED, tier: 'P' } : DERIVED };
  }

  private providerFor(body: BodyId, tdb: JulianDate): EphemerisProvider | undefined {
    for (const p of this.providers) if (p.centres.has(body) && p.covers(body, tdb)) return p;
    return undefined;
  }
}
