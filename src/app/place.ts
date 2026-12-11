/**
 * The observer's place on this device: kept in localStorage, never sent anywhere, and
 * the city list loaded only when someone searches it.
 */

import { CityIndex, parsePlace, type CitiesDocument, type Place } from '@/core/place';
import type { AppStore } from '@/sim/store';

const PLACE_KEY = 'orrery.place.v1';

/** The place chosen on this device before, if any (guesses are not kept). */
export function loadPlace(): Place | null {
  try {
    const raw = localStorage.getItem(PLACE_KEY);
    return raw ? parsePlace(JSON.parse(raw)) : null;
  } catch {
    // Storage disabled, or a value this version cannot read.
    return null;
  }
}

export function savePlace(place: Place): void {
  try {
    // A guess from the time zone is not a choice: guess again next time, which follows
    // the device when it travels.
    if (place.source === 'zone') localStorage.removeItem(PLACE_KEY);
    else localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    // Private browsing or storage full: the place lasts for this visit only.
  }
}

/** Restore the stored place and keep storing it as it changes. */
export function persistPlace(store: AppStore): () => void {
  const stored = loadPlace();
  if (stored) store.setState({ place: stored });
  return store.subscribe((s, prev) => {
    if (s.place !== prev.place) savePlace(s.place);
  });
}

let cities: Promise<CityIndex> | null = null;

/** The city list (about 650 kB compressed), fetched once on first use. */
export function loadCities(baseUrl: string): Promise<CityIndex> {
  if (!cities) {
    const p = fetch(`${baseUrl}data/cities.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`cities.json: HTTP ${r.status}`);
        return r.json() as Promise<CitiesDocument>;
      })
      .then((doc) => new CityIndex(doc));
    // Let a later attempt retry after a failure (offline, say).
    p.catch(() => {
      if (cities === p) cities = null;
    });
    cities = p;
  }
  return cities;
}
