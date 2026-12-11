/**
 * Baseline tier (B): astronomy-engine (Don Cross, MIT).
 *
 * - Sun, planets and Pluto from truncated VSOP87 / a Pluto integration (≈ arcsecond-level).
 * - Moon from a truncated ELP/Chapront-type series.
 * - Galilean moons from L1.2 (Lainey et al.).
 *
 * VSOP87 gives the motion of each planet *system* (planet + moons as one mass), so the giant
 * planets are registered as system barycentres; their centres are derived by the composite
 * from satellite theories (see CompositeEphemeris).
 *
 * astronomy-engine takes "TT" as its ephemeris argument; we pass TDB (|TDB − TT| < 2 ms).
 * Its ΔT is replaced with ours (installDeltaT) so its UT-based functions agree with core/time.
 */

import * as Astronomy from 'astronomy-engine';
import { deltaT, jdValue, J2000, type JulianDate } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import type { BodyId, EphemerisProvider, State6 } from '../types';

const KM_S = AU_KM / 86400;

/** Our ΔT (seconds) as astronomy-engine asks for it: UT days since J2000. */
export function aeDeltaT(ut: number): number {
  return deltaT(ut + 51544.5);
}

let deltaTInstalled = false;
/** Make astronomy-engine use our ΔT (IERS-based table) for its UT ↔ TT conversions. */
export function installDeltaT(): void {
  if (deltaTInstalled) return;
  Astronomy.SetDeltaTFunction(aeDeltaT);
  deltaTInstalled = true;
}

/** AstroTime from a TDB two-part JD (treated as TT; see header). */
export function astroTime(tdb: JulianDate): Astronomy.AstroTime {
  installDeltaT();
  return Astronomy.AstroTime.FromTerrestrialTime(tdb.jd1 - J2000 + tdb.jd2);
}

function put(sv: Astronomy.StateVector, out: State6): void {
  out[0] = sv.x * AU_KM;
  out[1] = sv.y * AU_KM;
  out[2] = sv.z * AU_KM;
  out[3] = sv.vx * KM_S;
  out[4] = sv.vy * KM_S;
  out[5] = sv.vz * KM_S;
}

const HELIO: Record<string, Astronomy.Body> = {
  mercury: Astronomy.Body.Mercury,
  venus: Astronomy.Body.Venus,
  earth: Astronomy.Body.Earth,
  emb: Astronomy.Body.EMB,
  'mars-barycentre': Astronomy.Body.Mars,
  'jupiter-barycentre': Astronomy.Body.Jupiter,
  'saturn-barycentre': Astronomy.Body.Saturn,
  'uranus-barycentre': Astronomy.Body.Uranus,
  'neptune-barycentre': Astronomy.Body.Neptune,
  'pluto-barycentre': Astronomy.Body.Pluto,
};

const GALILEAN = ['io', 'europa', 'ganymede', 'callisto'] as const;

/** Valid range: astronomy-engine is tested against JPL over 1700–2200; we serve 1600–2400. */
const RANGE: readonly [number, number] = [2305447.5, 2597641.5]; // 1600-01-01 … 2400-01-01

export function createAstronomyEngineProvider(): EphemerisProvider {
  const centres = new Map<BodyId, BodyId>([
    ['sun', 'ssb'],
    ['moon', 'earth'],
  ]);
  for (const id of Object.keys(HELIO)) centres.set(id, 'sun');
  for (const id of GALILEAN) centres.set(id, 'jupiter');

  // One AstroTime and one JupiterMoons evaluation per instant.
  let lastKey = NaN;
  let lastTime: Astronomy.AstroTime | null = null;
  let jm: Astronomy.JupiterMoonsInfo | null = null;
  const timeFor = (tdb: JulianDate): Astronomy.AstroTime => {
    const key = jdValue(tdb);
    if (key !== lastKey || !lastTime) {
      lastKey = key;
      lastTime = astroTime(tdb);
      jm = null;
    }
    return lastTime;
  };

  return {
    id: 'astronomy-engine',
    tier: 'B',
    centres,
    covers(body, tdb) {
      const jd = jdValue(tdb);
      return centres.has(body) && jd >= RANGE[0] && jd <= RANGE[1];
    },
    state(body, tdb, out) {
      const time = timeFor(tdb);
      if (body === 'sun') return put(Astronomy.BaryState(Astronomy.Body.Sun, time), out);
      if (body === 'moon') return put(Astronomy.GeoMoonState(time), out);
      const helio = HELIO[body];
      if (helio) return put(Astronomy.HelioState(helio, time), out);
      jm ??= Astronomy.JupiterMoons(time);
      put(jm[body as (typeof GALILEAN)[number]], out);
    },
  };
}
