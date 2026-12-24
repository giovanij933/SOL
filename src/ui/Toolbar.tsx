/**
 * The toolbar (top right): search, the scale, the camera modes, the layers, units, info,
 * views and help. On a narrow window (a phone held upright) only search, views and the
 * camera modes stay in it and the rest goes behind More, so that it takes two rows beside
 * the clock instead of four.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { actions, type CameraMode } from '@/sim/store';
import { useApp, useAppState } from './context';
import { Icon } from './icons';
import { canPoint } from '@/app/pointing';
import { PHONE, useMediaQuery } from './useMediaQuery';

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

export function Toolbar() {
  const phone = useMediaQuery(PHONE);
  const infoOpen = useAppState((s) => s.panels.info);
  const navRef = useRef<HTMLElement>(null);
  // The toolbar wraps to more rows on narrower windows: publish where it ends, so the info
  // panel (and the More menu) start below it instead of covering the second row.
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
      <SearchButton />
      {phone ? (
        <>
          <ViewsButton />
          <MoreMenu />
          <ModeControl />
          <PointButton />
        </>
      ) : (
        <>
          <ScaleControl />
          <ModeControl />
          <PointButton />
          <LayersControl />
          <UnitsControl />
          {!infoOpen && <InfoButton />}
          <ViewsButton />
          <HelpButton />
          <RendererBadge />
        </>
      )}
      <PointingNote />
    </nav>
  );
}

/**
 * Point the phone at the sky (app/pointing.ts): only in the sky view, on a device with a
 * touch screen that may report its orientation.
 */
function PointButton() {
  const app = useApp();
  const sky = useAppState((s) => s.cameraMode === 'sky');
  const status = useAppState((s) => s.pointing.status);
  const [able] = useState(canPoint);
  if (!sky || !able) return null;
  const on = status !== 'off';
  const say = (note: string) => app.store.setState((s) => ({ pointing: { ...s.pointing, note } }));
  return (
    <>
      <button
        type="button"
        className={`tool glass${on ? ' is-on' : ''}`}
        aria-pressed={on}
        onClick={() => (on ? app.pointing.stop() : void app.pointing.start())}
        title="The view follows the phone: hold it up to the sky"
      >
        <Icon name="point" />
        <span>Point</span>
      </button>
      {status === 'on' && (
        <button
          type="button"
          className="tool glass"
          onClick={() => {
            const name = app.alignPointing();
            say(
              name
                ? `Lined up on ${name === 'Moon' ? 'the Moon' : name}.`
                : 'Hold the Moon or a bright planet in the middle of the view, then tap Align.',
            );
          }}
          title="Line the compass up on the Moon or a planet in the middle of the view"
        >
          <Icon name="locate" />
          <span>Align</span>
        </button>
      )}
    </>
  );
}

/** Why pointing stopped or has no compass; closed by its button or by pointing again. */
function PointingNote() {
  const app = useApp();
  const note = useAppState((s) => s.pointing.note);
  if (!note) return null;
  return (
    <div className="pointing-note glass" role="status">
      <p>{note}</p>
      <button
        type="button"
        className="tool icon-only"
        onClick={() => app.store.setState((s) => ({ pointing: { ...s.pointing, note: null } }))}
      >
        <Icon name="close" />
        <span className="sr-only">Dismiss</span>
      </button>
    </div>
  );
}

/** Scale, layers, units, info and help, behind one button: a disclosure, not a menu. */
function MoreMenu() {
  const [open, setOpen] = useState(false);
  const infoOpen = useAppState((s) => s.panels.info);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    // Escape closes it before the app's own keys see it (they would close other panels).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    // A press anywhere else closes it, and goes on to what was pressed.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="tool glass icon-only"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="more" />
        <span className="sr-only">More controls</span>
      </button>
      <div
        ref={panel}
        id={id}
        className="more glass"
        role="group"
        aria-label="More controls"
        hidden={!open}
        data-chrome
      >
        <ScaleControl />
        <LayersControl />
        <UnitsControl />
        <div className="more-row">
          {!infoOpen && <InfoButton />}
          <HelpButton labelled />
        </div>
        <RendererBadge />
      </div>
    </>
  );
}

function SearchButton() {
  const app = useApp();
  return (
    <button
      type="button"
      className="tool glass"
      onClick={() => actions.setPanel(app.store, 'search', true)}
      aria-keyshortcuts="Control+K Meta+K /"
    >
      <Icon name="search" />
      <span>Search</span>
      {/* Its key, said by aria-keyshortcuts: not part of the name. */}
      <kbd className="kbd" aria-hidden="true">
        ⌘K
      </kbd>
    </button>
  );
}

function ScaleControl() {
  const app = useApp();
  const mode = useAppState((s) => s.cameraMode);
  const scaleMode = useAppState((s) => s.scaleMode);
  return (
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
  );
}

function ModeControl() {
  const app = useApp();
  const mode = useAppState((s) => s.cameraMode);
  return (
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
  );
}

/**
 * Only the layers the view draws: orbits and belts in space, the figures and the grid from
 * the ground. Disabled buttons would cost a narrow toolbar a row.
 */
function LayersControl() {
  const app = useApp();
  const sky = useAppState((s) => s.cameraMode === 'sky');
  const settings = useAppState((s) => s.settings);
  const toggle = (
    key:
      'showLabels' | 'showConstellations' | 'showGrid' | 'showZodiac' | 'showOrbits' | 'showBelts',
    label: string,
    title: string,
  ) => (
    <button
      type="button"
      aria-pressed={settings[key]}
      className={settings[key] ? 'is-on' : undefined}
      onClick={() => actions.updateSettings(app.store, { [key]: !settings[key] })}
      title={title}
    >
      {label}
    </button>
  );
  return (
    <div className="seg glass" role="group" aria-label="Layers">
      {toggle('showLabels', 'Labels', 'Labels (L)')}
      {sky ? (
        <>
          {toggle('showConstellations', 'Constellations', 'Constellations (C)')}
          {toggle('showGrid', 'Grid', 'Altitude and azimuth grid (Z)')}
          {toggle('showZodiac', 'Zodiac', 'Zodiac signs along the ecliptic (Y)')}
        </>
      ) : (
        <>
          {toggle('showOrbits', 'Orbits', 'Orbits (O)')}
          {toggle('showBelts', 'Belts', 'Asteroid and Kuiper belts (B)')}
        </>
      )}
    </div>
  );
}

function UnitsControl() {
  const app = useApp();
  const settings = useAppState((s) => s.settings);
  return (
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
  );
}

function InfoButton() {
  const app = useApp();
  return (
    <button
      type="button"
      className="tool glass"
      onClick={() => actions.setPanel(app.store, 'info', true)}
    >
      <Icon name="info" />
      <span>Info</span>
    </button>
  );
}

function ViewsButton() {
  const app = useApp();
  return (
    <button
      type="button"
      className="tool glass"
      onClick={() => actions.togglePanel(app.store, 'views')}
      title="Share this view, saved views and moments (V)"
    >
      <Icon name="bookmark" />
      <span>Views</span>
    </button>
  );
}

/** Icon only in the toolbar; with its name in the More menu. */
function HelpButton({ labelled = false }: { labelled?: boolean }) {
  const app = useApp();
  return (
    <button
      type="button"
      className={labelled ? 'tool glass' : 'tool glass icon-only'}
      onClick={() => actions.togglePanel(app.store, 'help')}
      title="Controls and credits (?)"
    >
      <Icon name="help" />
      <span className={labelled ? undefined : 'sr-only'}>Help</span>
    </button>
  );
}

function RendererBadge() {
  const renderer = useAppState((s) => s.renderer);
  const resolution = useAppState((s) => s.resolution);
  if (!renderer) return null;
  return (
    <span
      className="renderer-badge mono"
      title="Rendering backend, depth strategy, and the share of the screen's pixels drawn"
    >
      {renderer.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} ·{' '}
      {renderer.depth === 'reversed-z' ? 'reversed-Z' : 'log depth'}
      {resolution < 1 && ` · ${Math.round(resolution * 100)} % resolution`}
    </span>
  );
}
