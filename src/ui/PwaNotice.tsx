/**
 * The service worker's news, in a line above the time controls: the app now works
 * offline (once, after the first visit), or a new version is ready to reload into.
 */

import { useEffect } from 'react';
import { applyUpdate } from '@/app/pwa';
import { useApp, useAppState } from './context';
import { Icon } from './icons';

/** How long "works offline" stays up, ms. */
const OFFLINE_NOTICE_MS = 8000;

export function PwaNotice() {
  const app = useApp();
  const pwa = useAppState((s) => s.pwa);
  const dismiss = () => app.store.setState({ pwa: { offlineReady: false, updateReady: false } });
  useEffect(() => {
    if (!pwa.offlineReady || pwa.updateReady) return;
    const id = setTimeout(
      () => app.store.setState((s) => ({ pwa: { ...s.pwa, offlineReady: false } })),
      OFFLINE_NOTICE_MS,
    );
    return () => clearTimeout(id);
  }, [app, pwa.offlineReady, pwa.updateReady]);

  const shown = pwa.updateReady || pwa.offlineReady;
  // The live region stays in the page: screen readers announce what appears in one, and
  // may miss a region that arrives with its text.
  return (
    <div role="status">
      {shown && (
        <div className="pwa-notice glass" data-chrome>
          {pwa.updateReady ? (
            <>
              <span>A new version of Orrery is ready.</span>
              <button type="button" className="tool glass" onClick={applyUpdate}>
                Reload
              </button>
            </>
          ) : (
            <span>Orrery now works offline.</span>
          )}
          <button type="button" className="icon-btn" onClick={dismiss}>
            <Icon name="close" size={16} />
            <span className="sr-only">{pwa.updateReady ? 'Later' : 'Close'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
