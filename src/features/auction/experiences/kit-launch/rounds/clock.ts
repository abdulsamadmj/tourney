import { useEffect, useState } from 'react';
import { packPlan, PACK_STEPS, revealBeats, revealElapsed, type PackStep, type RevealPlan } from '@/features/auction/rounds/timing';
import { setRoundsBusy } from '@/features/auction/rounds/busy';

export interface RevealClock {
  /** ms since the reveal started, advanced at each beat of the shared plan. */
  t: number;
  /** `t` when this viewer arrived (late joiners land mid-sequence). */
  mountT: number;
  startedAt: number;
  /** performance.now() of the reveal's t = 0 on this screen (for frame-exact flights). */
  anchor: number;
}

/** The squad reveal clock on the shared timeline (rounds/timing.ts): same beats on every screen. */
export function useRevealClock(startedAt: number, plan: RevealPlan): RevealClock {
  const [clock, setClock] = useState<RevealClock>(() => {
    const t = revealElapsed(startedAt, Date.now());
    return { t, mountT: t, startedAt, anchor: performance.now() - t };
  });
  useEffect(() => {
    const t0 = revealElapsed(startedAt, Date.now());
    const anchor = performance.now() - t0;
    setClock({ t: t0, mountT: t0, startedAt, anchor });
    const timers = revealBeats(plan, t0).map(b =>
      window.setTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, b) } : c)), b - (performance.now() - anchor))
    );
    return () => timers.forEach(x => window.clearTimeout(x));
  }, [startedAt, plan]);
  return clock;
}

/** Marks the reveal busy (no deploy reload) until it settles. */
export function useRevealBusy(key: string, t: number, settled: number) {
  useEffect(() => {
    setRoundsBusy(key, t < settled);
    return () => setRoundsBusy(key, false);
  }, [key, t, settled]);
}

/**
 * The pack-opening clock (rounds/timing.ts packPlan): the current beat, a `leaving` flag 380ms
 * before the end, onDone at the end. Marks the rounds busy while it plays.
 */
export function usePackClock(key: string, reduced: boolean, onDone: (() => void) | undefined): { step: PackStep; leaving: boolean } {
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const [doneRef] = useState(() => ({ current: onDone }));
  doneRef.current = onDone;
  useEffect(() => {
    const plan = packPlan(reduced);
    setRoundsBusy(`po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => window.setTimeout(() => setStep(s), plan.at[s]));
    timers.push(window.setTimeout(() => setLeaving(true), plan.end - 380));
    timers.push(
      window.setTimeout(() => {
        setRoundsBusy(`po:${key}`, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => window.clearTimeout(t));
      setRoundsBusy(`po:${key}`, false);
    };
  }, [key, reduced, doneRef]);
  return { step, leaving };
}

/** Asset URL under the app base. */
export const assetUrl = (path: string) => `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}${path}`;

/** Warm the browser cache for photos that will appear later in a show. */
export function usePreloadPhotos(urls: (string | null | undefined)[]) {
  const key = urls.filter(Boolean).join('|');
  useEffect(() => {
    const imgs = key
      .split('|')
      .filter(Boolean)
      .map(u => {
        const img = new Image();
        img.decoding = 'async';
        img.src = u;
        return img;
      });
    return () => {
      imgs.length = 0;
    };
  }, [key]);
}
