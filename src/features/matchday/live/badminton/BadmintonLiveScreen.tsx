/**
 * The big screen (`/t/<slug>/live`) of a badminton tournament (featuresOf(tournament).categories):
 * no auction, pitch, lineups or minute clock, but courts, rally scores and category draws
 * (BadmintonStage). The same chrome as the football dashboard (narrator and sound toggles, the
 * watching pill, the demo badge) and the same clip mode for the WhatsApp updates (clip.ts).
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { TournamentLive } from '@/lib/tournament/format/contract';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useLiveMatches } from '@/lib/matchday/useLiveMatches';
import { DemoDock } from '@/lib/demo/DemoDock';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { SoundToggle, SoundUnlockHint } from '@/lib/sfx';
import { NarratorToggle, useMatchNarration } from '@/lib/announcer';
import { useTheme } from '@/theme/ThemeProvider';
import { StageWatchingPill } from '@/features/auction/live/WatchingCount';
import { useBadgePreload, useKiosk, usePrefersReducedMotion, useStageSize, type LiveAuctionState } from '@/features/auction/live';
import { roundsVariantOf } from '@/features/auction/live/useStageSize';
import { useDeployReload } from '@/features/auction/rounds';
import { useChromeActive } from '@/features/auction/LiveAuctionScreen';
import { CLIP } from '../clip';
import { useAuctionPlayers, useLiveMatchFeed } from '../useLiveMatchFeed';
import { BadmintonStage } from './BadmintonStage';
import { bdContextOf, type BdBoardMatch } from './model';

export const BadmintonLiveScreen: React.FC<{ live: LiveAuctionState; tournament: TournamentLive }> = ({ live, tournament }) => {
  const path = useTournamentPath();
  const t = useOptionalTournament();
  useBadgePreload(live.teams);
  const reducedMotion = usePrefersReducedMotion();
  const kiosk = useKiosk();
  const chrome = useChromeActive();
  const size = useStageSize();
  const variant = roundsVariantOf(size.width, size.height);
  useDeployReload(() => true);
  const phone = variant === 'phone';
  const live$ = useLiveMatches(t?.tournament.id);
  const feed = useLiveMatchFeed({ liveMatches: live$.liveMatches, matches: tournament.matches, loading: live$.loading });
  const players = useAuctionPlayers(live);
  const { experience } = useTheme();
  // The settings (categories, courts): the live snapshot's (fresher), else the tournament's.
  const extra = (live.settings as { extra_settings?: unknown } | null)?.extra_settings ?? (t?.settings as { extra_settings?: unknown } | undefined)?.extra_settings;
  const ctx = useMemo(() => bdContextOf(extra), [extra]);
  // Badminton lines are emitted by its moments; no football stage narration or prefetch here.
  useMatchNarration({ context: 'screen', teamsById: live.teamsById, players, tournament: null, liveMatches: [], voice: experience.announcer ?? null });

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-bg text-ink font-body" data-screen="tournament-live" data-sport="badminton">
      <BadmintonStage
        variant={variant}
        live={feed}
        rawLive={live$.liveMatches}
        matches={tournament.matches as BdBoardMatch[]}
        loading={tournament.loading || live$.loading}
        teamsById={live.teamsById}
        players={players}
        ctx={ctx}
        reducedMotion={reducedMotion}
        title={t?.tournament.name ?? live.tournament?.name ?? null}
      />
      {CLIP ? null : !kiosk && (
        <Link to={path()} className="absolute top-0 left-0 z-[70] px-2 py-1 text-[10px] font-mono text-muted opacity-0 hover:opacity-100 focus-visible:opacity-100 hover:text-ink bg-bg" aria-label="Back to home">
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
        <span className="absolute left-2 bottom-2 z-[70] pointer-events-none select-none px-1.5 py-0.5 rounded-card-sm border border-line bg-bg/70 text-[10px] font-mono uppercase tracking-widest text-muted opacity-70" data-demo-badge="" aria-label="Demo: simulated tournament">
          Demo
        </span>
      )}
      <DemoDock hideToggle={kiosk} />
    </div>
  );
};

export default BadmintonLiveScreen;
