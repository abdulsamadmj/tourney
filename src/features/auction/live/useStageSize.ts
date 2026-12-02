import { useEffect, useState, type RefObject } from 'react';

export type StageSizeClass = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface StageSize {
  /**
   * The smaller of the width class and the height class, so a landscape phone (844x390) is `xs`
   * and a short laptop (1280x720) is `lg`. See README "Responsive rules".
   */
  size: StageSizeClass;
  orientation: 'portrait' | 'landscape';
  /** height < 560 (landscape phones, split screens): drop vertical extras first. */
  short: boolean;
  width: number;
  height: number;
}

const ORDER: StageSizeClass[] = ['xs', 'sm', 'md', 'lg', 'xl'];

/** Width breakpoints: xs < 420 ≤ sm < 700 ≤ md < 1000 ≤ lg < 1600 ≤ xl. */
export const STAGE_WIDTH_BREAKS = [420, 700, 1000, 1600] as const;
/** Height breakpoints: xs < 420 ≤ sm < 560 ≤ md < 700 ≤ lg < 1000 ≤ xl. */
export const STAGE_HEIGHT_BREAKS = [420, 560, 700, 1000] as const;
export const SHORT_HEIGHT = 560;

const classFor = (v: number, breaks: readonly number[]) => {
  let i = 0;
  while (i < breaks.length && v >= breaks[i]) i++;
  return i;
};

/** Pure size classification (exported for tests and non-React code). */
export function stageSizeOf(width: number, height: number): StageSize {
  const idx = Math.min(classFor(width, STAGE_WIDTH_BREAKS), classFor(height, STAGE_HEIGHT_BREAKS));
  return {
    size: ORDER[idx],
    orientation: width >= height ? 'landscape' : 'portrait',
    short: height < SHORT_HEIGHT,
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Compare size classes: `atLeast(s.size, 'md')`. */
export const atLeast = (size: StageSizeClass, min: StageSizeClass) => ORDER.indexOf(size) >= ORDER.indexOf(min);

function viewport(): [number, number] {
  if (typeof window === 'undefined') return [1280, 720];
  return [window.innerWidth, window.innerHeight];
}

/**
 * Size class of the stage. Measures the viewport by default (the live screen is full-viewport);
 * pass a ref to measure an element instead (e.g. a contained console panel).
 *
 *   const { size, short, orientation } = useStageSize();
 *   {atLeast(size, 'md') && !short && <Purses />}
 */
export function useStageSize(ref?: RefObject<HTMLElement | null>): StageSize {
  const [s, setS] = useState<StageSize>(() => stageSizeOf(...viewport()));

  useEffect(() => {
    const update = (w: number, h: number) =>
      setS(prev => {
        const next = stageSizeOf(w, h);
        return prev.width === next.width && prev.height === next.height ? prev : next;
      });
    const el = ref?.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(entries => {
        const r = entries[0]?.contentRect;
        if (r) update(r.width, r.height);
      });
      ro.observe(el);
      const r = el.getBoundingClientRect();
      update(r.width, r.height);
      return () => ro.disconnect();
    }
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => update(...viewport()));
    };
    onResize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [ref]);

  return s;
}
