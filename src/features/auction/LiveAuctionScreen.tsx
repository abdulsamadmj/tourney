import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useTheme } from '@/theme/ThemeProvider';
import { DemoDock } from '@/lib/demo/DemoDock';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { SoundToggle, SoundUnlockHint, claimOnce } from '@/lib/sfx';
import { NarratorToggle, useAnnouncer } from '@/lib/announcer';
import { canVibrate, haptic } from '@/lib/haptics';
import {
  AuctionOverlayHost,
  useAuctionIntensity,
  eventCueKey,
  type AuctionEvent,
  useKiosk,
  useBadgePreload,
  useLiveAuction,
  useOverlayQueue,
  usePrefersReducedMotion,
} from './live';
import { CommentaryCredit } from './CommentaryCredit';
import { RoundsStage, phaseOf, useDeployReload } from './rounds';
import { useSoundboardSfx } from './useSoundboardSfx';
import { WrappedQrBadge, auctionFinished, hasRealSale } from './wrapped/WrappedLinks';

/** Touch devices only (canVibrate checks `(pointer: coarse)`): light pulses on bids and sales. */
function usePublicHaptics(events: AuctionEvent[]) {
  const lastSeq = useRef<number | null>(null);
  useEffect(() => {
    const maxSeq = events.length ? events[events.length - 1].seq : 0;
    if (lastSeq.current === null || !canVibrate()) {
      lastSeq.current = maxSeq;
      return;
    }
    const fresh = events.filter(e => e.seq > (lastSeq.current ?? 0));
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    const last = [...fresh].reverse().find(e => e.type === 'bid' || e.type === 'sold');
    if (!last || !claimOnce(`haptic:${eventCueKey(last)}`)) return;
    haptic(last.type === 'sold' ? 'pulseDouble' : 'pulse');
  }, [events]);
}

/** Screen chrome (sound toggle) shows for a few seconds after pointer / key activity, like a video player. */
function useChromeActive(ms = 2800): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let t = 0;
    const wake = () => {
      setActive(true);
      window.clearTimeout(t);
      t = window.setTimeout(() => setActive(false), ms);
    };
    const evs = ['pointermove', 'pointerdown', 'keydown'] as const;
    evs.forEach(e => window.addEventListener(e, wake, { passive: true }));
    return () => {
      window.clearTimeout(t);
      evs.forEach(e => window.removeEventListener(e, wake));
    };
  }, [ms]);
  return active;
}

/**
 * Public full-viewport auction screen (/auction): the active experience's Stage,
 * its overlays (with sound, via the host), a small sound toggle that appears top-right on pointer
 * activity (kiosk: a first-gesture hint instead),
 * the demo dock (demo mode only) and a tiny link home. Never scrolls.
 */
export const LiveAuctionScreen: React.FC = () => {
  const path = useTournamentPath();
  const live = useLiveAuction();
  // Club badges load before the first sale ceremony needs them (no pop-in mid-reveal).
  useBadgePreload(live.teams);
  const { experience } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const kiosk = useKiosk();
  const queue = useOverlayQueue(live.events, { hasNominatedIntro: Boolean(experience.NominatedIntro) });
  const Stage = experience.Stage;
  usePublicHaptics(live.events);
  // Auctioneer narrator (TTS), default ON here; only the visible tab speaks.
  // Intensity (reads the bidding; drives the narrator and the theme hook). One per page.
  const intensity = useAuctionIntensity(live);
  useAnnouncer(live, experience, { context: 'screen', intensity });
  // Soundboard presses from the admin's soundboard console (every theme).
  useSoundboardSfx(useOptionalTournament()?.tournament.id);
  const chrome = useChromeActive();
  // A new deploy reloads this screen, only while nothing is on: an empty ring in the plain auction
  // (packs / reveals mark themselves busy).
  const liveRef = useRef(live);
  liveRef.current = live;
  useDeployReload(() => !liveRef.current.loading && !liveRef.current.auction?.current_player_id && phaseOf(liveRef.current.auction) !== 'randomiser');

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-bg text-ink font-body" data-screen="live-auction">
      {live.loading ? (
        <div className="h-full flex flex-col items-center justify-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-line border-t-accent animate-spin" />
          <p className="font-mono text-xs uppercase tracking-widest text-muted">Opening auction floor…</p>
        </div>
      ) : (
        <Stage key={experience.meta.id} live={live} activeEvent={queue.active?.event ?? null} reducedMotion={reducedMotion} kiosk={kiosk} />
      )}

      <AuctionOverlayHost experience={experience} live={live} queue={queue} reducedMotion={reducedMotion} intensity={intensity} />
      <RoundsStage live={live} reducedMotion={reducedMotion} />
      {/* Auction over: a small QR to the Wrapped story (subtle, over the final squads board) */}
      {!live.loading && auctionFinished(live.auction) && hasRealSale(live.auctionPlayers) && (
        <WrappedQrBadge url={`${window.location.origin}${path('/wrapped')}`} />
      )}

      {!kiosk && (
        <Link
          to={path()}
          className="absolute top-0 left-0 z-[70] px-2 py-1 text-[10px] font-mono text-muted opacity-0 hover:opacity-100 focus-visible:opacity-100 hover:text-ink bg-bg"
          aria-label="Back to home"
        >
          ← home
        </Link>
      )}
      {kiosk ? (
        <SoundUnlockHint />
      ) : (
        <div
          className={`absolute right-2 top-2 z-[70] flex items-center gap-1.5 transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100 ${chrome ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          data-chrome="sound"
        >
          <NarratorToggle size={26} />
          <SoundToggle size={26} />
        </div>
      )}
      {PUBLIC_DEMO && (
        <span
          className="absolute left-2 bottom-2 z-[70] pointer-events-none select-none px-1.5 py-0.5 rounded-card-sm border border-line bg-bg/70 text-[10px] font-mono uppercase tracking-widest text-muted opacity-70"
          data-demo-badge=""
          aria-label="Demo: simulated auction"
        >
          Demo
        </span>
      )}
      <CommentaryCredit />
      <DemoDock hideToggle={kiosk} />
    </div>
  );
};

export default LiveAuctionScreen;
