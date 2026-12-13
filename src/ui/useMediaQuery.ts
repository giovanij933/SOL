/**
 * Media queries for components whose structure, not only their style, depends on the
 * window: the phone toolbar keeps its controls in a menu.
 */

import { useCallback, useSyncExternalStore } from 'react';

/** Narrow windows: phones held upright. The same width as styles.css's small screens. */
export const PHONE = '(max-width: 760px)';

/** Whether `query` matches now; the component renders again when that changes. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
