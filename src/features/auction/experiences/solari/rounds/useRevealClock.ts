import { useEffect, useState } from 'react';
import { revealBeats, revealElapsed, type RevealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';

/**
 * The squad reveal clock on the shared timeline (rounds/timing.ts): `t` = ms since the reveal
 * started (server step_at), advanced at each beat; `mountT` = where this viewer joined (late
 * joiners land mid-sequence or on the end state). Also holds the deploy-reload busy flag.
 */
export function useRevealClock(startedAt: number, plan: RevealPlan, busyKey: string): { t: number; mountT: number } {
  const [clock, setClock] = useState(() => {
    const t = revealElapsed(startedAt, Date.now());
    return { t, mountT: t, startedAt };
  });
  useEffect(() => {
    const t0 = revealElapsed(startedAt, Date.now());
    const anchor = performance.now() - t0;
    setClock({ t: t0, mountT: t0, startedAt });
    const timers = revealBeats(plan, t0).map(b =>
      window.setTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, b) } : c)), b - (performance.now() - anchor))
    );
    return () => timers.forEach(x => window.clearTimeout(x));
  }, [startedAt, plan]);

  const busy = clock.t < plan.settled;
  useEffect(() => {
    setRoundsBusy(busyKey, busy);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, busy]);

  return { t: clock.t, mountT: clock.mountT };
}
