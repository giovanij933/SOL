/**
 * Pointer, touch, wheel and keyboard input → camera and clock commands.
 *
 * Mouse: drag to orbit; right-drag or Shift-drag to tilt towards the horizon; wheel to zoom;
 * click a body to fly to it. Touch: one finger orbits, pinch zooms, two-finger vertical drag
 * tilts, tap flies. In the sky view a drag turns the view (the sky follows the pointer), the
 * wheel or a pinch narrows or widens the field, and a click turns to a body. Keyboard
 * shortcuts are listed in the help overlay (ui/Help.tsx) and kept in `SHORTCUTS` so the two
 * never drift apart.
 */

import { actions } from '@/sim/store';
import type { OrreryApp } from './app';

export interface Shortcut {
  readonly keys: string;
  readonly action: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { keys: '⌘K / Ctrl K, /', action: 'Search and fly to a body' },
  { keys: 'Drag · arrows', action: 'Orbit the focused body; in the sky view, look around' },
  { keys: 'Wheel · pinch · + −', action: 'Zoom; in the sky view, the field of view' },
  { keys: 'Right-drag · Shift-drag · Shift ↑ ↓', action: 'Tilt towards the horizon' },
  { keys: 'Click a body or label', action: 'Fly to it' },
  { keys: 'Space', action: 'Play / pause time' },
  { keys: ', .', action: 'Slower / faster' },
  { keys: 'R', action: 'Reverse time' },
  { keys: 'N', action: 'Back to now (real time)' },
  { keys: '1 2 3', action: 'Camera: orbit · track · lock' },
  { keys: 'G · 4', action: 'Sky view: stand at your place and look at the sky' },
  { keys: 'S', action: 'True ↔ readable scale' },
  { keys: 'O · L · B', action: 'Orbits · labels · asteroid and Kuiper belts' },
  { keys: 'C · Z · Y', action: 'Sky view: constellations · alt-az grid · zodiac signs' },
  { keys: 'I', action: 'Info panel' },
  { keys: 'T', action: 'Today: Sun, Moon, planets and events at your place' },
  { keys: 'A', action: 'Astrological chart for this moment and place' },
  { keys: 'P', action: 'Your place and time zone' },
  { keys: 'V', action: 'Views: share this view, saved views, moments' },
  { keys: 'Home · F', action: 'Re-frame the focused body' },
  { keys: '?', action: 'This help' },
  { keys: 'Esc', action: 'Close panels, stop a flight' },
];

/** The same on a touch screen: listed first in the help there. */
export const GESTURES: readonly Shortcut[] = [
  { keys: 'Drag', action: 'Orbit the focused body; in the sky view, look around' },
  { keys: 'Pinch', action: 'Zoom; in the sky view, the field of view' },
  { keys: 'Two fingers up or down', action: 'Tilt towards the horizon' },
  { keys: 'Tap a body or label', action: 'Fly to it' },
];

const ORBIT_RAD_PER_PX = 0.0045;
const KEY_ORBIT_RAD = (4 * Math.PI) / 180;
/** Sky view: an arrow key turns the view by this share of the field. */
const KEY_LOOK_FIELD = 0.1;
const CLICK_SLOP_PX = 5;

export function bindInput(app: OrreryApp, surface: HTMLElement): () => void {
  const pointers = new Map<number, { x: number; y: number; button: number; shift: boolean }>();
  let downAt: { x: number; y: number; t: number } | null = null;
  let moved = 0;
  let pinchDist = 0;
  let pinchMidY = 0;

  const onPointerDown = (e: PointerEvent) => {
    // Labels are buttons with their own click: capturing the pointer here would retarget the
    // release to the surface, and the label's click would never fire.
    if (e.target instanceof Element && e.target.closest('button, a, input')) return;
    surface.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });
    if (pointers.size === 1) {
      downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      moved = 0;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      pinchMidY = (a!.y + b!.y) / 2;
      downAt = null;
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 1) {
      const tilt = p.button === 2 || p.shift || e.shiftKey;
      if (app.inSky) app.sky.dragBy(dx, dy, surface.clientHeight);
      else if (tilt) app.camera.tiltBy(dy * ORBIT_RAD_PER_PX);
      else app.camera.orbitBy(-dx * ORBIT_RAD_PER_PX, dy * ORBIT_RAD_PER_PX);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const midY = (a!.y + b!.y) / 2;
      if (pinchDist > 0 && dist > 0) {
        if (app.inSky) app.sky.zoomBy(pinchDist / dist);
        else app.camera.zoomBy(pinchDist / dist);
      }
      if (!app.inSky) app.camera.tiltBy((midY - pinchMidY) * ORBIT_RAD_PER_PX);
      pinchDist = dist;
      pinchMidY = midY;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (wasSingle && downAt && moved < CLICK_SLOP_PX && performance.now() - downAt.t < 500) {
      const r = surface.getBoundingClientRect();
      const id = app.scene?.pick(e.clientX - r.left, e.clientY - r.top);
      if (id && id !== app.store.getState().focus) app.flyTo(id);
    }
    downAt = null;
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const factor = Math.exp(e.deltaY * lines * 0.0016);
    if (app.inSky) app.sky.zoomBy(factor);
    else app.camera.zoomBy(factor);
  };

  const onContextMenu = (e: Event) => e.preventDefault();

  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      return;
    const { store, clock, camera, sky } = app;
    const look = KEY_LOOK_FIELD * sky.fovY();
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      actions.togglePanel(store, 'search');
      return;
    }
    if (mod || e.altKey) return;
    const handled = (() => {
      switch (e.key) {
        case '/':
          actions.setPanel(store, 'search', true);
          return true;
        case ' ':
          clock.togglePause();
          return true;
        case ',':
        case '<':
          clock.stepRate(-1);
          return true;
        case '.':
        case '>':
          clock.stepRate(1);
          return true;
        case 'r':
        case 'R':
          clock.reverse();
          return true;
        case 'n':
        case 'N':
          clock.now();
          return true;
        case '1':
          app.setCameraMode('orbit');
          return true;
        case '2':
          app.setCameraMode('track');
          return true;
        case '3':
          app.setCameraMode('lock');
          return true;
        case '4':
          app.setCameraMode('sky');
          return true;
        case 'g':
        case 'G':
          app.toggleSky();
          return true;
        case 's':
        case 'S':
          app.toggleScaleMode();
          return true;
        case 'o':
        case 'O':
          actions.updateSettings(store, { showOrbits: !store.getState().settings.showOrbits });
          return true;
        case 'l':
        case 'L':
          actions.updateSettings(store, { showLabels: !store.getState().settings.showLabels });
          return true;
        case 'b':
        case 'B':
          actions.updateSettings(store, { showBelts: !store.getState().settings.showBelts });
          return true;
        case 'c':
        case 'C': {
          const show = !store.getState().settings.showConstellations;
          actions.updateSettings(store, { showConstellations: show });
          return true;
        }
        case 'z':
        case 'Z':
          actions.updateSettings(store, { showGrid: !store.getState().settings.showGrid });
          return true;
        case 'y':
        case 'Y':
          actions.updateSettings(store, { showZodiac: !store.getState().settings.showZodiac });
          return true;
        case 'i':
        case 'I':
          actions.togglePanel(store, 'info');
          return true;
        case 't':
        case 'T': {
          const s = store.getState();
          if (s.panels.info && s.infoTab === 'today') actions.setPanel(store, 'info', false);
          else actions.showTab(store, 'today');
          return true;
        }
        case 'a':
        case 'A': {
          const s = store.getState();
          if (s.panels.info && s.infoTab === 'chart') actions.setPanel(store, 'info', false);
          else actions.showTab(store, 'chart');
          return true;
        }
        case '?':
          actions.togglePanel(store, 'help');
          return true;
        case 'p':
        case 'P':
          actions.togglePanel(store, 'place');
          return true;
        case 'v':
        case 'V':
          actions.togglePanel(store, 'views');
          return true;
        case 'Home':
        case 'f':
        case 'F':
          app.resetView();
          return true;
        case 'Escape': {
          const { panels } = store.getState();
          if (panels.search || panels.help || panels.place || panels.views || panels.reading) {
            actions.setPanel(store, 'reading', false);
            actions.setPanel(store, 'search', false);
            actions.setPanel(store, 'help', false);
            actions.setPanel(store, 'place', false);
            actions.setPanel(store, 'views', false);
          } else app.skipTransition();
          return true;
        }
        case 'ArrowLeft':
          if (app.inSky) sky.lookBy(-look, 0);
          else camera.orbitBy(KEY_ORBIT_RAD, 0);
          return true;
        case 'ArrowRight':
          if (app.inSky) sky.lookBy(look, 0);
          else camera.orbitBy(-KEY_ORBIT_RAD, 0);
          return true;
        case 'ArrowUp':
          if (app.inSky) sky.lookBy(0, look);
          else if (e.shiftKey) camera.tiltBy(KEY_ORBIT_RAD);
          else camera.orbitBy(0, KEY_ORBIT_RAD);
          return true;
        case 'ArrowDown':
          if (app.inSky) sky.lookBy(0, -look);
          else if (e.shiftKey) camera.tiltBy(-KEY_ORBIT_RAD);
          else camera.orbitBy(0, -KEY_ORBIT_RAD);
          return true;
        case '+':
        case '=':
          if (app.inSky) sky.zoomBy(0.7);
          else camera.zoomBy(0.7);
          return true;
        case '-':
        case '_':
          if (app.inSky) sky.zoomBy(1 / 0.7);
          else camera.zoomBy(1 / 0.7);
          return true;
        default:
          return false;
      }
    })();
    if (handled) e.preventDefault();
  };

  surface.addEventListener('pointerdown', onPointerDown);
  surface.addEventListener('pointermove', onPointerMove);
  surface.addEventListener('pointerup', onPointerUp);
  surface.addEventListener('pointercancel', onPointerUp);
  surface.addEventListener('wheel', onWheel, { passive: false });
  surface.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKey);
  return () => {
    surface.removeEventListener('pointerdown', onPointerDown);
    surface.removeEventListener('pointermove', onPointerMove);
    surface.removeEventListener('pointerup', onPointerUp);
    surface.removeEventListener('pointercancel', onPointerUp);
    surface.removeEventListener('wheel', onWheel);
    surface.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('keydown', onKey);
  };
}
