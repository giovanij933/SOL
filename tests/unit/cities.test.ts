/**
 * The city list as shipped (public/data/cities.json, from the pipeline) and searching it.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { CityIndex, foldName, greatCircleKm, isTimeZone, type CitiesDocument } from '@/core/place';

let doc: CitiesDocument;
let index: CityIndex;

beforeAll(() => {
  doc = JSON.parse(
    readFileSync(new URL('../../public/data/cities.json', import.meta.url), 'utf8'),
  ) as CitiesDocument;
  index = new CityIndex(doc);
});

const top = (query: string, n = 1) =>
  index.search(query, n).map((m) => `${index.describe(m.city)}${m.via ? ` (${m.via})` : ''}`);

describe('the city list', () => {
  it('holds GeoNames’ places of 15,000 people or more, and capitals', () => {
    expect(index.cities.length).toBe(doc.meta.count);
    expect(index.cities.length).toBeGreaterThan(30_000);
    // Capitals of countries and territories are listed whatever their size.
    const small = index.cities.filter((c) => c.population < 15_000);
    expect(small.length).toBeLessThan(60);
    expect(small.map((c) => c.name)).toContain('Vatican City');
  });

  it('uses time zones the runtime knows', () => {
    const unknown = doc.zones.filter((z) => !isTimeZone(z));
    expect(unknown).toEqual([]);
  });

  it('keeps other names distinct from the name and each other once folded', () => {
    // The pipeline drops duplicates with the same folding rules (data/cities.py).
    for (const c of index.cities) {
      const folded = c.otherNames.map(foldName);
      expect(new Set(folded).size, c.name).toBe(folded.length);
      expect(folded, c.name).not.toContain(foldName(c.name));
    }
  });
});

describe('searching cities', () => {
  it('ignores accents, case and punctuation', () => {
    expect(top('sao paulo')).toEqual(['São Paulo, Brazil']);
    expect(top('SÃO PAULO')).toEqual(['São Paulo, Brazil']);
    expect(top('koln')).toEqual(['Köln, Germany']);
    expect(top('saint etienne')).toEqual(['Saint-Étienne, France']);
  });

  it('ranks exact names first, then by population', () => {
    expect(top('vienna', 2)).toEqual(['Vienna, Austria', 'Vienna, Virginia, United States']);
    // Monaco the city, not Munich ("Monaco di Baviera") though Munich is larger.
    expect(top('monaco')).toEqual(['Monaco, Monaco']);
    expect(top('york')).toEqual(['York, United Kingdom']);
  });

  it('finds cities by other names, and says which', () => {
    expect(top('wien')).toEqual(['Vienna, Austria (Wien)']);
    expect(top('bombay')).toEqual(['Mumbai, India (Bombay)']);
    expect(top('cologne')).toEqual(['Köln, Germany (Cologne)']);
    expect(top('praha')).toEqual(['Prague, Czechia (Praha)']);
  });

  it('matches the start of any word', () => {
    expect(top('paulo', 8)).toContain('São Paulo, Brazil');
    expect(top('new york')).toEqual(['New York City, New York, United States']);
  });

  it('treats Saint and St., Fort and Ft. alike', () => {
    expect(top('saint louis')).toEqual(['St. Louis, Missouri, United States']);
    expect(top('st petersburg')).toEqual(['Saint Petersburg, Russia']);
    expect(top('ft worth')).toEqual(['Fort Worth, Texas, United States']);
    // A word still being typed is not shortened: "fort" goes on to Fortaleza.
    expect(top('fort')).toEqual(['Fortaleza, Brazil']);
  });

  it('narrows by country or US state after a comma', () => {
    expect(top('springfield, il')).toEqual(['Springfield, Illinois, United States']);
    expect(top('springfield, missouri')).toEqual(['Springfield, Missouri, United States']);
    expect(top('paris, us')).toEqual(['Paris, Texas, United States']);
    expect(top('cordoba, argentina')).toEqual(['Córdoba, Argentina']);
    expect(top('cordoba, es')).toEqual(['Córdoba, Spain']);
  });

  it('finds nothing for nothing', () => {
    expect(index.search('')).toEqual([]);
    expect(index.search('   ')).toEqual([]);
    expect(index.search('xqzzy')).toEqual([]);
  });
});

describe('the nearest city', () => {
  it('names the place a position is in', () => {
    const r = index.nearest(64.1466, -21.9426);
    expect(r.city.name).toBe('Reykjavík');
    expect(r.distKm).toBeLessThan(5);
    expect(index.nearest(51.4769, -0.0005).city.name).toBe('Greenwich');
  });

  it('measures great circles across the antimeridian', () => {
    expect(greatCircleKm(0, 179.5, 0, -179.5)).toBeCloseTo(111.2, 1);
    const fiji = index.nearest(-18.14, 178.44);
    expect(fiji.city.country).toBe('FJ');
  });
});
