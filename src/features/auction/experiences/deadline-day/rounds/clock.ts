/**
 * Clocks for the Deadline Day rounds visuals: the pack beats (rounds/timing packPlan) with the
 * deadline countdown inside the charge beat, and the squad reveal clock (rounds/timing
 * revealPlan) so every screen lands each card at the same moment and late joiners land mid-way.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { packPlan, PACK_STEPS, revealBeats, revealElapsed, type PackPlan, type PackStep, type RevealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/** Seconds on the deadline clock at `t` ms into a pack: 3 → 0 across the charge beat, 0 from `position`. */
export function countdownAt(plan: PackPlan, t: number, from = 3): number {
  if (t < plan.at.charge) return from;
  if (t >= plan.at.position) return 0;
  const span = plan.at.position - plan.at.charge;
  return Math.max(1, from - Math.floor(((t - plan.at.charge) / span) * from));
}

/** Pack beats, the countdown and onDone (plan.end); marks the screen busy while it plays. */
export function usePackClock(key: string, reduced: boolean, onDone?: () => void) {
  const plan = useMemo(() => packPlan(reduced), [reduced]);
  const [step, setStep] = useState<PackStep>('drop');
  const [count, setCount] = useState(3);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    const busy = `po:${key}`;
    setRoundsBusy(busy, true);
    setStep('drop');
    setCount(3);
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    const span = plan.at.position - plan.at.charge;
    for (const n of [2, 1, 0]) {
      const at = n === 0 ? plan.at.position : plan.at.charge + (span * (3 - n)) / 3;
      timers.push(stageTimeout(() => setCount(n), at));
    }
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 380));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(busy, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(busy, false);
    };
  }, [key, plan]);
  return { step, count, leaving, plan };
}

/** `t` = ms since the reveal started (advanced at each beat); `mountT` = where this viewer came in. */
export function useRevealClock(startedAt: number, plan: RevealPlan) {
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
  return clock;
}
