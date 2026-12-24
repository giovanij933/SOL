/**
 * The service worker (vite.config.ts, `VitePWA`): after the first visit the app works
 * offline, and a new version waits until the user chooses to reload into it. The store's
 * `pwa` says when either is worth telling (ui/PwaNotice.tsx).
 */

import { registerSW } from 'virtual:pwa-register';
import type { AppStore, PwaState } from '@/sim/store';

let update: ((reloadPage?: boolean) => Promise<void>) | null = null;

/** How often an open app looks for a new version, ms: an installed one can stay open for days. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

/** Files the page fetched before the worker took it over, and the cache they belong in. */
export interface KeepOnReady {
  readonly cache: string;
  readonly urls: () => readonly string[];
}

/**
 * `keep`: files the first visit loads at run time that the worker would otherwise miss. It
 * controls the page only once installed, so a chunk fetched before then went straight to
 * the network: put it in its runtime cache when the worker is ready, or the next visit
 * offline lacks it.
 */
export function registerPwa(store: AppStore, keep: readonly KeepOnReady[] = []): void {
  if (!('serviceWorker' in navigator)) return;
  const set = (patch: Partial<PwaState>) =>
    store.setState((s) => ({ pwa: { ...s.pwa, ...patch } }));
  update = registerSW({
    onOfflineReady: () => {
      set({ offlineReady: true });
      void keepFiles(keep);
    },
    onNeedRefresh: () => set({ updateReady: true }),
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => undefined);
      }, UPDATE_CHECK_MS);
    },
    // Not an error: without a worker (blocked, private browsing) the app works online.
    onRegisterError: () => undefined,
  });
  void dropOldMapCaches();
}

/**
 * The worker keeps large maps and the chunks of DE440, the moons and the small bodies in
 * caches named after their contents (vite.config.ts): once a build with changed ones runs,
 * the caches of earlier ones are dead weight.
 */
async function dropOldMapCaches(): Promise<void> {
  if (!('caches' in window)) return;
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith('orrery-maps') && name !== __MAPS_CACHE__) await caches.delete(name);
      if (name.startsWith('orrery-de440') && name !== __DE440_CACHE__) await caches.delete(name);
      if (name.startsWith('orrery-moons') && name !== __MOONS_CACHE__) await caches.delete(name);
      if (name.startsWith('orrery-sb-') && name !== __SB_CACHE__) await caches.delete(name);
    }
  } catch {
    // Storage can be refused (private browsing, quotas): nothing to tidy then.
  }
}

async function keepFiles(keep: readonly KeepOnReady[]): Promise<void> {
  if (!('caches' in window)) return;
  for (const { cache, urls } of keep) {
    try {
      const c = await caches.open(cache);
      for (const url of urls()) if (!(await c.match(url))) await c.add(url);
    } catch {
      // Offline already, or storage refused: the lower tiers stand in for that decade (the
      // moons' theories, the small bodies' two-body orbits).
    }
  }
}

/** Reload into the new version: the address bar holds the view, so it comes back. */
export function applyUpdate(): void {
  void update?.(true);
}
