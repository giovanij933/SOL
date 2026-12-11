/**
 * Eclipses of the Sun and the Moon: the next ones anywhere, and how a solar eclipse looks
 * from one place.
 *
 * astronomy-engine's searches, checked here against NASA's catalogues (1901–2100) and
 * EclipseWise's local circumstances (tests/accuracy/events.test.ts). The renderer draws the
 * shadows with its own model (core/optics/shadow.ts), checked against the same catalogues.
 */

import * as Astronomy from 'astronomy-engine';
import type { Instant } from '@/core/time';
import { aeObserver, fromAstro, toAstro, type Observer } from './astro';

export type EclipseKind = 'penumbral' | 'partial' | 'annular' | 'total';

const KIND: Record<string, EclipseKind> = {
  penumbral: 'penumbral',
  partial: 'partial',
  annular: 'annular',
  total: 'total',
};

function kind(k: Astronomy.EclipseKind): EclipseKind {
  const out = KIND[k];
  if (!out) throw new Error(`unknown eclipse kind ${k}`);
  return out;
}

export interface SolarEclipse {
  kind: EclipseKind;
  /** The shadow's axis meets Earth. A total or annular eclipse can be non-central. */
  central: boolean;
  /** Greatest eclipse: when the shadow's axis passes closest to Earth's centre. */
  peak: Instant;
  /** Where the axis meets the ground then (central eclipses only). */
  latDeg: number | null;
  lonDeg: number | null;
  /** Distance of the shadow's axis from Earth's centre at the peak (km). */
  axisDistanceKm: number;
}

export function nextSolarEclipse(after: Instant): SolarEclipse {
  return solar(Astronomy.SearchGlobalSolarEclipse(toAstro(after)));
}

/** Solar eclipses with their peak in [from, to). */
export function solarEclipses(from: Instant, to: Instant): SolarEclipse[] {
  const out: SolarEclipse[] = [];
  let e = Astronomy.SearchGlobalSolarEclipse(toAstro(from));
  while (fromAstro(e.peak).secondsSince(to) < 0) {
    out.push(solar(e));
    e = Astronomy.NextGlobalSolarEclipse(e.peak);
  }
  return out;
}

function solar(e: Astronomy.GlobalSolarEclipseInfo): SolarEclipse {
  const central = e.latitude !== undefined;
  return {
    kind: central ? kind(e.kind) : (nonCentral(e.peak) ?? 'partial'),
    central,
    peak: fromAstro(e.peak),
    latDeg: e.latitude ?? null,
    lonDeg: e.longitude ?? null,
    axisDistanceKm: e.distance,
  };
}

// astronomy-engine's radii for eclipses (km): the Sun, the Moon's mean, Earth's ellipsoid.
const SUN_R = 695700;
const MOON_R = 1737.4;
const EARTH_A = 6378.1366;
const EARTH_B = EARTH_A * 0.996647180302104;

/**
 * astronomy-engine calls an eclipse total or annular only when the shadow's axis meets
 * Earth. When the axis just misses (|γ| ≈ 1) but the edge of the umbra, or of the
 * antumbra, still reaches the polar regions, NASA's catalogue has a non-central total
 * (annular) eclipse, and so do we: 8 of the 452 of 1901–2100. Its geometry, in the plane
 * through Earth's centre across the axis: the axis passes `r` from the centre, the umbra's
 * radius there is `k` (negative for the antumbra), and Earth's radius in that direction
 * decides.
 */
function nonCentral(peak: Astronomy.AstroTime): 'total' | 'annular' | null {
  const sun = Astronomy.GeoVector(Astronomy.Body.Sun, peak, true);
  const moon = Astronomy.GeoMoon(peak);
  // Sunlight's direction past the Moon, and Earth's centre seen from the Moon (AU).
  const dx = moon.x - sun.x;
  const dy = moon.y - sun.y;
  const dz = moon.z - sun.z;
  const u = -(dx * moon.x + dy * moon.y + dz * moon.z) / (dx * dx + dy * dy + dz * dz);
  // The axis's closest point to Earth's centre, from the centre (AU).
  const px = u * dx + moon.x;
  const py = u * dy + moon.y;
  const pz = u * dz + moon.z;
  const n = Math.hypot(px, py, pz);
  const r = n * Astronomy.KM_PER_AU;
  const k = SUN_R - (1 + u) * (SUN_R - MOON_R);
  const earth = 1 / Math.hypot(Math.hypot(px, py) / (n * EARTH_A), pz / (n * EARTH_B));
  if (r - Math.abs(k) >= earth) return null;
  return k > 0 ? 'total' : 'annular';
}

/** A contact as seen from the place: when, and the Sun's altitude then (degrees). */
export interface Contact {
  time: Instant;
  sunAltDeg: number;
}

export interface LocalSolarEclipse {
  /** What this place sees: partial, annular or total. */
  kind: EclipseKind;
  /** Fraction of the Sun's disk hidden at the peak. */
  obscuration: number;
  partialBegin: Contact;
  /** Second and third contacts, for an annular or total eclipse here. */
  centralBegin: Contact | null;
  peak: Contact;
  centralEnd: Contact | null;
  partialEnd: Contact;
}

/** The next solar eclipse seen from `observer` (some of it may happen below the horizon). */
export function nextLocalSolarEclipse(observer: Observer, after: Instant): LocalSolarEclipse {
  return local(Astronomy.SearchLocalSolarEclipse(toAstro(after), aeObserver(observer)));
}

function contact(e: Astronomy.EclipseEvent): Contact {
  return { time: fromAstro(e.time), sunAltDeg: e.altitude };
}

function local(e: Astronomy.LocalSolarEclipseInfo): LocalSolarEclipse {
  return {
    kind: kind(e.kind),
    obscuration: e.obscuration,
    partialBegin: contact(e.partial_begin),
    centralBegin: e.total_begin ? contact(e.total_begin) : null,
    peak: contact(e.peak),
    centralEnd: e.total_end ? contact(e.total_end) : null,
    partialEnd: contact(e.partial_end),
  };
}

export interface LunarEclipse {
  kind: EclipseKind;
  peak: Instant;
  /** Half the duration of each phase (minutes); 0 if the phase does not occur. */
  semiDurationMin: { penumbral: number; partial: number; total: number };
  /** Fraction of the Moon's disk in the umbra at the peak (0 for a penumbral eclipse). */
  obscuration: number;
}

export function nextLunarEclipse(after: Instant): LunarEclipse {
  return lunar(Astronomy.SearchLunarEclipse(toAstro(after)));
}

/** Lunar eclipses with their peak in [from, to). */
export function lunarEclipses(from: Instant, to: Instant): LunarEclipse[] {
  const out: LunarEclipse[] = [];
  let e = Astronomy.SearchLunarEclipse(toAstro(from));
  while (fromAstro(e.peak).secondsSince(to) < 0) {
    out.push(lunar(e));
    e = Astronomy.NextLunarEclipse(e.peak);
  }
  return out;
}

function lunar(e: Astronomy.LunarEclipseInfo): LunarEclipse {
  return {
    kind: kind(e.kind),
    peak: fromAstro(e.peak),
    semiDurationMin: { penumbral: e.sd_penum, partial: e.sd_partial, total: e.sd_total },
    obscuration: e.obscuration,
  };
}
