/**
 * Application shell: the 3D viewport (owned by the renderer, not React) and the overlays.
 */

import { lazy, Suspense, useEffect, useRef } from 'react';
import { bindInput, GESTURES, SHORTCUTS, type Shortcut } from '@/app/input';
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
import { Toolbar } from './Toolbar';
import { useMediaQuery } from './useMediaQuery';
import { useModalFocus } from './useModalFocus';
import { ViewsPanel } from './ViewsPanel';

// With its library of texts, only for those who open it.
const ReadingPanel = lazy(() => import('./ReadingPanel'));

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
  const viewport = useRef<HTMLElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = viewport.current!;
    void app.start(v, labels.current!, start);
    const unbind = bindInput(app, v);
    return unbind;
  }, [app, start]);
  return (
    <main className="viewport" ref={viewport}>
      <SceneDescription />
      <div className="labels" ref={labels} />
    </main>
  );
}

const MODE_WORDS: Record<CameraMode, string> = {
  orbit: 'the camera following it, fixed against the stars',
  track: 'the camera keeping its sunlit side in view',
  lock: 'the camera turning with its surface',
  sky: '',
};

/**
 * The drawing is a picture (the canvas is hidden from screen readers): in words, what it
 * shows and how to move it. Changes with the body, the camera and the place, not per frame;
 * the numbers are in the telemetry beside it.
 */
function SceneDescription() {
  const app = useApp();
  const focus = useAppState((s) => s.focus);
  const mode = useAppState((s) => s.cameraMode);
  const trueScale = useAppState((s) => s.scaleMode === 'true');
  const place = useAppState((s) => s.place.name);
  const name = app.catalog.has(focus) ? app.catalog.get(focus).name : focus;
  return (
    <p className="sr-only" data-testid="scene-description">
      {mode === 'sky'
        ? `The sky from ${place} at the simulated time. Drag or the arrow keys look around; plus and minus change the field of view.`
        : `${name}, with ${MODE_WORDS[mode]}, ${trueScale ? 'true to scale' : 'enlarged to stay visible'}. Drag or the arrow keys turn the view round it; slash searches for another body.`}
    </p>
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
      {panels.reading && (
        <Suspense fallback={null}>
          <ReadingPanel />
        </Suspense>
      )}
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

function ShortcutList({ items, keys }: { items: readonly Shortcut[]; keys: boolean }) {
  return (
    <dl className="help-list">
      {items.map((s) => (
        <div key={s.keys}>
          <dt>
            {keys
              ? s.keys.split(' · ').map((k) => (
                  <kbd key={k} className="kbd">
                    {k}
                  </kbd>
                ))
              : s.keys}
          </dt>
          <dd>{s.action}</dd>
        </div>
      ))}
    </dl>
  );
}

function Help() {
  const app = useApp();
  const dialog = useModalFocus<HTMLDivElement>();
  // A touch screen first (a phone or tablet): its gestures, then the keys for a keyboard.
  const touch = useMediaQuery('(pointer: coarse)');
  return (
    <div
      className="search-backdrop"
      onPointerDown={(e) =>
        e.target === e.currentTarget && actions.setPanel(app.store, 'help', false)
      }
    >
      <div
        ref={dialog}
        className="help glass"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
      >
        <div className="info-head">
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
        </div>
        {touch && (
          <>
            <h3 className="micro help-sub">Touch</h3>
            <ShortcutList items={GESTURES} keys={false} />
            <h3 className="micro help-sub">With a keyboard</h3>
          </>
        )}
        <ShortcutList items={SHORTCUTS} keys />
        <section className="help-credits" aria-labelledby="credits-title">
          <h3 id="credits-title">Data and credits</h3>
          <p>
            Planets and the Moon: astronomy-engine (Don Cross, MIT), checked against JPL DE440 and
            Horizons. Moons of Mars, Saturn and Uranus: Lainey et al. 2007, TASS 1.7 and GUST86, in
            Johannes Gajdosik’s compilations (MIT). Rotation: IAU WGCCRE 2015. Comets and small
            bodies: Minor Planet Center and JPL elements. Belts: orbits from the IAU Minor Planet
            Center’s <a href="https://minorplanetcenter.net/iau/MPCORB.html">MPCORB database</a>,
            with thanks to its orbit computers and observers.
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
