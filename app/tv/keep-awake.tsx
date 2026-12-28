'use client';

import { useEffect } from 'react';

/**
 * Asks the browser not to dim or lock the screen while the big screen is up.
 *
 * A tablet propped against a cooler sleeps after two minutes, and a scoreboard
 * that has gone dark is not one. The Screen Wake Lock API is the whole of it —
 * a page-level request, no service worker and nothing installed (SPEC.md §12).
 * The lock is dropped by the browser whenever the tab is hidden, so it is taken
 * again each time the page comes back.
 *
 * Where the API is missing or refused, nothing happens: the screen sleeps as it
 * always did, which is a nuisance and not an error.
 */
export function KeepAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    async function acquire() {
      if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
      try {
        const taken = await navigator.wakeLock.request('screen');
        if (cancelled) void taken.release().catch(() => {});
        else lock = taken;
      } catch {
        // Battery saver, or a browser that said no.
      }
    }

    function onVisible() {
      if (document.visibilityState === 'visible') void acquire();
    }

    void acquire();
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, []);

  return null;
}
