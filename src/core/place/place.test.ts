import { describe, expect, it } from 'vitest';
import { ZONE_PLACES } from './generated/zonePlaces';
import {
  guessPlace,
  parseCoordinate,
  parseLatLon,
  parsePlace,
  placeFromDevice,
  type Place,
} from './place';
import { isTimeZone } from './zone';

describe('guessing a place from the time zone', () => {
  it('takes the zone’s largest city', () => {
    expect(guessPlace('Europe/Paris')).toMatchObject({
      name: 'Paris',
      timeZone: 'Europe/Paris',
      source: 'zone',
    });
    expect(guessPlace('America/Denver')).toMatchObject({ name: 'Denver' });
  });

  it('finds zones however the runtime spells them', () => {
    // Chrome and Node call India's zone Asia/Calcutta; the table says Asia/Kolkata.
    const p = guessPlace('Asia/Calcutta');
    expect(p.name).toBe('Mumbai');
    expect(p.timeZone).toBe('Asia/Calcutta');
  });

  it('falls back to Greenwich for UTC and unknown zones', () => {
    expect(guessPlace('UTC')).toMatchObject({ name: 'Greenwich', timeZone: 'UTC' });
    expect(guessPlace('Nowhere/Atlantis')).toMatchObject({ name: 'Greenwich', timeZone: 'UTC' });
  });

  it('has a valid zone for every entry', () => {
    const bad = Object.keys(ZONE_PLACES).filter((z) => !isTimeZone(z));
    expect(bad).toEqual([]);
  });
});

describe('the device’s position', () => {
  it('is rounded to about a kilometre and keeps its height', () => {
    const p = placeFromDevice(40.712776, -74.005974, 12.6, 'America/New_York', 'New York City');
    expect(p).toMatchObject({
      name: 'My location',
      detail: 'near New York City',
      latDeg: 40.71,
      lonDeg: -74.01,
      heightM: 13,
      source: 'device',
    });
    expect(placeFromDevice(1, 2, null, 'UTC', null).heightM).toBe(0);
  });
});

describe('stored places', () => {
  const good: Place = {
    name: 'Greenwich',
    detail: 'Royal Observatory',
    latDeg: 51.4769,
    lonDeg: -0.0005,
    heightM: 46,
    timeZone: 'Europe/London',
    source: 'manual',
  };

  it('round-trip through JSON', () => {
    expect(parsePlace(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it('are refused when anything is missing or out of range', () => {
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace({ ...good, latDeg: 91 })).toBeNull();
    expect(parsePlace({ ...good, lonDeg: Number.NaN })).toBeNull();
    expect(parsePlace({ ...good, heightM: 20_000 })).toBeNull();
    expect(parsePlace({ ...good, timeZone: 'Mars/Olympus_Mons' })).toBeNull();
    expect(parsePlace({ ...good, source: 'gps' })).toBeNull();
    expect(parsePlace({ ...good, name: '' })).toBeNull();
    const { detail: _, ...noDetail } = good;
    expect(parsePlace(noDetail)).toBeNull();
  });
});

describe('typed coordinates', () => {
  it('read decimal degrees with signs or hemispheres', () => {
    expect(parseCoordinate('51.4769', 'lat')).toBe(51.4769);
    expect(parseCoordinate('-0.0005', 'lon')).toBe(-0.0005);
    expect(parseCoordinate('−3.5', 'lon')).toBe(-3.5);
    expect(parseCoordinate('33.9 S', 'lat')).toBe(-33.9);
    expect(parseCoordinate('151.2E', 'lon')).toBe(151.2);
    expect(parseCoordinate('w 74', 'lon')).toBe(-74);
    expect(parseCoordinate('51,48', 'lat')).toBe(51.48);
  });

  it('read degrees, minutes and seconds', () => {
    expect(parseCoordinate('51°28′37″ N', 'lat')).toBeCloseTo(51 + 28 / 60 + 37 / 3600, 12);
    expect(parseCoordinate('51 28 37.5 N', 'lat')).toBeCloseTo(51 + 28 / 60 + 37.5 / 3600, 12);
    expect(parseCoordinate(`0°0'1.8"W`, 'lon')).toBeCloseTo(-0.0005, 12);
    expect(parseCoordinate('N 51 28.6', 'lat')).toBeCloseTo(51 + 28.6 / 60, 12);
  });

  it('refuse nonsense and out-of-range values', () => {
    expect(parseCoordinate('', 'lat')).toBeNull();
    expect(parseCoordinate('abc', 'lat')).toBeNull();
    expect(parseCoordinate('91', 'lat')).toBeNull();
    expect(parseCoordinate('181', 'lon')).toBeNull();
    expect(parseCoordinate('51 N', 'lon')).toBeNull();
    expect(parseCoordinate('10 E', 'lat')).toBeNull();
    expect(parseCoordinate('-51 S', 'lat')).toBeNull();
    expect(parseCoordinate('51 60', 'lat')).toBeNull();
    expect(parseCoordinate('51.5 30', 'lat')).toBeNull();
  });

  it('read a pasted pair', () => {
    expect(parseLatLon('51.4769, -0.0005')).toEqual({ latDeg: 51.4769, lonDeg: -0.0005 });
    expect(parseLatLon('51.4769 N 0.0005 W')).toEqual({ latDeg: 51.4769, lonDeg: -0.0005 });
    expect(parseLatLon('-33.86 151.21')).toEqual({ latDeg: -33.86, lonDeg: 151.21 });
    const p = parseLatLon('40°42′46″N 74°0′22″W');
    expect(p?.latDeg).toBeCloseTo(40.712778, 5);
    expect(p?.lonDeg).toBeCloseTo(-74.006111, 5);
    expect(parseLatLon('somewhere')).toBeNull();
    expect(parseLatLon('95, 10')).toBeNull();
  });
});
