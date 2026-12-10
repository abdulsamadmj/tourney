import { useCallback, useMemo, useRef, useState } from 'react';
import type { TournamentLive } from '@/lib/tournament/format/contract';
import { stageNow } from '@/features/auction/live/stageClock';
import { FIXTURES_CUE_MAX_AGE_MS, fixturesCue, type FixturesCue } from './FixturesRevealModel';
import { CLIP, clipState, useClipGo } from '@/features/matchday/live/clip';

/**
 * The fixtures reveal TournamentStage should play now, if any (FixturesRevealModel fixturesCue):
 * every screen gets the same start, so a reloaded or late screen joins at the same beat. While
 * `blocked` (the draw's last reveals still playing) nothing plays, and a reveal that came in
 * meanwhile starts when they are over. `done(key)` once it has played (it never comes back on this
 * screen; a replay is a new key).
 */
export function useFixturesRevealCue(
  live: Pick<TournamentLive, 'loading' | 'flow' | 'matches'>,
  blocked: boolean,
): { cue: FixturesCue | null; done: (key: string) => void } {
  const raw = useMemo(() => (live.loading ? null : fixturesCue(live.flow, live.matches)), [live.loading, live.flow, live.matches]);
  const [doneKeys, setDoneKeys] = useState<ReadonlySet<string>>(() => new Set());
  // When the draw's queued reveals finished (render-time bookkeeping: idempotent).
  const drainedAt = useRef<number | null>(null);
  const wasBlocked = useRef(blocked);
  if (wasBlocked.current !== blocked) {
    if (!blocked) drainedAt.current = stageNow();
    wasBlocked.current = blocked;
  }
  const done = useCallback((key: string) => {
    if (CLIP) clipState({ state: 'done' });
    setDoneKeys(s => (s.has(key) ? s : new Set([...s, key])));
  }, []);
  // Clip mode (the WhatsApp recorder): the knockout reveal from its start, when the recorder says go;
  // other clips play no reveal.
  const go = useClipGo();
  if (CLIP) {
    if (CLIP.type !== 'stage' || CLIP.stage !== 'knockout' || go === null || !raw || doneKeys.has(raw.key)) return { cue: null, done };
    return { cue: { ...raw, startedAt: go }, done };
  }
  if (!raw || blocked || doneKeys.has(raw.key)) return { cue: null, done };
  const startedAt = Math.max(raw.startedAt, drainedAt.current ?? 0);
  if (stageNow() - startedAt > FIXTURES_CUE_MAX_AGE_MS) return { cue: null, done };
  return { cue: startedAt === raw.startedAt ? raw : { ...raw, startedAt }, done };
}
