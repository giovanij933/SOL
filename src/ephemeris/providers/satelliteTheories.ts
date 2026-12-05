/**
 * Satellite tier (M): analytic theories for the moons of Mars, Saturn and Uranus.
 * States are planet-centred; the theories' VSOP87 output is rotated to ICRF and converted
 * to km and km/s. The theories take TT; we convert from TDB.
 */

import { jdValue, tdbToTt, type JulianDate } from '@/core/time';
import { auDayToKm, rotateState, VSOP87_TO_ICRF } from '../frames';
import { gust86ElementsAt, gust86StateFromElements, GUST86_MOONS } from '../moons/gust86';
import { marssatState, MARSSAT_MOONS } from '../moons/marssat';
import { tass17Elements, tass17StateFromElements, TASS17_MOONS } from '../moons/tass17';
import type { BodyId, EphemerisProvider, State6 } from '../types';

/**
 * Supported span. TASS 1.7 and GUST86 are long-period analytic theories fitted to
 * observations through the 1990s; MarsSat to 1877–2005. Outside 1600–2400 we refuse
 * rather than extrapolate silently (the composite then falls back, or reports unavailability).
 */
const RANGE: readonly [number, number] = [2305447.5, 2597641.5]; // 1600-01-01 … 2400-01-01

function inRange(tdb: JulianDate): boolean {
  const jd = jdValue(tdb);
  return jd >= RANGE[0] && jd <= RANGE[1];
}

function toIcrfKm(out: State6): void {
  rotateState(VSOP87_TO_ICRF, out);
  auDayToKm(out);
}

/** Cache elements per instant: all moons of a theory share one evaluation. */
function elementCache(compute: (jdTT: number) => Float64Array) {
  let key = NaN;
  let value: Float64Array | null = null;
  return (tdb: JulianDate): Float64Array => {
    const jd = jdValue(tdb);
    if (jd !== key || !value) {
      const tt = tdbToTt(tdb);
      value = compute(tt.jd1 + tt.jd2);
      key = jd;
    }
    return value;
  };
}

export function createTass17Provider(): EphemerisProvider {
  const centres = new Map<BodyId, BodyId>(TASS17_MOONS.map((id) => [id, 'saturn']));
  const index = new Map<BodyId, number>(TASS17_MOONS.map((id, i) => [id, i]));
  const elements = elementCache((jd) => tass17Elements(jd));
  return {
    id: 'tass17',
    tier: 'M',
    centres,
    covers: (body, tdb) => centres.has(body) && inRange(tdb),
    state(body, tdb, out) {
      tass17StateFromElements(elements(tdb), index.get(body)!, out);
      toIcrfKm(out);
    },
  };
}

export function createGust86Provider(): EphemerisProvider {
  const centres = new Map<BodyId, BodyId>(GUST86_MOONS.map((id) => [id, 'uranus']));
  const index = new Map<BodyId, number>(GUST86_MOONS.map((id, i) => [id, i]));
  const elements = elementCache((jd) => gust86ElementsAt(jd));
  return {
    id: 'gust86',
    tier: 'M',
    centres,
    covers: (body, tdb) => centres.has(body) && inRange(tdb),
    state(body, tdb, out) {
      gust86StateFromElements(elements(tdb), index.get(body)!, out);
      toIcrfKm(out);
    },
  };
}

export function createMarsSatProvider(): EphemerisProvider {
  const centres = new Map<BodyId, BodyId>(MARSSAT_MOONS.map((id) => [id, 'mars']));
  const index = new Map<BodyId, number>(MARSSAT_MOONS.map((id, i) => [id, i]));
  return {
    id: 'marssat',
    tier: 'M',
    centres,
    covers: (body, tdb) => centres.has(body) && inRange(tdb),
    state(body, tdb, out) {
      const tt = tdbToTt(tdb);
      marssatState(tt.jd1 + tt.jd2, index.get(body)!, out);
      toIcrfKm(out);
    },
  };
}
