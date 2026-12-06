import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_SWITCHING } from '@/lib/demoFlags';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { useTheme } from '@/theme/ThemeProvider';
import type { Auction, Bid, Player, Team } from '@/types/database.types';
import { SoundToggle, claimOnce, playSfx, resolveSfxPack, useSfxState, type SfxPack } from '@/lib/sfx';
import { NarratorToggle, useAnnouncer, useMatchNarration } from '@/lib/announcer';
import { useAuctionPlayers, useLiveMatchFeed } from '@/features/matchday/live/useLiveMatchFeed';
import { useLiveMatches } from '@/lib/matchday/useLiveMatches';
import { haptic } from '@/lib/haptics';
import { FullscreenToggle, useImmersive } from '@/lib/immersive';
import {
  AuctionOverlayHost,
  useAuctionIntensity,
  eventCueKey,
  useLastSeconds,
  useStageSize,
  lotNumberOf,
  memberCount,
  useBadgePreload,
  useLiveAuction,
  usePrefersReducedMotion,
  walletLeft,
  type LiveAuctionState,
} from './live';
import { BidClock } from './console/BidClock';
import { PlayerPhoto } from './console/PlayerPhoto';
import { TeamCrest, useTeamPaint } from './console/TeamCrest';
import { bidRules, minNextBid, nameScale, tkn, type BidRules } from './console/format';
import { phaseOf, randomiserState, squadRevealState } from './rounds/contract';
import { CaptainFinalSquad, CaptainRandomiserView, CaptainSquadRevealView, RoundsPickOverlay } from './console/CaptainRounds';
import { usePlayerLookup, useRandomiserFeed } from './console/useRounds';
import { SignedPlayers, SignedPlayersSheet, useFreshSignings, type SquadTab } from './console/SignedPlayers';
import { ChevronUp, Users } from 'lucide-react';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { TournamentStage, isTournamentScreenStage } from '@/features/tournament/live/visuals';
import { roadSquadsOf } from '@/features/tournament/live/useRoadSquads';

/** Quick raises as multiples of bid_increment (spec 0.6: +10 / +20 / +50 at increment 10). */
const RAISES = [1, 2, 5] as const;

type ConsoleState = 'closed' | 'paused' | 'idle' | 'lead' | 'full' | 'short' | 'ready';

/**
 * Captain bidding console (/captain/auction), spec 0.6. Phone-first, no scroll:
 * team strip · player · current bid · quick raises · one giant BID button · last bids.
 * On laptop the same blocks sit in two columns (player + stream left, bid + buttons right).
 */
export const CaptainAuctionBiddingPage: React.FC = () => {
  const { profile, captainTeam } = useAuth();
  const { success, error } = useToast();
  const live = useLiveAuction();
  useBadgePreload(live.teams);
  const { experience } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  // Auctioneer narrator: default OFF in the console (toggle in the team strip).
  // Intensity (reads the bidding; drives the narrator and the theme hook). One per page.
  const intensity = useAuctionIntensity(live);
  useAnnouncer(live, experience, { context: 'console', intensity });
  // Full screen on the captain's first tap, screen kept awake.
  useImmersive();

  // Demo only (dev demo or public demo build): ?team=<slug|id|monogram> lets several devices bid as different clubs.
  const demoTeamParam =
    DEMO_SWITCHING
      ? new URLSearchParams(window.location.search).get('team')?.toLowerCase() ?? null
      : null;
  const demoTeam = demoTeamParam
    ? live.teams.find(
        t =>
          t.slug === demoTeamParam ||
          t.id === demoTeamParam ||
          t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === demoTeamParam
      ) ?? null
    : null;

  const myTeam: Team | null =
    demoTeam ??
    live.teams.find(t => t.captain_user_id === profile?.id) ??
    (captainTeam ? live.teamsById[captainTeam.id] ?? null : null);

  // After the auction (tournament_flow.stage past setup): the draws, groups and bracket on the phone
  // (docs/design/TOURNAMENT_FORMAT.md section 5). Hooks run before the early returns.
  const tournamentId = useOptionalTournament()?.tournament.id;
  const tournamentLive = useTournamentLive(tournamentId);
  const tournamentStage = tournamentLive.flow?.stage ?? 'setup';
  // Match day: the compact live match view (own match first) and its narration (console: default OFF).
  // The referee engine's live matches carry the clock, the events and both lineups. Not during the
  // auction (no fixtures yet): no live-match reloads on every bid.
  const live$ = useLiveMatches(tournamentStage !== 'setup' ? tournamentId : undefined);
  const liveMatches = useLiveMatchFeed({ liveMatches: live$.liveMatches, matches: tournamentLive.matches, loading: live$.loading });
  const matchPlayers = useAuctionPlayers(live);
  useMatchNarration({ context: 'console', teamsById: live.teamsById, players: matchPlayers, tournament: tournamentLive, liveMatches: liveMatches ?? undefined });

  // Randomiser round / squad reveal (docs/design/ROUNDS_AND_REVEAL.md). Hooks run before the early returns.
  const phase = phaseOf(live.auction);
  const feed = useRandomiserFeed(live);
  const lookup = usePlayerLookup(live, phase === 'squad_reveal' || phase === 'done' || tournamentStage === 'completed');
  // The champions' squad for the Road to the Final's parade.
  const roadSquads = React.useMemo(() => (tournamentStage === 'completed' ? roadSquadsOf(live.teams, lookup) : undefined), [tournamentStage, live.teams, lookup]);
  const sound = useSfxState().on;
  const pack = React.useMemo(() => resolveSfxPack(experience.sfx), [experience.sfx]);
  const rules = bidRules(live.settings);

  // Signed players (console/SignedPlayers.tsx): a side panel from 900 px wide (not on short
  // landscape phones), else a bottom sheet from the team strip's chip. New signings flash.
  const stage = useStageSize();
  const side = stage.width >= 900 && !stage.short;
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState<SquadTab>('mine');
  const fresh = useFreshSignings(live.teams, !live.loading);
  useEffect(() => {
    if (side) setSheet(false);
  }, [side]);
  const openSquad = useCallback((t: SquadTab) => {
    setTab(t);
    setSheet(true);
  }, []);
  const closeSheet = useCallback(() => setSheet(false), []);

  if (live.loading) return <ConsoleMessage title="Connecting to the auction ring" spinner />;
  if (!live.auction) return <ConsoleMessage title="No auction session" body="The tournament has no auction yet. This screen goes live when the admin opens one." />;
  if (!myTeam) {
    return (
      <ConsoleMessage
        title="No team assigned"
        body="No team is assigned to your captain account. Contact the tournament administrator."
      />
    );
  }

  // The final screen already lists the squad: there the panel / sheet shows "All teams" only.
  const allOnly = phase === 'done';
  const myFresh = (myTeam.members ?? []).some(m => fresh.has(m.player_id));
  const squadAction: SquadAction | undefined = side
    ? undefined
    : allOnly
      ? { kind: 'teams', open: () => openSquad('all') }
      : { kind: 'squad', open: () => openSquad('mine'), fresh: myFresh };
  const strip = (
    <TeamStrip team={myTeam} remaining={walletLeft(myTeam, 1000)} members={memberCount(myTeam)} rules={rules} lead={false} squad={squadAction} />
  );
  const reveal = squadRevealState(live.auction);
  let view: React.ReactNode;
  if (!tournamentLive.loading && isTournamentScreenStage(tournamentStage)) {
    // The live draws (phone reveal of each pick, own team highlighted, vibration when it is drawn),
    // then a compact groups board / bracket / champions. The auction UI is unchanged during setup.
    view = (
      <div className="relative h-full min-h-0 w-full" data-testid="captain-tournament">
        <TournamentStage
          variant="phone"
          live={tournamentLive}
          teamsById={live.teamsById}
          myTeamId={myTeam.id}
          reducedMotion={reducedMotion}
          liveMatches={liveMatches}
          players={matchPlayers}
          squads={roadSquads}
        />
      </div>
    );
  } else if (phase === 'randomiser') {
    view = (
      <CaptainRandomiserView
        live={live}
        state={randomiserState(live.auction)}
        myTeam={myTeam}
        maxSquad={rules.maxSquad}
        strip={strip}
        lookup={lookup}
        pack={pack}
        reducedMotion={reducedMotion}
        onPicked={feed.push}
        onError={(title, msg) => error(title, msg)}
      />
    );
  } else if (phase === 'squad_reveal' && reveal) {
    view = <CaptainSquadRevealView live={live} state={reveal} myTeam={myTeam} lookup={lookup} reducedMotion={reducedMotion} sound={sound} />;
  } else if (phase === 'done') {
    view = <CaptainFinalSquad live={live} myTeam={myTeam} maxSquad={rules.maxSquad} strip={strip} lookup={lookup} />;
  } else {
    view = (
      <BiddingConsole
        live={live}
        auction={live.auction}
        myTeam={myTeam}
        rules={rules}
        reducedMotion={reducedMotion}
        sfx={experience.sfx}
        squad={squadAction}
        onBidPlaced={amount => success('Bid Placed!', `Your team is now leading with ${amount} tokens.`)}
        onBidFailed={(title, msg) => error(title, msg)}
        overlays={<AuctionOverlayHost experience={experience} live={live} compact contained reducedMotion={reducedMotion} intensity={intensity} />}
      />
    );
  }

  const listProps = { live, myTeam, maxSquad: rules.maxSquad, lookup, fresh, tab, onTab: setTab, allOnly };

  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0">
      <div className="relative h-full min-h-0 min-w-0 flex-1">
        {/* No chip over the phone reveal: that show is each team's squad, and the list is back right after. */}
        {view}
      </div>
      {side && (
        <aside
          className="h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] w-[300px] shrink-0 py-3 pr-3 lg:py-4 lg:pr-4 xl:w-[340px]"
          aria-label="Signed players"
          data-testid="signed-side"
        >
          <SignedPlayers {...listProps} className="tf-panel h-full overflow-hidden" />
        </aside>
      )}
      {!side && <SignedPlayersSheet {...listProps} open={sheet} onClose={closeSheet} />}
      {/* New randomiser picks: my pack opening, or the sold-to style card for other teams. Above every phase's view. */}
      <RoundsPickOverlay
        live={live}
        item={feed.current}
        myTeamId={myTeam.id}
        lookup={lookup}
        pack={pack}
        sound={sound}
        reducedMotion={reducedMotion}
        onDone={feed.done}
      />
    </div>
  );
};

export default CaptainAuctionBiddingPage;

/* ------------------------------------------------------------------------------------------ */

interface ConsoleProps {
  live: LiveAuctionState;
  auction: Auction;
  myTeam: Team;
  rules: BidRules;
  reducedMotion: boolean;
  /** Active experience's custom sounds (merged over the default pack). */
  sfx?: Partial<SfxPack>;
  onBidPlaced: (amount: number) => void;
  onBidFailed: (title: string, message: string) => void;
  overlays: React.ReactNode;
  /** The team strip's signed-players chip (phones). */
  squad?: SquadAction;
}

const BiddingConsole: React.FC<ConsoleProps> = ({ live, auction, myTeam, rules, reducedMotion, sfx, onBidPlaced, onBidFailed, overlays, squad }) => {
  const pack = React.useMemo(() => resolveSfxPack(sfx), [sfx]);
  const player = live.currentPlayer;
  const leader = live.currentBidderTeam;
  const hasLeader = Boolean(auction.current_bidder_team_id);
  const currentBid = auction.current_bid || 0;
  const minNext = minNextBid(currentBid, hasLeader, rules);
  const remaining = walletLeft(myTeam, 1000);
  const members = memberCount(myTeam);
  const slotsLeft = rules.maxSquad - members;
  const isLeader = hasLeader && auction.current_bidder_team_id === myTeam.id;

  const state: ConsoleState =
    auction.status === 'completed'
      ? 'closed'
      : auction.status === 'paused'
        ? 'paused'
        : !player || auction.status !== 'active'
          ? 'idle'
          : isLeader
            ? 'lead'
            : slotsLeft <= 0
              ? 'full'
              : remaining < minNext
                ? 'short'
                : 'ready';

  /* ---- armed raise ---- */
  const [raise, setRaise] = useState<number>(1);
  const amountFor = (k: number) => minNext + (k - 1) * rules.increment;
  const amount = amountFor(raise);
  useEffect(() => setRaise(1), [player?.id]);
  useEffect(() => {
    if (amount > remaining && raise !== 1) setRaise(1);
  }, [amount, remaining, raise]);

  /* ---- outbid pulse ---- */
  const [outbid, setOutbid] = useState<{ key: string; by: string } | null>(null);
  const seenSeq = useRef(live.lastEvent?.seq ?? 0);
  useEffect(() => {
    // Walk every event since the last render (one snapshot can carry several bids).
    const fresh = live.events.filter(e => e.seq > seenSeq.current);
    if (!fresh.length) return;
    seenSeq.current = fresh[fresh.length - 1].seq;
    // Personal feedback (haptics + the outbid sound). Once per event, even across remounts.
    for (const e of fresh) {
      if (!claimOnce(`console:${eventCueKey(e)}`)) continue;
      if (e.type === 'bid') {
        if (e.team?.id === myTeam.id) haptic('youLead');
        else if (e.previousTeam?.id === myTeam.id) {
          haptic('outbid');
          playSfx(pack, 'outbid');
        }
      } else if (e.type === 'sold') {
        haptic(e.team?.id === myTeam.id ? 'soldWon' : 'sold');
      }
    }
    setOutbid(prev => {
      let next = prev;
      for (const e of fresh) {
        if (e.type !== 'bid') continue;
        if (e.team?.id === myTeam.id) next = null;
        else if (e.previousTeam?.id === myTeam.id) next = { key: e.id, by: e.team?.name ?? 'Another team' };
        else if (next) next = { key: next.key, by: e.team?.name ?? next.by };
      }
      return next;
    });
  }, [live.events, myTeam.id, pack]);
  useEffect(() => setOutbid(null), [player?.id]);

  /* ---- submit ---- */
  const [pending, setPending] = useState(false);
  const [reject, setReject] = useState<{ key: number; reason: string } | null>(null);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const rejectTimer = useRef<number | null>(null);

  const showReject = useCallback(
    (reason: string) => {
      setReject({ key: Date.now(), reason });
      haptic('rejected');
      if (rejectTimer.current) window.clearTimeout(rejectTimer.current);
      rejectTimer.current = window.setTimeout(() => setReject(null), 4500);
      if (!reducedMotion && scope.current) {
        void animate(scope.current, { x: [0, -6, 6, -6, 6, 0] }, { duration: 0.34, ease: 'easeInOut' });
      }
    },
    [animate, reducedMotion, scope]
  );
  useEffect(() => () => {
    if (rejectTimer.current) window.clearTimeout(rejectTimer.current);
  }, []);

  const handlePlaceBid = async (bidAmount: number) => {
    if (!auction || !auction.current_player_id || !myTeam || pending) return;

    if (bidAmount > remaining) {
      onBidFailed('Insufficient Tokens', `You only have ${remaining} tokens remaining.`);
      showReject(`You only have ${remaining} tokens left`);
      return;
    }

    try {
      setPending(true);
      setReject(null);
      await dataService.placeBid(auction.tournament_id, auction.current_player_id, myTeam.id, bidAmount);
      onBidPlaced(bidAmount);
      setRaise(1);
      void live.refresh();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      onBidFailed('Bid Failed', message);
      showReject(message);
    } finally {
      setPending(false);
    }
  };

  const canBid = state === 'ready' && !pending;

  /* ---- last 5s: a light tick per second while someone else leads ---- */
  const endsAt = live.timerEndsAt;
  useLastSeconds(endsAt, state === 'ready', s => {
    if (claimOnce(`console:warn:${endsAt}:${s}`, 3000)) haptic('warning');
  });

  // Landscape phones (short + below lg): two columns, player left / bidding right, no bid stream.
  const stage = useStageSize();
  const wideShort = stage.short && stage.orientation === 'landscape' && stage.width < 1024;

  return (
    <div
      className={`relative isolate grid h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] min-h-0 w-full min-w-0 overflow-hidden font-body text-ink ${
        wideShort
          ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] grid-rows-[auto_minmax(0,1fr)] gap-2 p-2'
          : `gap-2 p-2 sm:p-3 lg:p-4
        grid-rows-[minmax(0,8fr)_minmax(0,22fr)_minmax(0,20fr)_minmax(0,14fr)_minmax(0,26fr)_minmax(0,10fr)]
        lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-3`
      }`}
      data-screen="captain-console"
      data-state={state}
      data-layout={wideShort ? 'landscape-short' : undefined}
    >
      {/* Team strip */}
      <TeamStrip
        team={myTeam}
        remaining={remaining}
        members={members}
        rules={rules}
        lead={state === 'lead'}
        squad={squad}
        className={wideShort ? 'col-span-2 !min-h-[40px] h-10' : 'row-start-1 lg:col-span-2'}
      />

      {/* LEFT (laptop): player + stream. On phone the wrapper dissolves into the main grid. */}
      <div className={wideShort ? 'grid min-h-0' : 'contents lg:grid lg:min-h-0 lg:grid-rows-[minmax(0,64fr)_minmax(0,36fr)] lg:gap-3'}>
        <PlayerBlock player={player} live={live} state={state} className={wideShort ? '' : 'row-start-2 lg:row-start-auto'} />
        {!wideShort && <BidStream bids={live.currentBids} myTeamId={myTeam.id} className="row-start-6 lg:row-start-auto" />}
      </div>

      {/* RIGHT (laptop): bid block, raises, button */}
      <div
        className={
          wideShort
            ? 'grid min-h-0 grid-rows-[minmax(0,40fr)_minmax(0,19fr)_minmax(0,41fr)] gap-2'
            : 'contents lg:grid lg:min-h-0 lg:grid-rows-[minmax(0,38fr)_minmax(0,17fr)_minmax(0,45fr)] lg:gap-3'
        }
      >
        <BidBlock
          className={wideShort ? '' : 'row-start-3 lg:row-start-auto'}
          auction={auction}
          leader={leader}
          isLeader={isLeader}
          state={state}
          minNext={minNext}
          endsAt={live.timerEndsAt}
          outbid={outbid}
          reducedMotion={reducedMotion}
        />

        <div className={`grid min-h-0 grid-cols-3 gap-2 ${wideShort ? '' : 'row-start-4 lg:row-start-auto'}`} role="radiogroup" aria-label="Quick raise">
          {RAISES.map(k => {
            const a = amountFor(k);
            const delta = a - currentBid;
            const selected = raise === k;
            const disabled = !canBid || a > remaining;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => setRaise(k)}
                onPointerDown={() => {
                  if (disabled) return;
                  haptic('tap');
                  playSfx(pack, 'uiTap');
                }}
                className={`tf-btn h-full min-h-0 flex-col gap-1 px-1 text-ink active:scale-[0.96] disabled:opacity-35
                  ${selected && !disabled ? 'border-ink bg-surface outline-2 -outline-offset-2 outline-ink' : ''}`}
              >
                <span className="font-display text-[clamp(18px,3.2vh,34px)] font-bold leading-none tabular-nums">
                  {!player ? `+${k * rules.increment}` : delta <= 0 ? 'MIN' : `+${delta}`}
                </span>
                <span className="font-mono text-[11px] leading-none text-muted tabular-nums">{player ? `= ${tkn(a)}` : '--'}</span>
              </button>
            );
          })}
        </div>

        <div className={`flex min-h-0 flex-col gap-1 ${wideShort ? '' : 'row-start-5 lg:row-start-auto'}`}>
          <div ref={scope} className="min-h-0 flex-1">
            <BigBidButton
              state={state}
              amount={amount}
              shortfall={minNext - remaining}
              pending={pending}
              disabled={!canBid}
              onBid={() => handlePlaceBid(amount)}
            />
          </div>
          <div className="relative h-5 shrink-0 overflow-hidden text-center font-mono text-xs leading-5" aria-live="assertive">
            <AnimatePresence initial={false}>
              {reject ? (
                <motion.p
                  key={reject.key}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="absolute inset-0 truncate font-bold text-bad"
                >
                  {reject.reason}
                </motion.p>
              ) : outbid && state === 'ready' ? (
                <motion.p key={'ob' + outbid.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} className="absolute inset-0 truncate text-bad">
                  OUTBID · {outbid.by} lead
                </motion.p>
              ) : (
                <motion.p key="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} className="absolute inset-0 truncate text-muted">
                  {hintFor(state, rules, slotsLeft)}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {overlays}
    </div>
  );
};

function hintFor(state: ConsoleState, rules: BidRules, slotsLeft: number): string {
  switch (state) {
    case 'ready':
      return `Raises step by ${rules.increment}`;
    case 'lead':
      return 'Sit tight while the clock runs';
    case 'full':
      return `Squad full (${rules.maxSquad} players)`;
    case 'short':
      return 'Not enough tokens for the next bid';
    case 'paused':
      return 'The auctioneer has paused bidding';
    case 'closed':
      return 'The auction has finished';
    default:
      return slotsLeft > 0 ? 'Waiting for the next nomination' : 'Squad full';
  }
}

/* ---- pieces ---------------------------------------------------------------------------- */

/** What the strip's squad figure does on a phone: open my signed players, or (final screen) all teams. */
type SquadAction = { kind: 'squad'; open: () => void; fresh?: boolean } | { kind: 'teams'; open: () => void };

const TeamStrip: React.FC<{
  team: Team;
  remaining: number;
  members: number;
  rules: BidRules;
  lead: boolean;
  squad?: SquadAction;
  className?: string;
}> = ({ team, remaining, members, rules, lead, squad, className = '' }) => {
  const paint = useTeamPaint(team);
  return (
    <div className={`tf-panel relative isolate flex min-h-[48px] min-w-0 items-center gap-3 overflow-hidden px-3 lg:h-16 ${className}`}>
      <div
        aria-hidden
        className="absolute inset-0 -z-10 transition-opacity duration-200"
        style={{ background: paint?.fill, opacity: lead ? 1 : 0, boxShadow: paint && paint.fill !== paint.edge ? `inset 0 -4px 0 ${paint.edge}` : undefined }}
      />
      <TeamCrest team={team} size={34} />
      <div className="min-w-0 flex-1" style={lead && paint ? { color: paint.ink } : undefined}>
        {lead ? (
          <p className="font-display text-[clamp(20px,3.4vh,30px)] font-bold uppercase leading-none tracking-wide">You lead</p>
        ) : (
          <>
            <p className="truncate font-display text-sm font-bold leading-tight">{team.name}</p>
            <p className="truncate font-mono text-[10px] uppercase tracking-widest text-muted">Captain console</p>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-4" style={lead && paint ? { color: paint.ink } : undefined}>
        <Stat value={tkn(remaining)} label="Tokens" muted={!lead} />
        {squad?.kind === 'squad' ? (
          <StatChip
            value={`${members}/${rules.maxSquad}`}
            label="Squad"
            ariaLabel={`Signed players: ${members} of ${rules.maxSquad}`}
            testId="squad-chip"
            muted={!lead}
            fresh={squad.fresh}
            onOpen={squad.open}
          />
        ) : squad?.kind === 'teams' ? (
          // Final screen: the squad (and its count) is listed below, so the figure opens all teams instead.
          <StatChip value={<Users className="h-[1.1em] w-[1.1em]" aria-hidden />} label="Teams" ariaLabel="All teams" testId="teams-chip" muted={!lead} onOpen={squad.open} />
        ) : (
          <Stat value={`${members}/${rules.maxSquad}`} label="Squad" muted={!lead} />
        )}
      </div>
      <NarratorToggle size={28} className="shrink-0" />
      <SoundToggle size={28} className="shrink-0" />
      <FullscreenToggle size={28} className="shrink-0" />
    </div>
  );
};

/** A strip figure as a button (phones): opens the signed players sheet; flashes on a new signing. */
const StatChip: React.FC<{
  value: React.ReactNode;
  label: string;
  ariaLabel: string;
  testId: string;
  muted?: boolean;
  fresh?: boolean;
  onOpen: () => void;
}> = ({ value, label, ariaLabel, testId, muted, fresh, onOpen }) => (
  <button
    type="button"
    onClick={onOpen}
    aria-haspopup="dialog"
    aria-label={ariaLabel}
    data-testid={testId}
    data-fresh={fresh || undefined}
    className="tf-stat -my-1 -mr-1 flex items-center gap-1 rounded-[6px] border py-1 pr-1 pl-2 leading-none transition-colors duration-300 active:scale-[0.96]"
    style={{
      borderColor: 'color-mix(in srgb, currentColor 28%, transparent)',
      background: fresh ? 'color-mix(in srgb, var(--accent) 30%, transparent)' : undefined,
    }}
  >
    <span className="flex flex-col items-end">
      <span className="flex items-center font-mono text-base font-bold tabular-nums lg:text-lg">{value}</span>
      <span className={`mt-0.5 font-mono text-[9px] uppercase tracking-widest ${muted ? 'text-muted' : 'opacity-75'}`}>{label}</span>
    </span>
    <ChevronUp className="h-3.5 w-3.5 opacity-60" aria-hidden />
  </button>
);

const Stat: React.FC<{ value: React.ReactNode; label: string; muted?: boolean }> = ({ value, label, muted }) => (
  <div className="tf-stat flex flex-col items-end leading-none">
    <span className="font-mono text-base font-bold tabular-nums lg:text-lg">{value}</span>
    <span className={`mt-0.5 font-mono text-[9px] uppercase tracking-widest ${muted ? 'text-muted' : 'opacity-75'}`}>{label}</span>
  </div>
);

const PlayerBlock: React.FC<{ player: Player | null; live: LiveAuctionState; state: ConsoleState; className?: string }> = ({
  player,
  live,
  state,
  className = '',
}) => {
  if (!player) {
    // The next player is a surprise: captains see who it is only on nomination.
    const last = live.sold[0];
    return (
      <div className={`tf-panel flex min-h-0 min-w-0 flex-col justify-center gap-2 overflow-hidden px-4 ${className}`}>
        <p className="font-mono text-[11px] uppercase tracking-widest text-muted">{state === 'closed' ? 'Auction closed' : state === 'paused' ? 'Paused' : 'Ring empty'}</p>
        <p className="font-display text-[clamp(20px,3.6vh,40px)] font-bold leading-tight">
          {state === 'closed' ? 'That is the window shut.' : 'Waiting for the next nomination'}
        </p>
        <div className="flex flex-col gap-0.5 font-mono text-xs text-muted">
          {last?.player && (
            <span className="truncate">
              Last · {last.player.full_name} → {last.winning_team?.name ?? 'team'} · {tkn(last.final_price)}
            </span>
          )}
        </div>
      </div>
    );
  }

  const scale = nameScale(player.full_name);
  const lot = lotNumberOf(live, live.currentAuctionPlayer?.player_id);
  const lotTotal = live.auctionPlayers.length;
  return (
    <div className={`tf-panel flex min-h-0 min-w-0 overflow-hidden ${className}`}>
      <PlayerPhoto player={player} className="aspect-[4/5] h-full max-w-[42%] shrink-0 text-[clamp(18px,4vh,48px)]" />
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 p-3 lg:p-5 [container-type:size]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-nowrap font-mono text-[11px] uppercase tracking-widest text-muted">
          <span className="tf-tag" data-tone="ink">{player.position}</span>
          {lot != null && lotTotal > 0 && (
            <span className="tabular-nums">
              Lot {lot}/{lotTotal}
            </span>
          )}
        </div>
        <h2
          className="min-w-0 font-display font-bold uppercase leading-[0.95] tracking-tight [overflow-wrap:anywhere] line-clamp-3"
          style={{ fontSize: `calc(clamp(22px, min(24cqh, 17cqw), 96px) * ${scale})` }}
        >
          {player.full_name}
        </h2>
      </div>
    </div>
  );
};

const BidBlock: React.FC<{
  auction: Auction;
  leader: Team | null;
  isLeader: boolean;
  state: ConsoleState;
  minNext: number;
  endsAt: number | null;
  outbid: { key: string; by: string } | null;
  reducedMotion: boolean;
  className?: string;
}> = ({ auction, leader, isLeader, state, minNext, endsAt, outbid, reducedMotion, className = '' }) => {
  const live = state !== 'idle' && state !== 'closed';
  return (
    <div
      className={`tf-panel relative isolate flex min-h-0 min-w-0 flex-col justify-between gap-1 overflow-hidden px-4 py-2 lg:px-6 lg:py-5 [container-type:size] ${className}`}
      aria-live="polite"
    >
      <AnimatePresence>
        {outbid && (
          <motion.div
            key={outbid.key}
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 bg-bad"
            initial={{ opacity: reducedMotion ? 0.18 : 0.55 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
          />
        )}
      </AnimatePresence>
      <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-widest text-muted">
        <span>{auction.current_bidder_team_id ? 'Current bid' : live ? 'Opening price' : 'Current bid'}</span>
        {state === 'paused' ? <span className="text-warn">Paused</span> : <span className="tabular-nums">{auction.bid_count} bids</span>}
      </div>
      <div className="flex min-h-0 items-end justify-between gap-3">
        <span className="font-display font-bold leading-[0.85] tabular-nums text-[clamp(40px,42cqh,140px)]">
          {live ? tkn(auction.current_bid || minNext) : '--'}
        </span>
        <div className="flex min-w-0 items-center gap-2 pb-1">
          {leader ? (
            <>
              <span className={`truncate text-right font-display text-sm font-bold leading-tight ${isLeader ? 'text-good' : ''}`}>
                {isLeader ? 'You' : leader.name}
              </span>
              <TeamCrest team={leader} size={28} />
            </>
          ) : (
            <span className="font-mono text-xs text-muted">{live ? 'No bids yet' : ''}</span>
          )}
        </div>
      </div>
      <BidClock endsAt={live ? endsAt : null} totalSeconds={auction.timer_seconds} paused={state === 'paused'} textClass="text-[clamp(16px,2.4vh,26px)]" barClass="h-1.5" />
    </div>
  );
};

const BigBidButton: React.FC<{
  state: ConsoleState;
  amount: number;
  shortfall: number;
  pending: boolean;
  disabled: boolean;
  onBid: () => void;
}> = ({ state, amount, shortfall, pending, disabled, onBid }) => {
  const [pressed, setPressed] = useState(false);
  const armed = state === 'ready';
  const inverted = armed && (pressed || pending);

  let top = 'BID';
  let main: React.ReactNode = tkn(amount);
  switch (state) {
    case 'lead':
      top = 'Highest bid';
      main = 'YOU LEAD';
      break;
    case 'full':
      top = 'Cannot bid';
      main = 'SQUAD FULL';
      break;
    case 'short':
      top = 'Cannot afford';
      main = `SHORT ${tkn(shortfall)}`;
      break;
    case 'paused':
      top = 'Bidding';
      main = 'PAUSED';
      break;
    case 'closed':
      top = 'Auction';
      main = 'CLOSED';
      break;
    case 'idle':
      top = 'No player';
      main = 'WAITING';
      break;
  }
  if (armed && pending) top = 'Sending';

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onBid}
      onPointerDown={() => {
        if (!armed || disabled) return;
        setPressed(true);
        haptic('bid');
      }}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      aria-label={armed ? `Bid ${amount} tokens` : main?.toString()}
      data-pending={pending || undefined}
      className={`flex h-full w-full min-h-0 select-none flex-col items-center justify-center gap-1 rounded-card border-2 font-display uppercase transition-transform duration-[40ms] touch-manipulation
        ${armed ? 'cursor-pointer active:scale-[0.97]' : 'cursor-not-allowed'}
        ${armed ? (inverted ? 'scale-[0.97] border-accent bg-accent-ink text-accent' : 'border-accent bg-accent text-accent-ink') : 'border-line bg-surface text-muted'}`}
    >
      <span className="font-mono text-xs font-bold tracking-[0.3em] opacity-80">{top}</span>
      <span
        className={`whitespace-nowrap font-bold leading-[0.9] tabular-nums ${armed ? 'text-[clamp(40px,9vh,120px)]' : 'text-[clamp(26px,5vh,64px)]'}`}
      >
        {main}
      </span>
    </button>
  );
};

const BidStream: React.FC<{ bids: Bid[]; myTeamId: string; className?: string }> = ({ bids, myTeamId, className = '' }) => {
  const rows = bids.slice(0, 6);
  return (
    <div className={`tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden px-3 py-1 lg:px-4 lg:py-3 ${className}`}>
      <p className="hidden font-mono text-[11px] uppercase tracking-widest text-muted lg:block lg:pb-2">Bids on this player</p>
      {rows.length === 0 ? (
        <p className="flex flex-1 items-center font-mono text-xs text-muted">No bids yet</p>
      ) : (
        <ol className="grid min-h-0 flex-1 grid-rows-3 lg:grid-rows-6">
          <AnimatePresence initial={false}>
            {rows.map((b, i) => {
              const mine = b.team_id === myTeamId;
              return (
                <motion.li
                  key={b.id}
                  layout="position"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: i === 0 ? 1 : 0.7, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className={`flex min-h-0 items-center gap-2 border-line text-xs ${i > 0 ? 'border-t' : ''} ${i >= 3 ? 'hidden lg:flex' : ''}`}
                >
                  <TeamCrest team={b.team} size={18} />
                  <span className={`min-w-0 flex-1 truncate font-display font-bold ${mine ? 'text-ink' : ''}`}>{b.team?.name ?? 'Team'}</span>
                  {mine && <span className="tf-tag" data-tone="good">You</span>}
                  <span className="font-mono font-bold tabular-nums">{tkn(b.amount)}</span>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </div>
  );
};

const ConsoleMessage: React.FC<{ title: string; body?: string; spinner?: boolean }> = ({ title, body, spinner }) => (
  <div className="flex h-full min-h-[50vh] flex-col items-center justify-center gap-3 px-6 text-center">
    {spinner && <div className="h-9 w-9 animate-spin rounded-full border-4 border-line border-t-accent" />}
    <p className="font-mono text-xs uppercase tracking-widest text-muted">{title}</p>
    {body && <p className="max-w-sm text-sm text-ink">{body}</p>}
  </div>
);
