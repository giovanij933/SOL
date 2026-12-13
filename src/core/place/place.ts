/**
 * Where the observer is: a point on the Earth, its height and its civil time zone.
 */

import type { City } from './cities';
import { ZONE_PLACES } from './generated/zonePlaces';
import { canonicalZone, isTimeZone } from './zone';

/**
 * How a place was chosen: the device's position, a city from the list, typed in, or
 * guessed from the device's time zone before the user chose; or taken from a link or a
 * curated moment, for that view only (never kept in place of the user's own).
 */
export type PlaceSource = 'device' | 'city' | 'manual' | 'zone' | 'link';

export interface Place {
  readonly name: string;
  /** Second line: region and country, or how the place was found. */
  readonly detail: string;
  /** Geodetic latitude, degrees north. */
  readonly latDeg: number;
  /** Longitude, degrees east. */
  readonly lonDeg: number;
  /** Height above sea level, m. Rise and set times are for a sea-level horizon anyway. */
  readonly heightM: number;
  /** IANA time zone for civil times. */
  readonly timeZone: string;
  readonly source: PlaceSource;
}

/**
 * Decimal places kept from the device's position: 0.01° is about 1 km, which moves a
 * sunrise by a few seconds at most and does not pinpoint a home.
 */
export const DEVICE_DECIMALS = 2;

/** The Airy transit circle at Greenwich, for devices whose time zone names no city. */
export const GREENWICH = { name: 'Greenwich', latDeg: 51.4769, lonDeg: -0.0005, heightM: 46 };

/** The sources a stored place may have (a place from a link is never stored). */
const SOURCES: readonly PlaceSource[] = ['device', 'city', 'manual', 'zone'];

export function roundTo(x: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
}

export function placeFromCity(city: City, detail: string): Place {
  return {
    name: city.name,
    detail,
    latDeg: city.latDeg,
    lonDeg: city.lonDeg,
    heightM: 0,
    timeZone: city.timeZone,
    source: 'city',
  };
}

/** The device's position, rounded to `DEVICE_DECIMALS`, in the device's time zone. */
export function placeFromDevice(
  latDeg: number,
  lonDeg: number,
  heightM: number | null,
  timeZone: string,
  near: string | null,
): Place {
  return {
    name: 'My location',
    detail: near ? `near ${near}` : 'from this device',
    latDeg: roundTo(latDeg, DEVICE_DECIMALS),
    lonDeg: roundTo(lonDeg, DEVICE_DECIMALS),
    heightM: heightM === null || !Number.isFinite(heightM) ? 0 : Math.round(heightM),
    timeZone,
    source: 'device',
  };
}

let canonicalZonePlaces: Map<string, string> | null = null;

/** The ZONE_PLACES key for a zone however the runtime spells it ("Asia/Calcutta"). */
function zonePlaceKey(timeZone: string): string | undefined {
  if (timeZone in ZONE_PLACES) return timeZone;
  if (!isTimeZone(timeZone)) return undefined;
  if (!canonicalZonePlaces) {
    canonicalZonePlaces = new Map();
    for (const z of Object.keys(ZONE_PLACES)) {
      if (isTimeZone(z)) canonicalZonePlaces.set(canonicalZone(z), z);
    }
  }
  return canonicalZonePlaces.get(canonicalZone(timeZone));
}

/**
 * A first guess at where the user is, from the device's time zone alone (no permission
 * asked): the zone's largest city, or Greenwich for zones that name none (UTC).
 */
export function guessPlace(deviceZone: string): Place {
  const key = zonePlaceKey(deviceZone);
  const zone = isTimeZone(deviceZone) ? deviceZone : 'UTC';
  const entry = key === undefined ? undefined : ZONE_PLACES[key];
  if (!entry) {
    return {
      ...GREENWICH,
      detail: 'default place',
      timeZone: zone,
      source: 'zone',
    };
  }
  const [name, , , latDeg, lonDeg] = entry;
  return {
    name,
    detail: 'guessed from your time zone',
    latDeg,
    lonDeg,
    heightM: 0,
    timeZone: zone,
    source: 'zone',
  };
}

function finiteIn(x: unknown, lo: number, hi: number): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
}

/** Highest and lowest heights accepted, m: the Dead Sea shore to above Everest. */
export const HEIGHT_RANGE_M: readonly [number, number] = [-500, 9000];

/** A stored or typed-in place, checked; null if anything is missing or out of range. */
export function parsePlace(value: unknown): Place | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const { name, detail, latDeg, lonDeg, heightM, timeZone, source } = v;
  if (typeof name !== 'string' || name.length === 0 || name.length > 120) return null;
  if (typeof detail !== 'string' || detail.length > 200) return null;
  if (!finiteIn(latDeg, -90, 90) || !finiteIn(lonDeg, -180, 180)) return null;
  if (!finiteIn(heightM, HEIGHT_RANGE_M[0], HEIGHT_RANGE_M[1])) return null;
  if (typeof timeZone !== 'string' || !isTimeZone(timeZone)) return null;
  if (typeof source !== 'string' || !SOURCES.includes(source as PlaceSource)) return null;
  return {
    name,
    detail,
    latDeg,
    lonDeg,
    heightM,
    timeZone,
    source: source as PlaceSource,
  };
}

/**
 * A latitude or longitude typed by hand: "51.4769", "-0.0005", "51.4769 N", "0.0005W",
 * "51°28′37″ N", "51 28 37.5 N", "N 51 28.6". Null if it does not parse or is out of range.
 */
export function parseCoordinate(text: string, axis: 'lat' | 'lon'): number | null {
  let s = text
    .trim()
    .toUpperCase()
    .replace(/[\u2212\u2012\u2013\u2014]/g, '-');
  // A decimal comma, when there is no point: "51,48".
  if (!s.includes('.') && (s.match(/,/g) ?? []).length === 1) s = s.replace(',', '.');
  let hemi: string | undefined;
  const h = /^([NSEW])\s*|\s*([NSEW])$/.exec(s);
  if (h) {
    hemi = h[1] ?? h[2];
    s = s.slice(0, h.index) + s.slice(h.index + h[0].length);
  }
  let negative = false;
  if (/^[+-]/.test(s)) {
    if (hemi) return null;
    negative = s.startsWith('-');
    s = s.slice(1).trim();
  }
  const parts = s.split(/[°'′"″:\s]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return null;
  // Only the last part may have decimals: "51.5 30" means nothing.
  if (parts.slice(0, -1).some((p) => p.includes('.'))) return null;
  const [d = 0, m = 0, sec = 0] = parts.map(Number);
  if (m >= 60 || sec >= 60) return null;
  if (hemi && !(axis === 'lat' ? 'NS' : 'EW').includes(hemi)) return null;
  let value = d + m / 60 + sec / 3600;
  if (negative || hemi === 'S' || hemi === 'W') value = -value;
  return Math.abs(value) <= (axis === 'lat' ? 90 : 180) ? value : null;
}

/**
 * A latitude and longitude pasted together: "51.4769, -0.0005" (as map sites copy them),
 * "51.4769 N 0.0005 W", "40°42′46″N 74°0′22″W". Null unless both parts parse.
 */
export function parseLatLon(text: string): { latDeg: number; lonDeg: number } | null {
  const s = text.trim().toUpperCase();
  const tries: [string, string][] = [];
  const commas = s.split(',');
  if (commas.length === 2) tries.push([commas[0]!, commas[1]!]);
  const ns = /[NS]/.exec(s);
  if (ns && ns.index > 0) tries.push([s.slice(0, ns.index + 1), s.slice(ns.index + 1)]);
  const words = s.split(/\s+/);
  if (words.length === 2) tries.push([words[0]!, words[1]!]);
  for (const [a, b] of tries) {
    const latDeg = parseCoordinate(a, 'lat');
    const lonDeg = parseCoordinate(b, 'lon');
    if (latDeg !== null && lonDeg !== null) return { latDeg, lonDeg };
  }
  return null;
}
