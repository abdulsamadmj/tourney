import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { LiveAuctionState } from '@/features/auction/live/types';
import type { AuctionIntensityStore } from '@/features/auction/live/useAuctionIntensity';
import type { ClipManifest } from '@/lib/commentary/types';
import type { CommentaryRuntime, CommentaryManifestView, CommentaryPort } from '@/lib/commentary/runtime';
import { announcerEngine } from './engine';
import { DEMO_NARRATION_BASE } from './library/demo';

/** How often the commentary clock runs (countdown calls, quiet-moment storylines, reveals). */
const TICK_MS = 200;

/**
 * Malayalam commentary (docs/design/MALAYALAM_COMMENTARY.md): while the engine's provider is the
 * clip library (Malayalam wanted, manifest loaded and switched on), a CommentaryRuntime narrates
 * the live auction through `engine.sayCommentary` (the narrator's kinds, delays and no-backlog
 * rules), with the roster spelt as the clips were rendered (`manifest.spoken`), and keeps the clip
 * prefetch on what is likely next. Called by `useAnnouncer`, which then says no English line.
 * Does nothing while Malayalam commentary is not active.
 */
export function useCommentary(live: LiveAuctionState, intensity: AuctionIntensityStore | null | undefined) {
  const engine = announcerEngine();
  const active = useSyncExternalStore(engine.subscribe, () => engine.getSnapshot().commentary.active, () => false);
  const liveRef = useRef(live);
  liveRef.current = live;
  const runtime = useRef<CommentaryRuntime | null>(null);

  useEffect(() => {
    if (!active) return;
    let seen: ClipManifest | null = null;
    let view: CommentaryManifestView | null = null;
    const port: CommentaryPort = {
      now: () => Date.now(),
      say: (line, o) => engine.sayCommentary(line, o),
      prefetch: lines => engine.prefetchCommentary(lines),
      manifest: () => {
        const m = engine.commentaryManifest();
        if (m !== seen) {
          seen = m;
          view = m ? { spoken: m.spoken ?? null, has: (ref, text) => engine.commentaryHas(ref, text) } : null;
        }
        return view;
      },
    };
    // The brain (phrasebook, story, director) is its own chunk: loaded only for Malayalam.
    let cancelled = false;
    let id = 0;
    let rt: CommentaryRuntime | null = null;
    void import('@/lib/commentary/runtime').then(m => {
      if (cancelled) return;
      // The demo's bundle is a small inventory (sync.ts --demo): speak only what was rendered.
      rt = new m.CommentaryRuntime(port, { intensity: intensity ?? null, onlyRendered: !!DEMO_NARRATION_BASE });
      runtime.current = rt;
      rt.update(liveRef.current);
      id = window.setInterval(() => rt?.tick(liveRef.current), TICK_MS);
    });
    return () => {
      cancelled = true;
      window.clearInterval(id);
      rt?.dispose();
      if (runtime.current === rt) runtime.current = null;
    };
  }, [active, intensity, engine]);

  useEffect(() => {
    runtime.current?.update(live);
  }, [live]);
}
