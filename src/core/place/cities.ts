/**
 * The offline city list (`public/data/cities.json`, GeoNames via the pipeline): search by
 * name and find the nearest city to a point.
 */

import { foldName } from './fold';

export interface City {
  readonly name: string;
  /** ISO 3166-1 alpha-2 */
  readonly country: string;
  /** US state name; empty elsewhere (the source has no other region names). */
  readonly region: string;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly population: number;
  /** IANA time zone */
  readonly timeZone: string;
  /** Other spellings searched too (only for cities of 300,000 or more). */
  readonly otherNames: readonly string[];
}

export interface CitiesDocument {
  readonly meta: { readonly fields: readonly string[]; readonly count: number };
  readonly zones: readonly string[];
  readonly regions: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly cities: readonly (readonly [
    string,
    string,
    string,
    number,
    number,
    number,
    number,
    string,
  ])[];
}

const FIELDS = [
  'name',
  'country',
  'region',
  'latDeg',
  'lonDeg',
  'population',
  'zone',
  'otherNames',
] as const;

const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

/** Great-circle distance on a sphere of the Earth's mean radius, km. */
export function greatCircleKm(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number) {
  const dLat = (lat2Deg - lat1Deg) * DEG;
  const dLon = (lon2Deg - lon1Deg) * DEG;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1Deg * DEG) * Math.cos(lat2Deg * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Search ranks, best first. Within a rank, larger cities come first. */
const RANK = {
  exactName: 0,
  exactOtherName: 1,
  namePrefix: 2,
  nameWordPrefix: 3,
  otherNamePrefix: 4,
} as const;
type Rank = (typeof RANK)[keyof typeof RANK];

/** Words searched as their short forms too: "Saint Louis" finds "St. Louis". */
const WORD_ALIASES: Readonly<Record<string, string>> = {
  saint: 'st',
  sainte: 'ste',
  mount: 'mt',
  fort: 'ft',
};

/**
 * A folded name with its words shortened as `WORD_ALIASES` says. The last word of a
 * query still being typed stays as it is, so "fort" goes on finding "Fortaleza".
 */
function aliasKey(folded: string, lastWordComplete = true): string {
  const words = folded.split(' ');
  return words
    .map((w, i) => (i < words.length - 1 || lastWordComplete ? (WORD_ALIASES[w] ?? w) : w))
    .join(' ');
}

const ALIAS_WORD_RE = /(?:^| )(?:saint|sainte|mount|fort)(?: |$)/;

/** A folded name and, if different, its aliased form. */
function keys(folded: string): readonly string[] {
  if (!ALIAS_WORD_RE.test(folded)) return [folded];
  const alias = aliasKey(folded);
  return alias === folded ? [folded] : [folded, alias];
}

export interface CityMatch {
  readonly city: City;
  /** The other name that matched, when it was not the city's own. */
  readonly via?: string;
}

export class CityIndex {
  readonly cities: readonly City[];
  /** Per city: its own name's search keys. */
  private readonly own: readonly (readonly string[])[];
  /** Per city: its other names' search keys, each with the index of the name it came from. */
  private readonly other: readonly (readonly (readonly [string, number])[])[];
  /** Per city: every key joined, to rule a city out with one substring test. */
  private readonly haystack: readonly string[];
  private readonly regionCodes: ReadonlyMap<string, ReadonlyMap<string, string>>;
  private readonly countryNames: (code: string) => string;

  constructor(doc: CitiesDocument, countryName: (code: string) => string = englishCountryName) {
    if (doc.meta.fields.join() !== FIELDS.join()) {
      throw new Error(
        `cities.json has fields ${doc.meta.fields.join()}, expected ${FIELDS.join()}`,
      );
    }
    this.cities = doc.cities.map(
      ([name, country, region, latDeg, lonDeg, population, zone, other]) => {
        const timeZone = doc.zones[zone];
        if (timeZone === undefined) throw new Error(`cities.json: ${name} has no zone ${zone}`);
        return {
          name,
          country,
          region,
          latDeg,
          lonDeg,
          population,
          timeZone,
          otherNames: other ? other.split('|') : [],
        };
      },
    );
    if (this.cities.length !== doc.meta.count) {
      throw new Error(`cities.json has ${this.cities.length} rows, meta says ${doc.meta.count}`);
    }
    this.own = this.cities.map((c) => keys(foldName(c.name)));
    this.other = this.cities.map((c) => {
      const out: (readonly [string, number])[] = [];
      c.otherNames.forEach((n, j) => {
        for (const k of keys(foldName(n))) out.push([k, j]);
      });
      return out;
    });
    this.haystack = this.cities.map((_, i) =>
      [...this.own[i]!, ...this.other[i]!.map(([k]) => k)].join('|'),
    );
    this.regionCodes = new Map(
      Object.entries(doc.regions).map(([country, codes]) => [
        country,
        new Map(Object.entries(codes).map(([code, name]) => [code.toLowerCase(), name])),
      ]),
    );
    this.countryNames = memo(countryName);
  }

  /**
   * Cities matching `query`, best first. "springfield, il", "paris, us" or
   * "córdoba, argentina": after a comma, the country (name or code) or the US state.
   */
  search(query: string, limit = 8): CityMatch[] {
    const comma = query.indexOf(',');
    const namePart = comma < 0 ? query : query.slice(0, comma);
    const q = foldName(namePart);
    if (!q) return [];
    const qAlias = aliasKey(q, comma >= 0 || /[\s\-.'’]$/.test(namePart));
    const queries = qAlias === q ? [q] : [q, qAlias];
    const qualifier = comma < 0 ? '' : foldName(query.slice(comma + 1));
    const ranked: { i: number; rank: Rank; via?: number }[] = [];
    for (let i = 0; i < this.cities.length; i++) {
      const hay = this.haystack[i]!;
      if (!hay.includes(q) && (qAlias === q || !hay.includes(qAlias))) continue;
      let rank: Rank | null = null;
      let via: number | undefined;
      for (const query of queries) {
        for (const k of this.own[i]!) {
          const r =
            k === query
              ? RANK.exactName
              : k.startsWith(query)
                ? RANK.namePrefix
                : k.includes(` ${query}`)
                  ? RANK.nameWordPrefix
                  : null;
          if (r !== null && (rank === null || r < rank)) {
            rank = r;
            via = undefined;
          }
        }
        for (const [k, j] of this.other[i]!) {
          const r =
            k === query ? RANK.exactOtherName : k.startsWith(query) ? RANK.otherNamePrefix : null;
          if (r !== null && (rank === null || r < rank)) {
            rank = r;
            // "New York City" found as "New York" needs no "(New York)" after it.
            via = this.own[i]![0]!.startsWith(k) ? undefined : j;
          }
        }
      }
      if (rank === null) continue;
      if (qualifier && !this.qualifies(this.cities[i]!, qualifier)) continue;
      ranked.push(via === undefined ? { i, rank } : { i, rank, via });
    }
    ranked.sort(
      (a, b) => a.rank - b.rank || this.cities[b.i]!.population - this.cities[a.i]!.population,
    );
    return ranked.slice(0, limit).map(({ i, via }) => {
      const city = this.cities[i]!;
      const name = via === undefined ? undefined : city.otherNames[via];
      return name === undefined ? { city } : { city, via: name };
    });
  }

  /** The city nearest to a point, and how far it is. */
  nearest(latDeg: number, lonDeg: number): { city: City; distKm: number } {
    let best = 0;
    let bestKm = Infinity;
    for (let i = 0; i < this.cities.length; i++) {
      const c = this.cities[i]!;
      // Cheap reject: the difference in latitude alone is already further than the best.
      if (Math.abs(c.latDeg - latDeg) * 111.2 > bestKm) continue;
      const d = greatCircleKm(latDeg, lonDeg, c.latDeg, c.lonDeg);
      if (d < bestKm) {
        bestKm = d;
        best = i;
      }
    }
    return { city: this.cities[best]!, distKm: bestKm };
  }

  /** "Springfield, Illinois, United States"; "Vienna, Austria". */
  describe(city: City): string {
    return [city.name, city.region, this.countryNames(city.country)].filter(Boolean).join(', ');
  }

  countryName(code: string): string {
    return this.countryNames(code);
  }

  private qualifies(city: City, qualifier: string): boolean {
    if (city.country.toLowerCase() === qualifier) return true;
    if (foldName(this.countryNames(city.country)).startsWith(qualifier)) return true;
    if (!city.region) return false;
    if (foldName(city.region).startsWith(qualifier)) return true;
    return this.regionCodes.get(city.country)?.get(qualifier) === city.region;
  }
}

let displayNames: Intl.DisplayNames | null | undefined;

/** A country's English name from the runtime (ECMA-402), or its code if it has none. */
export function englishCountryName(code: string): string {
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      displayNames = null;
    }
  }
  try {
    return displayNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

function memo(fn: (code: string) => string): (code: string) => string {
  const cache = new Map<string, string>();
  return (code) => {
    let v = cache.get(code);
    if (v === undefined) {
      v = fn(code);
      cache.set(code, v);
    }
    return v;
  };
}
