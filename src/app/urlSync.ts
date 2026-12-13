/**
 * The address bar follows the view: about once a second, while nothing is moving between
 * views, the page's link is rewritten to show what is on screen (sim/viewState.ts), so a
 * reload comes back to it and the link in the address bar can be shared as it is.
 *
 * The link is replaced, never added to the history: Back leaves the app rather than
 * stepping through every turn of the camera. Parameters that are not the view's (the
 * renderer switches, `debug`) are kept.
 */

import { encodeView, formatQuery, mergeView } from '@/sim/viewState';
import type { OrreryApp } from './app';

/** How often the link is brought up to date (ms). */
export const URL_SYNC_PERIOD_MS = 1000;

/** The page's link for the view now: the address bar's own parameters kept. */
export function currentLink(app: OrreryApp, href = location.href): URL {
  const url = new URL(href);
  url.search = formatQuery(mergeView(encodeView(app.captureView()), url.searchParams));
  return url;
}

/** Keep the address bar on the view; returns a function that stops it. */
export function syncUrl(app: OrreryApp): () => void {
  let last = location.href;
  const tick = () => {
    if (document.hidden || app.store.getState().flying) return;
    const next = currentLink(app).href;
    if (next === last) return;
    try {
      history.replaceState(history.state, '', next);
      last = next;
    } catch {
      // A browser that limits how often the link may change: try again next time.
    }
  };
  const id = setInterval(tick, URL_SYNC_PERIOD_MS);
  return () => clearInterval(id);
}
