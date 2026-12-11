/**
 * The events engine (src/events) against JPL DE440 to the second, and against the almanacs
 * to the minute they state: the US Naval Observatory's rise, set, phases, seasons and Earth's
 * apsides; Fred Espenak's lunar perigees and apogees; NASA's catalogues of solar and lunar
 * eclipses and EclipseWise's local circumstances; the path of the 2024-04-08 total eclipse.
 *
 * Each comparison respects how the reference states its times (TOL.events explains each
 * bound): USNO rounds to the minute; NASA gives solar eclipses in TD with its own ΔT, lunar
 * ones in UT to the minute. Dates after 2025 carry a difference of predicted ΔT, not of the
 * sky (PLAN.md, risks). DE440's events come from the pipeline (events_de440.py, Skyfield).
 */

import * as Astronomy from 'astronomy-engine';
import { afterEach, describe, expect, it } from 'vitest';
import { Instant, J2000 } from '@/core/time';
import { aeDeltaT } from '@/ephemeris/providers/astronomyEngine';
import { toAstro, type Observer, type SkyBody } from '@/events/astro';
import { lunarEclipses, nextLocalSolarEclipse, nextSolarEclipse } from '@/events/eclipses';
import { nextLunarApsis, nextQuarter, quarters } from '@/events/moon';
import {
  closestApproaches,
  MIN_APPROACH_DIP_DEG,
  nextGreatestElongation,
  nextOpposition,
  nextSolarConjunction,
  type Planet,
} from '@/events/planets';
import { nextEarthApsis, seasons } from '@/events/seasons';
import { horizontal, nextRiseSet, nextTwilight, type Twilight } from '@/events/sky';
import { ErrorStats, loadFixture } from '../helpers/fixtures';
import { TOL } from './tolerances';

const T = TOL.events;
/** USNO's minute strings ("…T02:49Z") as instants. */
const minute = (s: string) => Instant.fromIso(s.replace('Z', ':00Z'));
const minutes = (a: Instant, b: Instant) => a.secondsSince(b) / 60;
/** The last year whose ΔT is observed rather than predicted, in our table. */
const OBSERVED_DT_UNTIL = '2026';
/** DE440 fixture times: TT Julian date − 2451545.0. */
const fromTT = (tt: number) => Instant.fromTT({ jd1: J2000, jd2: tt });

/** Run `fn` with astronomy-engine on a constant ΔT, then put ours back. */
function withDeltaT<R>(seconds: number, fn: () => R): R {
  Astronomy.SetDeltaTFunction(() => seconds);
  try {
    return fn();
  } finally {
    Astronomy.SetDeltaTFunction(aeDeltaT);
  }
}

interface De440Events {
  phases: [number, number][];
  seasons: [number, number][];
  twilight: [number, number, string[], number][];
  planets: [Planet, 'opposition' | 'conjunction' | 'inferior' | 'superior', number][];
  elongations: ['mercury' | 'venus', number, number][];
  approaches: [SkyBody, SkyBody, number, number, number][];
  meta: { approachPairs: [SkyBody, SkyBody, number, number][]; maxApproachDeg: number };
}
const de440 = loadFixture<De440Events>('events/de440.json');

describe('against JPL DE440, to the second', () => {
  it('Moon phases: every quarter in the 21 years of USNO’s table', () => {
    const s = new ErrorStats();
    for (const [q, tt] of de440.phases) {
      const ref = fromTT(tt);
      const ours = nextQuarter(ref.plusDays(-2));
      expect(ours.quarter, String(tt)).toBe(q);
      s.add(ours.time.secondsSince(ref), [q, ref.toIsoUtc()]);
    }
    s.report('Moon phases vs DE440 (s)');
    expect(s.n).toBe(1038);
    expect(s.max).toBeLessThan(T.de440PhaseS);
  });

  it('quarters() lists the same quarters as nextQuarter()', () => {
    const from = Instant.fromIso('2024-01-01T00:00:00Z');
    const list = quarters(from, from.plusDays(366));
    expect(list).toHaveLength(50);
    let t = from;
    for (const q of list) {
      const n = nextQuarter(t);
      expect(n.quarter).toBe(q.quarter);
      expect(Math.abs(n.time.secondsSince(q.time))).toBeLessThan(1e-3);
      t = n.time;
    }
  });

  it('equinoxes and solstices 1900–2100', () => {
    const s = new ErrorStats();
    for (const [q, tt] of de440.seasons) {
      const ref = fromTT(tt);
      const year = Number(ref.toIsoUtc().slice(0, 4));
      const y = seasons(year);
      const ours = [y.marchEquinox, y.juneSolstice, y.septemberEquinox, y.decemberSolstice][q]!;
      s.add(ours.secondsSince(ref), ref.toIsoUtc());
    }
    s.report('seasons vs DE440 (s)');
    expect(s.n).toBe(804);
    expect(s.max).toBeLessThan(T.de440SeasonS);
  });

  it('twilight: the Sun’s centre at −6°, −12°, −18° (geometric)', () => {
    const kinds: ['dawn' | 'dusk', Twilight][] = [
      ['dawn', 'astronomical'],
      ['dawn', 'nautical'],
      ['dawn', 'civil'],
      ['dusk', 'civil'],
      ['dusk', 'nautical'],
      ['dusk', 'astronomical'],
    ];
    const s = new ErrorStats();
    for (const [lat, lon, times, dt] of de440.twilight) {
      const obs: Observer = { latDeg: lat, lonDeg: lon, heightM: 0 };
      kinds.forEach(([kind, twilight], i) => {
        const ref = Instant.fromIso(times[i]!);
        const ours = withDeltaT(dt, () => nextTwilight(obs, ref.plusDays(-0.5), kind, twilight, 1));
        expect(ours).not.toBeNull();
        s.add(ours!.secondsSince(ref), [times[i], kind, twilight]);
      });
    }
    s.report('twilight vs DE440 (s)');
    expect(s.n).toBe(36);
    expect(s.max).toBeLessThan(T.de440TwilightS);
  });

  it('conjunctions and oppositions of the planets with the Sun, 1900–2100', () => {
    const stats = new Map<string, ErrorStats>();
    for (const [planet, kind, tt] of de440.planets) {
      const ref = fromTT(tt);
      const start = ref.plusDays(-20);
      let ours: Instant;
      if (kind === 'opposition') ours = nextOpposition(planet, start);
      else {
        const c = nextSolarConjunction(planet, start);
        expect(c.kind, `${planet} ${ref.toIsoUtc()}`).toBe(kind);
        ours = c.time;
      }
      const key = `${planet} ${kind}`;
      if (!stats.has(key)) stats.set(key, new ErrorStats());
      stats.get(key)!.add(minutes(ours, ref), ref.toIsoUtc());
    }
    expect([...stats.values()].reduce((n, s) => n + s.n, 0)).toBe(3659);
    for (const [key, s] of stats) {
      s.report(`${key} vs DE440 (min)`);
      const planet = key.split(' ')[0] as Planet;
      expect(s.max, key).toBeLessThan(T.de440PlanetMin[planet]);
    }
  });

  it('greatest elongations of Mercury and Venus, 1900–2100', () => {
    const angle = new ErrorStats();
    const time = new ErrorStats();
    for (const [planet, tt, deg] of de440.elongations) {
      const ref = fromTT(tt);
      const ours = nextGreatestElongation(planet, ref.plusDays(-10));
      angle.add((ours.elongationDeg - deg) * 3600, [planet, ref.toIsoUtc()]);
      time.add(ours.time.secondsSince(ref) / 3600, [planet, ref.toIsoUtc()]);
    }
    angle.report('greatest elongation, angle vs DE440 (arcsec)');
    time.report('greatest elongation, time vs DE440 (h)');
    expect(angle.n).toBe(1518);
    expect(angle.max).toBeLessThan(T.de440ElongationArcsec);
    expect(time.max).toBeLessThan(T.de440ElongationH);
  });

  it('closest approaches of planets, and of the Moon to planets, under 5°', () => {
    const angle = new ErrorStats();
    const time = new ErrorStats();
    for (const [a, b, y0, y1] of de440.meta.approachPairs) {
      const key = `${a}-${b}`;
      // The generator's sampling steps: the Moon every 6 h, planets daily, Jupiter–Saturn
      // (two centuries) every 2 days.
      const step = a === 'moon' ? 0.25 : y1 - y0 > 100 ? 2 : 1;
      const from = Instant.fromIso(`${y0}-01-01T00:00:00Z`);
      const to = Instant.fromIso(`${y1}-01-01T00:00:00Z`);
      const ours = closestApproaches(a, b, from, to, de440.meta.maxApproachDeg, step);
      const refs = de440.approaches.filter((r) => r[0] === a && r[1] === b);
      // Every approach DE440 has is found and nothing more, except within a hair of the cuts:
      // 5° of separation, and a dip of MIN_APPROACH_DIP_DEG, where B-tier errors of tens of
      // arcseconds may tip either way.
      const nearCut = (deg: number) => Math.abs(deg - de440.meta.maxApproachDeg) < 0.01;
      const nearDip = (dip: number) => Math.abs(dip - MIN_APPROACH_DIP_DEG) < 0.01;
      const close = (o: Instant, tt: number) => Math.abs(o.secondsSince(fromTT(tt))) < 3 * 86400;
      for (const [, , tt, deg, dip] of refs) {
        const ref = fromTT(tt);
        const match = ours.find((o) => close(o.time, tt));
        if (!match) {
          const why = `${key} ${ref.toIsoUtc()} ${deg}° dip ${dip}°`;
          expect(nearCut(deg) || nearDip(dip) || dip < MIN_APPROACH_DIP_DEG, why).toBe(true);
          continue;
        }
        angle.add((match.separationDeg - deg) * 3600, [key, ref.toIsoUtc()]);
        time.add(minutes(match.time, ref), [key, ref.toIsoUtc()]);
      }
      for (const o of ours) {
        const ref = refs.find((r) => close(o.time, r[2]));
        const why = `${key} ${o.time.toIsoUtc()} ${o.separationDeg}°`;
        if (!ref) expect(nearCut(o.separationDeg), why).toBe(true);
        else expect(ref[4] >= MIN_APPROACH_DIP_DEG || nearDip(ref[4]), why).toBe(true);
      }
    }
    angle.report('closest approach, separation vs DE440 (arcsec)');
    time.report('closest approach, time vs DE440 (min)');
    expect(angle.n).toBeGreaterThan(415);
    expect(angle.max).toBeLessThan(T.de440ApproachArcsec);
    expect(time.max).toBeLessThan(T.de440ApproachMin);
  });
});

describe('rise and set (USNO, 5,909 events)', () => {
  const rows = loadFixture<{ rows: [string, number, number, string, 'r' | 's'][] }>(
    'usno/riseset.json',
  ).rows;

  it('within a minute, or within an arcsecond or two of altitude where the body grazes the horizon', () => {
    const time = new ErrorStats();
    const grazing = new ErrorStats();
    for (const [name, lat, lon, utc, rs] of rows) {
      const body = name.toLowerCase() as SkyBody;
      const obs: Observer = { latDeg: lat, lonDeg: lon, heightM: 0 };
      const usno = minute(utc);
      const ours = nextRiseSet(body, obs, usno.plusDays(-0.25), rs === 'r' ? 'rise' : 'set', 1);
      expect(ours, `${name} ${lat} ${lon} ${utc} ${rs}`).not.toBeNull();
      const e = minutes(ours!, usno);
      if (Math.abs(e) <= T.riseSetMin) {
        time.add(e, [name, lat, lon, utc, rs]);
        continue;
      }
      // At the poles near an equinox the Sun's altitude changes by its declination alone,
      // under 1″ a minute: a minute of time is then less than USNO's own rounding of it.
      const a = horizontal(body, obs, ours!.plusSeconds(-60)).altDeg;
      const b = horizontal(body, obs, ours!.plusSeconds(60)).altDeg;
      const arcsecPerMin = (Math.abs(b - a) / 2) * 3600;
      grazing.add(e * arcsecPerMin, [name, lat, lon, utc, rs, e, arcsecPerMin]);
    }
    time.report('rise/set (min)');
    grazing.report('rise/set grazing, as altitude (arcsec)');
    expect(time.n + grazing.n).toBe(rows.length);
    expect(grazing.n).toBeLessThanOrEqual(2);
    expect(grazing.max).toBeLessThan(T.riseSetGrazingArcsec);
  });
});

describe('Moon phases (USNO, 1,038 quarters 1900–2100)', () => {
  const rows = loadFixture<{ rows: [number, string][] }>('usno/moonPhases.json').rows;
  // USNO rounds phase times to the minute.
  const errors = rows.map(([q, utc]) => {
    const usno = minute(utc);
    const ours = nextQuarter(usno.plusDays(-2));
    expect(ours.quarter, utc).toBe(q);
    return { utc, e: minutes(ours.time, usno) };
  });

  it('within the minute where ΔT is observed', () => {
    const s = new ErrorStats();
    for (const { utc, e } of errors) if (utc < OBSERVED_DT_UNTIL) s.add(e, utc);
    s.report('Moon phases, observed ΔT (min)');
    expect(s.n).toBeGreaterThan(600);
    expect(s.max).toBeLessThan(T.phasesMin);
  });

  it('later, within the minute plus the drift between predictions of ΔT', () => {
    const s = new ErrorStats();
    for (const { utc, e } of errors) if (utc >= OBSERVED_DT_UNTIL) s.add(e, utc);
    s.report('Moon phases, predicted ΔT (min)');
    expect(s.max).toBeLessThan(T.phasesFutureMin);
  });
});

describe('seasons and apsides (USNO 1900–2100; Espenak 2001–2100)', () => {
  const rows = loadFixture<{ rows: [string, string][] }>('usno/seasons.json').rows;
  const apsides = loadFixture<{
    moon: [0 | 1, string, number][];
    earth: [0 | 1, string, number][];
  }>('usno/apsides.json');

  it('equinoxes and solstices', () => {
    const observed = new ErrorStats();
    const predicted = new ErrorStats();
    const byYear = new Map<number, Instant[]>();
    for (const [utc, ev] of rows) {
      if (ev !== 'Equinox' && ev !== 'Solstice') continue;
      const year = Number(utc.slice(0, 4));
      if (!byYear.has(year)) {
        const s = seasons(year);
        byYear.set(year, [s.marchEquinox, s.juneSolstice, s.septemberEquinox, s.decemberSolstice]);
      }
      const usno = minute(utc);
      const ours = byYear
        .get(year)!
        .reduce((p, c) => (Math.abs(minutes(c, usno)) < Math.abs(minutes(p, usno)) ? c : p));
      (utc < OBSERVED_DT_UNTIL ? observed : predicted).add(minutes(ours, usno), utc);
    }
    observed.report('seasons, observed ΔT (min)');
    predicted.report('seasons, predicted ΔT (min)');
    expect(observed.n + predicted.n).toBe(804);
    expect(observed.max).toBeLessThan(T.seasonsMin);
    expect(predicted.max).toBeLessThan(T.seasonsFutureMin);
  });

  it('Earth’s perihelion and aphelion, to the hour, and how far', () => {
    const time = new ErrorStats();
    for (const [utc, ev] of rows) {
      if (ev !== 'Perihelion' && ev !== 'Aphelion') continue;
      const usno = minute(utc);
      const ours = nextEarthApsis(usno.plusDays(-10));
      expect(ours.kind).toBe(ev.toLowerCase());
      time.add(minutes(ours.time, usno), utc);
    }
    const dist = new ErrorStats();
    for (const [kind, utc, au] of apsides.earth) {
      const ours = nextEarthApsis(minute(utc).plusDays(-10));
      expect(ours.kind).toBe(kind === 0 ? 'perihelion' : 'aphelion');
      dist.add(ours.distKm - au * Astronomy.KM_PER_AU, utc);
    }
    time.report('Earth apsides (min)');
    dist.report('Earth apsides, distance (km)');
    expect(time.n).toBe(402);
    expect(time.max).toBeLessThan(T.earthApsisMin);
    expect(dist.n).toBe(200);
    expect(dist.max).toBeLessThan(T.earthApsisKm);
  });

  it('the Moon’s perigees and apogees', () => {
    const time = new ErrorStats();
    const dist = new ErrorStats();
    for (const [kind, utc, km] of apsides.moon) {
      const ours = nextLunarApsis(minute(utc).plusDays(-5));
      expect(ours.kind, utc).toBe(kind === 0 ? 'perigee' : 'apogee');
      time.add(minutes(ours.time, minute(utc)), utc);
      dist.add(ours.distKm - km, utc);
    }
    time.report('lunar apsides (min)');
    dist.report('lunar apsides, distance (km)');
    expect(time.n).toBe(2651);
    expect(time.max).toBeLessThan(T.lunarApsisMin);
    expect(dist.max).toBeLessThan(T.lunarApsisKm);
  });
});

interface SolarRow {
  td: string;
  deltaT: number;
  type: 'T' | 'A' | 'H' | 'P';
  latDeg: number;
  lonDeg: number;
  sunAltDeg: number;
  pathWidthKm: number | null;
  centralDurationS: number | null;
}
const solar = loadFixture<{ rows: SolarRow[] }>('eclipses/solar.json').rows;
/** NASA's TD as an instant (TD = TT). */
const td = (s: string) => Instant.fromTT(Instant.fromIso(s).utc);
const KINDS: Record<SolarRow['type'], string[]> = {
  T: ['total'],
  A: ['annular'],
  H: ['total', 'annular'],
  P: ['partial'],
};
/** Earth's rotation, degrees per second of UT1. */
const EARTH_DEG_PER_S = 360.98564736629 / 86400;
const DEG = Math.PI / 180;
/** Great-circle distance (km) on a sphere of radius `r`. */
function arcKm(lat1: number, lon1: number, lat2: number, lon2: number, r = 6371): number {
  const c =
    Math.sin(lat1 * DEG) * Math.sin(lat2 * DEG) +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.cos((lon2 - lon1) * DEG);
  return Math.acos(Math.min(1, c)) * r;
}
/**
 * NASA's point of greatest eclipse moved to our ΔT: with a larger ΔT the same TT instant is
 * an earlier UT1, so Earth has turned less and the point lies further east.
 */
function nasaPoint(r: SolarRow): [number, number] {
  const ours = td(r.td).deltaT;
  return [r.latDeg, r.lonDeg + (ours - r.deltaT) * EARTH_DEG_PER_S];
}

describe('solar eclipses (NASA, 452 in 1901–2100)', () => {
  it('each found, of its type, its greatest eclipse at the time and place NASA gives', () => {
    const peak = new ErrorStats();
    const place = new ErrorStats();
    for (const r of solar) {
      const e = nextSolarEclipse(td(r.td).plusDays(-1));
      peak.add(e.peak.secondsSince(td(r.td)), r.td);
      expect(KINDS[r.type], r.td).toContain(e.kind);
      if (r.type !== 'P' && r.sunAltDeg >= 20) {
        expect(e.central, r.td).toBe(true);
        const [lat, lon] = nasaPoint(r);
        place.add(arcKm(e.latDeg!, e.lonDeg!, lat, lon), r.td);
      }
    }
    peak.report('solar eclipse peak (s, TT)');
    place.report('point of greatest eclipse (km)');
    expect(peak.n).toBe(452);
    expect(peak.max).toBeLessThan(T.solarPeakS);
    expect(place.n).toBe(264);
    expect(place.max).toBeLessThan(T.solarGreatestKm);
  });
});

describe('lunar eclipses (NASA, 460 in 1901–2100)', () => {
  interface LunarRow {
    ut: string;
    type: 'N' | 'P' | 'T';
    penumbralMag: number;
    partialSemiDurationMin: number | null;
    totalSemiDurationMin: number | null;
  }
  const rows = loadFixture<{ rows: LunarRow[] }>('eclipses/lunar.json').rows;
  const found = lunarEclipses(
    Instant.fromIso('1901-01-01T00:00:00Z'),
    Instant.fromIso('2101-01-01T00:00:00Z'),
  );
  const KIND = { N: 'penumbral', P: 'partial', T: 'total' } as const;

  it('each found, of its type, its peak at the minute NASA gives, its phases as long', () => {
    const peak = new ErrorStats();
    const partial = new ErrorStats();
    const total = new ErrorStats();
    let missed = 0;
    for (const r of rows) {
      const nasa = minute(r.ut);
      const e = found.find((x) => Math.abs(x.peak.secondsSince(nasa)) < 3600);
      if (!e) {
        // astronomy-engine finds no eclipse where the Moon only grazes the penumbra.
        expect(r.penumbralMag, r.ut).toBeLessThan(T.lunarMissedPenumbralMag);
        missed++;
        continue;
      }
      expect(e.kind, r.ut).toBe(KIND[r.type]);
      // The catalogue rounds UT to the minute. After 2025 its UT rests on a forecast of ΔT
      // made before 2008, neither ours nor Espenak–Meeus' (it runs 0.3–0.6 min later), so
      // only the type and the durations are compared there.
      if (r.ut < OBSERVED_DT_UNTIL) peak.add(minutes(e.peak, nasa), r.ut);
      if (r.partialSemiDurationMin !== null)
        partial.add(e.semiDurationMin.partial - r.partialSemiDurationMin, r.ut);
      if (r.totalSemiDurationMin !== null)
        total.add(e.semiDurationMin.total - r.totalSemiDurationMin, r.ut);
    }
    peak.report('lunar eclipse peak, observed ΔT (min)');
    partial.report('lunar partial semi-duration (min)');
    total.report('lunar total semi-duration (min)');
    expect(missed).toBeLessThanOrEqual(3);
    expect(found.length).toBe(rows.length - missed);
    expect(peak.n).toBeGreaterThan(250);
    expect(peak.max).toBeLessThan(T.lunarPeakMin);
    expect(partial.max).toBeLessThan(T.lunarSemiDurationMin);
    expect(total.max).toBeLessThan(T.lunarSemiDurationMin);
  });
});

describe('local circumstances of solar eclipses (EclipseWise)', () => {
  type Contact = [string, number];
  interface LocalRow {
    latDeg: number;
    lonDeg: number;
    kind: 'P' | 'A' | 'T';
    partialBegin: Contact;
    totalBegin: Contact | null;
    peak: Contact;
    totalEnd: Contact | null;
    partialEnd: Contact;
  }
  const rows = loadFixture<{ rows: LocalRow[] }>('eclipses/localSolar.json').rows;
  afterEach(() => Astronomy.SetDeltaTFunction(aeDeltaT));

  it('contacts within seconds, with the ΔT EclipseWise predicted', () => {
    const times = new ErrorStats();
    const alts = new ErrorStats();
    for (const r of rows) {
      // EclipseWise used the catalogue's ΔT; observed ΔT has since come in up to 5 s lower,
      // which alone moves contacts by seconds. Compare the geometry on its ΔT.
      const cat = solar.find((s) => s.td.slice(0, 10) === r.peak[0].slice(0, 10));
      expect(cat, r.peak[0]).toBeDefined();
      const obs: Observer = { latDeg: r.latDeg, lonDeg: r.lonDeg, heightM: 0 };
      const e = withDeltaT(cat!.deltaT, () =>
        nextLocalSolarEclipse(obs, Instant.fromIso(r.peak[0]).plusDays(-2)),
      );
      expect(e.kind).toBe({ P: 'partial', A: 'annular', T: 'total' }[r.kind]);
      const pairs: [typeof e.peak | null, Contact | null][] = [
        [e.partialBegin, r.partialBegin],
        [e.centralBegin, r.totalBegin],
        [e.peak, r.peak],
        [e.centralEnd, r.totalEnd],
        [e.partialEnd, r.partialEnd],
      ];
      // EclipseWise rounds altitudes to 0.1° (a whole degree in its 2017 table) and gives
      // them without refraction; ours are apparent, refracted as astronomy-engine does
      // (Bennett's formula, held at its −1° value below that).
      const refs = pairs.flatMap(([, ref]) => (ref ? [ref[1]] : []));
      const unit = refs.every(Number.isInteger) ? 1 : 0.1;
      for (const [ours, ref] of pairs) {
        expect(ours === null, `${r.peak[0]} contact present`).toBe(ref === null);
        if (!ours || !ref) continue;
        times.add(ours.time.secondsSince(Instant.fromIso(ref[0])), [r.peak[0], ref[0]]);
        const apparent = ref[1] + Astronomy.Refraction('normal', ref[1]);
        alts.add(Math.max(0, Math.abs(ours.sunAltDeg - apparent) - unit / 2), [ref[0], ref[1]]);
      }
    }
    times.report('local contacts (s)');
    alts.report('local Sun altitude beyond the reference rounding (deg)');
    // Four partial eclipses with three contacts each, a total and an annular with five.
    expect(times.n).toBe(22);
    expect(times.max).toBeLessThan(T.localContactS);
    expect(alts.max).toBeLessThan(T.localAltDeg);
  });
});

describe('the 2024-04-08 total eclipse: its path', () => {
  const row = solar.find((r) => r.td.startsWith('2024-04-08'))!;
  const eclipse = nextSolarEclipse(td(row.td).plusDays(-1));
  const peak = toAstro(eclipse.peak);
  const lat0 = eclipse.latDeg!;
  const lon0 = eclipse.lonDeg!;
  const EARTH_A = 6378.1366;
  const EARTH_B = EARTH_A * 0.996647180302104;

  /** Where the shadow's axis meets the ellipsoid at `t` (astronomy-engine's geometry). */
  function axisOnGround(t: Astronomy.AstroTime): Astronomy.Observer {
    const rot = Astronomy.Rotation_EQJ_EQD(t);
    const s = Astronomy.RotateVector(rot, Astronomy.GeoVector(Astronomy.Body.Sun, t, true));
    const m = Astronomy.RotateVector(rot, Astronomy.GeoMoon(t));
    const n = Math.hypot(m.x - s.x, m.y - s.y, m.z - s.z);
    const d = [(m.x - s.x) / n, (m.y - s.y) / n, (m.z - s.z) / n] as const;
    const A = EARTH_A / Astronomy.KM_PER_AU;
    const B = EARTH_B / Astronomy.KM_PER_AU;
    // The ellipsoid as the unit sphere: x, y over A, z over B.
    const o = [m.x / A, m.y / A, m.z / B];
    const v = [d[0] / A, d[1] / A, d[2] / B];
    const qa = v[0]! ** 2 + v[1]! ** 2 + v[2]! ** 2;
    const qb = 2 * (o[0]! * v[0]! + o[1]! * v[1]! + o[2]! * v[2]!);
    const qc = o[0]! ** 2 + o[1]! ** 2 + o[2]! ** 2 - 1;
    const x = (-qb - Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa);
    const p = new Astronomy.Vector(m.x + x * d[0], m.y + x * d[1], m.z + x * d[2], t);
    return Astronomy.VectorObserver(p, true);
  }

  /** The point `km` from (lat, lon) along `bearingDeg`, on the local sphere of curvature. */
  function destination(lat: number, lon: number, bearingDeg: number, km: number) {
    const e2 = 1 - (EARTH_B / EARTH_A) ** 2;
    const w = 1 - e2 * Math.sin(lat * DEG) ** 2;
    const R = Math.sqrt(((EARTH_A * (1 - e2)) / w ** 1.5) * (EARTH_A / Math.sqrt(w)));
    const d = km / R;
    const b = bearingDeg * DEG;
    const p1 = lat * DEG;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 =
      lon * DEG +
      Math.atan2(
        Math.sin(b) * Math.sin(d) * Math.cos(p1),
        Math.cos(d) - Math.sin(p1) * Math.sin(p2),
      );
    return { latDeg: p2 / DEG, lonDeg: l2 / DEG, heightM: 0 };
  }

  const isTotal = (o: Observer) => {
    const e = nextLocalSolarEclipse(o, eclipse.peak.plusDays(-0.5));
    return e.kind === 'total' && Math.abs(e.peak.time.secondsSince(eclipse.peak)) < 3 * 3600;
  };

  /** Distance from the central line to the path's edge along `bearingDeg` (km). */
  function edgeKm(bearingDeg: number): number {
    let lo = 0;
    let hi = 160;
    expect(isTotal(destination(lat0, lon0, bearingDeg, lo))).toBe(true);
    expect(isTotal(destination(lat0, lon0, bearingDeg, hi))).toBe(false);
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (isTotal(destination(lat0, lon0, bearingDeg, mid))) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  it('greatest eclipse where NASA puts it', () => {
    const [lat, lon] = nasaPoint(row);
    const km = arcKm(lat0, lon0, lat, lon);
    if (process.env.ACCURACY_REPORT)
      console.info(`[accuracy] 2024-04-08 greatest eclipse: ${km.toFixed(2)} km from NASA's`);
    expect(km).toBeLessThan(T.solarGreatestKm);
  });

  it('the path as wide as NASA gives, across its axis at greatest eclipse', () => {
    const a = axisOnGround(peak.AddDays(-60 / 86400));
    const b = axisOnGround(peak.AddDays(60 / 86400));
    const y = Math.sin((b.longitude - a.longitude) * DEG) * Math.cos(b.latitude * DEG);
    const x =
      Math.cos(a.latitude * DEG) * Math.sin(b.latitude * DEG) -
      Math.sin(a.latitude * DEG) *
        Math.cos(b.latitude * DEG) *
        Math.cos((b.longitude - a.longitude) * DEG);
    const along = Math.atan2(y, x) / DEG;
    const width = edgeKm(along - 90) + edgeKm(along + 90);
    if (process.env.ACCURACY_REPORT)
      console.info(
        `[accuracy] 2024-04-08 path width: ${width.toFixed(2)} km (NASA ${row.pathWidthKm}); path heads ${along.toFixed(1)}°`,
      );
    expect(Math.abs(width - row.pathWidthKm!)).toBeLessThan(T.pathWidthKm);
  });

  it('totality on the central line as long as NASA gives', () => {
    const e = nextLocalSolarEclipse(
      { latDeg: lat0, lonDeg: lon0, heightM: 0 },
      eclipse.peak.plusDays(-0.5),
    );
    const seconds = e.centralEnd!.time.secondsSince(e.centralBegin!.time);
    if (process.env.ACCURACY_REPORT)
      console.info(
        `[accuracy] 2024-04-08 central duration: ${seconds.toFixed(1)} s (NASA ${row.centralDurationS})`,
      );
    expect(Math.abs(seconds - row.centralDurationS!)).toBeLessThan(T.centralDurationS);
  });
});
