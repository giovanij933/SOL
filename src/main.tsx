/**
 * Entry point: read the view from the URL, build the app, mount the UI.
 *
 * The URL holds the view (sim/viewState.ts: time, body, mode, scale, camera or look,
 * place, layers) and is kept up to date as the view changes (app/urlSync.ts). The service
 * worker keeps the app for offline use (app/pwa.ts). Besides:
 *   gl=1 force WebGL 2 · depth=log force logarithmic depth
 *   res=auto|0.25…1 the fraction of the device's pixels drawn: 'auto' (the default) follows
 *     the frame rate (render/dynamicResolution.ts); a number fixes it
 *   debug=1 expose window.__orrery for automated tests, and draw at full resolution unless
 *     res says otherwise: pixel comparisons need a resolution that holds still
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
  resolution: resolutionOption(params),
};
syncUrl(app);
// The present decade's moons are not kept at install (2.7 MB; vite.config.ts): keep the
// first visit's. The small bodies' present decade is, but a first visit through a link to
// another decade keeps that one too: without it, offline, its comets would be two-body,
// AUs off there.
registerPwa(app.store, [
  {
    cache: __MOONS_CACHE__,
    urls: () => [...app.moonPrecision.wantedUrls(), ...app.marsMoonPrecision.wantedUrls()],
  },
  { cache: __SB_CACHE__, urls: () => app.smallBodyPrecision.wantedUrls() },
]);

if (params.get('debug') === '1' || import.meta.env.DEV) {
  (window as unknown as { __orrery: OrreryApp }).__orrery = app;
}

createRoot(document.getElementById('root')!, { onUncaughtError: bootFailed }).render(
  <StrictMode>
    <Shell app={app} start={start} />
  </StrictMode>,
);

function resolutionOption(p: URLSearchParams): number | 'auto' {
  const res = p.get('res');
  if (res === null) return p.get('debug') === '1' ? 1 : 'auto';
  if (res === 'auto') return 'auto';
  const n = Number(res);
  if (Number.isFinite(n) && n >= 0.25 && n <= 1) return n;
  console.warn(`Ignoring res=${res}: expected auto or a number from 0.25 to 1`);
  return 'auto';
}
