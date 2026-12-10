import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import type { LiveMatch, LiveStatus } from '@/lib/matchday/contract';
import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { emitNarration } from '@/lib/announcer/matchNarration';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { useTheme } from '@/theme/ThemeProvider';
import { MatchMoment, type MomentItem } from './MatchMoment';
import { preloadMatchSamples } from './sfx';
import { CLIP, clipState, useClipGo } from './clip';
import { detectNewMatchEvents, detectStatusChanges, isMajorMoment, momentKindOf, orderLiveMatches, type FreshEvent, type MomentKind, type PlayersById } from './model';

/** Waiting moments beyond this are dropped, small ones first (a burst of logging never backs up). */
export const MAX_QUEUE = 6;
/** A status change and its event within this window are one moment. */
const SAME_MOMENT_MS = 30_000;

const STATUS_KIND: Partial<Record<LiveStatus, MomentKind>> = { live: 'kickoff', half_time: 'half_time', completed: 'full_time' };
const EVENT_FOR_STATUS: Partial<Record<MomentKind, string>> = { kickoff: 'kickoff', half_time: 'half_time', full_time: 'full_time' };

/**
 * Add moments to the queue: a big one drops the small ones still waiting (and cuts a small one
 * playing); the queue is capped (small ones go first). Pure, unit tested.
 */
export function enqueueMoments(queue: MomentItem[], add: MomentItem[]): MomentItem[] {
  let out = queue;
  for (const it of add) {
    if (out.some(x => x.key === it.key)) continue;
    if (isMajorMoment(it.kind)) {
      out = out.filter((x, i) => i === 0 || isMajorMoment(x.kind));
      if (out[0] && !isMajorMoment(out[0].kind) && !out[0].cut) out = [{ ...out[0], cut: true }, ...out.slice(1)];
    }
    out = [...out, it];
  }
  while (out.length > MAX_QUEUE + 1) {
    const i = out.findIndex((x, k) => k > 0 && !isMajorMoment(x.kind));
    out = out.filter((_, k) => k !== (i > 0 ? i : 1));
  }
  return out;
}

/** What the moment queue remembers between snapshots. */
export interface MomentMemory {
  /** Event keys seen (null before the first snapshot). */
  seen: Set<string> | null;
  statuses: Record<string, LiveStatus> | null;
  /** `match:kind:period` -> when a kick-off / half time / full time moment was queued (event or status). */
  recent: Map<string, number>;
}

export const newMomentMemory = (): MomentMemory => ({ seen: null, statuses: null, recent: new Map() });

/**
 * The moments a new snapshot adds (pure, unit tested): one per new event, and one per status change
 * that came without its event (a kick-off, half time or full time is one moment per period,
 * whichever of its event and its status arrives first). The first snapshot only records.
 */
export function planMoments(mem: MomentMemory, matches: LiveMatch[], now = Date.now()): { memory: MomentMemory; add: MomentItem[] } {
  const first = mem.seen === null;
  const { seen, fresh } = detectNewMatchEvents(mem.seen, matches, now);
  const st = detectStatusChanges(mem.statuses, matches);
  const recent = new Map(mem.recent);
  const memory: MomentMemory = { seen, statuses: st.next, recent };
  if (first) return { memory, add: [] };
  const add: MomentItem[] = [];
  // Keyed by period too: the second half's kick-off is its own moment even soon after the first.
  const key = (matchId: string, kind: MomentKind, period: number | null | undefined) => `${matchId}:${kind}:${period ?? ''}`;
  const claim = (matchId: string, kind: MomentKind, period: number | null | undefined) => {
    const k = key(matchId, kind, period);
    if (now - (recent.get(k) ?? -Infinity) < SAME_MOMENT_MS) return false;
    recent.set(k, now);
    return true;
  };
  for (const f of fresh as FreshEvent[]) {
    const kind = momentKindOf(f.event.kind);
    if (!kind) continue;
    if (EVENT_FOR_STATUS[kind] && !claim(f.match.match_id, kind, f.event.period)) continue;
    add.push({ key: f.key, kind, match: f.match, event: f.event, status: null });
  }
  for (const c of st.changes) {
    // Back from half time is the second half's kick-off; a match first seen live is a kick-off.
    const kind = STATUS_KIND[c.to];
    if (!kind || !claim(c.match.match_id, kind, c.match.clock?.period)) continue;
    add.push({ key: `status:${c.match.match_id}:${c.to}:${c.match.clock?.period ?? ''}`, kind, match: c.match, event: null, status: c.to });
  }
  return { memory, add };
}

/**
 * Watches the live matches for new events (by id; the first snapshot is only marked seen, so a
 * reload never replays) and for status changes that came without their event, and queues one
 * moment per change (planMoments). The head plays; each moment is narrated as it starts (emitNarration).
 */
export function useMatchMomentQueue(loading: boolean, matches: LiveMatch[] | null) {
  const mem = useRef<MomentMemory>(newMomentMemory());
  const [queue, setQueue] = useState<MomentItem[]>([]);

  // Clip mode (clip.ts): only the requested event's moment, once the recorder says go.
  const go = useClipGo();
  const clipDone = useRef(false);
  useEffect(() => {
    if (CLIP?.type !== 'event' || loading || !matches) return;
    const req = CLIP;
    const m = matches.find(x => x.match_id === req.matchId);
    const e = m?.events.find(x => x.id === req.eventId);
    const kind = e ? momentKindOf(e.kind) : null;
    if (!m || !e || !kind) return clipState({ state: 'missing' });
    if (go === null) return clipState({ state: 'ready' });
    if (clipDone.current) return;
    clipDone.current = true;
    setQueue([{ key: `${m.match_id}:${e.id}`, kind, match: m, event: e, status: null }]);
  }, [loading, matches, go]);

  useEffect(() => {
    if (CLIP || loading || !matches) return;
    const { memory, add } = planMoments(mem.current, matches);
    mem.current = memory;
    // An event undone by the referee before its moment played: dropped (cut if playing).
    const present = new Set(matches.flatMap(m => m.events.map(e => `${m.match_id}:${e.id}`)));
    const known = new Set(matches.map(m => m.match_id));
    const gone = (x: MomentItem) => !!x.event && known.has(x.match.match_id) && !present.has(x.key);
    setQueue(q => {
      let out = q.some(gone) ? q.flatMap((x, i) => (gone(x) ? (i === 0 ? [{ ...x, cut: true }] : []) : [x])) : q;
      if (add.length) out = enqueueMoments(out, add);
      return out;
    });
  }, [loading, matches]);

  const shift = useCallback((key: string) => setQueue(q => q.filter(x => x.key !== key)), []);
  return { queue, shift };
}

export interface LiveMatchLayerOptions {
  variant: 'stage' | 'phone';
  /** The live match feed (useLiveMatchFeed); undefined = not wired: no live board, no moments. */
  liveMatches?: LiveMatch[] | null;
  loading: boolean;
  teamsById: TeamsById;
  players?: PlayersById;
  myTeamId?: string | null;
  reducedMotion: boolean;
  visuals: Required<TournamentVisuals>;
}

/**
 * The live match layer of the tournament dashboard (TournamentStage): the live match board when a
 * match is on (null otherwise: the stage board shows) and the moment overlay for each new event.
 */
export function useLiveMatchLayer(o: LiveMatchLayerOptions): { board: React.ReactNode | null; overlay: React.ReactNode | null } {
  const matches = o.liveMatches ?? null;
  const { queue, shift } = useMatchMomentQueue(o.loading, matches);
  const head = queue[0] ?? null;
  const players = o.players ?? {};

  // The moments' recordings (whistle, crowd, the theme's goal accent): fetched while a match is on.
  const theme = useTheme().themeId;
  const anyLive = !!matches?.length;
  useEffect(() => {
    if (anyLive) preloadMatchSamples(theme);
  }, [anyLive, theme]);

  // Narrate each moment as it starts (once per moment; the narrator claims it).
  const headKey = head?.key ?? null;
  useEffect(() => {
    if (!head) return;
    if (head.event) emitNarration({ kind: 'match_event', match: head.match, event: head.event });
    else if (head.status) emitNarration({ kind: 'match_status', match: head.match, status: head.status });
  }, [headKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!matches) return { board: null, overlay: null };
  const ordered = orderLiveMatches(matches, o.myTeamId);
  const freshKey = head?.event ? head.key : null;
  const Board = o.visuals.LiveMatchBoard;
  const board = ordered.length ? (
    <Board variant={o.variant} matches={ordered} teamsById={o.teamsById} players={players} myTeamId={o.myTeamId} reducedMotion={o.reducedMotion} freshEventKey={freshKey} />
  ) : null;
  // The overlay plays from the latest data of its match (a correction since it was queued shows).
  const current = head ? { ...head, match: matches.find(m => m.match_id === head.match.match_id) ?? head.match } : null;
  const overlay = (
    <AnimatePresence>
      {current && (
        <MatchMoment
          key={current.key}
          variant={o.variant}
          item={current}
          teamsById={o.teamsById}
          players={players}
          myTeamId={o.myTeamId}
          reducedMotion={o.reducedMotion}
          multi={matches.length > 1}
          onDone={() => shift(current.key)}
        />
      )}
    </AnimatePresence>
  );
  return { board, overlay };
}
