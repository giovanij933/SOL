/**
 * A natal reading: birth date, time (or "unknown") and place in, the astrological
 * tradition's interpretation of that chart out (core/astrology/reading.ts, sim/reading.ts).
 *
 * The birth details live only in this dialog's state: never stored, never put in the
 * address bar. "Show this sky" moves the app to that moment and place like a link would
 * (the place is not kept as the user's own).
 *
 * Loaded lazily with its text library, which no other part of the app needs.
 */

import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { HOUSE_SYSTEMS, SIGNS, TEXT_STYLE } from '@/core/astrology';
import { composeReading, type Reading } from '@/core/astrology/reading';
import { READING_TEXT_EN } from '@/core/astrology/text/en';
import { formatUtcOffset, type City } from '@/core/place';
import { Instant } from '@/core/time';
import { birthMoment, readingChart, type BirthDetails } from '@/sim/reading';
import { actions } from '@/sim/store';
import { useApp, useAppState } from './context';
import { formatDateTime, formatLatLon } from './format';
import { Icon } from './icons';
import { useCities, whereIs } from './PlacePanel';
import { useModalFocus } from './useModalFocus';

interface BirthPlace {
  readonly name: string;
  readonly detail: string;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly timeZone: string;
}

/** "+1", "-5:30", "UTC+05:45" → seconds ahead of UTC; null if unreadable. */
export function parseOffset(text: string): number | null {
  const m = /^\s*(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?\s*$/i.exec(text);
  if (!m) return /^\s*(utc|gmt|0)\s*$/i.test(text) ? 0 : null;
  const h = Number(m[2]);
  const min = Number(m[3] ?? 0);
  if (h > 14 || min >= 60) return null;
  return (m[1] === '+' ? 1 : -1) * (h * 3600 + min * 60);
}

type Outcome =
  | {
      kind: 'reading';
      reading: Reading;
      utcMs: number;
      offsetSeconds: number;
      twice: number | null;
      details: BirthDetails;
      place: BirthPlace;
    }
  | { kind: 'error'; message: string };

export default function ReadingPanel() {
  const app = useApp();
  const own = useAppState((s) => s.place);
  const zodiac = useAppState((s) => s.settings.chartZodiac);
  const houses = useAppState((s) => s.settings.chartHouses);
  const dialog = useModalFocus<HTMLDivElement>();
  const titleId = useId();
  const ids = useId();
  const listId = useId();
  const cities = useCities();

  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [timeUnknown, setTimeUnknown] = useState(false);
  const [place, setPlace] = useState<BirthPlace>({
    name: own.name,
    detail: own.detail,
    latDeg: own.latDeg,
    lonDeg: own.lonDeg,
    timeZone: own.timeZone,
  });
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [offsetText, setOffsetText] = useState('');
  const [useLater, setUseLater] = useState(false);
  const [submitted, setSubmitted] = useState<
    { details: BirthDetails; place: BirthPlace } | { error: string } | null
  >(null);

  useEffect(() => dialog.current?.querySelector<HTMLInputElement>('input')?.focus(), [dialog]);

  const matches = useMemo(
    () => (cities.index && query.trim() ? cities.index.search(query, 6) : []),
    [cities.index, query],
  );
  const close = () => actions.setPanel(app.store, 'reading', false);
  const chooseCity = (city: City) => {
    if (!cities.index) return;
    setPlace({
      name: city.name,
      detail: whereIs(cities.index, city),
      latDeg: city.latDeg,
      lonDeg: city.lonDeg,
      timeZone: city.timeZone,
    });
    setQuery('');
  };

  const offsetOverride = offsetText.trim() === '' ? null : parseOffset(offsetText);
  const offsetBad = offsetText.trim() !== '' && offsetOverride === null;

  /** Validate the form: the birth details, or what is missing. */
  const read = (e?: FormEvent) => {
    e?.preventDefault();
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const tm = /^(\d{2}):(\d{2})/.exec(time);
    if (!dm) return setSubmitted({ error: 'Enter the date of birth.' });
    if (!timeUnknown && !tm)
      return setSubmitted({ error: 'Enter the time of birth, or tick “Time unknown”.' });
    if (offsetBad) return setSubmitted({ error: 'The UTC offset reads like “+1” or “−5:30”.' });
    const year = Number(dm[1]);
    if (year < 1900 || year > 2100)
      return setSubmitted({ error: 'Births from 1900 to 2100 can be read.' });
    setUseLater(false);
    setSubmitted({
      place,
      details: {
        date: { year, month: Number(dm[2]), day: Number(dm[3]) },
        time: timeUnknown || !tm ? null : { hour: Number(tm[1]), minute: Number(tm[2]) },
        latDeg: place.latDeg,
        lonDeg: place.lonDeg,
        timeZone: place.timeZone,
        offsetSeconds: offsetOverride,
      },
    });
  };

  // The reading follows the submitted details and the chart's options.
  const outcome = useMemo((): Outcome | null => {
    if (!submitted) return null;
    if ('error' in submitted) return { kind: 'error', message: submitted.error };
    const { details } = submitted;
    const m = birthMoment(details);
    if (!m.ok)
      return {
        kind: 'error',
        message:
          'The clocks in that zone skipped this time that day (they sprang forward). Check the time, or give the UTC offset.',
      };
    const twice = m.alternatives[0] ?? null;
    const utcMs = useLater && twice !== null ? twice : m.utcMs;
    const offsetSeconds = Math.round((m.utcMs - utcMs) / 1000) + m.offsetSeconds;
    const { input } = readingChart(app.world.ephemeris, details, utcMs, { zodiac, houses });
    return {
      kind: 'reading',
      reading: composeReading(input, READING_TEXT_EN),
      utcMs,
      offsetSeconds,
      twice,
      details,
      place: submitted.place,
    };
  }, [app, submitted, zodiac, houses, useLater]);

  const showSky = () => {
    if (outcome?.kind !== 'reading') return;
    const p = outcome.place;
    app.applyView(
      {
        instant: Instant.fromUnixMs(outcome.utcMs),
        paused: true,
        mode: 'sky',
        place: { latDeg: p.latDeg, lonDeg: p.lonDeg, heightM: 0, timeZone: p.timeZone },
      },
      { name: p.name, detail: p.detail },
    );
    close();
  };

  const year = Number(date.slice(0, 4));
  const r = outcome?.kind === 'reading' ? outcome : null;

  return (
    <div
      className="search-backdrop place-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={dialog}
        className="reading glass"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
          }
        }}
      >
        <div className="info-head">
          <div>
            <p className="micro">Astrology</p>
            <h2 id={titleId}>Birth chart reading</h2>
          </div>
          <button type="button" className="icon-btn" onClick={close}>
            <Icon name="close" />
            <span className="sr-only">Close</span>
          </button>
        </div>
        <p className="reading-note">
          The astrological tradition’s interpretation of the sky at a birth. A cultural practice,
          not a science: it describes, it does not predict.
        </p>

        <form className="reading-form" onSubmit={read}>
          <label htmlFor={`${ids}-date`}>Date of birth</label>
          <input
            id={`${ids}-date`}
            type="date"
            min="1900-01-01"
            max="2100-12-31"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
          <label htmlFor={`${ids}-time`}>Time of birth</label>
          <div className="reading-time">
            <input
              id={`${ids}-time`}
              type="time"
              value={time}
              disabled={timeUnknown}
              onChange={(e) => setTime(e.target.value)}
            />
            <label className="reading-check">
              <input
                type="checkbox"
                checked={timeUnknown}
                onChange={(e) => setTimeUnknown(e.target.checked)}
              />
              Time unknown
            </label>
          </div>
          <label htmlFor={`${ids}-place`}>Place of birth</label>
          <div className="reading-place">
            <p className="reading-chosen" data-testid="reading-place">
              <Icon name="pin" size={13} /> {place.name}
              <span>
                {place.detail ? `${place.detail} · ` : ''}
                {formatLatLon(place.latDeg, place.lonDeg)}
              </span>
            </p>
            <input
              id={`${ids}-place`}
              role="combobox"
              aria-expanded={matches.length > 0}
              aria-controls={listId}
              aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
              aria-autocomplete="list"
              placeholder="Search for another city"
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
                } else if (e.key === 'Enter' && matches[active]) {
                  e.preventDefault();
                  chooseCity(matches[active].city);
                }
              }}
            />
            {matches.length > 0 && (
              <ul id={listId} role="listbox" className="search-list place-list" aria-label="Cities">
                {matches.map((m, i) => (
                  <li
                    key={`${m.city.name}|${m.city.latDeg}|${m.city.lonDeg}`}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={i === active ? 'is-active' : undefined}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => chooseCity(m.city)}
                  >
                    <span className="search-name">{m.city.name}</span>
                    <span className="search-meta">{whereIs(cities.index!, m.city)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label htmlFor={`${ids}-offset`}>UTC offset</label>
          <div>
            <input
              id={`${ids}-offset`}
              className="reading-offset"
              placeholder={`From ${place.timeZone.replace(/_/g, ' ')}`}
              value={offsetText}
              aria-invalid={offsetBad}
              aria-describedby={`${ids}-offset-help`}
              onChange={(e) => setOffsetText(e.target.value)}
            />
            <p className="reading-help" id={`${ids}-offset-help`}>
              Leave empty to use the zone’s own rules.
              {year > 0 && year < 1970 && (
                <strong>
                  {' '}
                  Before 1970 your browser’s zone history can be wrong; if a birth certificate gives
                  the offset, enter it (an hour off moves the rising sign).
                </strong>
              )}
            </p>
          </div>
          <div className="reading-actions">
            <button type="submit" className="tool glass reading-go">
              Read the chart
            </button>
          </div>
        </form>

        {outcome?.kind === 'error' && (
          <p className="place-error" role="alert">
            {outcome.message}
          </p>
        )}

        {r && (
          <article
            className="reading-text"
            data-testid="reading"
            aria-labelledby={`${ids}-summary`}
          >
            <header className="reading-head">
              <h3 id={`${ids}-summary`} data-testid="reading-summary">
                {r.reading.summary}
              </h3>
              <p className="reading-when mono" data-testid="reading-when">
                {r.details.time
                  ? `${civil(r.details)} ${pad(r.details.time.hour)}:${pad(r.details.time.minute)} (${formatUtcOffset(r.offsetSeconds)}) = ${formatDateTime(r.utcMs, 'UTC').time.slice(0, 5)} UTC`
                  : `${civil(r.details)} · time unknown: the chart is drawn for noon`}
                {' · '}
                {r.place.name} · {zodiac === 'tropical' ? 'tropical' : 'sidereal (Lahiri)'} ·{' '}
                {HOUSE_SYSTEMS.find((h) => h.id === houses)?.name} houses
              </p>
              {r.twice !== null && (
                <label className="reading-check">
                  <input
                    type="checkbox"
                    checked={useLater}
                    onChange={(e) => setUseLater(e.target.checked)}
                  />
                  The clocks went back that night and this time happened twice: use the second one
                </label>
              )}
              <button type="button" className="reading-link" onClick={showSky}>
                Show this sky
              </button>
            </header>
            {r.reading.sections.map((s) => (
              <section key={s.id} className="reading-section" data-testid={`reading-${s.id}`}>
                <h4>{s.title}</h4>
                {s.intro && <p className="reading-intro">{s.intro}</p>}
                {s.paragraphs.map((p, i) => (
                  <p key={i}>
                    {p.label && (
                      <strong className="reading-label">{labelWithGlyph(p.label)}</strong>
                    )}
                    {p.label && ' '}
                    {p.text}
                  </p>
                ))}
              </section>
            ))}
          </article>
        )}
      </div>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const civil = (d: BirthDetails) => `${d.date.year}-${pad(d.date.month)}-${pad(d.date.day)}`;

/** "Sun in Leo" → "Sun in ♌︎ Leo" for the first sign named. */
function labelWithGlyph(label: string): string {
  for (let s = 0; s < 12; s++) {
    const name = SIGNS[s]!.name;
    const at = label.indexOf(` ${name}`);
    if (at >= 0)
      return `${label.slice(0, at + 1)}${SIGNS[s]!.glyph}${TEXT_STYLE} ${label.slice(at + 1)}`;
  }
  return label;
}
