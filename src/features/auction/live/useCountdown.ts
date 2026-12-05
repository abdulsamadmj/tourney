import { useEffect, useState } from 'react';
import { stageSecondsLeft, useStageClock } from './stageClock';

/**
 * rAF-driven countdown (spec 0.3: timers render from requestAnimationFrame).
 * Pass `live.timerEndsAt`; returns fractional seconds left (≥ 0) or null when no timer.
 * Re-renders every frame while running, so use it in a small leaf component, not the whole Stage.
 * Follows the stage clock (./stageClock): the replay's speed, and frozen while it is paused.
 */
export function useCountdown(endsAt: number | null): number | null {
  const clock = useStageClock();
  const [left, setLeft] = useState<number | null>(() => (endsAt == null ? null : stageSecondsLeft(endsAt, clock)));
  useEffect(() => {
    if (endsAt == null) {
      setLeft(null);
      return;
    }
    let raf = 0;
    const tick = () => {
      const s = stageSecondsLeft(endsAt, clock);
      setLeft(s);
      if (s > 0 && clock.frozenAt == null) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [endsAt, clock]);
  return left;
}
