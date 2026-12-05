/**
 * Clocks for the Matchday Press rounds visuals: the pack beats (rounds/timing packPlan) and the
 * squad reveal clock (rounds/timing revealPlan), so every screen lands each sticker at the same
 * moment and late joiners land mid-sequence.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { packPlan, PACK_STEPS, revealBeats, revealElapsed, type PackStep, type RevealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/** Pack beats and onDone (plan.end); marks the screen busy while it plays. */
export function usePackClock(key: string, reduced: boolean, onDone?: () => void) {
  const plan = useMemo(() => packPlan(reduced), [reduced]);
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    const busy = `po:${key}`;
    setRoundsBusy(busy, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 420));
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
  return { step, leaving, plan };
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

/** Shirt-style numbering for the typeset team sheet: starters 1..n in reveal order, the bench after. */
export function sheetNumbers<T>(order: readonly T[]): Map<T, number> {
  return new Map(order.map((m, i) => [m, i + 1]));
}

/** Stable small tilt (degrees) for a sticker pressed into slot `i`: stickers are never quite straight. */
export function stickerTilt(i: number): number {
  const x = Math.sin(i * 91.7 + 13.1) * 43758.5453;
  const r = x - Math.floor(x);
  return Math.round((r - 0.5) * 50) / 10;
}

/**
 * A headline in one or two decks: names over 10 letters with two or more words split at the word
 * break that balances the decks best ("Neon Strikers FC" → "Neon" / "Strikers FC").
 */
export function splitDecks(text: string): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || text.trim().length <= 10) return [text.trim()];
  let best = 1;
  let bestW = Infinity;
  for (let k = 1; k < words.length; k++) {
    const w = Math.max(words.slice(0, k).join(' ').length, words.slice(k).join(' ').length);
    if (w < bestW) {
      bestW = w;
      best = k;
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}
