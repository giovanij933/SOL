/**
 * Application shell: the 3D viewport (owned by the renderer, not React) and the overlays.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { bindInput, SHORTCUTS } from '@/app/input';
import type { OrreryApp, StartOptions } from '@/app/app';
import { actions, type CameraMode } from '@/sim/store';
import { bootReady } from './boot';
import { AppContext, useApp, useAppState, useTelemetryRescan } from './context';
import { Icon } from './icons';
import { InfoPanel } from './InfoPanel';
import { PlacePanel } from './PlacePanel';
import { PwaNotice } from './PwaNotice';
import { Search } from './Search';
import { TimeBar } from './TimeBar';
import { ViewsPanel } from './ViewsPanel';

export function Shell({ app, start }: { app: OrreryApp; start: StartOptions }) {
  useEffect(bootReady, []);
  return (
    <AppContext.Provider value={app}>
      <Viewport start={start} />
      <Overlays />
    </AppContext.Provider>
  );
}

function Viewport({ start }: { start: StartOptions }) {
  const app = useApp();
  const viewport = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = viewport.current!;
    void app.start(v, labels.current!, start);
    const unbind = bindInput(app, v);
    return unbind;
  }, [app, start]);
  return (
    <div className="viewport" ref={viewport}>
      <div className="labels" ref={labels} />
    </div>
  );
}

function Overlays() {
  const panels = useAppState((s) => s.panels);
  const fatal = useAppState((s) => s.fatal);
  useTelemetryRescan([panels.info, panels.search, panels.help, panels.place, panels.views]);
  if (fatal) {
    return (
      <div className="fatal glass" role="alert">
        <h1>Orrery</h1>
        <p>{fatal}</p>
        <p className="kv-dim">Try a current version of Chrome, Edge, Safari or Firefox.</p>
        <button type="button" className="tool glass" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
  return (
    <>
      <Clock />
      <Toolbar />
      <Hud />
      <TimeBar />
      {panels.info && <InfoPanel />}
      {panels.search && <Search />}
      {panels.help && <Help />}
      {panels.place && <PlacePanel />}
      {panels.views && <ViewsPanel />}
      <PwaNotice />
    </>
  );
}

function Clock() {
  const app = useApp();
  const place = useAppState((s) => s.place);
  return (
    <header className="clock" aria-label="Simulation time" data-chrome>
      <p className="brand micro">
        Orrery <span className="kv-dim">· {__APP_VERSION__}</span>
      </p>
      <p className="clock-time mono">
        <span data-tm="utc-time" />
        <span className="clock-zone">UTC</span>
      </p>
      <p className="clock-date mono" data-tm="utc-date" />
      <p className="clock-local mono kv-dim" data-tm="local-time" />
      <button
        type="button"
        className="clock-place"
        onClick={() => actions.setPanel(app.store, 'place', true)}
        title="Your place and time zone (P)"
      >
        <Icon name="pin" size={14} />
        <span data-testid="clock-place">{place.name}</span>
        {place.source === 'zone' && <span className="clock-place-hint">· set your place</span>}
        {place.source === 'link' && <span className="clock-place-hint">· for this view</span>}
      </button>
      <p className="clock-warn" data-tm="accuracy" role="status" />
    </header>
  );
}

const MODES: { id: CameraMode; label: string; hint: string }[] = [
  {
    id: 'orbit',
    label: 'Orbit',
    hint: 'Camera follows the body; view fixed against the stars (1)',
  },
  { id: 'track', label: 'Track', hint: 'Keeps the Sun-facing side steady as the body orbits (2)' },
  { id: 'lock', label: 'Lock', hint: 'Turns with the surface, like hovering over one spot (3)' },
  { id: 'sky', label: 'Sky', hint: 'Stand at your place and look at the sky (G)' },
];

function Toolbar() {
  const app = useApp();
  const mode = useAppState((s) => s.cameraMode);
  const scaleMode = useAppState((s) => s.scaleMode);
  const settings = useAppState((s) => s.settings);
  const renderer = useAppState((s) => s.renderer);
  const resolution = useAppState((s) => s.resolution);
  const infoOpen = useAppState((s) => s.panels.info);
  const navRef = useRef<HTMLElement>(null);
  // The toolbar wraps to more rows on narrower windows: publish where it ends, so the info
  // panel starts below it instead of covering the second row.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(
        '--toolbar-bottom',
        `${Math.ceil(nav.getBoundingClientRect().bottom)}px`,
      );
    const ro = new ResizeObserver(publish);
    ro.observe(nav);
    publish();
    return () => {
      ro.disconnect();
      root.style.removeProperty('--toolbar-bottom');
    };
  }, []);
  return (
    <nav className="toolbar" aria-label="View" data-chrome ref={navRef}>
      <button
        type="button"
        className="tool glass"
        onClick={() => actions.setPanel(app.store, 'search', true)}
      >
        <Icon name="search" />
        <span>Search</span>
        <kbd className="kbd">⌘K</kbd>
      </button>
      <div className="seg glass" role="radiogroup" aria-label="Scale">
        {(['true', 'readable'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={scaleMode === s}
            className={scaleMode === s ? 'is-on' : undefined}
            disabled={mode === 'sky'}
            onClick={() => app.setScaleMode(s)}
            title={
              mode === 'sky'
                ? 'The sky view is always true to scale'
                : s === 'true'
                  ? 'Real sizes and distances (S)'
                  : 'Bodies enlarged so they stay visible (S)'
            }
          >
            {s === 'true' ? 'True scale' : 'Readable'}
          </button>
        ))}
      </div>
      <div className="seg glass" role="radiogroup" aria-label="Camera mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            className={mode === m.id ? 'is-on' : undefined}
            onClick={() => app.setCameraMode(m.id)}
            title={m.hint}
          >
            {m.label}
          </button>
        ))}
      </div>
      {/* Only the layers the view draws: orbits and belts in space, the figures and the grid
          from the ground. Disabled buttons would cost a phone's toolbar a row. */}
      <div className="seg glass" role="group" aria-label="Layers">
        <button
          type="button"
          aria-pressed={settings.showLabels}
          className={settings.showLabels ? 'is-on' : undefined}
          onClick={() => actions.updateSettings(app.store, { showLabels: !settings.showLabels })}
          title="Labels (L)"
        >
          Labels
        </button>
        {mode === 'sky' ? (
          <>
            <button
              type="button"
              aria-pressed={settings.showConstellations}
              className={settings.showConstellations ? 'is-on' : undefined}
              onClick={() =>
                actions.updateSettings(app.store, {
                  showConstellations: !settings.showConstellations,
                })
              }
              title="Constellations (C)"
            >
              Constellations
            </button>
            <button
              type="button"
              aria-pressed={settings.showGrid}
              className={settings.showGrid ? 'is-on' : undefined}
              onClick={() => actions.updateSettings(app.store, { showGrid: !settings.showGrid })}
              title="Altitude and azimuth grid (Z)"
            >
              Grid
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={settings.showOrbits}
              className={settings.showOrbits ? 'is-on' : undefined}
              onClick={() =>
                actions.updateSettings(app.store, { showOrbits: !settings.showOrbits })
              }
              title="Orbits (O)"
            >
              Orbits
            </button>
            <button
              type="button"
              aria-pressed={settings.showBelts}
              className={settings.showBelts ? 'is-on' : undefined}
              onClick={() => actions.updateSettings(app.store, { showBelts: !settings.showBelts })}
              title="Asteroid and Kuiper belts (B)"
            >
              Belts
            </button>
          </>
        )}
      </div>
      <div className="seg glass" role="group" aria-label="Units">
        <button
          type="button"
          onClick={() =>
            actions.updateSettings(app.store, {
              unitSystem: settings.unitSystem === 'metric' ? 'imperial' : 'metric',
            })
          }
          title="Metric / imperial"
        >
          {settings.unitSystem === 'metric' ? 'km' : 'mi'}
        </button>
        <button
          type="button"
          onClick={() =>
            actions.updateSettings(app.store, {
              distanceUnit:
                settings.distanceUnit === 'auto'
                  ? 'au'
                  : settings.distanceUnit === 'au'
                    ? 'km'
                    : 'auto',
            })
          }
          title="Distance unit: auto / AU / km"
        >
          {settings.distanceUnit === 'auto' ? 'Auto' : settings.distanceUnit === 'au' ? 'AU' : 'km'}
        </button>
      </div>
      {!infoOpen && (
        <button
          type="button"
          className="tool glass"
          onClick={() => actions.setPanel(app.store, 'info', true)}
        >
          <Icon name="info" />
          <span>Info</span>
        </button>
      )}
      <button
        type="button"
        className="tool glass"
        onClick={() => actions.togglePanel(app.store, 'views')}
        title="Share this view, saved views and moments (V)"
      >
        <Icon name="bookmark" />
        <span>Views</span>
      </button>
      <button
        type="button"
        className="tool glass icon-only"
        onClick={() => actions.togglePanel(app.store, 'help')}
      >
        <Icon name="help" />
        <span className="sr-only">Keyboard shortcuts</span>
      </button>
      {renderer && (
        <span
          className="renderer-badge mono"
          title="Rendering backend, depth strategy, and the share of the screen's pixels drawn"
        >
          {renderer.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} ·{' '}
          {renderer.depth === 'reversed-z' ? 'reversed-Z' : 'log depth'}
          {resolution < 1 && ` · ${Math.round(resolution * 100)} % resolution`}
        </span>
      )}
    </nav>
  );
}

function Hud() {
  const flying = useAppState((s) => s.flying);
  const sky = useAppState((s) => s.cameraMode === 'sky');
  const place = useAppState((s) => s.place.name);
  // In the sky, a row for the focused body; Earth is the ground, so it has none.
  const skyFocus = useAppState((s) => (s.focus === 'earth' ? null : s.focus));
  useTelemetryRescan([sky, skyFocus]);
  if (sky) {
    return (
      <section className="hud" aria-label="Sky view telemetry" data-chrome>
        <p className="micro hud-target">
          Sky from {place}
          {flying && <span className="hud-flying"> · on the way</span>}
        </p>
        <dl className="hud-kv">
          <dt>Looking</dt>
          <dd className="mono" data-tm="sky-look" data-testid="sky-look" />
          <dt>Field</dt>
          <dd className="mono" data-tm="sky-field" />
          {skyFocus && (
            <>
              <dt data-tm="hud-target" />
              <dd className="mono" data-tm="sky-focus" data-testid="sky-focus" />
            </>
          )}
        </dl>
      </section>
    );
  }
  return (
    <section className="hud" aria-label="Camera telemetry" data-chrome>
      <p className="micro hud-target">
        <span data-tm="hud-target" />
        {flying && <span className="hud-flying"> · in transit</span>}
      </p>
      <dl className="hud-kv">
        <dt>Distance</dt>
        <dd className="mono" data-tm="hud-distance" />
        <dt>Altitude</dt>
        <dd className="mono" data-tm="hud-altitude" />
        <dt>Light time</dt>
        <dd className="mono" data-tm="hud-light" />
        <dt>Speed</dt>
        <dd className="mono">
          <span data-tm="hud-speed" /> <span className="kv-dim" data-tm="hud-speed-ref" />
        </dd>
        <dt>Size</dt>
        <dd className="mono" data-tm="hud-scale" />
      </dl>
    </section>
  );
}

function Help() {
  const app = useApp();
  return (
    <div
      className="search-backdrop"
      onPointerDown={(e) =>
        e.target === e.currentTarget && actions.setPanel(app.store, 'help', false)
      }
    >
      <div className="help glass" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <header className="info-head">
          <h2 id="help-title">Controls</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={() => actions.setPanel(app.store, 'help', false)}
            autoFocus
          >
            <Icon name="close" />
            <span className="sr-only">Close</span>
          </button>
        </header>
        <dl className="help-list">
          {SHORTCUTS.map((s) => (
            <div key={s.keys}>
              <dt>
                {s.keys.split(' · ').map((k) => (
                  <kbd key={k} className="kbd">
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd>{s.action}</dd>
            </div>
          ))}
        </dl>
        <section className="help-credits" aria-labelledby="credits-title">
          <h3 id="credits-title">Data and credits</h3>
          <p>
            Planets and the Moon: astronomy-engine (Don Cross, MIT), checked against JPL DE440 and
            Horizons. Moons of Mars, Saturn and Uranus: Lainey et al. 2007, TASS 1.7 and GUST86, in
            Johannes Gajdosik’s compilations (MIT). Rotation: IAU WGCCRE 2015. Comets and small
            bodies: Minor Planet Center and JPL elements. Belts: astorb.dat by Dr. Edward Bowell,
            Lowell Observatory (funded by NASA grant NAG5-4741 and the Lowell Observatory
            endowment).
          </p>
          <p>
            Surface maps:{' '}
            <a href="https://www.solarsystemscope.com/textures/">Solar System Scope</a> (
            <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) and NASA / USGS /
            JPL (public domain), resized for the web. Stars: derived from the{' '}
            <a href="https://github.com/astronexus/HYG-Database">HYG Database</a> v4.1 by David Nash
            (<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>).
            Constellation figures and names: derived from{' '}
            <a href="https://github.com/ofrohn/d3-celestial">d3-celestial</a>, © 2015 Olaf Frohn
            (BSD 3-Clause; the notice ships in full in <code>data/constellations.json</code>).
            Cities: <a href="https://www.geonames.org/">GeoNames</a> (
            <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Type: IBM Plex
            (SIL OFL 1.1).
          </p>
        </section>
      </div>
    </div>
  );
}
