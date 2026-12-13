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

export function registerPwa(store: AppStore): void {
  if (!('serviceWorker' in navigator)) return;
  const set = (patch: Partial<PwaState>) =>
    store.setState((s) => ({ pwa: { ...s.pwa, ...patch } }));
  update = registerSW({
    onOfflineReady: () => set({ offlineReady: true }),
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
 * The worker keeps large maps and DE440 chunks in caches named after their contents
 * (vite.config.ts): once a build with changed ones runs, the caches of earlier ones are dead
 * weight.
 */
async function dropOldMapCaches(): Promise<void> {
  if (!('caches' in window)) return;
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith('orrery-maps') && name !== __MAPS_CACHE__) await caches.delete(name);
      if (name.startsWith('orrery-de440') && name !== __DE440_CACHE__) await caches.delete(name);
    }
  } catch {
    // Storage can be refused (private browsing, quotas): nothing to tidy then.
  }
}

/** Reload into the new version: the address bar holds the view, so it comes back. */
export function applyUpdate(): void {
  void update?.(true);
}
