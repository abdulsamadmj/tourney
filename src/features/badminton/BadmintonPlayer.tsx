/**
 * Badminton on the player pages (docs/design/BADMINTON.md section 3): the player's numbers (played,
 * won, lost, games, points; src/lib/sport/badmintonStats.ts), their entry's next match and results,
 * and the stats page (a leaderboard by wins, per category). Match stats only, no ratings.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, MapPin } from 'lucide-react';
import { LiveIndicator } from '@/components/ui/Badge';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { Reveal, Stagger } from '@/components/ui/Reveal';
import { useTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { fixtureDay } from '@/features/tournament/bracket/fixtures';
import { categoryOf, gamesLine } from '@/lib/sport/badminton';
import { isBye } from '@/lib/sport/badmintonDraw';
import { ZERO_LINE, badmintonPlayerStats, byWins, type BadmintonLine, type BadmintonPlayerStats } from '@/lib/sport/badmintonStats';
import type { Match, Player, Team, TeamMember } from '@/types/database.types';
import { PlayerHeroCard } from '@/features/player/PlayerProfile';
import { usePlayerLookups, usePlayerModule } from '@/features/player/usePlayerModule';
import { CategoryChips, EntryFace, scoreOfMatch, settingsOf, timeOf, useRoundLabels, winnerSideOf } from './shared';

/** Every player's badminton line, from the player module's data. */
export function useBadmintonPlayerStats(teams: readonly Team[], matches: readonly Match[]): Map<string, BadmintonPlayerStats> {
  return useMemo(
    () =>
      badmintonPlayerStats({
        matches,
        members: teams.flatMap(t => (t.members ?? []).map(m => ({ player_id: m.player_id, team_id: t.id }))),
        teams,
      }),
    [teams, matches],
  );
}

const Tile: React.FC<{ value: number | string; label: string; accent?: boolean; testId?: string }> = ({ value, label, accent, testId }) => (
  <div className="flex flex-col items-start gap-1 rounded-card-sm border border-line bg-surface px-3.5 py-3" data-testid={testId}>
    <span className={`font-display font-extrabold leading-none tabular-nums text-[30px] sm:text-[40px] ${accent ? 'text-accent' : 'text-ink'}`}>{value}</span>
    <span className="tf-label !text-[10px]">{label}</span>
  </div>
);

/** Played, won, lost; games and points won-lost. */
export const BadmintonStatsGrid: React.FC<{ line: BadmintonLine | null | undefined }> = ({ line }) => {
  const s = line ?? ZERO_LINE;
  return (
    <section aria-label="Match stats" className="flex flex-col gap-3" data-testid="badminton-player-stats">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Tile value={s.played} label="Played" testId="stat-played" />
        <Tile value={s.won} label="Won" accent testId="stat-won" />
        <Tile value={s.lost} label="Lost" testId="stat-lost" />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Tile value={`${s.games_won}-${s.games_lost}`} label="Games won-lost" testId="stat-games" />
        <Tile value={`${s.points_won}-${s.points_lost}`} label="Points won-lost" testId="stat-points" />
      </div>
    </section>
  );
};

const SectionTitle: React.FC<{ children: React.ReactNode; aside?: React.ReactNode }> = ({ children, aside }) => (
  <h2 className="tf-label text-ink flex items-center gap-3">
    {children}
    <span className="h-px flex-1 bg-line" aria-hidden />
    {aside}
  </h2>
);

/** The entry's next match (or the one on court now) and its results. */
export const BadmintonEntryMatches: React.FC<{ team: Team | null; matches: Match[]; teamById: Map<string, Team> }> = ({ team, matches, teamById }) => {
  const path = useTournamentPath();
  const labelOf = useRoundLabels(matches);
  if (!team) return null;
  const mine = matches.filter(m => (m.home_team_id === team.id || m.away_team_id === team.id) && !isBye(m));
  const next = mine.filter(m => m.status === 'live').concat(mine.filter(m => m.status === 'scheduled').sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? '')))[0];
  const done = mine.filter(m => m.status === 'completed').sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
  const opponentOf = (m: Match) => {
    const id = m.home_team_id === team.id ? m.away_team_id : m.home_team_id;
    return (id && teamById.get(id)) || null;
  };
  return (
    <>
      <section className="flex flex-col gap-3" data-testid="next-match">
        <SectionTitle aside={next?.status === 'live' ? <LiveIndicator /> : null}>{next?.status === 'live' ? 'Playing now' : 'Next match'}</SectionTitle>
        {next ? (
          <Link to={path(`/matches/${next.id}`)} className="tf-panel block px-4 py-4 sm:px-6 hover:bg-surface-2 transition-colors">
            <div className="flex items-center gap-3">
              <span className="tf-label !text-[10px]">{labelOf(next)}</span>
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className="font-mono text-[11px] text-muted">{next.code}</span>
            </div>
            <div className="mt-3 flex items-center gap-3 min-w-0">
              <span className="text-muted text-sm">vs</span>
              <EntryFace team={opponentOf(next)} size={36} />
              <span className="font-display font-bold text-ink truncate">{opponentOf(next)?.name ?? 'To be decided'}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5" aria-hidden />
                {next.scheduled_at ? `${fixtureDay(next.scheduled_at)} · ${timeOf(next)}` : 'Time to be confirmed'}
              </span>
              {next.venue && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" aria-hidden />
                  {next.venue}
                </span>
              )}
            </div>
          </Link>
        ) : (
          <p className="tf-panel px-4 py-6 text-sm text-muted text-center">{!done.length
              ? 'No match yet. It appears here once the draw is made.'
              : winnerSideOf(done[0]) === (done[0].home_team_id === team.id ? 'home' : 'away')
                ? 'Through: the next match appears once the next round is drawn.'
                : 'No match to come.'}</p>
        )}
      </section>
      {done.length > 0 && (
        <section className="flex flex-col gap-3" data-testid="recent-results">
          <SectionTitle>Results</SectionTitle>
          <ul className="tf-panel divide-y divide-line overflow-hidden">
            {done.map(m => {
              const home = m.home_team_id === team.id;
              const won = winnerSideOf(m) === (home ? 'home' : 'away');
              const score = scoreOfMatch(m);
              const line = score ? gamesLine(score, !home) : `${home ? m.home_score : m.away_score}-${home ? m.away_score : m.home_score}`;
              const opp = opponentOf(m);
              return (
                <li key={m.id}>
                  <Link to={path(`/matches/${m.id}`)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors">
                    <span className={`grid place-items-center w-7 h-7 rounded-md font-display font-extrabold text-xs ${won ? 'bg-good text-white' : 'bg-bad text-white'}`} aria-label={won ? 'Won' : 'Lost'}>
                      {won ? 'W' : 'L'}
                    </span>
                    <EntryFace team={opp} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink truncate">
                        <span className="text-muted font-normal">vs</span> {opp?.name ?? 'Opponent'}
                      </span>
                      <span className="block text-xs text-muted truncate">{labelOf(m)}</span>
                    </span>
                    <span className="font-mono font-bold tabular-nums text-ink text-sm">{line}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
};

/** The whole badminton profile: card, numbers, matches. */
export const BadmintonProfileView: React.FC<{
  player: Player;
  team: Team | null;
  member: TeamMember | null;
  matches: Match[];
  teams: Team[];
  teamById: Map<string, Team>;
  onChangePhoto?: () => void;
  eyebrow?: string;
}> = ({ player, team, member, matches, teams, teamById, onChangePhoto, eyebrow }) => {
  const { settings } = useTournament();
  const stats = useBadmintonPlayerStats(teams, matches);
  const b = settingsOf(settings);
  const cats = (stats.get(player.id)?.categories ?? (team?.category ? [team.category] : [])).map(id => categoryOf(b, id)?.name ?? id);
  return (
    <Stagger className="flex flex-col gap-7 sm:gap-8 max-w-3xl mx-auto w-full">
      <Reveal>
        <PlayerHeroCard player={player} team={team} member={member} onChangePhoto={onChangePhoto} eyebrow={eyebrow} meta={cats.length ? <span className="font-semibold text-sm text-ink" data-testid="player-category">{cats.join(' · ')}</span> : null} />
      </Reveal>
      <Reveal>
        <BadmintonStatsGrid line={stats.get(player.id)} />
      </Reveal>
      <Reveal>
        <BadmintonEntryMatches team={team} matches={matches} teamById={teamById} />
      </Reveal>
    </Stagger>
  );
};

/** /stats of a badminton tournament: every player who has played, by wins (per category). */
export const BadmintonStatsPage: React.FC = () => {
  const { tournament, settings, path } = useTournament();
  const b = settingsOf(settings);
  const data = usePlayerModule(tournament.id);
  const { playerById, memberOf } = usePlayerLookups(data);
  const stats = useBadmintonPlayerStats(data.teams, data.matches);
  const [picked, setPicked] = useState<string | null>(null);
  if (data.loading) return <PageLoader label="Loading stats" />;
  const rows = [...stats.values()].filter(s => s.played > 0 && (!picked || s.categories.includes(picked))).sort(byWins);
  return (
    <div className="flex flex-col gap-6" data-testid="badminton-stats">
      <PageHeader eyebrow={`${rows.length} players have played`} title="Stats" />
      {b.categories.length > 1 && <CategoryChips categories={b.categories} value={picked} onChange={setPicked} />}
      {rows.length ? (
        <div className="tf-panel overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="tf-label !text-[10px] text-left">
                <th className="px-3 sm:px-4 py-2 font-normal w-10">#</th>
                <th className="py-2 font-normal">Player</th>
                <th className="px-2 py-2 font-normal text-center" title="Played">
                  P
                </th>
                <th className="px-2 py-2 font-normal text-center" title="Won">
                  W
                </th>
                <th className="px-2 py-2 font-normal text-center" title="Lost">
                  L
                </th>
                <th className="px-2 py-2 font-normal text-center hidden sm:table-cell">Games</th>
                <th className="px-3 sm:px-4 py-2 font-normal text-right">Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => {
                const p = playerById.get(s.player_id);
                const team = memberOf.get(s.player_id)?.team;
                return (
                  <tr key={s.player_id} className="border-t border-line">
                    <td className="px-3 sm:px-4 py-2.5 font-mono text-muted">{i + 1}</td>
                    <td className="py-2.5 min-w-0">
                      <Link to={path(`/players/${s.player_id}`)} className="flex items-center gap-2.5 min-w-0 hover:underline">
                        {p && <PlayerPhoto player={p} fill={team?.primary_color} fullColor className="w-8 h-8 rounded-full shrink-0" />}
                        <span className="min-w-0">
                          <span className="block font-semibold text-ink truncate max-w-[40vw] sm:max-w-none">{p?.full_name ?? 'Player'}</span>
                          <span className="block text-[11px] text-muted truncate">{s.categories.join(' · ')}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-2 py-2.5 text-center">{s.played}</td>
                    <td className="px-2 py-2.5 text-center font-bold text-ink">{s.won}</td>
                    <td className="px-2 py-2.5 text-center">{s.lost}</td>
                    <td className="px-2 py-2.5 text-center hidden sm:table-cell font-mono">
                      {s.games_won}-{s.games_lost}
                    </td>
                    <td className="px-3 sm:px-4 py-2.5 text-right font-mono">
                      {s.points_won}-{s.points_lost}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="tf-panel py-16 text-center text-sm text-muted">No matches played yet. The table fills as results come in.</div>
      )}
    </div>
  );
};
