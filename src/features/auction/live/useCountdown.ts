import { useEffect, useState } from 'react';

/**
 * rAF-driven countdown (spec 0.3: timers render from requestAnimationFrame).
 * Pass `live.timerEndsAt`; returns fractional seconds left (≥ 0) or null when no timer.
 * Re-renders every frame while running, so use it in a small leaf component, not the whole Stage.
 */
export function useCountdown(endsAt: number | null): number | null {
  const [left, setLeft] = useState<number | null>(() =>
    endsAt == null ? null : Math.max(0, (endsAt - Date.now()) / 1000)
  );
  useEffect(() => {
    if (endsAt == null) {
      setLeft(null);
      return;
    }
    let raf = 0;
    const tick = () => {
      const s = Math.max(0, (endsAt - Date.now()) / 1000);
      setLeft(s);
      if (s > 0) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [endsAt]);
  return left;
}
