/**
 * Info panel for the focused body: live geometry (telemetry, written by the frame loop),
 * physical data derived from catalogue values (each with its source), and osculating orbital
 * elements computed from the current state, refreshed once a second.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Body } from '@/catalog';
import { ICRF_TO_ECLIPTIC } from '@/core/frames';
import { apply } from '@/core/math/mat3';
import type { Vec3 } from '@/core/math/vec3';
import { AU_KM, GM_SUN } from '@/core/units/constants';
import { stateToElements } from '@/ephemeris/kepler/elements';
import type { BodyRuntime, World } from '@/sim/world';
import { useApp, useAppState, useTelemetryRescan } from './context';
import { formatAngleDeg, formatDistance, group, sig } from './format';
import { Icon } from './icons';
import { actions, type InfoTab } from '@/sim/store';
import { ChartPanel } from './ChartPanel';
import { TodayPanel } from './TodayPanel';

/** Newtonian constant of gravitation, km³ kg⁻¹ s⁻² (CODATA 2018). */
const G_KM3 = 6.6743e-20;
/**
 * Earth's sidereal rotation period from the IERS ERA rate, 1.00273781191135448 rev per UT1
 * day (written here as the nearest float64).
 */
const EARTH_SIDEREAL_DAY_H = 24 / 1.0027378119113546;

const KIND_LABEL: Record<Body['kind'], string> = {
  star: 'Star',
  planet: 'Planet',
  'dwarf-planet': 'Dwarf planet',
  moon: 'Moon',
  asteroid: 'Asteroid',
  comet: 'Comet',
  barycentre: 'Barycentre',
};

interface Row {
  label: string;
  value: string;
  source?: string | undefined;
}

export function InfoPanel() {
  const app = useApp();
  const tab = useAppState((s) => s.infoTab);
  const focus = useAppState((s) => s.focus);
  const name = app.world.get(focus).body.name;
  useTelemetryRescan([focus, tab]);
  const tabs = useRef<HTMLDivElement>(null);
  const select = (t: InfoTab, moveFocus = false) => {
    app.store.setState({ infoTab: t });
    if (moveFocus) tabs.current?.querySelector<HTMLElement>(`#tab-${t}`)?.focus();
  };
  return (
    <aside className="info glass" aria-label="Details" data-chrome>
      <div className="info-tabs">
        <div
          ref={tabs}
          role="tablist"
          aria-label="Panel"
          className="seg info-tablist"
          onKeyDown={(e) => {
            // The tabs pattern: arrows move between tabs (and not the camera).
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            e.stopPropagation();
            const order: InfoTab[] = ['body', 'today', 'chart'];
            const step = e.key === 'ArrowRight' ? 1 : order.length - 1;
            select(order[(order.indexOf(tab) + step) % order.length]!, true);
          }}
        >
          <button
            type="button"
            role="tab"
            id="tab-body"
            aria-selected={tab === 'body'}
            aria-controls="panel-body"
            tabIndex={tab === 'body' ? 0 : -1}
            className={tab === 'body' ? 'is-on' : undefined}
            onClick={() => select('body')}
            title="The focused body (I)"
          >
            {name}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-today"
            aria-selected={tab === 'today'}
            aria-controls="panel-today"
            tabIndex={tab === 'today' ? 0 : -1}
            className={tab === 'today' ? 'is-on' : undefined}
            onClick={() => select('today')}
            title="Sun, Moon, planets and events at your place (T)"
          >
            Today
          </button>
          <button
            type="button"
            role="tab"
            id="tab-chart"
            aria-selected={tab === 'chart'}
            aria-controls="panel-chart"
            tabIndex={tab === 'chart' ? 0 : -1}
            className={tab === 'chart' ? 'is-on' : undefined}
            onClick={() => select('chart')}
            title="Astrological chart for this moment and place (A)"
          >
            Chart
          </button>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => actions.setPanel(app.store, 'info', false)}
          title="Close (I)"
        >
          <Icon name="close" />
          <span className="sr-only">Close panel</span>
        </button>
      </div>
      {tab === 'body' ? <BodyInfo /> : tab === 'today' ? <TodayPanel /> : <ChartPanel />}
    </aside>
  );
}

function BodyInfo() {
  const app = useApp();
  const focus = useAppState((s) => s.focus);
  const units = useAppState((s) => s.settings.unitSystem);
  const rt = app.world.get(focus);
  const body = rt.body;

  const physical = useMemo(() => physicalRows(rt, units), [rt, units]);
  // Osculating elements drift with the simulation; recompute once a second.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick` is the refresh trigger
  const orbit = useMemo(() => orbitRows(rt, units, app.world), [rt, units, app, tick]);

  const sources = app.catalog.sources;
  // Number sources in order of first citation; the list at the bottom resolves them.
  const cited: string[] = [];
  for (const r of [...physical, ...orbit.rows]) {
    if (r.source && !cited.includes(r.source)) cited.push(r.source);
  }
  const cite = (key?: string) => {
    if (!key) return null;
    const n = cited.indexOf(key) + 1;
    const s = sources[key];
    return (
      <a className="cite" href={`#src-${key}`} title={s?.title ?? key} aria-label={`Source ${n}`}>
        {n}
      </a>
    );
  };

  return (
    <div role="tabpanel" id="panel-body" aria-labelledby="tab-body">
      <header className="info-head">
        <div>
          <p className="micro">{KIND_LABEL[body.kind]}</p>
          <h2 id="info-title">{body.name}</h2>
          {body.designation && <p className="info-desig">{body.designation}</p>}
        </div>
      </header>
      {body.summary && <p className="info-summary">{body.summary}</p>}

      <section aria-label="Live">
        <h3 className="micro">Now</h3>
        <dl className="kv">
          {body.id !== 'earth' && (
            <>
              <dt>From Earth</dt>
              <dd className="mono">
                <span data-tm="info-dist-earth" />
                <span className="kv-sub" data-tm="info-dist-earth-alt" />
              </dd>
              <dt>Light time</dt>
              <dd className="mono" data-tm="info-light-earth" />
              <dt>Magnitude</dt>
              <dd className="mono">
                <span data-tm="info-mag-earth" />
                <span className="kv-sub">from Earth</span>
              </dd>
            </>
          )}
          {body.id !== 'sun' && (
            <>
              <dt>From Sun</dt>
              <dd className="mono" data-tm="info-dist-sun" />
              <dt>Speed</dt>
              <dd className="mono">
                <span data-tm="info-speed-sun" />
                <span className="kv-sub">heliocentric</span>
              </dd>
            </>
          )}
          <dt>Ephemeris</dt>
          <dd className="mono">
            <span data-tm="info-tier" />
            <span className="kv-sub" data-tm="info-tier-level" />
          </dd>
        </dl>
      </section>

      {physical.length > 0 && (
        <section aria-label="Physical data">
          <h3 className="micro">Physical</h3>
          <dl className="kv">
            {physical.map((r) => (
              <Fragment2 key={r.label} r={r} cite={cite} />
            ))}
          </dl>
        </section>
      )}

      {orbit.rows.length > 0 && (
        <section aria-label="Orbit">
          <h3 className="micro">Osculating orbit</h3>
          <p className="info-note">{orbit.note}</p>
          <dl className="kv">
            {orbit.rows.map((r) => (
              <Fragment2 key={r.label} r={r} cite={cite} />
            ))}
          </dl>
        </section>
      )}

      {cited.length > 0 && (
        <section aria-label="Sources">
          <h3 className="micro">Sources</h3>
          <ol className="sources">
            {cited.map((key) => {
              const src = sources[key];
              return (
                <li key={key} id={`src-${key}`}>
                  {src?.url ? (
                    <a href={src.url} target="_blank" rel="noreferrer">
                      {src.title}
                    </a>
                  ) : (
                    (src?.title ?? key)
                  )}
                  {src?.license && <span className="kv-dim"> · {src.license}</span>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

function Fragment2({ r, cite }: { r: Row; cite: (k?: string) => React.ReactNode }) {
  return (
    <>
      <dt>{r.label}</dt>
      <dd className="mono">
        {r.value}
        {r.source && cite(r.source)}
      </dd>
    </>
  );
}

function physicalRows(rt: BodyRuntime, units: 'metric' | 'imperial'): Row[] {
  const b = rt.body;
  const rows: Row[] = [];
  const shape = b.shape;
  if (shape) {
    rows.push({
      label: 'Mean radius',
      value: formatDistance(shape.meanKm, units, 'km'),
      source: shape.source,
    });
    if (shape.triaxialKm) {
      rows.push({
        label: 'Semi-axes',
        value: shape.triaxialKm.map((v) => sig(v, 4)).join(' × ') + ' km',
        source: shape.source,
      });
    } else if (Math.abs(shape.equatorialKm - shape.polarKm) > 1e-6) {
      rows.push({
        label: 'Equat. / polar',
        value: `${sig(shape.equatorialKm, 6)} / ${sig(shape.polarKm, 6)} km`,
        source: shape.source,
      });
    }
  }
  const gm = b.gm?.value;
  if (gm !== undefined && gm > 0) {
    const mass = gm / G_KM3;
    const exp = Math.floor(Math.log10(mass));
    rows.push({
      label: 'Mass',
      value: `${(mass / 10 ** exp).toFixed(4)} × 10${superscript(exp)} kg`,
      source: b.gm!.source,
    });
    if (shape) {
      const [a, bb, c] = rt.radiiKm!;
      const volumeCm3 = (4 / 3) * Math.PI * a * bb * c * 1e15;
      rows.push({ label: 'Density', value: `${((mass * 1000) / volumeCm3).toFixed(3)} g/cm³` });
      const g = (gm / shape.meanKm ** 2) * 1000;
      rows.push({ label: 'Surface gravity', value: `${sig(g, 4)} m/s²` });
      rows.push({
        label: 'Escape velocity',
        value: `${sig(Math.sqrt((2 * gm) / shape.meanKm), 4)} km/s`,
      });
    }
  }
  const w1 = b.rotation?.w[1];
  if (b.id === 'earth') {
    rows.push({
      label: 'Sidereal day',
      value: `${EARTH_SIDEREAL_DAY_H.toFixed(5)} h`,
      source: 'iers-conventions',
    });
  } else if (w1 !== undefined && w1 !== 0) {
    const hours = (360 / Math.abs(w1)) * 24;
    rows.push({
      label: 'Rotation',
      value:
        (hours < 48 ? `${hours.toFixed(4)} h` : `${(hours / 24).toFixed(4)} d`) +
        (w1 < 0 ? ' (retro.)' : ''),
      source: b.rotation!.source,
    });
  }
  // render.albedo is a shading parameter without a cited source, so it is not shown as data.
  return rows;
}

interface OrbitInfo {
  rows: Row[];
  /** What orbits what, and the reference plane of the angles. */
  note: string;
}

/**
 * Osculating elements from the current state. A planet with moons is represented by its
 * system barycentre (as JPL does): Earth's centre wobbles ±4,700 km around the Earth–Moon
 * barycentre each month, which would otherwise show up as a 365.6-day "period".
 */
function orbitRows(rt: BodyRuntime, units: 'metric' | 'imperial', world: World): OrbitInfo {
  const none: OrbitInfo = { rows: [], note: '' };
  const p = rt.parent;
  if (!p || !rt.available || !p.available) return none;
  const helio = p.body.kind === 'star';
  const baryId = helio ? rt.body.system?.barycentre : undefined;
  const subject = baryId && world.has(baryId) ? world.get(baryId) : rt;
  if (!subject.available) return none;
  const s = subject.state;
  const ps = p.state;
  const rel = new Float64Array(6);
  for (let i = 0; i < 6; i++) rel[i] = s[i]! - ps[i]!;
  const gmParent = helio ? GM_SUN : (p.body.gm?.value ?? 0);
  const gmSelf =
    subject === rt
      ? (rt.body.gm?.value ?? 0)
      : (rt.body.system?.gm.value ?? rt.body.gm?.value ?? 0);
  const mu = gmParent + gmSelf;
  if (!(mu > 0)) return none;
  // Heliocentric orbits and the Moon (whose orbit the Sun dominates): ecliptic J2000.
  // Other moons: the parent's equator (when it has a pole).
  const eclipticRef = helio || rt.id === 'moon';
  const pole = p.icrfToBody ? ([p.icrfToBody[6], p.icrfToBody[7], p.icrfToBody[8]] as Vec3) : null;
  const toRef = eclipticRef || !pole ? (v: Vec3) => apply(ICRF_TO_ECLIPTIC, v) : equatorFrame(pole);
  const el = stateToElements(rel, mu, toRef);
  const rows: Row[] = [];
  const DEG = 180 / Math.PI;
  if (el.e < 1) {
    const aKm = el.aKm;
    rows.push({
      label: 'Semi-major axis',
      value: helio ? `${sig(aKm / AU_KM, 6)} AU` : formatDistance(aKm, units, 'km'),
    });
  } else {
    rows.push({ label: 'Perihelion', value: `${sig(el.qKm / AU_KM, 5)} AU` });
  }
  rows.push({ label: 'Eccentricity', value: el.e.toFixed(5) });
  rows.push({ label: 'Inclination', value: formatAngleDeg(el.i * DEG, 3) });
  if (Number.isFinite(el.periodS)) {
    const d = el.periodS / 86400;
    rows.push({
      label: 'Period',
      value: d > 1000 ? `${group(d / 365.25, 2)} yr` : `${sig(d, 6)} d`,
    });
  } else {
    const vinf = Math.sqrt(-mu / el.aKm);
    rows.push({ label: 'Hyperbolic excess', value: `${sig(vinf, 4)} km/s` });
  }
  const who = subject === rt ? '' : `${subject.body.name} `;
  const plane = eclipticRef || !pole ? 'the ecliptic (J2000)' : `${p.body.name}'s equator of date`;
  const note = `${who ? who + 'about' : 'About'} ${p.body.kind === 'star' ? 'the ' : ''}${p.body.name} · angles from ${plane}`;
  return { rows, note };
}

/** ICRF → frame with z along `pole` (parent's equator as the reference plane). */
function equatorFrame(pole: Vec3): (v: Vec3) => Vec3 {
  const z = pole;
  const xRaw: Vec3 = [-z[1], z[0], 0];
  const n = Math.hypot(xRaw[0], xRaw[1]) || 1;
  const x: Vec3 = [xRaw[0] / n, xRaw[1] / n, 0];
  const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return (v) => [
    x[0] * v[0] + x[1] * v[1] + x[2] * v[2],
    y[0] * v[0] + y[1] * v[1] + y[2] * v[2],
    z[0] * v[0] + z[1] * v[1] + z[2] * v[2],
  ];
}

function superscript(n: number): string {
  const map: Record<string, string> = {
    '-': '⁻',
    '0': '⁰',
    '1': '¹',
    '2': '²',
    '3': '³',
    '4': '⁴',
    '5': '⁵',
    '6': '⁶',
    '7': '⁷',
    '8': '⁸',
    '9': '⁹',
  };
  return String(n).replace(/[-0-9]/g, (c) => map[c] ?? c);
}
