/**
 * Frame clock for the video export (video/capture.ts). Most skins animate their entrance with CSS
 * animations, which the export seeks through the Web Animations API. A skin whose entrance is
 * driven from JavaScript instead (a clock in state, e.g. Solari's flaps) reads this context: while
 * a video keyframe is captured it holds a fixed slide time in ms, so the skin renders that moment
 * and must not tick on its own. Outside the export there is no provider and the value is null.
 *
 * A skin that reads the clock also says how long its animation runs (`until`), so the export knows
 * how much of the entrance to capture.
 */
import { createContext, useContext } from 'react';

export interface WrappedFrameClock {
  /** Slide time to render, ms since the slide appeared; null when the export renders no fixed frame. */
  t: number | null;
  /** Filled in by skins that read the clock (the export resets it before each render). */
  probe: { used: boolean; until: number };
}

export const WrappedFrameClockContext = createContext<WrappedFrameClock | null>(null);

/**
 * For JS-driven skins: the fixed slide time of the frame being exported (ms), or null when the
 * slide is shown normally (then tick your own clock). `until`: when the skin's animation is done.
 */
export function useWrappedFrameClock(until: number): number | null {
  const ctx = useContext(WrappedFrameClockContext);
  if (!ctx) return null;
  ctx.probe.used = true;
  ctx.probe.until = Math.max(ctx.probe.until, until);
  return ctx.t;
}
