import React from 'react';
import { Link } from 'react-router-dom';
import type { TournamentLive } from '@/lib/tournament/format/contract';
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
import { CLIP, clipState, useClipGo } from '@/features/matchday/live/clip';

/** Champions clip: how long the board is recorded (ms). */
const CHAMPIONS_CLIP_MS = 8000;

/**
 * Clip mode, a stage clip (clip.ts): ready once the tournament has loaded; the stage mounts on the
 * recorder's go (so its entrance plays in the recording). The knockout reveal reports its own end;
 * the champions board is recorded for a fixed time.
 */
function useStageClip(loading: boolean): { show: boolean } {
  const go = useClipGo();
  const stageClip = CLIP?.type === 'stage' ? CLIP : null;
  React.useEffect(() => {
    if (!stageClip || loading) return;
    if (go === null) return clipState({ state: 'ready' });
    clipState({ state: 'playing', startedAt: go, kind: `stage:${stageClip.stage}`, impactMs: 0, cues: [] });
    if (stageClip.stage !== 'completed') return;
    const t = window.setTimeout(() => clipState({ state: 'done', endMs: CHAMPIONS_CLIP_MS }), CHAMPIONS_CLIP_MS);
    return () => window.clearTimeout(t);
  }, [stageClip, loading, go]);
  return { show: !stageClip || go !== null };
}

/**
 * The tournament dashboard after the auction (big screen, `/t/:slug/live`): the live draws, the
 * groups board, the bracket and the champions (TournamentStage), with the stage's chrome: a sound
 * toggle on pointer activity (kiosk: the first-gesture hint), the reload on a new deploy while no
 * reveal is playing, the demo badge / dock and a tiny link home. Portrait screens get the phone
 * layout. Teams (names, colours, logos) come from the live auction snapshot. Match day: while a
 * match is live the live match board shows (TournamentStage, fed by the referee engine), and the narrator (default ON here)
 * calls the match events, the draws, the fixtures, the knockout stage and the champions.
 */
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
  const liveMatches = useLiveMatchFeed({ liveMatches: live$.liveMatches, matches: tournament.matches, loading: live$.loading });
  const players = useAuctionPlayers(live);
  const { experience } = useTheme();
  const visuals = useTournamentVisuals();
  useMatchNarration({ context: 'screen', teamsById: live.teamsById, players, tournament, liveMatches: liveMatches ?? undefined, voice: experience.announcer ?? null, flavour: visuals.matchAnnouncer });
  const clip = useStageClip(tournament.loading);

  return (
    <div
      className="relative h-dvh w-full overflow-hidden bg-bg text-ink font-body"
      data-screen="tournament-live"
      data-stage={tournament.flow?.stage ?? 'setup'}
    >
      {clip.show && <TournamentStage variant={variant} live={tournament} teamsById={live.teamsById} reducedMotion={reducedMotion} squads={squads} liveMatches={liveMatches} players={players} />}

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
