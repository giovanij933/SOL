/**
 * Choosing the observer's place: the device's position, a city from the offline list, or
 * coordinates typed in. The place stays on this device (app/place.ts).
 */

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { loadCities, ownPlace } from '@/app/place';
import {
  deviceTimeZone,
  formatUtcOffset,
  HEIGHT_RANGE_M,
  parseCoordinate,
  parseLatLon,
  placeFromCity,
  placeFromDevice,
  zoneOffsetSeconds,
  type City,
  type CityIndex,
  type Place,
} from '@/core/place';
import { actions } from '@/sim/store';
import { useApp, useAppState } from './context';
import { formatLatLon, group } from './format';
import { Icon } from './icons';
import { useModalFocus } from './useModalFocus';

const BASE = import.meta.env.BASE_URL;

/** Within this distance a city names the place ("near Springfield"). */
const NEAR_KM = 50;

type Geo = { state: 'idle' } | { state: 'asking' } | { state: 'error'; message: string };

function geoMessage(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'Location access is off for this site. Allow it in the browser’s settings, or search for a city.';
    case err.POSITION_UNAVAILABLE:
      return 'The device could not find its position. Search for a city instead.';
    case err.TIMEOUT:
      return 'Finding the position took too long. Try again, or search for a city.';
    default:
      return err.message || 'The device could not share its position.';
  }
}

interface CitiesState {
  readonly index: CityIndex | null;
  readonly error: string | null;
}

export function useCities(): CitiesState {
  const [state, setState] = useState<CitiesState>({ index: null, error: null });
  useEffect(() => {
    let live = true;
    loadCities(BASE).then(
      (index) => {
        if (live) setState({ index, error: null });
      },
      (e: unknown) => {
        if (live) setState({ index: null, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** "Illinois, United States" */
export function whereIs(index: CityIndex, city: City): string {
  return [city.region, index.countryName(city.country)].filter(Boolean).join(', ');
}

function zoneLabel(timeZone: string): string {
  return timeZone.replace(/_/g, ' ');
}

/** Every zone the runtime knows, with `current` among them. */
function zoneList(current: string): string[] {
  const zones = new Set(
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [],
  );
  zones.add('UTC');
  zones.add(current);
  return [...zones].sort();
}

export function PlacePanel() {
  const app = useApp();
  const dialog = useModalFocus<HTMLDivElement>();
  const place = useAppState((s) => s.place);
  const cities = useCities();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [geo, setGeo] = useState<Geo>({ state: 'idle' });
  const [manualOpen, setManualOpen] = useState(place.source === 'manual');
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const titleId = useId();
  const nowMs = app.clock.instant.toUnixMs();

  useEffect(() => input.current?.focus(), []);

  const matches = useMemo(
    () => (cities.index && query.trim() ? cities.index.search(query, 8) : []),
    [cities.index, query],
  );

  const close = () => actions.setPanel(app.store, 'place', false);
  const choose = (p: Place) => {
    actions.setPlace(app.store, p);
    close();
  };
  const chooseCity = (index: CityIndex, city: City) =>
    choose(placeFromCity(city, whereIs(index, city)));

  const locate = () => {
    if (!('geolocation' in navigator)) {
      setGeo({ state: 'error', message: 'This browser cannot share its position.' });
      return;
    }
    setGeo({ state: 'asking' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, altitude } = pos.coords;
        const finish = (near: string | null) =>
          choose(placeFromDevice(latitude, longitude, altitude, deviceTimeZone(), near));
        loadCities(BASE).then(
          (index) => {
            const n = index.nearest(latitude, longitude);
            finish(n.distKm <= NEAR_KM ? index.describe(n.city) : null);
          },
          () => finish(null),
        );
      },
      (err) => setGeo({ state: 'error', message: geoMessage(err) }),
      { enableHighAccuracy: false, timeout: 20_000, maximumAge: 10 * 60_000 },
    );
  };

  const offset = formatUtcOffset(zoneOffsetSeconds(nowMs, place.timeZone));
  const q = query.trim();

  return (
    <div
      className="search-backdrop place-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={dialog}
        className="place glass"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="info-head">
          <div>
            <p className="micro">Observing from</p>
            <h2 id={titleId} data-testid="place-name">
              {place.name}
            </h2>
            <p className="place-detail">{place.detail}</p>
          </div>
          <button type="button" className="icon-btn" onClick={close}>
            <Icon name="close" />
            <span className="sr-only">Close</span>
          </button>
        </div>
        <p className="place-facts mono">
          {formatLatLon(place.latDeg, place.lonDeg)}
          {place.heightM ? ` · ${group(place.heightM)} m` : ''}
          <br />
          {zoneLabel(place.timeZone)} · {offset}
        </p>

        {place.source === 'link' && <LinkedPlace onBack={choose} />}

        <button
          type="button"
          className="tool glass place-locate"
          onClick={locate}
          disabled={geo.state === 'asking'}
        >
          <Icon name="locate" />
          <span>{geo.state === 'asking' ? 'Finding your position…' : 'Use my location'}</span>
        </button>
        {geo.state === 'error' && (
          <p className="place-error" role="alert">
            {geo.message}
          </p>
        )}

        <div className="search-field place-field">
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            aria-label="Search cities"
            aria-expanded={matches.length > 0}
            aria-controls={listId}
            aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            placeholder={
              cities.index ? `Search ${group(cities.index.cities.length)} cities` : 'Search cities'
            }
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, matches.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter' && matches[active] && cities.index) {
                e.preventDefault();
                chooseCity(cities.index, matches[active].city);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
            }}
          />
        </div>
        {q && (
          <ul id={listId} role="listbox" className="search-list place-list" aria-label="Cities">
            {cities.index &&
              matches.map((m, i) => (
                <li
                  key={`${m.city.name}|${m.city.latDeg}|${m.city.lonDeg}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'is-active' : undefined}
                  title={`${formatLatLon(m.city.latDeg, m.city.lonDeg)} · ${group(m.city.population)} people`}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => cities.index && chooseCity(cities.index, m.city)}
                >
                  <span className="search-name">
                    {m.city.name}
                    {m.via && <span className="place-via"> “{m.via}”</span>}
                  </span>
                  <span className="search-meta">{whereIs(cities.index!, m.city)}</span>
                </li>
              ))}
            {cities.index && matches.length === 0 && (
              <li className="search-empty">No city matches “{q}”.</li>
            )}
            {!cities.index && !cities.error && <li className="search-empty">Loading cities…</li>}
            {cities.error && (
              <li className="search-empty">Could not load the city list ({cities.error}).</li>
            )}
          </ul>
        )}

        <section className="place-manual">
          <button
            type="button"
            className="place-toggle"
            aria-expanded={manualOpen}
            onClick={() => setManualOpen((o) => !o)}
          >
            Enter coordinates
          </button>
          {manualOpen && (
            <ManualPlace initial={place} cities={cities.index} nowMs={nowMs} onChoose={choose} />
          )}
        </section>

        <p className="place-privacy">
          Your place stays on this device. A position from the device is rounded to about 1 km. City
          data: <a href="https://www.geonames.org/">GeoNames</a> (CC BY 4.0).
        </p>
      </div>
    </div>
  );
}

function ManualPlace({
  initial,
  cities,
  nowMs,
  onChoose,
}: {
  initial: Place;
  cities: CityIndex | null;
  nowMs: number;
  onChoose: (p: Place) => void;
}) {
  const own = initial.source === 'manual';
  const [lat, setLat] = useState(own ? String(initial.latDeg) : '');
  const [lon, setLon] = useState(own ? String(initial.lonDeg) : '');
  const [height, setHeight] = useState(own ? String(initial.heightM) : '');
  const [name, setName] = useState(own ? initial.name : '');
  /** null: the nearest city's zone. */
  const [zone, setZone] = useState<string | null>(own ? initial.timeZone : null);
  const ids = useId();

  const latDeg = parseCoordinate(lat, 'lat');
  const lonDeg = parseCoordinate(lon, 'lon');
  const heightText = height.trim().replace(',', '.');
  const heightM = heightText === '' ? 0 : Number(heightText);
  const heightOk =
    Number.isFinite(heightM) && heightM >= HEIGHT_RANGE_M[0] && heightM <= HEIGHT_RANGE_M[1];
  const nearest =
    cities && latDeg !== null && lonDeg !== null ? cities.nearest(latDeg, lonDeg) : null;
  const timeZone = zone ?? nearest?.city.timeZone ?? deviceTimeZone();
  const zones = zoneList(timeZone);
  const ready = latDeg !== null && lonDeg !== null && heightOk;

  // A pair pasted into either field fills both: "51.4769, -0.0005" or "40°42′N 74°0′W".
  const takePair = (text: string): boolean => {
    if (!/,\s|[NS].*[EW]/i.test(text)) return false;
    const pair = parseLatLon(text);
    if (!pair) return false;
    setLat(String(pair.latDeg));
    setLon(String(pair.lonDeg));
    return true;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const near =
      cities && nearest && nearest.distKm <= NEAR_KM ? `near ${cities.describe(nearest.city)}` : '';
    onChoose({
      name: name.trim() || 'Custom place',
      detail: near || 'entered by hand',
      latDeg,
      lonDeg,
      heightM: Math.round(heightM),
      timeZone,
      source: 'manual',
    });
  };

  return (
    <form className="place-form" onSubmit={submit} noValidate>
      <label htmlFor={`${ids}-lat`}>Latitude</label>
      <input
        id={`${ids}-lat`}
        value={lat}
        placeholder="51.4769 or 51°28′37″ N"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={lat.trim() !== '' && latDeg === null}
        onChange={(e) => takePair(e.target.value) || setLat(e.target.value)}
      />
      <label htmlFor={`${ids}-lon`}>Longitude</label>
      <input
        id={`${ids}-lon`}
        value={lon}
        placeholder="−0.0005 or 0°0′2″ W"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={lon.trim() !== '' && lonDeg === null}
        onChange={(e) => takePair(e.target.value) || setLon(e.target.value)}
      />
      <label htmlFor={`${ids}-height`}>Height (m)</label>
      <input
        id={`${ids}-height`}
        value={height}
        placeholder="0"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={!heightOk}
        onChange={(e) => setHeight(e.target.value)}
      />
      <label htmlFor={`${ids}-zone`}>Time zone</label>
      <div className="place-zone">
        <select id={`${ids}-zone`} value={timeZone} onChange={(e) => setZone(e.target.value)}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {zoneLabel(z)}
            </option>
          ))}
        </select>
        <span className="place-hint mono">
          {formatUtcOffset(zoneOffsetSeconds(nowMs, timeZone))}
        </span>
      </div>
      <label htmlFor={`${ids}-name`}>Name</label>
      <input
        id={`${ids}-name`}
        value={name}
        placeholder="Custom place"
        maxLength={60}
        autoComplete="off"
        onChange={(e) => setName(e.target.value)}
      />
      <p className="place-hint">
        {latDeg !== null && lonDeg !== null
          ? `${formatLatLon(latDeg, lonDeg, 4)}${
              zone === null && nearest
                ? ` · time zone of ${nearest.city.name}, ${group(Math.round(nearest.distKm))} km away`
                : ''
            }`
          : 'Degrees, with a minus sign or N S E W; or paste “latitude, longitude”.'}
      </p>
      <button type="submit" className="tool glass place-submit" disabled={!ready}>
        Use these coordinates
      </button>
    </form>
  );
}

/** A place that came with a view: say so, and offer the user's own back. */
function LinkedPlace({ onBack }: { onBack: (p: Place) => void }) {
  const own = ownPlace();
  return (
    <p className="place-linked">
      This place came with the view you opened, for that view only: yours is kept.{' '}
      <button type="button" className="place-back" onClick={() => onBack(own)}>
        Back to {own.name}
      </button>
    </p>
  );
}
