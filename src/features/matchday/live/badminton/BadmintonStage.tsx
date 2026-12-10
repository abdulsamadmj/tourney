/**
 * The badminton big screen's stage: the board (BadmintonBoard: courts while a match is on, else
 * the idle rotation) and the moments over it, one at a time from a queue:
 *
 *   - each new start / game / result event (or the status change that came without it) of the live
 *     feed (planBdMoments; the first snapshot only records, a reload never replays);
 *   - after a result: the category's champions when it was the final, else "Up next" on that court;
 *   - a category round drawn (its matches appear: detectNewRounds).
 *
 * Clip mode (clip.ts, the WhatsApp recorder): only the requested moment, mounted on the recorder's
 * go: `ev:<match>:<event>`, `next:<match>`, `round:<category>:<round>`, `champion:<category>`.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import type { LiveMatch } from '@/lib/matchday/contract';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { useTheme } from '@/theme/ThemeProvider';
import { CLIP, clipState, useClipGo } from '../clip';
import { preloadBadmintonSamples } from '../sfx';
import type { PlayersById } from '../model';
import { BadmintonBoard } from './BadmintonBoard';
import { BadmintonChampionMoment, BadmintonMatchMoment, BadmintonUpNextMoment, type BdMomentShared } from './BadmintonMoment';
import { BadmintonRoundReveal } from './BadmintonRoundReveal';
import {
  bdKindOfEvent,
  bdMeta,
  championOf,
  detectNewRounds,
  enqueueBd,
  newBdMemory,
  nextOnCourt,
  planBdMoments,
  roundMatches,
  type BdBoardMatch,
  type BdContext,
  type BdMomentItem,
} from './model';

export interface BadmintonStageProps {
  variant: 'stage' | 'phone';
  /** The live feed (useLiveMatchFeed); null while loading. */
  live: LiveMatch[] | null;
  /** The raw live snapshot (a clip's match may have just left the feed). */
  rawLive?: LiveMatch[] | null;
  /** Every match of the tournament (compact, useTournamentLive().matches). */
  matches: BdBoardMatch[];
  loading: boolean;
  teamsById: TeamsById;
  players: PlayersById;
  ctx: BdContext;
  reducedMotion: boolean;
  title?: string | null;
}

/** What follows a result: the category's champions after its final, else the next match on that court. Pure. */
export function followUps(matches: readonly BdBoardMatch[], m: LiveMatch): BdMomentItem[] {
  const cat = bdMeta(m).category;
  const champ = cat ? championOf(matches, cat) : null;
  if (cat && champ && champ.final.id === m.match_id) return [{ key: `champion:${cat}`, kind: 'champion', category: cat }];
  const next = nextOnCourt(matches, m.venue, m.match_id);
  return next ? [{ key: `next:${next.id}`, kind: 'next', matchId: next.id }] : [];
}

/**
 * The live moment queue (not clip mode). `live`: every match the snapshot lists (on air, and
 * finished in the last minutes), so a match started and finished between two snapshots still plays.
 */
function useBdQueue(live: LiveMatch[] | null, matches: BdBoardMatch[], loading: boolean) {
  const mem = useRef(newBdMemory());
  const rounds = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<BdMomentItem[]>([]);
  const matchesRef = useRef(matches);
  matchesRef.current = matches;

  useEffect(() => {
    if (CLIP || loading || !live) return;
    const { memory, add } = planBdMoments(mem.current, live);
    mem.current = memory;
    if (add.length) setQueue(q => enqueueBd(q, add));
  }, [live, loading]);

  useEffect(() => {
    if (CLIP || loading) return;
    const { seen, fresh } = detectNewRounds(rounds.current, matches);
    rounds.current = seen;
    if (fresh.length) setQueue(q => enqueueBd(q, fresh.map(r => ({ key: `round:${r.category}:${r.round}`, kind: 'round' as const, category: r.category, round: r.round }))));
  }, [matches, loading]);

  const shift = useCallback((item: BdMomentItem) => {
    setQueue(q => {
      const rest = q.filter(x => x.key !== item.key);
      return item.kind === 'match' ? enqueueBd(rest, followUps(matchesRef.current, item.match)) : rest;
    });
  }, []);
  return { queue, shift };
}

/** The moment for a queue item. */
function MomentFor({ item, shared, live, matches }: { item: BdMomentItem; shared: BdMomentShared; live: LiveMatch[]; matches: BdBoardMatch[] }) {
  switch (item.kind) {
    case 'start':
    case 'game':
    case 'match': {
      // The latest data of its match (a correction since it was queued shows).
      const m = live.find(x => x.match_id === item.match.match_id) ?? item.match;
      return <BadmintonMatchMoment {...shared} kind={item.kind} match={m} event={item.event} momentKey={item.key} cut={item.cut} />;
    }
    case 'next': {
      const m = matches.find(x => x.id === item.matchId);
      return m ? <BadmintonUpNextMoment {...shared} match={m} momentKey={item.key} cut={item.cut} /> : null;
    }
    case 'round':
      return <BadmintonRoundReveal {...shared} category={item.category} round={item.round} momentKey={item.key} cut={item.cut} />;
    case 'champion':
      return <BadmintonChampionMoment {...shared} category={item.category} momentKey={item.key} cut={item.cut} />;
  }
}

/** The clip's moment, when its data is there (null: missing). Pure. */
export function clipItemOf(live: readonly LiveMatch[], matches: readonly BdBoardMatch[]): BdMomentItem | null {
  if (!CLIP) return null;
  switch (CLIP.type) {
    case 'event': {
      const req = CLIP;
      const m = live.find(x => x.match_id === req.matchId);
      const e = m?.events.find(x => x.id === req.eventId);
      const kind = e ? bdKindOfEvent(e) : null;
      // The last game's event plays the result.
      const k = kind ?? (e && e.kind === 'custom' && e.data?.badminton === 'game' ? 'match' : null);
      return m && e && k ? { key: `${m.match_id}:${e.id}`, kind: k, match: m, event: k === 'match' && e.kind !== 'full_time' ? null : e } : null;
    }
    case 'next':
      return matches.some(m => m.id === (CLIP as { matchId: string }).matchId) ? { key: `next:${CLIP.matchId}`, kind: 'next', matchId: CLIP.matchId } : null;
    case 'round':
      return roundMatches(matches, CLIP.category, CLIP.round).length ? { key: `round:${CLIP.category}:${CLIP.round}`, kind: 'round', category: CLIP.category, round: CLIP.round } : null;
    case 'champion':
      return championOf(matches, CLIP.category) ? { key: `champion:${CLIP.category}`, kind: 'champion', category: CLIP.category } : null;
    default:
      return null;
  }
}

export const BadmintonStage: React.FC<BadmintonStageProps> = props => {
  const { variant, live, rawLive, matches, loading, teamsById, players, ctx, reducedMotion, title } = props;
  // Every match the snapshot lists (the feed's latest data over it).
  const pool = useMemo(() => {
    if (!live) return null;
    const byId = new Map<string, LiveMatch>();
    for (const m of [...(rawLive ?? []), ...live]) byId.set(m.match_id, m);
    return [...byId.values()];
  }, [live, rawLive]);
  const { queue, shift } = useBdQueue(pool, matches, loading);
  const head = queue[0] ?? null;
  const theme = useTheme().themeId;
  const anyLive = !!live?.length;
  useEffect(() => {
    if (anyLive || head) preloadBadmintonSamples(theme);
  }, [anyLive, head, theme]);

  // Clip mode: ready (or missing) once loaded; the moment mounts on the recorder's go.
  const go = useClipGo();
  const clipItem = useMemo(() => (CLIP && !loading && pool ? clipItemOf(pool, matches) : null), [pool, matches, loading]);
  const [clipShown, setClipShown] = useState<BdMomentItem | null>(null);
  useEffect(() => {
    if (!CLIP || loading || !live) return;
    if (go === null) return clipState({ state: clipItem ? 'ready' : 'missing' });
    if (!clipShown && clipItem) setClipShown(clipItem);
  }, [loading, live, go, clipItem, clipShown]);

  const shared: BdMomentShared = { variant, teamsById, players, matches, ctx, reducedMotion };
  if (CLIP) {
    return (
      <div className="tv-stage" data-tournament-stage="badminton" data-variant={variant}>
        {clipShown && <MomentFor item={clipShown} shared={shared} live={pool ?? []} matches={matches} />}
      </div>
    );
  }
  return (
    <div className="tv-stage" data-tournament-stage="badminton" data-variant={variant}>
      {!loading && <BadmintonBoard variant={variant} live={live ?? []} matches={matches} teamsById={teamsById} players={players} ctx={ctx} reducedMotion={reducedMotion} title={title} />}
      <AnimatePresence>{head && <MomentFor key={head.key} item={head} shared={{ ...shared, onDone: () => shift(head) }} live={pool ?? []} matches={matches} />}</AnimatePresence>
    </div>
  );
};
