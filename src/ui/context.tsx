import { createContext, useContext, useLayoutEffect } from 'react';
import { useStore } from 'zustand';
import type { OrreryApp } from '@/app/app';
import type { AppState } from '@/sim/store';

export const AppContext = createContext<OrreryApp | null>(null);

export function useApp(): OrreryApp {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp() outside <AppContext.Provider>');
  return app;
}

/** Subscribe to a slice of the app store (coarse state only — never per-frame data). */
export function useAppState<T>(selector: (s: AppState) => T): T {
  return useStore(useApp().store, selector);
}

/** Re-bind telemetry placeholders after this component's DOM changes. */
export function useTelemetryRescan(deps: readonly unknown[]): void {
  const app = useApp();
  useLayoutEffect(() => {
    app.telemetry.rescan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
