/**
 * Views saved on this device: a name and the view as a link writes it (sim/viewState.ts),
 * kept in localStorage and never sent anywhere. Opening one shows it as a link would.
 */

import type { PlaceLabel } from '@/sim/viewState';

const KEY = 'orrery.views.v1';
/** More than anyone keeps by hand; the oldest go first beyond it. */
export const MAX_SAVED_VIEWS = 200;

export interface SavedView {
  readonly id: string;
  readonly name: string;
  readonly savedAtMs: number;
  /** The view's link parameters. */
  readonly query: string;
  /** The place's name and second line, when the view holds the place. */
  readonly place?: PlaceLabel;
}

function text(x: unknown, max: number): x is string {
  return typeof x === 'string' && x.length > 0 && x.length <= max;
}

function parseLabel(x: unknown): PlaceLabel | undefined {
  if (typeof x !== 'object' || x === null) return undefined;
  const { name, detail } = x as Record<string, unknown>;
  if (!text(name, 120) || typeof detail !== 'string' || detail.length > 200) return undefined;
  return { name, detail };
}

/** One stored entry, checked; null if anything is missing or malformed. */
export function parseSavedView(x: unknown): SavedView | null {
  if (typeof x !== 'object' || x === null) return null;
  const { id, name, savedAtMs, query, place } = x as Record<string, unknown>;
  if (!text(id, 64) || !text(name, 120) || !text(query, 2000)) return null;
  if (typeof savedAtMs !== 'number' || !Number.isFinite(savedAtMs)) return null;
  const label = parseLabel(place);
  return { id, name, savedAtMs, query, ...(label ? { place: label } : {}) };
}

/** The saved views, newest first; entries this version cannot read are left out. */
export function loadSavedViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.map(parseSavedView).filter((v): v is SavedView => v !== null);
  } catch {
    return [];
  }
}

/** Store `views` (newest first); false if the browser would not keep them. */
export function storeSavedViews(views: readonly SavedView[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(views.slice(0, MAX_SAVED_VIEWS)));
    return true;
  } catch {
    return false;
  }
}

/** A new entry's id: random where the browser offers it, else from the clock. */
export function newViewId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}
