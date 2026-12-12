/**
 * The Today tab: the day and the night at the observer's place, from a report the events
 * worker builds (events/today.ts), with times in the place's zone. Rows act: a planet flies
 * the view to it; an event or an eclipse moves the clock to it and shows its body.
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatUtcOffset, zoneOffsetSeconds } from '@/core/place/zone';
import { Instant } from '@/core/time';
import type { MoonPhase } from '@/events/moon';
import type { Twilight } from '@/events/sky';
import type { Night, RiseSet, SkyEvent } from '@/events/today';
import { actions } from '@/sim/store';
import { useApp, useAppState } from './context';
import { formatMagnitude } from './format';
import { Icon } from './icons';
import {
  bestText,
  duration,
  eventWhen,
  hm,
  longDate,
  opticalAid,
  visibilityText,
} from './todayText';

const TWILIGHTS: [Twilight, string][] = [
  ['civil', 'Civil'],
  ['nautical', 'Nautical'],
  ['astronomical', 'Astronomical'],
];

export function TodayPanel() {
  const app = useApp();
  const place = useAppState((s) => s.place);
  const report = useSyncExternalStore(app.today.subscribe, app.today.getReport);
  const pending = useSyncExternalStore(app.today.subscribe, app.today.getPending);
  const error = useSyncExternalStore(app.today.subscribe, app.today.getError);
  // The simulated minute: past events drop off the list as it moves on.
  const [nowMs, setNowMs] = useState(() => app.clock.instant.toUnixMs());
  useEffect(() => {
    app.today.update(place, app.clock.instant.toUnixMs());
    const id = window.setInterval(() => {
      const ms = app.clock.instant.toUnixMs();
      app.today.update(place, ms);
      setNowMs((prev) => (Math.floor(prev / 60_000) === Math.floor(ms / 60_000) ? prev : ms));
    }, 1000);
    return () => window.clearInterval(id);
  }, [app, place]);

  if (!report) {
    return (
      <div className="today" role="tabpanel" id="panel-today" aria-labelledby="tab-today">
        <p className="today-wait" role="status">
          {error
            ? `Could not work out the sky: ${error}`
            : `Working out the sky over ${place.name}…`}
        </p>
      </div>
    );
  }

  const tz = report.request.timeZone;
  const jump = (e: SkyEvent) => {
    app.jumpTo(Instant.fromUnixMs(e.timeMs));
    app.flyTo(e.focus);
  };
  const southern = report.request.observer.latDeg < 0;

  return (
    <div
      className={pending ? 'today is-pending' : 'today'}
      role="tabpanel"
      id="panel-today"
      aria-labelledby="tab-today"
      aria-busy={pending}
    >
      <header className="today-head">
        <button
          type="button"
          className="today-place"
          onClick={() => actions.setPanel(app.store, 'place', true)}
          title="Change your place (P)"
        >
          <Icon name="pin" size={13} />
          <span>{place.name}</span>
        </button>
        <h2 data-testid="today-date">{longDate(report.request.atMs, tz)}</h2>
        <p className="today-zone">
          Times in {tz.replace(/_/g, ' ')} ·{' '}
          {formatUtcOffset(zoneOffsetSeconds(report.request.atMs, tz))}
          {pending && <span className="today-updating"> · updating…</span>}
        </p>
      </header>

      <section aria-labelledby="today-sun">
        <h3 className="micro" id="today-sun">
          Sun
        </h3>
        <dl className="kv">
          <dt>Rise · set</dt>
          <dd className="mono" data-testid="today-sun-riseset">
            {riseSetText(report.sun, tz)}
          </dd>
          <dt>Highest</dt>
          <dd className="mono">{transitText(report.sun, tz)}</dd>
          <dt>Daylight</dt>
          <dd className="mono">{duration(report.sun.daylightS)}</dd>
          {TWILIGHTS.map(([kind, label]) => {
            const tw = report.sun.twilight[kind];
            return (
              <TwilightRow key={kind} label={label} dawn={tw.dawnMs} dusk={tw.duskMs} tz={tz} />
            );
          })}
        </dl>
      </section>

      <section aria-labelledby="today-moon">
        <h3 className="micro" id="today-moon">
          Moon
        </h3>
        <dl className="kv">
          <dt>Phase</dt>
          <dd>
            <MoonGlyph phase={report.moon.phase} southern={southern} />
            <span data-testid="today-moon-phase">{report.moon.phase.name}</span>
            <span className="kv-sub mono">
              {Math.round(100 * report.moon.phase.illuminated)}% lit ·{' '}
              {report.moon.phase.ageDays.toFixed(1)} days old
            </span>
          </dd>
          <dt>Rise · set</dt>
          <dd className="mono">{riseSetText(report.moon, tz)}</dd>
          <dt>Highest</dt>
          <dd className="mono">{transitText(report.moon, tz)}</dd>
        </dl>
      </section>

      <section aria-labelledby="today-night">
        <h3 className="micro" id="today-night">
          {nightTitle(report.night, tz)}
        </h3>
        {report.night.kind === 'light' && (
          <p className="info-note">
            The Sun stays less than 6° below the horizon all night: no dark sky to find planets in.
          </p>
        )}
        <ul className="today-planets" aria-label="Planets tonight">
          {report.planets.map((p) => {
            const aid = opticalAid(p.magnitude);
            const best = bestText(p, tz);
            const body = app.world.get(p.body).body;
            return (
              <li key={p.body}>
                <button
                  type="button"
                  className={p.tonight ? undefined : 'is-hidden'}
                  onClick={() => app.flyTo(p.body)}
                  data-testid={`today-planet-${p.body}`}
                >
                  <span className="swatch" style={{ background: body.render.color }} />
                  <span className="today-pname">{body.name}</span>
                  <span className="today-vis">{visibilityText(p, report.night, tz)}</span>
                  <span className="today-pmeta">
                    <span className="mono">{formatMagnitude(p.magnitude)}</span> · in{' '}
                    {p.constellation}
                    {aid && ` · ${aid}`}
                    {best && ` · ${best}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="today-events">
        <h3 className="micro" id="today-events">
          Coming up
        </h3>
        <EventList
          events={report.events.filter((e) => e.timeMs >= nowMs)}
          tz={tz}
          withYear={false}
          onPick={jump}
          empty="Nothing listed in the next 30 days."
        />
      </section>

      <section aria-labelledby="today-eclipses">
        <h3 className="micro" id="today-eclipses">
          Eclipses
        </h3>
        <EventList events={report.eclipses} tz={tz} withYear onPick={jump} empty="" />
      </section>

      <p className="info-note today-note">
        Rise and set: the upper edge of the Sun and the Moon and the centre of a planet, with
        standard refraction, as the US Naval Observatory gives them. A planet counts as visible
        while it is at least 5° up and the Sun is at least 6° below the horizon. Close passes are
        measured from Earth’s centre; from the ground the Moon can sit up to a degree away. Times
        marked ≈ are known to the hour, and Earth’s perihelion and aphelion to the day.
      </p>
    </div>
  );
}

function TwilightRow(props: {
  label: string;
  dawn: number | null;
  dusk: number | null;
  tz: string;
}) {
  const { label, dawn, dusk, tz } = props;
  return (
    <>
      <dt>{label}</dt>
      <dd className="mono">
        {dawn === null && dusk === null ? (
          <span className="kv-dim">none today</span>
        ) : (
          <>
            {hm(dawn, tz)} · {hm(dusk, tz)}
          </>
        )}
      </dd>
    </>
  );
}

function EventList(props: {
  events: readonly SkyEvent[];
  tz: string;
  withYear: boolean;
  onPick: (e: SkyEvent) => void;
  empty: string;
}) {
  const { events, tz, withYear, onPick, empty } = props;
  if (events.length === 0) return empty ? <p className="info-note">{empty}</p> : null;
  const when = (e: SkyEvent) => eventWhen(e, tz, withYear);
  return (
    <ul className="today-events">
      {events.map((e) => (
        <li key={`${e.kind}-${e.timeMs}-${e.title}`}>
          <button
            type="button"
            onClick={() => onPick(e)}
            className={e.visibleHere === false ? 'is-hidden' : undefined}
            title="Go to this moment"
          >
            <span className="today-when mono">
              <span>{when(e).date}</span>
              {when(e).time && <span className="kv-dim">{when(e).time}</span>}
            </span>
            <span className="today-what">
              {e.title}
              {e.detail && <span className="kv-sub">{e.detail}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function riseSetText(rs: RiseSet, tz: string): string {
  if (rs.always === 'up') return 'Up all day';
  if (rs.always === 'down') return 'Below the horizon all day';
  return `${hm(rs.riseMs, tz)} · ${hm(rs.setMs, tz)}`;
}

function transitText(rs: RiseSet, tz: string): string {
  if (!rs.transit) return '—';
  return `${hm(rs.transit.timeMs, tz)} · ${rs.transit.altDeg.toFixed(0)}° up`;
}

function nightTitle(night: Night, tz: string): string {
  if (night.kind === 'polar') return 'Today: polar night';
  if (night.kind === 'light') return 'Tonight';
  return `Tonight · ${hm(night.startMs, tz)} to ${hm(night.endMs, tz)}`;
}

/**
 * The Moon's phase as drawn: the lit part bounded by the limb and the terminator, an
 * ellipse whose half-width is |1 − 2k| of the radius for an illuminated fraction k. Lit on
 * the right while waxing as seen from the northern hemisphere; mirrored from the southern.
 */
function MoonGlyph({ phase, southern }: { phase: MoonPhase; southern: boolean }) {
  const r = 7;
  const k = phase.illuminated;
  const rx = r * Math.abs(1 - 2 * k);
  const d = `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} A ${rx} ${r} 0 0 ${k > 0.5 ? 1 : 0} 0 ${-r} Z`;
  const flip = phase.waxing === southern ? -1 : 1;
  return (
    <svg className="moon-glyph" viewBox="-8 -8 16 16" width="16" height="16" aria-hidden="true">
      <circle r={r} className="moon-glyph-dark" />
      <path d={d} transform={`scale(${flip} 1)`} className="moon-glyph-lit" />
    </svg>
  );
}
