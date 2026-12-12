import { useEffect, useRef } from 'react';

/**
 * Calls `tick` immediately, then again after `intervalMs()` each time —
 * the interval is re-evaluated per tick so callers can poll fast while work
 * is in flight and slowly once everything is terminal. Pauses entirely
 * while the tab is hidden and fires immediately when it becomes visible.
 */
export function usePolling(tick: () => Promise<void> | void, intervalMs: () => number, deps: unknown[] = []) {
  const tickRef = useRef(tick);
  const intervalRef = useRef(intervalMs);
  tickRef.current = tick;
  intervalRef.current = intervalMs;

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;

    const schedule = () => {
      window.clearTimeout(timer);
      if (cancelled || document.hidden) return;
      timer = window.setTimeout(run, intervalRef.current());
    };
    const run = async () => {
      if (cancelled || document.hidden) return;
      try {
        await tickRef.current();
      } finally {
        schedule();
      }
    };
    const onVisibility = () => {
      if (!document.hidden) run();
      else window.clearTimeout(timer);
    };

    run();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, deps);
}
