/**
 * Keyframes of a slide's entrance, for the video export. The slide is rendered animated in the
 * page's offscreen export host; its CSS animations are paused and seeked with the Web Animations
 * API (Element.getAnimations), and a few moments are rasterized through export.ts (one full clone,
 * then only the animated properties are copied per frame). A skin animated from JavaScript reads
 * the frame clock instead (frameClock.ts) and is re-rendered at each moment. The final keyframe is
 * the still slide (what the PNG export saves).
 *
 * Keyframes are captured lazily in order and can be released, so the encoder can run while later
 * ones are still being captured and at most a few 1080x1920 bitmaps are held at once.
 */
import { SlideSnapshotter } from '../export';
import { waitForAssets } from '../assets';
import { captureTimes, entranceMs } from './schedule';

export interface FrameHost {
  /**
   * Renders the slide in the offscreen host at 1:1: animated (`still: false`, the frame clock at
   * `clock` ms for JS-driven skins) or still. Resolves with the slide node once it is laid out.
   * Calls with `still: false` reuse the same DOM, so CSS animations keep running between them.
   */
  render(mode: { still: boolean; clock: number | null }): Promise<HTMLElement>;
  /** Whether the skin read the frame clock since the first render, and until when it animates. */
  probe(): { used: boolean; until: number };
}

export interface Keyframes {
  /** Slide time (ms) of each keyframe; the last is the still, shown from then on. */
  times: number[];
  /** Keyframe `k` (captured on demand, in order). */
  get(k: number): Promise<HTMLCanvasElement>;
  /** Frees keyframe `k` (it is not needed any more). */
  release(k: number): void;
  /** Keyframes captured so far. */
  captured(): number;
  /** Time spent so far (ms): re-rendering the slide, cloning / syncing styles, rasterizing. */
  timings: { render: number; clone: number; raster: number };
}

const animationsOf = (node: HTMLElement): Animation[] => (typeof node.getAnimations === 'function' ? node.getAnimations({ subtree: true }) : []);

const isLoop = (a: Animation) => a.effect?.getComputedTiming().iterations === Infinity;

function seek(anims: Animation[], initial: Set<Animation>, t: number) {
  for (const a of anims) {
    try {
      a.pause();
      // Animations started after the first render (a JS-driven skin's flips) stay where they are.
      // Loops (tickers, pulses) stay at their start: keyframes are crossfaded, and a ticker that
      // moved between two of them would show twice.
      if (initial.has(a)) a.currentTime = isLoop(a) ? 0 : t;
    } catch {
      /* a finished or idle animation */
    }
  }
}

export async function prepareKeyframes(host: FrameHost): Promise<Keyframes> {
  let node = await host.render({ still: false, clock: 0 });
  await waitForAssets(node);
  let anims = animationsOf(node);
  const probe = host.probe();
  const entrance = entranceMs(
    anims.map(a => {
      const end = a.effect?.getComputedTiming().endTime;
      return typeof end === 'number' ? end : null;
    }),
    probe.used ? probe.until : 0,
  );
  const entranceTimes = captureTimes(entrance);
  const times = [...entranceTimes, entranceTimes.length ? entrance : 0];
  const initial = new Set(anims);
  seek(anims, initial, 0);

  let snap: SlideSnapshotter | null = null;
  const frames = new Map<number, HTMLCanvasElement>();
  let next = 0;
  let chain: Promise<unknown> = Promise.resolve();

  const timings = { render: 0, clone: 0, raster: 0 };
  const timed = async <T,>(key: keyof typeof timings, work: () => Promise<T> | T): Promise<T> => {
    const s = performance.now();
    try {
      return await work();
    } finally {
      timings[key] += performance.now() - s;
    }
  };

  const captureOne = async (k: number): Promise<HTMLCanvasElement> => {
    if (k < entranceTimes.length) {
      const t = entranceTimes[k];
      if (probe.used) {
        node = await timed('render', () => host.render({ still: false, clock: t }));
        anims = animationsOf(node);
      }
      seek(anims, initial, t);
      await timed('clone', async () => {
        if (!snap || snap.node !== node) {
          snap?.close();
          snap = await SlideSnapshotter.open(node);
          if (probe.used) await snap.refreshChanged(); // starts watching the re-renders
        } else if (probe.used) {
          await snap.refreshChanged();
          if (!snap.sync(anims)) await snap.refresh();
        } else if (!snap.sync(anims)) await snap.refresh();
      });
      return timed('raster', () => snap!.canvas());
    }
    // the final still: what the PNG export renders
    snap?.close();
    const still = await timed('render', () => host.render({ still: true, clock: null }));
    const s = await timed('clone', () => SlideSnapshotter.open(still));
    return timed('raster', () => s.canvas());
  };

  return {
    times,
    timings,
    captured: () => next,
    get(k) {
      const have = frames.get(k);
      if (have) return Promise.resolve(have);
      if (k < next) return Promise.reject(new Error(`keyframe ${k} was released`));
      // capture in order up to k (one capture at a time)
      const run = chain.then(async () => {
        while (next <= k) {
          const i = next;
          frames.set(i, await captureOne(i));
          next++;
        }
        return frames.get(k)!;
      });
      chain = run.catch(() => undefined);
      return run;
    },
    release(k) {
      const c = frames.get(k);
      if (c) {
        c.width = 0; // frees the backing store now (iOS keeps canvases around otherwise)
        frames.delete(k);
      }
    },
  };
}
