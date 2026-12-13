/**
 * The observer's place on this device: kept in localStorage, never sent anywhere, and
 * the city list loaded only when someone searches it. A place that comes with a link or a
 * curated moment is used for that view and never stored over the user's own.
 */

import {
  canonicalZone,
  CityIndex,
  deviceTimeZone,
  guessPlace,
  parsePlace,
  type CitiesDocument,
  type Place,
} from '@/core/place';
import type { AppStore } from '@/sim/store';
import type { PlaceLabel, ViewPlace } from '@/sim/viewState';
import { formatLatLon } from '@/ui/format';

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
  // A link's place is for its view: the user's own stays stored.
  if (place.source === 'link') return;
  try {
    // A guess from the time zone is not a choice: guess again next time, which follows
    // the device when it travels.
    if (place.source === 'zone') localStorage.removeItem(PLACE_KEY);
    else localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    // Private browsing or storage full: the place lasts for this visit only.
  }
}

/** The user's own place: the one chosen on this device, or a guess from its time zone. */
export function ownPlace(): Place {
  return loadPlace() ?? guessPlace(deviceTimeZone());
}

/**
 * The place for a view that comes with one: the user's own when it is the same spot in the
 * same zone (a view saved here, or a link made from their place), so that it stays theirs
 * and the address bar does not show it; otherwise the view's, for that view only.
 */
export function placeForView(p: ViewPlace, label?: PlaceLabel): Place {
  const own = ownPlace();
  return sameSpot(p, own) ? own : linkPlace(p, label);
}

/** The same place, to the precision a link holds it (5 decimals of a degree, whole metres). */
function sameSpot(p: ViewPlace, q: Place): boolean {
  return (
    Math.abs(p.latDeg - q.latDeg) <= 6e-6 &&
    Math.abs(p.lonDeg - q.lonDeg) <= 6e-6 &&
    Math.abs(p.heightM - q.heightM) <= 0.5 + 1e-9 &&
    canonicalZone(p.timeZone) === canonicalZone(q.timeZone)
  );
}

/**
 * A place from a link, named by its coordinates (a link carries no names: it cannot put
 * words into the interface), or from a curated moment, which names its own.
 */
export function linkPlace(p: ViewPlace, label?: PlaceLabel): Place {
  return {
    name: label?.name ?? formatLatLon(p.latDeg, p.lonDeg),
    detail: label?.detail ?? 'from the link',
    latDeg: p.latDeg,
    lonDeg: p.lonDeg,
    heightM: p.heightM,
    timeZone: p.timeZone,
    source: 'link',
  };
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
