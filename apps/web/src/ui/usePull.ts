import { useEffect, useState, type RefObject } from 'react';

/** How far a finger has to pull before letting go refreshes */
export const PULL_PX = 70;

export type Pull = { state: 'idle' } | { state: 'pulling'; px: number } | { state: 'refreshing' };

/**
 * Pull down to refresh, done by the app because the browser's own is turned off: in an installed app it would reload
 * the page, which loses what is on the screen. A pull counts only where nothing else uses it: never on the map, which
 * pans, and in the panel only when it is scrolled to the top.
 */
export function usePull(root: RefObject<HTMLElement | null>, enabled: boolean, onRefresh: () => Promise<void>): Pull {
  const [pull, setPull] = useState<Pull>({ state: 'idle' });

  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    let from: number | null = null;
    let px = 0;
    let busy = false;

    const start = (e: TouchEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const scroller = target?.closest('.panel');
      if (busy || e.touches.length !== 1 || !target || target.closest('.map-area, input, textarea, select') || (scroller && scroller.scrollTop > 0)) return;
      from = e.touches[0]!.clientY;
      px = 0;
    };
    const move = (e: TouchEvent) => {
      if (from === null) return;
      px = Math.max(0, e.touches[0]!.clientY - from);
      setPull(px > 8 ? { state: 'pulling', px } : { state: 'idle' });
    };
    const end = () => {
      if (from === null) return;
      from = null;
      if (px < PULL_PX) return setPull({ state: 'idle' });
      busy = true;
      setPull({ state: 'refreshing' });
      onRefresh().catch((error) => console.warn('Refresh failed:', error)).finally(() => {
        busy = false;
        setPull({ state: 'idle' });
      });
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [root, enabled, onRefresh]);

  return pull;
}
