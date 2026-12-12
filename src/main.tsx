/**
 * Entry point: read start-up options from the URL, build the app, mount the UI.
 *
 * URL options (full shareable state arrives in M3):
 *   t=ISO-8601 UTC start time (otherwise now) · focus=body id · mode=orbit|track|lock
 *   scale=true|readable · gl=1 force WebGL 2 · depth=log force logarithmic depth
 *   debug=1 expose window.__orrery for automated tests
 */

import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './ui/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OrreryApp, type InitialState, type StartOptions } from './app/app';
import { Instant } from './core/time';
import type { CameraMode, ScaleMode } from './sim/store';
import { bootFailed } from './ui/boot';
import { Shell } from './ui/Shell';

const params = new URLSearchParams(location.search);
const initial: InitialState = {};
const t = params.get('t');
if (t) {
  try {
    (initial as { instant?: Instant }).instant = Instant.fromIso(t);
  } catch {
    console.warn(`Ignoring invalid t=${t}`);
  }
}
const focus = params.get('focus');
if (focus) (initial as { focus?: string }).focus = focus;
const mode = params.get('mode');
if (mode === 'orbit' || mode === 'track' || mode === 'lock' || mode === 'sky') {
  (initial as { cameraMode?: CameraMode }).cameraMode = mode;
}
const scale = params.get('scale');
if (scale === 'true' || scale === 'readable')
  (initial as { scaleMode?: ScaleMode }).scaleMode = scale;

const app = new OrreryApp(initial);
const start: StartOptions = {
  baseUrl: import.meta.env.BASE_URL,
  forceWebGL: params.get('gl') === '1',
  forceLogDepth: params.get('depth') === 'log',
};

if (params.get('debug') === '1' || import.meta.env.DEV) {
  (window as unknown as { __orrery: OrreryApp }).__orrery = app;
}

createRoot(document.getElementById('root')!, { onUncaughtError: bootFailed }).render(
  <StrictMode>
    <Shell app={app} start={start} />
  </StrictMode>,
);
