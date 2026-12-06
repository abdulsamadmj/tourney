import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import type { LiveMatch, LiveStatus } from '@/lib/matchday/contract';
import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import { emitNarration } from '@/lib/announcer/matchNarration';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { MatchMoment, type MomentItem } from './MatchMoment';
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

/**
 * Watches the live matches for new events (by id; the first snapshot is only marked seen, so a
 * reload never replays) and for status changes that came without their event, and queues one
 * moment per change. The head plays; each moment is narrated as it starts (emitNarration).
 */
export function useMatchMomentQueue(loading: boolean, matches: LiveMatch[] | null) {
  const seen = useRef<Set<string> | null>(null);
  const statuses = useRef<Record<string, LiveStatus> | null>(null);
  /** `match:kind` -> when a kick-off / half time / full time moment was queued (event or status). */
  const recent = useRef<Map<string, number>>(new Map());
  const [queue, setQueue] = useState<MomentItem[]>([]);

  useEffect(() => {
    if (loading || !matches) return;
    const now = Date.now();
    const first = seen.current === null;
    const { seen: next, fresh } = detectNewMatchEvents(seen.current, matches, now);
    seen.current = next;
    const st = detectStatusChanges(statuses.current, matches);
    statuses.current = st.next;
    if (first) return;
    const add: MomentItem[] = [];
    const mark = (matchId: string, kind: MomentKind) => recent.current.set(`${matchId}:${kind}`, now);
    const recentlyPlayed = (matchId: string, kind: MomentKind) => now - (recent.current.get(`${matchId}:${kind}`) ?? -Infinity) < SAME_MOMENT_MS;
    for (const f of fresh as FreshEvent[]) {
      const kind = momentKindOf(f.event.kind);
      if (!kind) continue;
      if (EVENT_FOR_STATUS[kind]) {
        if (recentlyPlayed(f.match.match_id, kind)) continue;
        mark(f.match.match_id, kind);
      }
      add.push({ key: f.key, kind, match: f.match, event: f.event, status: null });
    }
    for (const c of st.changes) {
      const kind = STATUS_KIND[c.to];
      // Back from half time is the second half's kick-off; a match first seen live is a kick-off.
      if (!kind) continue;
      if (recentlyPlayed(c.match.match_id, kind)) continue;
      mark(c.match.match_id, kind);
      add.push({ key: `status:${c.match.match_id}:${c.to}:${c.match.clock?.period ?? ''}`, kind, match: c.match, event: null, status: c.to });
    }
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
