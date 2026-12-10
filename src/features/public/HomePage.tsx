import { BadmintonHomePage } from '@/features/badminton/BadmintonHome';
import { featuresOf } from '@/lib/sport/sport';
import { useTournament } from '@/features/tournament/TournamentContext';
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import type { DrawState } from '@/lib/tournament/format/contract';
import { drawTotal, isGroupDraw, isGroupPick, slotText, tieName } from '@/features/tournament/live/visuals/model';
import { ArrowRight, History } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import type { Tournament, TournamentSettings, Match, Team, StandingsRow } from '@/types/database.types';
import { lotNumberOf, useLiveAuction, useCountdown } from '@/features/auction/live';
import { auctionFinished, hasRealSale } from '@/features/auction/wrapped/WrappedLinks';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Panel } from '@/components/ui/Panel';
import { Crest, useCrestColors } from '@/components/ui/Crest';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { PositionBadge, Tag, LiveIndicator } from '@/components/ui/Badge';
import { StandingsTable } from '@/components/ui/StandingsTable';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { PageLoader } from '@/components/ui/Loader';
import { buttonClass } from '@/components/ui/Button';

/* ------------------------------------------------------------------ helpers */

/** live first, then upcoming by number, then results (latest first). */
function orderFixtures(matches: Match[]) {
  const live = matches.filter(m => m.status === 'live');
  const upcoming = matches.filter(m => m.status === 'scheduled').sort((a, b) => a.match_number - b.match_number);
  const results = matches.filter(m => m.status === 'completed').sort((a, b) => b.match_number - a.match_number);
  return { live, upcoming, results };
}

function nameSize(name: string) {
  // spec 0.4: shrink by character count, never truncate
  if (name.length > 20) return 'text-[clamp(26px,4.2vw,64px)]';
  if (name.length > 14) return 'text-[clamp(32px,5.2vw,80px)]';
  return 'text-[clamp(36px,6.4vw,100px)]';
}

/* --------------------------------------------------------------- auction hero */

const AuctionClock: React.FC<{ endsAt: number | null; total: number }> = ({ endsAt, total }) => {
  const left = useCountdown(endsAt);
  if (left == null) return <span className="font-mono text-sm text-muted">No clock</span>;
  const secs = Math.ceil(left);
  const frac = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const urgent = left <= 10;
  return (
    <div className="flex items-center gap-3 w-full">
      <span className={`font-mono font-bold text-[22px] tabular-nums leading-none ${urgent ? 'text-bad' : 'text-ink'}`}>
        0:{String(secs).padStart(2, '0')}
      </span>
      <span className="relative flex-1 h-[3px] bg-line overflow-hidden">
        <span
          className={`absolute inset-0 origin-left ${urgent ? 'bg-bad' : 'bg-ink'}`}
          style={{ transform: `scaleX(${frac})` }}
        />
      </span>
    </div>
  );
};

const AuctionHero: React.FC<{ live: ReturnType<typeof useLiveAuction> }> = ({ live }) => {
  const path = useTournamentPath();
  const { auction, currentPlayer: player, currentBidderTeam: leader, currentAuctionPlayer } = live;
  const { fill } = useCrestColors(leader?.primary_color, leader?.secondary_color);
  const paused = auction?.status === 'paused';
  const lot = lotNumberOf(live, currentAuctionPlayer?.player_id);
  const total = live.auctionPlayers.length;
  const bidCount = live.currentBids.length;
  const lastSold = live.sold[0];
  // Who comes next is a surprise until the nomination.
  const lotsLeft = live.upcoming.length;

  return (
    <section className="tf-panel overflow-hidden" aria-label="Live auction">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 h-12 border-b border-line">
        <div className="flex items-center gap-4 min-w-0">
          {paused ? <Tag tone="warn">Auction paused</Tag> : <LiveIndicator label="Live auction" />}
          {lot != null && total > 0 && (
            <span className="tf-label tabular-nums whitespace-nowrap">
              Lot {lot} / {total}
            </span>
          )}
          <span className="tf-label hidden sm:inline tabular-nums">{live.sold.length} sold</span>
        </div>
        <Link to={path('/live')} className={buttonClass('primary', 'sm')}>
          Watch live <ArrowRight />
        </Link>
      </div>

      {player ? (
        <div className="grid grid-cols-[112px_minmax(0,1fr)] md:grid-cols-[280px_minmax(0,1fr)_minmax(250px,320px)] lg:grid-cols-[340px_minmax(0,1fr)_360px]">
          <PlayerPhoto
            player={player}
            fill={fill}
            fullColor={!leader}
            className="h-full min-h-[170px] md:min-h-[400px]"
          />
          <div className="min-w-0 p-4 sm:p-6 lg:p-8 flex flex-col justify-end gap-3">
            <div className="flex items-center gap-4">
              <PositionBadge position={player.position} />
            </div>
            <h2 className={`tf-display ${nameSize(player.full_name)} [overflow-wrap:anywhere]`}>{player.full_name}</h2>
          </div>
          <div className="col-span-2 md:col-span-1 border-t md:border-t-0 md:border-l border-line p-4 sm:p-6 lg:p-8 flex flex-col justify-end gap-5 bg-surface-2/40">
            <div>
              <div className="tf-label mb-2">{leader ? 'Current bid' : 'Opening bid'} · tokens</div>
              <div className="font-display font-extrabold leading-[0.85] tabular-nums text-accent text-[clamp(64px,8vw,120px)]">
                {auction?.current_bid ?? currentAuctionPlayer?.starting_bid ?? 0}
              </div>
            </div>
            <div className="flex items-center gap-3 min-h-[36px]">
              {leader ? (
                <>
                  <Crest team={leader} size={34} />
                  <div className="min-w-0">
                    <div className="font-semibold text-ink truncate leading-tight">{leader.name}</div>
                    <div className="tf-label !text-[10px] mt-0.5 tabular-nums">
                      Leads · {bidCount} bid{bidCount === 1 ? '' : 's'}
                    </div>
                  </div>
                </>
              ) : (
                <span className="text-sm text-muted">Waiting for the opening bid</span>
              )}
            </div>
            {!paused && <AuctionClock endsAt={live.timerEndsAt} total={auction?.timer_seconds ?? 30} />}
          </div>
        </div>
      ) : (
        <div className="grid md:grid-cols-2">
          <div className="p-5 sm:p-8 flex flex-col gap-3">
            <span className="tf-label">Between lots</span>
            <h2 className="tf-display text-[clamp(36px,5vw,72px)]">{lotsLeft ? 'Next lot coming up' : 'The ring is empty'}</h2>
          </div>
          {lastSold?.player && (
            <div className="p-5 sm:p-8 border-t md:border-t-0 md:border-l border-line flex flex-col justify-end gap-3">
              <span className="tf-label">Last sold</span>
              <div className="flex items-center gap-3">
                {lastSold.winning_team && <Crest team={lastSold.winning_team} size={36} />}
                <div className="min-w-0">
                  <div className="font-semibold text-ink truncate">{lastSold.player.full_name}</div>
                  <div className="text-sm text-muted truncate">
                    to {lastSold.winning_team?.name ?? 'a team'} for{' '}
                    <span className="font-mono text-ink tabular-nums">{lastSold.final_price ?? '-'} TKN</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

/* ------------------------------------------------------------------ draw hero */

/** A live group / knockout draw: the latest ball (team, slot) and a link to the tournament dashboard. */
const DrawHero: React.FC<{ state: DrawState; teamsById: Record<string, Team> }> = ({ state, teamsById }) => {
  const path = useTournamentPath();
  const group = isGroupDraw(state);
  const picks = [...state.picks].sort((a, b) => b.seq - a.seq);
  const last = picks[0] ?? null;
  const team = last ? teamsById[last.team_id] ?? null : null;
  const total = drawTotal(state);
  const slot = last ? (isGroupPick(last) ? `Group ${last.group_name} · position ${last.position}` : `${tieName(last.tie)} · ${last.side}`) : null;
  return (
    <section className="tf-panel overflow-hidden" aria-label={group ? 'Group draw' : 'Knockout draw'} data-draw-hero="">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 h-12 border-b border-line">
        <div className="flex items-center gap-4 min-w-0">
          {state.done ? <Tag tone="good">Draw complete</Tag> : <LiveIndicator label={group ? 'Group draw live' : 'Knockout draw live'} />}
          <span className="tf-label tabular-nums whitespace-nowrap">
            {state.picks.length} / {total} drawn
          </span>
        </div>
        <Link to={path('/live')} className={buttonClass('primary', 'sm')}>
          Watch live <ArrowRight />
        </Link>
      </div>
      <div className="p-5 sm:p-8 flex flex-col gap-3">
        <span className="tf-label">{last ? 'Latest ball' : 'The draw is on'}</span>
        {last && team ? (
          <div className="flex items-center gap-4 min-w-0">
            <Crest team={team} size={56} />
            <div className="min-w-0">
              <h2 className="tf-display text-[clamp(30px,4.6vw,64px)] [overflow-wrap:anywhere]">{team.name}</h2>
              <div className="tf-label text-ink">
                {slot}
                {!isGroupPick(last) && <span className="text-muted"> · {slotText(last.slot)}</span>}
              </div>
            </div>
          </div>
        ) : (
          <h2 className="tf-display text-[clamp(30px,4.6vw,64px)]">Waiting for the first ball</h2>
        )}
      </div>
    </section>
  );
};

/* ----------------------------------------------------------------- match hero */

const MatchHero: React.FC<{ match: Match }> = ({ match }) => {
  const path = useTournamentPath();
  const label = match.status === 'live' ? 'On the pitch' : match.status === 'scheduled' ? 'Next match' : 'Latest result';
  return (
    <section className="tf-panel overflow-hidden" aria-label={label}>
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 h-12 border-b border-line">
        <span className="tf-label text-ink">{label}</span>
        <Link to={path(`/matches/${match.id}`)} className={buttonClass('primary', 'sm')}>
          Match centre <ArrowRight />
        </Link>
      </div>
      <div className="p-4 sm:p-6 lg:p-8">
        <Scoreboard match={match} size="hero" showLink={false} />
      </div>
    </section>
  );
};

/** Link to the Auction Wrapped story once the auction has made sales. */
const WrappedBanner: React.FC<{ replay?: boolean }> = ({ replay = false }) => {
  const path = useTournamentPath();
  return (
    <div className="flex flex-col sm:flex-row gap-4">
      <Link
        to={path('/wrapped')}
        className="tf-panel flex-1 flex items-center justify-between gap-4 px-5 py-4 hover:border-accent transition-colors"
        data-wrapped-link=""
      >
        <span className="min-w-0">
          <span className="block font-display text-lg font-bold uppercase tracking-wide">Auction Wrapped</span>
          <span className="block text-sm text-muted">The big signings, the bidding wars and every club's haul, as stories to share.</span>
        </span>
        <ArrowRight className="shrink-0 text-accent" aria-hidden />
      </Link>
      {replay && (
        <Link
          to={path('/replay')}
          className="tf-panel sm:w-[34%] flex items-center justify-between gap-4 px-5 py-4 hover:border-accent transition-colors"
          data-replay-link=""
        >
          <span className="min-w-0">
            <span className="block font-display text-lg font-bold uppercase tracking-wide">Replay</span>
            <span className="block text-sm text-muted">Watch the whole auction again, lot by lot.</span>
          </span>
          <History className="shrink-0 text-accent" aria-hidden />
        </Link>
      )}
    </div>
  );
};

/**
 * Stage-aware hero: the auction while it runs, a live draw (group / knockout) while one is on,
 * otherwise the live / next / latest match.
 */
const HomeHero = memo<{ featured: Match | null }>(({ featured }) => {
  const live = useLiveAuction({ bidLimit: 20 });
  const tournament = useTournamentLive(useOptionalTournament()?.tournament.id);
  if (live.loading) return <div className="tf-panel h-[300px] md:h-[390px]" aria-busy="true" />;
  const stage = tournament.flow?.stage ?? 'setup';
  const draw = tournament.flow?.draw_state ?? null;
  if ((stage === 'group_draw' || stage === 'knockout_draw') && draw) return <DrawHero state={draw} teamsById={live.teamsById} />;
  const status = live.auction?.status;
  if (status === 'active' || status === 'paused') return <AuctionHero live={live} />;
  const wrapped = hasRealSale(live.auctionPlayers) ? <WrappedBanner replay={auctionFinished(live.auction)} /> : null;
  if (featured) {
    return (
      <div className="flex flex-col gap-4">
        {wrapped}
        <MatchHero match={featured} />
      </div>
    );
  }
  return wrapped;
});
HomeHero.displayName = 'HomeHero';

/* ----------------------------------------------------------------- columns */

const FixtureGroup: React.FC<{ title: string; matches: Match[] }> = ({ title, matches }) =>
  matches.length ? (
    <div>
      <div className="tf-label !text-[10px] px-4 pt-3 pb-1.5">{title}</div>
      <div className="divide-y divide-line">
        {matches.map(m => (
          <Scoreboard key={m.id} match={m} isCompact />
        ))}
      </div>
    </div>
  ) : null;

/* -------------------------------------------------------------------- page */

/** HomePage of a football tournament (badminton: BadmintonHomePage). */
const FootballHomePage: React.FC = () => {
  const path = useTournamentPath();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { tournament: t, settings: s } = await dataService.getTournament();
    const [matchesData, teamsData, standingsData] = await Promise.all([
      dataService.getMatches(t.id),
      dataService.getTeams(t.id),
      dataService.getStandings(t.id),
    ]);
    setTournament(t);
    setSettings(s);
    setMatches(matchesData);
    setTeams(teamsData);
    setStandings(standingsData);
    return t.id;
  }, []);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let alive = true;
    load()
      .then(id => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(id, () => void load().catch(() => undefined));
      })
      .catch(err => console.error('Failed to load home data', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [load]);

  const { live, upcoming, results } = useMemo(() => orderFixtures(matches), [matches]);
  const featured = live[0] ?? upcoming[0] ?? results[0] ?? null;

  if (loading || !tournament) return <PageLoader label="Loading tournament" />;

  const dateLabel = new Date(`${tournament.tournament_date}T00:00:00`).toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <Stagger className="flex flex-col gap-6 lg:gap-8">
      <Reveal className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="tf-display text-[28px] sm:text-[40px]">{tournament.name}</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tf-label">
          <span className="text-ink">{tournament.venue_name}</span>
          <span className="tabular-nums">{dateLabel}</span>
          <span className="tabular-nums">
            {tournament.start_time.slice(0, 5)} to {tournament.end_time.slice(0, 5)}
          </span>
        </div>
      </Reveal>

      <Reveal>
        <HomeHero featured={featured} />
      </Reveal>

      <Reveal className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Panel
          className="lg:col-span-7"
          padded={false}
          title="Fixtures"
          actions={
            <Link to={path('/fixtures')} className="inline-flex items-center gap-1.5">
              All fixtures <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        >
          <div className="pb-2">
            <FixtureGroup title="Live" matches={live} />
            <FixtureGroup title="Up next" matches={upcoming.slice(0, 5)} />
            <FixtureGroup title="Results" matches={results.slice(0, 4)} />
            {matches.length === 0 && <p className="px-4 py-10 text-sm text-muted text-center">Fixtures have not been drawn yet.</p>}
          </div>
        </Panel>

        <Panel
          className="lg:col-span-5"
          padded={false}
          title="Table"
          actions={
            <Link to={path('/standings')} className="inline-flex items-center gap-1.5">
              Full table <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        >
          <StandingsTable
            rows={standings}
            teams={teams}
            advancing={settings?.teams_advancing_per_group ?? 0}
            dense
            showGoals={false}
          />
        </Panel>
      </Reveal>

      <Reveal>
        <Panel
          padded={false}
          title={`Clubs · ${teams.length}`}
          actions={
            <Link to={path('/teams')} className="inline-flex items-center gap-1.5">
              All squads <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            {teams.map(t => (
              <Link
                key={t.id}
                to={path(`/teams/${t.id}`)}
                className="flex items-center gap-3 px-4 py-3.5 min-w-0 border-line border-b sm:border-b-0 sm:border-r last:border-r-0 hover:bg-surface-2 transition-colors"
              >
                <Crest team={t} size={34} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink truncate">{t.name}</span>
                  <span className="block tf-label !text-[10px] mt-1 tabular-nums">{t.members?.length ?? 0} players</span>
                </span>
              </Link>
            ))}
          </div>
        </Panel>
      </Reveal>
    </Stagger>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const HomePage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonHomePage /> : <FootballHomePage />;
};
