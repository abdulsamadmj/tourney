import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useTheme } from '@/theme/ThemeProvider';
import { DemoDock } from '@/lib/demo/DemoDock';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { SoundToggle, SoundUnlockHint, claimOnce } from '@/lib/sfx';
import { NarratorToggle, useAnnouncer, type AnnouncerContext } from '@/lib/announcer';
import { canVibrate, haptic } from '@/lib/haptics';
import {
  AuctionOverlayHost,
  useAuctionIntensity,
  eventCueKey,
  type AuctionEvent,
  type LiveAuctionState,
  useKiosk,
  useBadgePreload,
  useLiveAuction,
  useOverlayQueue,
  usePrefersReducedMotion,
  useStageFrozen,
  useStageSize,
  stageLayoutOf,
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
export function useChromeActive(ms = 2800): boolean {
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

export interface LiveAuctionStageProps {
  /** The auction to show: useLiveAuction() live, or a simulated state (the replay). */
  live: LiveAuctionState;
  /** Narrator context: 'screen' (default ON) live, 'replay' (default OFF) for the replay. */
  narratorContext?: AnnouncerContext;
  /**
   * Live-only wiring, default true: soundboard presses from the admin's console, the reload on a
   * new deploy while the ring is empty, and the demo dock. Off for the replay.
   */
  liveWiring?: boolean;
  /** Changing it drops the overlays in flight and restarts the rounds layer (the replay seeking). */
  resetKey?: string | number;
  /** Extra chrome over the stage (the replay's controls). */
  children?: React.ReactNode;
}

/**
 * The full-viewport auction stage for a given LiveAuctionState: the active experience's Stage,
 * its overlays (with sound, via the host), the rounds layer, a small sound toggle that appears
 * top-right on pointer activity (kiosk: a first-gesture hint instead), the demo dock (demo mode
 * only) and a tiny link home. Never scrolls. LiveAuctionScreen feeds it the live auction; the
 * replay (src/features/auction/replay) feeds it a simulated one.
 */
export const LiveAuctionStage: React.FC<LiveAuctionStageProps> = ({ live, narratorContext = 'screen', liveWiring = true, resetKey, children }) => {
  const path = useTournamentPath();
  // Club badges load before the first sale ceremony needs them (no pop-in mid-reveal; replay too).
  useBadgePreload(live.teams);
  const { experience } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const kiosk = useKiosk();
  const queue = useOverlayQueue(live.events, { hasNominatedIntro: Boolean(experience.NominatedIntro) });
  const Stage = experience.Stage;
  usePublicHaptics(live.events);
  // Auctioneer narrator (TTS), default ON on the screen (OFF in the replay); only the visible tab speaks.
  // Intensity (reads the bidding; drives the narrator and the theme hook). One per page.
  const intensity = useAuctionIntensity(live);
  useAnnouncer(live, experience, { context: narratorContext, intensity });
  // Soundboard presses from the admin's soundboard console (every theme).
  const tournamentId = useOptionalTournament()?.tournament.id;
  useSoundboardSfx(liveWiring ? tournamentId : undefined);
  const chrome = useChromeActive();
  // Phones (portrait, or landscape and short): touch-sized chrome, a link in place of the QR.
  const size = useStageSize();
  const phoneSized = stageLayoutOf(size.width, size.height) !== 'desk' && Math.min(size.width, size.height) < 700;
  // Stage time frozen (the replay paused): `data-paused` holds every CSS animation (src/index.css).
  const frozen = useStageFrozen();
  // A new deploy reloads this screen, only while nothing is on: an empty ring in the plain auction
  // (packs / reveals mark themselves busy).
  const liveRef = useRef(live);
  liveRef.current = live;
  useDeployReload(
    () => !liveRef.current.loading && !liveRef.current.auction?.current_player_id && phaseOf(liveRef.current.auction) !== 'randomiser',
    liveWiring ? undefined : { enabled: false },
  );
  // A seek: nothing in flight belongs to the new moment.
  const { reset } = queue;
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    reset();
  }, [resetKey, reset]);

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-bg text-ink font-body" data-screen="live-auction" data-paused={frozen ? '' : undefined}>
      {live.loading ? (
        <div className="h-full flex flex-col items-center justify-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-line border-t-accent animate-spin" />
          <p className="font-mono text-xs uppercase tracking-widest text-muted">Opening auction floor…</p>
        </div>
      ) : (
        <Stage key={experience.meta.id} live={live} activeEvent={queue.active?.event ?? null} reducedMotion={reducedMotion} kiosk={kiosk} />
      )}

      <AuctionOverlayHost experience={experience} live={live} queue={queue} reducedMotion={reducedMotion} intensity={intensity} />
      <RoundsStage key={resetKey} live={live} reducedMotion={reducedMotion} />
      {/* Auction over: a small QR to the Wrapped story (subtle, over the final squads board), never
          over the randomiser or the reveal. On a phone the screen is the phone: a tappable link. */}
      {!live.loading && auctionFinished(live.auction) && hasRealSale(live.auctionPlayers) && !ROUNDS_SHOWS.includes(phaseOf(live.auction)) && (
        phoneSized ? <WrappedPhoneLink to={path('/wrapped')} /> : <WrappedQrBadge url={`${window.location.origin}${path('/wrapped')}`} />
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
          style={phoneSized ? { top: 'calc(0.5rem + env(safe-area-inset-top, 0px))', right: 'calc(0.5rem + env(safe-area-inset-right, 0px))' } : undefined}
          data-chrome="sound"
        >
          <NarratorToggle size={phoneSized ? 44 : 26} />
          <SoundToggle size={phoneSized ? 44 : 26} />
        </div>
      )}
      {PUBLIC_DEMO && liveWiring && (
        <span
          className="absolute left-2 bottom-2 z-[70] pointer-events-none select-none px-1.5 py-0.5 rounded-card-sm border border-line bg-bg/70 text-[10px] font-mono uppercase tracking-widest text-muted opacity-70"
          style={phoneSized ? { left: 'calc(0.25rem + env(safe-area-inset-left, 0px))', top: 'calc(0.25rem + env(safe-area-inset-top, 0px))', bottom: 'auto', fontSize: 8, padding: '1px 4px', opacity: 0.5 } : undefined}
          data-demo-badge=""
          aria-label="Demo: simulated auction"
        >
          Demo
        </span>
      )}
      <CommentaryCredit />
      {liveWiring && <DemoDock hideToggle={kiosk} />}
      {children}
    </div>
  );
};

/** Phases where a rounds show fills the screen (no Wrapped badge over them). */
const ROUNDS_SHOWS: string[] = ['randomiser', 'squad_reveal'];

/** The Wrapped link on a phone: bottom-right over the final board, a 44 px touch target. */
const WrappedPhoneLink: React.FC<{ to: string }> = ({ to }) => (
  <Link
    to={to}
    className="absolute right-3 z-[65] inline-flex min-h-11 items-center gap-2 rounded-card-sm border border-line bg-surface/95 px-3.5 text-ink shadow-card"
    style={{ bottom: 'calc(clamp(44px, 7vh, 64px) + 10px + env(safe-area-inset-bottom, 0px))' }}
    data-wrapped-phone-link=""
  >
    <span className="font-display text-sm font-extrabold uppercase tracking-wide">Auction Wrapped</span>
    <span aria-hidden className="font-mono text-sm">→</span>
  </Link>
);

/** Public full-viewport auction screen (/auction): the stage, fed by the live auction. */
export const LiveAuctionScreen: React.FC = () => {
  const live = useLiveAuction();
  return <LiveAuctionStage live={live} />;
};

export default LiveAuctionScreen;
