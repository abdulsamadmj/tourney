import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import type { DrawState, GroupDrawState, RoadSquadPlayer, StageBoardProps, TournamentLive } from '@/lib/tournament/format/contract';
import { stageNow } from '@/features/auction/live/stageClock';
import { ROAD_MAX_MS } from './road';
import './tournament.css';
import { useTournamentVisuals } from './useTournamentVisuals';
import { detectNewDrawPicks, drawPickKey, isGroupPick, rewindDraw, type AnyDrawPick } from './model';
import { inViewport } from './DrawReveal';
import { useFixturesRevealCue } from './FixturesRevealCue';
import { CLIP } from '@/features/matchday/live/clip';
import { emitNarration } from '@/lib/announcer/matchNarration';
import { fixturesNarration } from '@/lib/announcer/useMatchNarration';
import type { TeamsById } from './shared';
import type { LiveMatch } from '@/lib/matchday/contract';
import { useLiveMatchLayer } from '@/features/matchday/live/useLiveMatchLayer';
import { useDrawPickNarration } from '@/features/matchday/live/useDrawPickNarration';
import type { PlayersById } from '@/features/matchday/live/model';

/** A fixtures reveal replay is narrated only by screens that see it start (not a late join). */
const FX_NARRATE_WINDOW_MS = 4000;

interface QueuedPick {
  key: string;
  pick: AnyDrawPick;
  state: DrawState;
}

/**
 * Watches the live draw for NEW picks (by seq, like the randomiser's packs). The first loaded
 * snapshot only marks what is there as seen, so a reload never replays a pick; afterwards each new
 * pick is queued and revealed in seq order. An undone pick still waiting is dropped. `pending`: the
 * state has not been diffed yet (its picks may be about to queue).
 */
export function useDrawQueue(loading: boolean, state: DrawState | null) {
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<QueuedPick[]>([]);
  const [diffed, setDiffed] = useState<string | null>(null);
  useEffect(() => {
    if (loading) return;
    setDiffed(drawIdentity(state));
    const { seen: next, fresh } = detectNewDrawPicks(seen.current, state);
    seen.current = next;
    setQueue(q => {
      let out = q;
      if (state) {
        const present = new Set((state.picks as AnyDrawPick[]).map(p => drawPickKey(state, p)));
        const kept = out.filter(x => x.state.kind !== state.kind || x.state.started_at !== state.started_at || present.has(x.key));
        if (kept.length !== out.length) out = kept;
      }
      if (fresh.length && state) {
        const have = new Set(out.map(x => x.key));
        const add = fresh.map(pick => ({ key: drawPickKey(state, pick), pick, state })).filter(x => !have.has(x.key));
        if (add.length) out = [...out, ...add];
      }
      return out;
    });
  }, [loading, state]);
  const shift = (key: string) => setQueue(q => q.filter(x => x.key !== key));
  return { queue, shift, pending: !loading && state !== null && diffed !== drawIdentity(state) };
}

const drawIdentity = (s: DrawState | null) => (s ? `${s.kind}@${s.started_at}#${s.picks.length}` : null);

export interface TournamentStageProps {
  variant: 'stage' | 'phone';
  live: Pick<TournamentLive, 'loading' | 'flow' | 'format' | 'groups' | 'standings' | 'matches'>;
  teamsById: TeamsById;
  /** Captain phone: the viewer's team (highlighted, haptics on its picks). */
  myTeamId?: string | null;
  reducedMotion: boolean;
  /** Squads by team id (captain first), for the Road to the Final's squad parade. */
  squads?: Record<string, RoadSquadPlayer[]>;
  /**
   * Live matches (useLiveMatchFeed): while one is on, the live match board replaces the stage
   * board, and every new event plays its moment. Omitted: the stage boards only.
   */
  liveMatches?: LiveMatch[] | null;
  /** Players by id for the live match board (names, photos, jersey numbers). */
  players?: PlayersById;
}

export { ROAD_MAX_MS };
const NO_SQUADS: Record<string, RoadSquadPlayer[]> = {};

/**
 * The Road to the Final to play now: the celebration's start (flow.celebrate_at, epoch ms) while it
 * is recent and this screen has not seen it to its end, else null (the champions board).
 */
export function useCelebration(stage: string, celebrateAt: string | null | undefined): { startedAt: number | null; done: () => void } {
  const at = stage === 'completed' && celebrateAt ? Date.parse(celebrateAt) : NaN;
  const [doneFor, setDoneFor] = useState<number | null>(null);
  // Clip mode (the WhatsApp recorder) shows the champions board, never the long road.
  const live = !CLIP && Number.isFinite(at) && doneFor !== at && stageNow() - at < ROAD_MAX_MS;
  return { startedAt: live ? at : null, done: () => setDoneFor(Number.isFinite(at) ? at : null) };
}

/** Stages this switcher draws (anything else, e.g. `setup`, renders nothing). */
export const isTournamentScreenStage = (stage: string | null | undefined): boolean =>
  stage === 'group_draw' || stage === 'group_stage' || stage === 'knockout_draw' || stage === 'knockout' || stage === 'league' || stage === 'completed';

/**
 * The tournament dashboard after the auction, by `flow.stage`: a live draw (the board, and the
 * reveal of each new pick over it), the groups board, the bracket, the champions. Every screen is
 * the active theme's version when it has one (useTournamentVisuals). Fills its parent (the big
 * screen gives it the viewport; the captain page its content area). Renders nothing in `setup`.
 */
export const TournamentStage: React.FC<TournamentStageProps> = ({ variant, live, teamsById, myTeamId = null, reducedMotion, squads = NO_SQUADS, liveMatches, players }) => {
  const V = useTournamentVisuals();
  const stage = live.flow?.stage ?? 'setup';
  const drawState = live.flow?.draw_state ?? null;
  const inDraw = (stage === 'group_draw' || stage === 'knockout_draw') && drawState !== null;
  // The admin's group draw replay (op draw_replay): its picks are new to every screen watching, so
  // they play like a live draw over the draw board; a screen loading later shows its usual board.
  const replay = inDraw ? null : ((drawState as { group_replay?: GroupDrawState } | null)?.group_replay ?? null);
  const watched = inDraw ? drawState : replay;
  // The last draw stays on screen until its queued reveals have played (a draw finished in a hurry).
  const lastDraw = useRef<DrawState | null>(null);
  if (watched) lastDraw.current = watched;
  const { queue, shift, pending } = useDrawQueue(live.loading, watched);
  const showDraw = inDraw || (queue.length > 0 && lastDraw.current !== null);
  const state = inDraw ? drawState : showDraw ? lastDraw.current : drawState;

  const hiddenKeys = useMemo(() => new Set(queue.map(q => q.key)), [queue]);

  // The phone board scrolls: while a reveal's show covers it, bring the slot the crest will fly to
  // into view, for every theme's reveal (they all fly to `[data-draw-slot=<target>]`).
  const headKey = queue[0]?.key ?? null;
  const headPick = queue[0]?.pick ?? null;
  useEffect(() => {
    if (!headPick) return;
    const target = isGroupPick(headPick) ? `${headPick.group_name}-${headPick.position}` : `${headPick.tie}-${headPick.side}`;
    const t = window.setTimeout(() => {
      const slot = document.querySelector<HTMLElement>(`[data-draw-slot="${CSS.escape(target)}"]`);
      if (slot && !inViewport(slot.getBoundingClientRect())) slot.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
    }, 250);
    return () => window.clearTimeout(t);
  }, [headKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (state && showDraw ? rewindDraw(state, hiddenKeys) : state), [state, showDraw, hiddenKeys]);
  // Once a draw is finished: the fixtures reveal over the groups board / bracket (FixturesReveal).
  const fixtures = useFixturesRevealCue(live, showDraw || (replay !== null && pending));
  // The fixtures reveal is narrated as it starts (after the draw's last pick reveals; replays too);
  // a screen joining a reveal mid-way says nothing.
  const fxCue = fixtures.cue;
  useEffect(() => {
    if (!fxCue || stageNow() - fxCue.startedAt > FX_NARRATE_WINDOW_MS) return;
    emitNarration(fixturesNarration(fxCue.kind, live.matches));
  }, [fxCue?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const celebration = useCelebration(stage, live.flow?.celebrate_at);
  // Match day: the live match board while a match is on, and each new event's moment over it.
  const matchLayer = useLiveMatchLayer({ variant, liveMatches, loading: live.loading, teamsById, players, myTeamId, reducedMotion, visuals: V });
  useDrawPickNarration(queue[0] ?? null, reducedMotion);

  if (live.loading || !isTournamentScreenStage(stage)) return null;

  const props: StageBoardProps = {
    variant,
    stage,
    state: shown,
    groups: live.groups,
    standings: live.standings,
    matches: live.matches,
    teamsById,
    format: live.format,
    myTeamId,
    reducedMotion,
  };

  let body: React.ReactNode;
  if (showDraw && shown) {
    const head = queue[0] ?? null;
    const Reveal = head?.state.kind === 'knockout_draw' ? V.KnockoutDrawReveal : V.GroupDrawReveal;
    body = (
      <>
        <V.DrawBoard {...props} />
        <AnimatePresence>
          {head && (
            <Reveal
              key={head.key}
              variant={variant}
              pick={head.pick}
              state={head.state}
              teamsById={teamsById}
              myTeamId={myTeamId}
              reducedMotion={reducedMotion}
              onDone={() => shift(head.key)}
            />
          )}
        </AnimatePresence>
      </>
    );
  } else if (matchLayer.board && stage !== 'completed') {
    body = matchLayer.board;
  } else if (stage === 'group_stage' || stage === 'league') {
    body = <V.GroupsBoard {...props} />;
  } else if (stage === 'completed') {
    // The Road to the Final while a celebration plays (every screen from flow.celebrate_at), then
    // the champions board at rest. `key`: a replay (new celebrate_at) restarts it.
    body =
      celebration.startedAt !== null ? (
        <V.RoadToFinal key={celebration.startedAt} {...props} startedAt={celebration.startedAt} squads={squads} onDone={celebration.done} />
      ) : (
        <V.ChampionsBoard {...props} />
      );
  } else {
    // knockout, or a knockout draw without its state yet (the fixed bracket): the bracket.
    body = <V.BracketBoard {...props} />;
  }

  const fx = fixtures.cue;
  return (
    <div
      className="tv-stage"
      data-tournament-stage={showDraw ? (state?.kind ?? stage) : matchLayer.board && stage !== 'completed' ? 'live_match' : stage}
      data-variant={variant}
      data-celebrating={stage === 'completed' && celebration.startedAt !== null ? '' : undefined}
    >
      {body}
      <AnimatePresence>
        {fx && (
          <V.FixturesReveal
            key={fx.key}
            variant={variant}
            kind={fx.kind}
            startedAt={fx.startedAt}
            matches={live.matches}
            groups={live.groups}
            format={live.format}
            teamsById={teamsById}
            myTeamId={myTeamId}
            reducedMotion={reducedMotion}
            onDone={() => fixtures.done(fx.key)}
          />
        )}
      </AnimatePresence>
      {matchLayer.overlay}
    </div>
  );
};
