/**
 * The player profile, shared by the player's own home (/t/:slug/me) and the public player page
 * (/t/:slug/players/:id): the card (photo, name, crest, shirt number, position), match stats, the
 * team's next match, recent results with what the player did, and the top scorers with the player's
 * rank. No phone, no ratings (owner rule: match stats only). Mobile first.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Camera, CalendarClock, MapPin, Trophy } from 'lucide-react';
import { POSITION_LABELS, LiveIndicator } from '@/components/ui/Badge';
import { Crest, inkOn } from '@/components/ui/Crest';
import { Reveal, Stagger } from '@/components/ui/Reveal';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { featuresOf } from '@/lib/sport/sport';
import { BadmintonProfileView } from '@/features/badminton/BadmintonPlayer';
import type { PlayerStats } from '@/lib/matchday/contract';
import { describeLine, leaderboard, nextMatchFor, playerMatchLines, rankOf, recentResultsFor, resultFor, type StatsEvent } from '@/lib/matchday/stats';
import type { Match, Player, Team, TeamMember } from '@/types/database.types';
import { CaptainBadge } from '@/components/ui/CaptainBadge';
import { isTeamCaptain } from '@/lib/teamCaptain';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

/* ------------------------------------------------------------------ card */

export const PlayerHeroCard: React.FC<{
  player: Player;
  team: Team | null;
  member: TeamMember | null;
  /** Shown above the name, e.g. "Your player card". */
  eyebrow?: string;
  onChangePhoto?: () => void;
  /** Replaces the shirt number and position (badminton: the player's categories). */
  meta?: React.ReactNode;
}> = ({ player, team, member, eyebrow, onChangePhoto, meta }) => {
  const number = member?.jersey_number ?? player.player_number ?? null;
  const band = team?.primary_color ?? 'var(--accent)';
  const ink = team?.primary_color ? inkOn(team.primary_color) : 'var(--accent-ink)';
  return (
    <section className="tf-panel overflow-hidden" data-testid="player-hero" style={{ '--tf-slab': band, '--tf-panel-slab': '4px' } as React.CSSProperties}>
      <div className="relative" style={{ background: band, color: ink, boxShadow: team?.secondary_color ? `inset 0 -5px 0 ${team.secondary_color}` : undefined }}>
        {number != null && (
          <span aria-hidden className="pointer-events-none absolute right-3 -bottom-4 font-display font-extrabold leading-none opacity-20 text-[132px] sm:text-[180px] tabular-nums select-none">
            {number}
          </span>
        )}
        <div className="relative flex items-end gap-4 sm:gap-6 px-4 pt-5 pb-4 sm:px-7 sm:pt-7 sm:pb-6">
          <div className="relative shrink-0">
            <div className="w-28 h-28 sm:w-40 sm:h-40 overflow-hidden rounded-card bg-surface-2 border-2 border-white/70 shadow-card" data-testid="player-photo">
              {player.photo_url ? (
                <img src={player.photo_url} alt={player.full_name} className="w-full h-full object-cover" decoding="async" />
              ) : (
                <span className="w-full h-full grid place-items-center font-display font-extrabold text-[40px] sm:text-[56px] text-muted">{initials(player.full_name)}</span>
              )}
            </div>
            {onChangePhoto && (
              <button
                type="button"
                onClick={onChangePhoto}
                className="absolute -bottom-2 -right-2 grid place-items-center w-10 h-10 rounded-full bg-bg text-ink border border-line shadow-card cursor-pointer hover:scale-105 transition-transform"
                aria-label="Change photo"
                title="Change photo"
                data-testid="change-photo-button"
              >
                <Camera className="w-[18px] h-[18px]" />
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 pb-1">
            {eyebrow && <p className="font-mono text-[10px] sm:text-[11px] tracking-[0.14em] uppercase opacity-80">{eyebrow}</p>}
            <h1 className="tf-display text-inherit text-[30px] leading-[0.95] sm:text-[52px] mt-1 [overflow-wrap:anywhere]" data-testid="player-name">
              {player.full_name}
              {isTeamCaptain(team, player.id, player) && <CaptainBadge size={26} className="ml-2 -translate-y-1" />}
            </h1>
            {player.nickname && <p className="mt-1 text-sm italic opacity-80 truncate">“{player.nickname}”</p>}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3.5 sm:px-7">
        {team ? (
          <span className="flex items-center gap-2 min-w-0" data-testid="player-team">
            <Crest team={team} size={30} />
            <span className="font-display font-bold text-ink truncate">{team.name}</span>
          </span>
        ) : (
          <span className="text-sm text-muted">Not in a squad yet</span>
        )}
        {meta !== undefined ? (
          <span className="flex items-center gap-4 ml-auto">{meta}</span>
        ) : (
        <span className="flex items-center gap-4 ml-auto">
          {number != null && (
            <span className="flex items-baseline gap-1.5" data-testid="player-number">
              <span className="tf-label">No.</span>
              <span className="font-display font-extrabold text-xl tabular-nums text-ink">{number}</span>
            </span>
          )}
          <span className="flex items-baseline gap-1.5">
            <span className="tf-label">Pos</span>
            <span className="font-semibold text-sm text-ink">{POSITION_LABELS[player.position] ?? player.position}</span>
          </span>
        </span>
        )}
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ stats */

const ZERO: Omit<PlayerStats, 'player_id' | 'team_id'> = {
  matches: 0,
  starts: 0,
  goals: 0,
  assists: 0,
  own_goals: 0,
  penalties_scored: 0,
  yellow_cards: 0,
  red_cards: 0,
  wins: 0,
  clean_sheets: 0,
};

const Tile: React.FC<{ value: number; label: string; tone?: 'accent' | 'ink'; testId?: string }> = ({ value, label, tone = 'ink', testId }) => (
  <div className="flex flex-col items-start gap-1 rounded-card-sm border border-line bg-surface px-3.5 py-3" data-testid={testId}>
    <span className={`font-display font-extrabold leading-none tabular-nums text-[34px] sm:text-[40px] ${tone === 'accent' ? 'text-accent' : 'text-ink'}`}>{value}</span>
    <span className="tf-label !text-[10px]">{label}</span>
  </div>
);

const Chip: React.FC<{ value: number; label: string; swatch?: string }> = ({ value, label, swatch }) => (
  <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs">
    {swatch && <span aria-hidden className="inline-block w-2.5 h-3.5 rounded-[2px]" style={{ background: swatch }} />}
    <span className="font-mono font-bold tabular-nums text-ink">{value}</span>
    <span className="text-muted">{label}</span>
  </span>
);

export const PlayerStatsGrid: React.FC<{ stats: PlayerStats | null | undefined; showStarts?: boolean }> = ({ stats, showStarts }) => {
  const s = { ...ZERO, ...(stats ?? {}) };
  return (
    <section aria-label="Match stats" className="flex flex-col gap-3" data-testid="player-stats">
      <div className="grid grid-cols-4 gap-2 sm:gap-3">
        <Tile value={s.goals} label="Goals" tone="accent" testId="stat-goals" />
        <Tile value={s.assists} label="Assists" testId="stat-assists" />
        <Tile value={s.matches} label="Apps" testId="stat-apps" />
        <Tile value={s.wins} label="Wins" testId="stat-wins" />
      </div>
      <div className="flex flex-wrap gap-2">
        {showStarts && <Chip value={s.starts} label={s.starts === 1 ? 'start' : 'starts'} />}
        {s.clean_sheets > 0 && <Chip value={s.clean_sheets} label={s.clean_sheets === 1 ? 'clean sheet' : 'clean sheets'} />}
        <Chip value={s.penalties_scored} label={s.penalties_scored === 1 ? 'penalty' : 'penalties'} />
        <Chip value={s.yellow_cards} label={s.yellow_cards === 1 ? 'yellow' : 'yellows'} swatch="#facc15" />
        <Chip value={s.red_cards} label={s.red_cards === 1 ? 'red' : 'reds'} swatch="#ef4444" />
        {s.own_goals > 0 && <Chip value={s.own_goals} label={s.own_goals === 1 ? 'own goal' : 'own goals'} />}
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ fixtures */

const SectionTitle: React.FC<{ children: React.ReactNode; aside?: React.ReactNode }> = ({ children, aside }) => (
  <h2 className="tf-label text-ink flex items-center gap-3">
    {children}
    <span className="h-px flex-1 bg-line" aria-hidden />
    {aside}
  </h2>
);

const kickoffText = (iso: string | null) => {
  if (!iso) return 'Kick-off to be confirmed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Kick-off to be confirmed';
  return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
};

export const NextMatchCard: React.FC<{ teamId: string | null; matches: Match[]; teamById: Map<string, Team> }> = ({ teamId, matches, teamById }) => {
  const path = useTournamentPath();
  const next = nextMatchFor(teamId, matches);
  if (!teamId) return null;
  if (!next) {
    return (
      <section className="flex flex-col gap-3" data-testid="next-match">
        <SectionTitle>Next match</SectionTitle>
        <p className="tf-panel px-4 py-6 text-sm text-muted text-center">No match scheduled yet. Fixtures appear here once they are drawn.</p>
      </section>
    );
  }
  const home = next.home_team_id === teamId;
  const opponentId = home ? next.away_team_id : next.home_team_id;
  const opponent = opponentId ? teamById.get(opponentId) ?? null : null;
  const mine = teamById.get(teamId) ?? null;
  const live = next.status === 'live' || (next.status as string) === 'half_time';
  return (
    <section className="flex flex-col gap-3" data-testid="next-match">
      <SectionTitle aside={live ? <LiveIndicator /> : null}>{live ? 'Playing now' : 'Next match'}</SectionTitle>
      <Link to={path(`/matches/${next.id}`)} className="tf-panel group block px-4 py-4 sm:px-6 hover:bg-surface-2 transition-colors">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <span className="flex flex-col items-center gap-2 min-w-0 text-center">
            <Crest team={mine} size={44} />
            <span className="font-display font-bold text-sm text-ink truncate max-w-full">{mine?.name ?? 'Your team'}</span>
          </span>
          <span className="flex flex-col items-center">
            {live ? (
              <span className="font-display font-extrabold text-3xl tabular-nums text-ink">
                {home ? next.home_score : next.away_score}
                <span className="text-muted mx-1">–</span>
                {home ? next.away_score : next.home_score}
              </span>
            ) : (
              <span className="font-display font-extrabold text-xl text-muted">vs</span>
            )}
            <span className="tf-label !text-[10px] mt-1">{home ? 'Home' : 'Away'}</span>
          </span>
          <span className="flex flex-col items-center gap-2 min-w-0 text-center" data-testid="next-opponent">
            <Crest team={opponent ?? { name: 'TBD' }} size={44} />
            <span className="font-display font-bold text-sm text-ink truncate max-w-full">{opponent?.name ?? 'To be decided'}</span>
          </span>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" aria-hidden />
            {kickoffText(next.scheduled_at)}
          </span>
          {next.venue && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" aria-hidden />
              {next.venue}
            </span>
          )}
        </div>
      </Link>
    </section>
  );
};

const RESULT_STYLE: Record<'W' | 'D' | 'L', string> = {
  W: 'bg-good text-white',
  D: 'bg-surface-2 text-ink border border-line',
  L: 'bg-bad text-white',
};

export const RecentResults: React.FC<{ playerId: string; teamId: string | null; matches: Match[]; teamById: Map<string, Team> }> = ({
  playerId,
  teamId,
  matches,
  teamById,
}) => {
  const path = useTournamentPath();
  const recent = recentResultsFor(teamId, matches, 5);
  if (!teamId || !recent.length) return null;
  const lines = playerMatchLines(playerId, matches.flatMap(m => (m.events ?? []) as unknown as StatsEvent[]));
  return (
    <section className="flex flex-col gap-3" data-testid="recent-results">
      <SectionTitle>Recent results</SectionTitle>
      <ul className="tf-panel divide-y divide-line overflow-hidden">
        {recent.map(m => {
          const home = m.home_team_id === teamId;
          const opponentId = home ? m.away_team_id : m.home_team_id;
          const opponent = opponentId ? teamById.get(opponentId) : undefined;
          const r = resultFor(teamId, m) ?? 'D';
          const did = describeLine(lines.get(m.id));
          return (
            <li key={m.id}>
              <Link to={path(`/matches/${m.id}`)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors">
                <span className={`grid place-items-center w-7 h-7 rounded-md font-display font-extrabold text-xs ${RESULT_STYLE[r]}`} aria-label={r === 'W' ? 'Win' : r === 'L' ? 'Loss' : 'Draw'}>
                  {r}
                </span>
                <Crest team={opponent ?? { name: '?' }} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink truncate">
                    <span className="text-muted font-normal">{home ? 'vs' : 'at'}</span> {opponent?.name ?? 'Opponent'}
                  </span>
                  {did && (
                    <span className="block text-xs text-accent font-semibold truncate" data-testid="result-contribution">
                      {did}
                    </span>
                  )}
                </span>
                <span className="font-display font-extrabold tabular-nums text-ink">
                  {home ? m.home_score : m.away_score}–{home ? m.away_score : m.home_score}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/* ------------------------------------------------------------------ top scorers */

export const TopScorersCard: React.FC<{
  playerId: string;
  stats: PlayerStats[];
  playerById: Map<string, Player>;
  teamById: Map<string, Team>;
  /** "You" instead of the player's name in the rank line. */
  isMe?: boolean;
}> = ({ playerId, stats, playerById, teamById, isMe }) => {
  const path = useTournamentPath();
  const board = leaderboard(stats, 'goals');
  const top = board.slice(0, 5);
  const rank = rankOf(stats, 'goals', playerId);
  const mine = stats.find(s => s.player_id === playerId);
  const inTop = top.some(r => r.stats.player_id === playerId);
  return (
    <section className="flex flex-col gap-3" data-testid="top-scorers">
      <SectionTitle
        aside={
          <Link to={path('/stats')} className="inline-flex items-center gap-1 text-muted hover:text-ink normal-case tracking-normal">
            All stats <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        }
      >
        Top scorers
      </SectionTitle>
      <div className="tf-panel overflow-hidden">
        <p className="flex items-center gap-2 px-4 py-3 text-sm border-b border-line bg-surface-2" data-testid="my-rank">
          <Trophy className="w-4 h-4 text-accent shrink-0" aria-hidden />
          {rank ? (
            <span>
              {isMe ? 'You are' : `${playerById.get(playerId)?.full_name ?? 'This player'} is`} <strong className="text-ink">{ordinal(rank)}</strong> with{' '}
              {mine?.goals} {mine?.goals === 1 ? 'goal' : 'goals'}.
            </span>
          ) : (
            <span className="text-muted">{isMe ? 'Score your first goal to join the list.' : 'Not on the scoresheet yet.'}</span>
          )}
        </p>
        {top.length ? (
          <ol>
            {top.map(r => (
              <ScorerRow key={r.stats.player_id} rank={r.rank} value={r.value} stats={r.stats} player={playerById.get(r.stats.player_id)} team={r.stats.team_id ? teamById.get(r.stats.team_id) : undefined} highlight={r.stats.player_id === playerId} />
            ))}
            {!inTop && rank && mine && (
              <ScorerRow rank={rank} value={mine.goals} stats={mine} player={playerById.get(playerId)} team={mine.team_id ? teamById.get(mine.team_id) : undefined} highlight gap />
            )}
          </ol>
        ) : (
          <p className="px-4 py-6 text-sm text-muted text-center">No goals yet. The race starts with the first match.</p>
        )}
      </div>
    </section>
  );
};

const ScorerRow: React.FC<{ rank: number; value: number; stats: PlayerStats; player?: Player; team?: Team; highlight?: boolean; gap?: boolean }> = ({
  rank,
  value,
  stats,
  player,
  team,
  highlight,
  gap,
}) => {
  const path = useTournamentPath();
  return (
    <li className={`border-t border-line first:border-t-0 ${gap ? 'border-dashed' : ''}`} data-highlight={highlight ? '' : undefined}>
      <Link to={path(`/players/${stats.player_id}`)} className={`flex items-center gap-3 px-4 py-2.5 transition-colors ${highlight ? 'bg-accent/10' : 'hover:bg-surface-2'}`}>
        <span className="w-6 text-right font-mono text-xs tabular-nums text-muted">{rank}</span>
        <span className="w-8 h-8 shrink-0 overflow-hidden rounded-md bg-surface-2 border border-line grid place-items-center font-display font-bold text-[11px] text-muted">
          {player?.photo_url ? <img src={player.photo_url} alt="" className="w-full h-full object-cover" loading="lazy" /> : initials(player?.full_name ?? '?')}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1.5 text-sm truncate ${highlight ? 'font-bold text-ink' : 'font-semibold text-ink'}`}>
            <span className="truncate">{player?.full_name ?? 'Player'}</span>
            {player && isTeamCaptain(team, player.id, player) && <CaptainBadge size={14} />}
          </span>
          {team && <span className="block text-[11px] text-muted truncate">{team.name}</span>}
        </span>
        <span className="font-display font-extrabold text-lg tabular-nums text-ink">{value}</span>
      </Link>
    </li>
  );
};

/* ------------------------------------------------------------------ the whole profile */

export const PlayerProfileView: React.FC<{
  player: Player;
  team: Team | null;
  member: TeamMember | null;
  stats: PlayerStats[];
  matches: Match[];
  playerById: Map<string, Player>;
  teamById: Map<string, Team>;
  isMe?: boolean;
  onChangePhoto?: () => void;
  eyebrow?: string;
}> = ({ player, team, member, stats, matches, playerById, teamById, isMe, onChangePhoto, eyebrow }) => {
  const t = useOptionalTournament();
  if (featuresOf(t?.tournament).categories) {
    return <BadmintonProfileView player={player} team={team} member={member} matches={matches} teams={[...teamById.values()]} teamById={teamById} onChangePhoto={onChangePhoto} eyebrow={eyebrow} />;
  }
  return <FootballProfileView player={player} team={team} member={member} stats={stats} matches={matches} playerById={playerById} teamById={teamById} isMe={isMe} onChangePhoto={onChangePhoto} eyebrow={eyebrow} />;
};

const FootballProfileView: React.FC<React.ComponentProps<typeof PlayerProfileView>> = ({ player, team, member, stats, matches, playerById, teamById, isMe, onChangePhoto, eyebrow }) => {
  const mine = stats.find(s => s.player_id === player.id) ?? null;
  const showStarts = (mine?.starts ?? 0) > 0;
  return (
    <Stagger className="flex flex-col gap-7 sm:gap-8 max-w-3xl mx-auto w-full">
      <Reveal>
        <PlayerHeroCard player={player} team={team} member={member} onChangePhoto={onChangePhoto} eyebrow={eyebrow} />
      </Reveal>
      <Reveal>
        <PlayerStatsGrid stats={mine} showStarts={showStarts} />
      </Reveal>
      <Reveal>
        <NextMatchCard teamId={team?.id ?? null} matches={matches} teamById={teamById} />
      </Reveal>
      <Reveal>
        <RecentResults playerId={player.id} teamId={team?.id ?? null} matches={matches} teamById={teamById} />
      </Reveal>
      <Reveal>
        <TopScorersCard playerId={player.id} stats={stats} playerById={playerById} teamById={teamById} isMe={isMe} />
      </Reveal>
    </Stagger>
  );
};
