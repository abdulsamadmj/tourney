import React from 'react';
import { Link } from 'react-router-dom';
import type { TournamentLive } from '@/lib/tournament/format/contract';
import type { LiveMatch } from '@/lib/matchday/contract';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useLiveMatches } from '@/lib/matchday/useLiveMatches';
import { TournamentStage } from '@/features/tournament/live/visuals';
import { useRoadSquads } from '@/features/tournament/live/useRoadSquads';
import { DemoDock } from '@/lib/demo/DemoDock';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { SoundToggle, SoundUnlockHint } from '@/lib/sfx';
import { StageWatchingPill } from './live/WatchingCount';
import { NarratorToggle, useMatchNarration } from '@/lib/announcer';
import { useTheme } from '@/theme/ThemeProvider';
import { useTournamentVisuals } from '@/features/tournament/live/visuals';
import { useAuctionPlayers, useLiveMatchFeed } from '@/features/matchday/live/useLiveMatchFeed';
import { useBadgePreload, useKiosk, usePrefersReducedMotion, useStageSize, type LiveAuctionState } from './live';
import { roundsVariantOf } from './live/useStageSize';
import { useDeployReload } from './rounds';
import { useChromeActive } from './LiveAuctionScreen';
import { CLIP, clipState, siteUrl, useClipGo } from '@/features/matchday/live/clip';
import { championsCues } from '@/features/matchday/live/cues';
import { UpNextMoment } from '@/features/matchday/live/MatchMoment';
import { upNextLineup, type UpNextLineup } from '@/features/matchday/live/upNext';
import { getMatchLineups } from '@/lib/matchday/lineupApi';
import type { MatchLineups } from '@/lib/matchday/contract';

/**
 * Clip mode, an event clip: just the clip's match (a clip is about one match), from the feed or,
 * when the feed dropped it (just ended), from the raw snapshot. Pure.
 */
export function withClipMatch(feed: LiveMatch[] | null, raw: LiveMatch[] | null | undefined): LiveMatch[] | null {
  if (!feed || CLIP?.type !== 'event') return feed;
  const id = CLIP.matchId;
  const m = feed.find(x => x.match_id === id) ?? raw?.find(x => x.match_id === id);
  return m ? [m] : [];
}

/**
 * Up-next clip: each side's lineup (the captain's from the lineups API, else the squad in its listed
 * order on a 2-2-2-1). undefined while loading; null fields when a side has neither.
 */
function useUpNextLineups(m: { id: string; home_team_id: string | null; away_team_id: string | null } | null, live: LiveAuctionState): { home: UpNextLineup | null; away: UpNextLineup | null } | null | undefined {
  const [out, setOut] = React.useState<{ home: UpNextLineup | null; away: UpNextLineup | null } | null | undefined>(undefined);
  const id = m?.id ?? null;
  React.useEffect(() => {
    if (!m || !id) return;
    let off = false;
    const squad = (teamId: string | null) => (teamId ? (live.teams.find(t => t.id === teamId)?.members ?? []).map(x => x.player_id) : []);
    const build = (set: MatchLineups | null) => ({
      home: m.home_team_id ? upNextLineup(set?.home, squad(m.home_team_id), id, m.home_team_id) : null,
      away: m.away_team_id ? upNextLineup(set?.away, squad(m.away_team_id), id, m.away_team_id) : null,
    });
    getMatchLineups(id)
      .then(r => !off && setOut(build(r)))
      .catch(() => !off && setOut(build(null)));
    return () => {
      off = true;
    };
  }, [id, live.teams.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return m ? out : null;
}

/** Champions clip: how long the board is recorded (ms). */
const CHAMPIONS_CLIP_MS = 8000;

/**
 * Clip mode (clip.ts): ready once the tournament (and, for an event, its live match) has loaded;
 * the stage mounts on the recorder's go, so the clip starts on the moment itself (never on the
 * board already showing the new score) and a stage's entrance plays in the recording. An event's
 * moment and the knockout reveal report their own end; the champions board is recorded for a
 * fixed time.
 */
function useClipScreen(loading: boolean, liveMatches: LiveMatch[] | null | undefined, themeId: string, hasNext: (id: string) => boolean): { show: boolean } {
  const go = useClipGo();
  const ev = CLIP?.type === 'event' ? CLIP : null;
  const nextId = CLIP?.type === 'next' ? CLIP.matchId : null;
  const found = ev ? !!liveMatches?.find(m => m.match_id === ev.matchId)?.events.some(e => e.id === ev.eventId) : nextId ? hasNext(nextId) : true;
  const loaded = !loading && (CLIP?.type !== 'event' || liveMatches != null);
  React.useEffect(() => {
    if (!CLIP || !loaded) return;
    if (go === null) return clipState({ state: found ? 'ready' : 'missing' });
    if (CLIP.type !== 'stage') return;
    const cues = CLIP.stage === 'completed' ? championsCues(themeId).map(c => ({ ...c, url: siteUrl(c.src) })) : [];
    clipState({ state: 'playing', startedAt: go, kind: `stage:${CLIP.stage}`, impactMs: 0, cues });
    if (CLIP.stage !== 'completed') return;
    const t = window.setTimeout(() => clipState({ state: 'done', endMs: CHAMPIONS_CLIP_MS }), CHAMPIONS_CLIP_MS);
    return () => window.clearTimeout(t);
  }, [loaded, found, go, themeId]);
  return { show: !CLIP || go !== null };
}

export const TournamentLiveScreen: React.FC<{ live: LiveAuctionState; tournament: TournamentLive }> = ({ live, tournament }) => {
  const path = useTournamentPath();
  useBadgePreload(live.teams);
  const reducedMotion = usePrefersReducedMotion();
  const kiosk = useKiosk();
  const chrome = useChromeActive();
  const size = useStageSize();
  const variant = roundsVariantOf(size.width, size.height);
  // Reveals mark themselves busy (rounds/busy.ts): a new deploy waits for the board.
  useDeployReload(() => true);
  const phone = variant === 'phone';
  // The champions' squad for the Road to the Final's parade (players fetched once it is completed).
  const squads = useRoadSquads(live, tournament.flow?.stage === 'completed');
  // Match day: the referee engine's live matches (clock, events, lineups; pushed snapshot on
  // Cloudflare, the local store in the demo).
  const live$ = useLiveMatches(useOptionalTournament()?.tournament.id);
  const feed = useLiveMatchFeed({ liveMatches: live$.liveMatches, matches: tournament.matches, loading: live$.loading });
  // Clip mode: the requested match stays on the feed even when it has just ended (a fresh page only
  // keeps a finished match it saw live).
  const liveMatches = React.useMemo(() => withClipMatch(feed, live$.liveMatches), [feed, live$.liveMatches]);
  const players = useAuctionPlayers(live);
  const { experience } = useTheme();
  const visuals = useTournamentVisuals();
  useMatchNarration({ context: 'screen', teamsById: live.teamsById, players, tournament, liveMatches: liveMatches ?? undefined, voice: experience.announcer ?? null, flavour: visuals.matchAnnouncer });
  const upNext = CLIP?.type === 'next' ? tournament.matches.find(m => m.id === (CLIP as { matchId: string }).matchId) ?? null : null;
  const upNextLineups = useUpNextLineups(upNext, live);
  const clip = useClipScreen(tournament.loading || live$.loading || (CLIP?.type === 'next' && upNextLineups === undefined), liveMatches, useTheme().themeId, id => tournament.matches.some(m => m.id === id));

  return (
    <div
      className="relative h-dvh w-full overflow-hidden bg-bg text-ink font-body"
      data-screen="tournament-live"
      data-stage={tournament.flow?.stage ?? 'setup'}
    >
      {clip.show && upNext && <UpNextMoment variant={variant} match={upNext} teamsById={live.teamsById} reducedMotion={reducedMotion} lineups={upNextLineups} players={players} />}
      {clip.show && !upNext && <TournamentStage variant={variant} live={tournament} teamsById={live.teamsById} reducedMotion={reducedMotion} squads={squads} liveMatches={liveMatches} players={players} />}

      {CLIP ? null : !kiosk && (
        <Link
          to={path()}
          className="absolute top-0 left-0 z-[70] px-2 py-1 text-[10px] font-mono text-muted opacity-0 hover:opacity-100 focus-visible:opacity-100 hover:text-ink bg-bg"
          aria-label="Back to home"
        >
          ← home
        </Link>
      )}
      {CLIP ? null : kiosk ? (
        <SoundUnlockHint />
      ) : (
        <div
          className={`absolute right-2 top-2 z-[70] flex items-center gap-1.5 transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100 ${chrome ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          style={phone ? { top: 'calc(0.5rem + env(safe-area-inset-top, 0px))', right: 'calc(0.5rem + env(safe-area-inset-right, 0px))' } : undefined}
          data-chrome="sound"
        >
          <NarratorToggle size={phone ? 44 : 26} />
          <SoundToggle size={phone ? 44 : 26} />
        </div>
      )}
      {!CLIP && <StageWatchingPill phone={phone} />}
      {PUBLIC_DEMO && (
        <span
          className="absolute left-2 bottom-2 z-[70] pointer-events-none select-none px-1.5 py-0.5 rounded-card-sm border border-line bg-bg/70 text-[10px] font-mono uppercase tracking-widest text-muted opacity-70"
          data-demo-badge=""
          aria-label="Demo: simulated tournament"
        >
          Demo
        </span>
      )}
      <DemoDock hideToggle={kiosk} />
    </div>
  );
};

export default TournamentLiveScreen;
