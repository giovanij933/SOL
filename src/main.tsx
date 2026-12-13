/**
 * Entry point: read the view from the URL, build the app, mount the UI.
 *
 * The URL holds the view (sim/viewState.ts: time, body, mode, scale, camera or look,
 * place, layers) and is kept up to date as the view changes (app/urlSync.ts). The service
 * worker keeps the app for offline use (app/pwa.ts). Besides:
 *   gl=1 force WebGL 2 · depth=log force logarithmic depth
 *   debug=1 expose window.__orrery for automated tests
 */

import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './ui/styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OrreryApp, type StartOptions } from './app/app';
import { registerPwa } from './app/pwa';
import { syncUrl } from './app/urlSync';
import { decodeView } from './sim/viewState';
import { bootFailed } from './ui/boot';
import { Shell } from './ui/Shell';

const params = new URLSearchParams(location.search);
const { state, problems } = decodeView(params);
for (const p of problems) console.warn(`Link: ignoring ${p}`);

const app = new OrreryApp(state);
const start: StartOptions = {
  baseUrl: import.meta.env.BASE_URL,
  forceWebGL: params.get('gl') === '1',
  forceLogDepth: params.get('depth') === 'log',
};
syncUrl(app);
registerPwa(app.store);

if (params.get('debug') === '1' || import.meta.env.DEV) {
  (window as unknown as { __orrery: OrreryApp }).__orrery = app;
}

createRoot(document.getElementById('root')!, { onUncaughtError: bootFailed }).render(
  <StrictMode>
    <Shell app={app} start={start} />
  </StrictMode>,
);
