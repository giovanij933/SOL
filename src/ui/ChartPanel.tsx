/**
 * The Chart tab: an astrological chart for the simulated moment at the observer's place
 * (sim/chart.ts): where the Sun, the Moon and the planets stand in the signs, the
 * ascendant and midheaven, the houses and the aspects. Beside each body, the constellation
 * it actually stands in (from the Today report: events/today.ts), which often differs from
 * its sign. Positions only: the app gives no interpretations.
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ASPECTS,
  formatSignPosition,
  HOUSE_SYSTEMS,
  type HouseSystem,
  type Zodiac,
} from '@/core/astrology';
import { computeChart, type Chart } from '@/sim/chart';
import { actions } from '@/sim/store';
import { useApp, useAppState } from './context';
import { Icon } from './icons';
import { hm, longDate } from './todayText';

const ORDINAL = [
  '1st',
  '2nd',
  '3rd',
  '4th',
  '5th',
  '6th',
  '7th',
  '8th',
  '9th',
  '10th',
  '11th',
  '12th',
];

/** Degrees and arcminutes of an orb. */
function orbText(deg: number): string {
  const d = Math.floor(deg);
  const m = Math.floor((deg - d) * 60);
  return `${d}°${String(m).padStart(2, '0')}′`;
}

export function ChartPanel() {
  const app = useApp();
  const place = useAppState((s) => s.place);
  const zodiac = useAppState((s) => s.settings.chartZodiac);
  const houses = useAppState((s) => s.settings.chartHouses);
  const report = useSyncExternalStore(app.today.subscribe, app.today.getReport);
  const [chart, setChart] = useState<{ chart: Chart; atMs: number } | null>(null);

  useEffect(() => {
    const build = () => {
      const instant = app.clock.instant;
      app.today.update(place, instant.toUnixMs());
      setChart({
        chart: computeChart(app.world.ephemeris, instant, place.latDeg, place.lonDeg, {
          zodiac,
          houses,
        }),
        atMs: instant.toUnixMs(),
      });
    };
    build();
    const id = window.setInterval(build, 1000);
    return () => window.clearInterval(id);
  }, [app, place, zodiac, houses]);

  const set = (patch: { chartZodiac?: Zodiac; chartHouses?: HouseSystem }) =>
    actions.updateSettings(app.store, patch);

  if (!chart) return null;
  const c = chart.chart;
  const tz = place.timeZone;
  const sky = report?.constellations ?? {};

  return (
    <div className="today chart" role="tabpanel" id="panel-chart" aria-labelledby="tab-chart">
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
        <h2 data-testid="chart-date">
          {longDate(chart.atMs, tz)} · {hm(chart.atMs, tz)}
        </h2>
        <p className="today-zone">Astrological positions: a convention, not a forecast</p>
        <button
          type="button"
          className="reading-link"
          onClick={() => actions.setPanel(app.store, 'reading', true)}
        >
          Birth chart reading…
        </button>
      </header>

      <div className="chart-options">
        <div className="seg" role="group" aria-label="Zodiac">
          {(['tropical', 'sidereal'] as const).map((z) => (
            <button
              key={z}
              type="button"
              aria-pressed={zodiac === z}
              className={zodiac === z ? 'is-on' : undefined}
              onClick={() => set({ chartZodiac: z })}
              title={
                z === 'tropical'
                  ? 'Signs counted from the March equinox (Western astrology)'
                  : 'Signs fixed to the stars, Lahiri ayanamsa (Indian astrology)'
              }
            >
              {z === 'tropical' ? 'Tropical' : 'Sidereal'}
            </button>
          ))}
        </div>
        <label className="chart-houses">
          <span>Houses</span>
          <select
            value={houses}
            onChange={(e) => set({ chartHouses: e.target.value as HouseSystem })}
          >
            {HOUSE_SYSTEMS.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <section aria-labelledby="chart-points">
        <h3 className="micro" id="chart-points">
          Positions
        </h3>
        <table className="chart-table" data-testid="chart-points">
          <thead>
            <tr>
              <th scope="col">Body</th>
              <th scope="col">Sign</th>
              <th scope="col">House</th>
              <th scope="col">In the sky</th>
            </tr>
          </thead>
          <tbody>
            {c.points.map((p) => (
              <tr key={p.id} data-testid={`chart-${p.id}`}>
                <th scope="row">
                  <span aria-hidden="true" className="chart-glyph">
                    {p.glyph}
                    {'\uFE0E'}
                  </span>{' '}
                  {p.name}
                  {p.retrograde && p.id !== 'node' && (
                    <abbr title="Retrograde: moving backwards through the zodiac, seen from Earth">
                      {' '}
                      ℞
                    </abbr>
                  )}
                </th>
                <td className="chart-sign">
                  <SignPosition lon={p.lon} />
                </td>
                <td className="mono chart-house">{p.house ?? '–'}</td>
                <td>{sky[p.id] ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="kv">
          <dt>Ascendant</dt>
          <dd className="mono" data-testid="chart-asc">
            {formatSignPosition(c.ascendant)}
          </dd>
          <dt>Midheaven</dt>
          <dd className="mono" data-testid="chart-mc">
            {formatSignPosition(c.midheaven)}
          </dd>
        </dl>
      </section>

      <section aria-labelledby="chart-houses">
        <h3 className="micro" id="chart-houses">
          Houses ({HOUSE_SYSTEMS.find((h) => h.id === c.houseSystem)!.name})
        </h3>
        {c.cusps ? (
          <dl className="kv chart-cusps">
            {c.cusps.map((cusp, i) => (
              <div key={i}>
                <dt>{ORDINAL[i]}</dt>
                <dd className="mono">{formatSignPosition(cusp)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="info-note">
            Placidus houses are undefined here: this close to the pole, parts of the ecliptic never
            rise or never set. Whole-sign or equal houses still apply.
          </p>
        )}
      </section>

      <section aria-labelledby="chart-aspects">
        <h3 className="micro" id="chart-aspects">
          Aspects
        </h3>
        {c.aspects.length === 0 ? (
          <p className="info-note">None within the orbs.</p>
        ) : (
          <ul className="chart-aspects" data-testid="chart-aspects">
            {c.aspects.map((a) => {
              const kind = ASPECTS.find((k) => k.id === a.kind)!;
              const pa = c.points[a.a]!;
              const pb = c.points[a.b]!;
              return (
                <li key={`${a.a}-${a.b}`}>
                  {pa.name} <span aria-hidden="true">{kind.glyph}</span>{' '}
                  <span className="sr-only">{kind.name.toLowerCase()} </span>
                  {pb.name}
                  <span className="kv-sub mono">
                    {kind.name}, {orbText(a.orbDeg)} orb
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="info-note today-note">
        {c.zodiac === 'tropical'
          ? 'Tropical zodiac: signs of 30° of ecliptic longitude from the March equinox. Precession has moved them about 24° from the constellations they are named after, so a body’s sign and the constellation it stands in usually differ.'
          : 'Sidereal zodiac: the signs fixed to the stars with the Lahiri ayanamsa (Swiss Ephemeris’s definition), as in Indian astrology; still 30° each, so they match the constellations, of unequal sizes, only roughly.'}{' '}
        Positions are apparent places seen from Earth’s centre, from JPL’s DE440 where it is held,
        within an arcsecond of an independent reduction. Orbs: 8° for conjunctions, oppositions and
        trines, 7° for squares, 6° for sextiles. The North Node is the Moon’s mean node. Nothing
        here describes or predicts anyone’s life.
      </p>
    </div>
  );
}

/** "19°44′ Sagittarius": the degrees in figures that line up, the sign in text. */
function SignPosition({ lon }: { lon: number }) {
  const text = formatSignPosition(lon);
  const cut = text.indexOf(' ');
  return (
    <>
      <span className="mono">{text.slice(0, cut)}</span>
      {text.slice(cut)}
    </>
  );
}
