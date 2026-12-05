import { useEffect, useState } from 'react';
import { revealBeats, revealElapsed, type RevealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/**
 * The squad reveal clock on the shared timeline (rounds/timing.ts): `t` = ms since the reveal
 * started (server step_at), advanced at each beat; `mountT` = where this viewer joined (late
 * joiners land mid-sequence or on the end state). Also holds the deploy-reload busy flag.
 */
export function useRevealClock(startedAt: number, plan: RevealPlan, busyKey: string): { t: number; mountT: number } {
  const [clock, setClock] = useState(() => {
    const t = revealElapsed(startedAt, stageNow());
    return { t, mountT: t, startedAt };
  });
  useEffect(() => {
    const t0 = revealElapsed(startedAt, stageNow());
    const anchor = stagePerfNow() - t0;
    setClock({ t: t0, mountT: t0, startedAt });
    const timers = revealBeats(plan, t0).map(b =>
      stageTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, b) } : c)), b - (stagePerfNow() - anchor))
    );
    return () => timers.forEach(x => stageClearTimeout(x));
  }, [startedAt, plan]);

  const busy = clock.t < plan.settled;
  useEffect(() => {
    setRoundsBusy(busyKey, busy);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, busy]);

  return { t: clock.t, mountT: clock.mountT };
}
