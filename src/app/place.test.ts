import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Place } from '@/core/place';
import { linkPlace, loadPlace, ownPlace, placeForView, savePlace } from './place';

const KOLKATA: Place = {
  name: 'Kolkata',
  detail: 'West Bengal, India',
  latDeg: 22.5626,
  lonDeg: 88.363,
  heightM: 9,
  timeZone: 'Asia/Kolkata',
  source: 'city',
};

const FINDLAY = { latDeg: 41.0341, lonDeg: -83.6523, heightM: 0, timeZone: 'America/New_York' };

/** localStorage as a browser keeps it, in memory. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

describe('a place that comes with a view', () => {
  it('is named by its coordinates, or by the moment that brings it', () => {
    expect(linkPlace(FINDLAY)).toMatchObject({ detail: 'from the link', source: 'link' });
    expect(linkPlace(FINDLAY).name).toMatch(/^41\.03\d*° N/);
    expect(linkPlace(FINDLAY, { name: 'Findlay', detail: 'Ohio, United States' })).toMatchObject({
      name: 'Findlay',
      detail: 'Ohio, United States',
      source: 'link',
      ...FINDLAY,
    });
  });

  it('is never stored over the user’s own', () => {
    savePlace(KOLKATA);
    savePlace(linkPlace(FINDLAY, { name: 'Findlay', detail: 'Ohio, United States' }));
    expect(loadPlace()).toEqual(KOLKATA);
    expect(ownPlace()).toEqual(KOLKATA);
  });

  it('is the user’s own when it is the same spot, as precisely as a link holds it', () => {
    savePlace(KOLKATA);
    // As a link writes it back: 5 decimals, whole metres, and the zone as Chrome and Node
    // spell it ("Asia/Calcutta"): the user's own place, not one from a link.
    const back = { latDeg: 22.5626, lonDeg: 88.363, heightM: 9, timeZone: 'Asia/Calcutta' };
    expect(placeForView(back)).toEqual(KOLKATA);
    expect(placeForView({ ...back, latDeg: 22.562604, heightM: 9.4 })).toEqual(KOLKATA);
    // Anywhere else, or in another zone, is the link's.
    expect(placeForView({ ...back, latDeg: 22.5627 }).source).toBe('link');
    expect(placeForView({ ...back, heightM: 30 }).source).toBe('link');
    expect(placeForView({ ...back, timeZone: 'Asia/Dhaka' }).source).toBe('link');
    expect(placeForView(FINDLAY, { name: 'Findlay', detail: 'Ohio, United States' })).toEqual(
      linkPlace(FINDLAY, { name: 'Findlay', detail: 'Ohio, United States' }),
    );
  });
});
