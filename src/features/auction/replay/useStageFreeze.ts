import { useEffect, useLayoutEffect } from 'react';
import { MotionGlobalConfig, processFrame } from 'motion/react';
import { sfxEngine } from '@/lib/sfx';
import { isStageFrozen, resetStageTime, stagePerfNow, subscribeStageTime } from '../live/stageClock';

/** Animations on the stage that CSS can't pause (transitions, WAAPI), outside the replay's own chrome. */
function stageAnimations(): Animation[] {
  const root = document.querySelector('[data-screen="live-auction"]');
  if (!root || typeof root.getAnimations !== 'function') return [];
  return root.getAnimations({ subtree: true }).filter(a => {
    if (typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation) return false; // the [data-paused] CSS rule holds these
    const el = (a.effect as KeyframeEffect | null)?.target as Element | null | undefined;
    return !el?.closest?.('[data-replay-controls],[data-replay-start],[data-chrome]');
  });
}

/**
 * While the replay holds the stage frozen (stage time, ../live/stageClock), freeze what stage time
 * can't reach by itself:
 *  - Motion (motion/react) animations: Motion runs on a manual clock fed from stage time for as
 *    long as the replay is open, so overlay springs / tweens / exits hold mid-flight;
 *  - CSS transitions and WAAPI animations on the stage are paused and resumed (CSS animations are
 *    paused by the `[data-paused]` rule on the stage root, src/index.css);
 *  - content that appears while frozen (a photo or badge that finishes loading, a skipped overlay
 *    leaving) is drawn in its final state, not held on the first frame of its entrance: Motion
 *    animations started while frozen are instant, and finite CSS animations on added nodes finish;
 *  - sound: the SFX AudioContext is suspended (fanfares and the narrator's audio hold mid-sound),
 *    and the browser voice (speechSynthesis) is paused.
 * Restores everything (and plain wall-clock stage time) on unmount.
 */
export function useStageFreeze() {
  // Motion on stage time. Set before the overlays' animations start (they start on events).
  useLayoutEffect(() => {
    const prev = MotionGlobalConfig.useManualTiming;
    MotionGlobalConfig.useManualTiming = true;
    let raf = 0;
    const step = () => {
      processFrame(stagePerfNow());
      raf = requestAnimationFrame(step);
    };
    step();
    return () => {
      cancelAnimationFrame(raf);
      MotionGlobalConfig.useManualTiming = prev;
    };
  }, []);

  useEffect(() => {
    let held: Animation[] = [];
    const speech = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    const sync = () => {
      const frozen = isStageFrozen();
      sfxEngine().hold(frozen);
      MotionGlobalConfig.instantAnimations = frozen;
      if (frozen) {
        held = stageAnimations().filter(a => a.playState === 'running');
        held.forEach(a => a.pause());
        if (speech?.speaking) speech.pause();
      } else {
        held.forEach(a => {
          if (a.playState === 'paused') a.play();
        });
        held = [];
        if (speech?.paused) speech.resume();
      }
    };
    sync();
    const un = subscribeStageTime(sync);
    // Nodes added while frozen: finish their (finite) CSS entrance animations.
    const root = document.querySelector('[data-screen="live-auction"]');
    const mo =
      root && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(records => {
            if (!isStageFrozen()) return;
            for (const r of records) {
              r.addedNodes.forEach(n => {
                if (!(n instanceof Element) || n.closest('[data-replay-controls],[data-replay-start],[data-chrome]')) return;
                n.getAnimations({ subtree: true }).forEach(a => {
                  const it = a.effect?.getComputedTiming().iterations;
                  try {
                    if (typeof it === 'number' && Number.isFinite(it)) a.finish();
                  } catch {
                    /* no finite end (playbackRate 0): leave it */
                  }
                });
              });
            }
          })
        : null;
    if (root) mo?.observe(root, { childList: true, subtree: true });
    return () => {
      un();
      mo?.disconnect();
      MotionGlobalConfig.instantAnimations = false;
      held.forEach(a => a.playState === 'paused' && a.play());
      sfxEngine().hold(false);
      if (speech?.paused) speech.resume();
      resetStageTime();
    };
  }, []);
}
