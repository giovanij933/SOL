/**
 * Equinoxes, solstices and Earth's perihelion and aphelion.
 *
 * Equinoxes and solstices: the Sun's apparent geocentric ecliptic longitude (true equinox
 * of date) at 0°, 90°, 180°, 270°.
 *
 * Perihelion and aphelion are those of Earth's centre, as almanacs give them, found where
 * its heliocentric radial velocity is zero. The Moon swings Earth's centre about the
 * Earth–Moon barycentre (4,670 km), which moves these instants by up to about 1.4 days from
 * the barycentre's; the distance there is so flat that 1 mm/s of radial velocity moves the
 * instant by 10 s. Quoted to the hour.
 */

import * as Astronomy from 'astronomy-engine';
import type { Instant } from '@/core/time';
import { fromAstro, toAstro } from './astro';

export interface Seasons {
  marchEquinox: Instant;
  juneSolstice: Instant;
  septemberEquinox: Instant;
  decemberSolstice: Instant;
}

export function seasons(year: number): Seasons {
  const s = Astronomy.Seasons(year);
  return {
    marchEquinox: fromAstro(s.mar_equinox),
    juneSolstice: fromAstro(s.jun_solstice),
    septemberEquinox: fromAstro(s.sep_equinox),
    decemberSolstice: fromAstro(s.dec_solstice),
  };
}

/** Radial velocity of Earth's centre about the Sun (km²/s, sign only matters: r·v). */
function radialRate(t: Astronomy.AstroTime): number {
  const s = Astronomy.HelioState(Astronomy.Body.Earth, t);
  return s.x * s.vx + s.y * s.vy + s.z * s.vz;
}

/** Earth's next perihelion or aphelion after `after`. */
export function nextEarthApsis(after: Instant): {
  kind: 'perihelion' | 'aphelion';
  time: Instant;
  distKm: number;
} {
  // astronomy-engine finds the minimum of the distance, which is flat there: hours out. The
  // radial velocity crosses zero steeply, within ~1.4 days of its answer, once in ±5 days:
  // rising at perihelion, falling at aphelion (Search wants a rising crossing).
  const guess = Astronomy.SearchPlanetApsis(Astronomy.Body.Earth, toAstro(after));
  const kind = guess.kind === Astronomy.ApsisKind.Pericenter ? 'perihelion' : 'aphelion';
  const f = kind === 'perihelion' ? radialRate : (t: Astronomy.AstroTime) => -radialRate(t);
  const t =
    Astronomy.Search(f, guess.time.AddDays(-5), guess.time.AddDays(5), {
      dt_tolerance_seconds: 1,
    }) ?? guess.time;
  const v = Astronomy.HelioVector(Astronomy.Body.Earth, t);
  return { kind, time: fromAstro(t), distKm: Math.hypot(v.x, v.y, v.z) * Astronomy.KM_PER_AU };
}
