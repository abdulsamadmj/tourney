/**
 * /t/:slug/stats (and /admin/stats in the admin panel): the tournament's player stats. Top scorers,
 * assists, clean sheets (goalkeepers) and discipline (cards), each a table with shared ranks; rows
 * open the player's public page. Match stats only (no ratings).
 */
import { BadmintonStatsPage } from '@/features/badminton/BadmintonPlayer';
import { featuresOf } from '@/lib/sport/sport';
import React from 'react';
import { Link } from 'react-router-dom';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useAuth } from '@/features/authentication/AuthContext';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Crest } from '@/components/ui/Crest';
import { Reveal, Stagger } from '@/components/ui/Reveal';
import type { PlayerStats } from '@/lib/matchday/contract';
import { leaderboard, type LeaderRow } from '@/lib/matchday/stats';
import type { Player, Team } from '@/types/database.types';
import { usePlayerLookups, usePlayerModule } from './usePlayerModule';
import { CaptainBadge } from '@/components/ui/CaptainBadge';
import { isTeamCaptain } from '@/lib/teamCaptain';
import { awardsOf } from '@/lib/tournament/awards';
import { Trophy, ArrowRight } from 'lucide-react';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();

/** Players with a card, reds first then yellows, with shared ranks. */
export function disciplineBoard(stats: readonly PlayerStats[]): LeaderRow[] {
  const rows = stats.filter(s => s.red_cards > 0 || s.yellow_cards > 0).sort((a, b) => b.red_cards - a.red_cards || b.yellow_cards - a.yellow_cards || (a.player_id < b.player_id ? -1 : 1));
  const out: LeaderRow[] = [];
  rows.forEach((s, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.red_cards === s.red_cards && prev.yellow_cards === s.yellow_cards;
    out.push({ rank: tied ? out[i - 1].rank : i + 1, stats: s, value: s.red_cards * 3 + s.yellow_cards });
  });
  return out;
}

interface Column {
  label: string;
  short: string;
  get: (s: PlayerStats) => number;
  strong?: boolean;
}

const BoardTable: React.FC<{
  title: string;
  rows: LeaderRow[];
  columns: Column[];
  empty: string;
  playerById: Map<string, Player>;
  teamById: Map<string, Team>;
  meId: string | null;
  testId: string;
}> = ({ title, rows, columns, empty, playerById, teamById, meId, testId }) => {
  const { path } = useTournament();
  return (
    <section className="flex flex-col gap-3 min-w-0" data-testid={testId}>
      <h2 className="tf-label text-ink flex items-center gap-3">
        {title}
        <span className="h-px flex-1 bg-line" aria-hidden />
        <span className="tabular-nums">{rows.length}</span>
      </h2>
      {rows.length ? (
        <div className="tf-table-wrap tf-panel !p-0">
          <table className="tf-table tf-table-dense w-full">
            <thead>
              <tr>
                <th className="w-10 tf-num">#</th>
                <th>Player</th>
                {columns.map(c => (
                  <th key={c.label} className="tf-num" title={c.label}>
                    <abbr title={c.label} className="no-underline">
                      {c.short}
                    </abbr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const p = playerById.get(r.stats.player_id);
                const team = r.stats.team_id ? teamById.get(r.stats.team_id) : undefined;
                return (
                  <tr key={r.stats.player_id} data-highlight={r.stats.player_id === meId ? '' : undefined}>
                    <td className="tf-num text-muted">{r.rank}</td>
                    <td className="min-w-0">
                      <Link to={path(`/players/${r.stats.player_id}`)} className="flex items-center gap-2.5 min-w-0 hover:underline underline-offset-2">
                        <span className="w-8 h-8 shrink-0 overflow-hidden rounded-md bg-surface-2 border border-line grid place-items-center font-display font-bold text-[11px] text-muted">
                          {p?.photo_url ? <img src={p.photo_url} alt="" className="w-full h-full object-cover" loading="lazy" /> : initials(p?.full_name ?? '?')}
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 font-semibold text-ink max-w-[42vw] sm:max-w-[220px]">
                            <span className="truncate">{p?.full_name ?? 'Player'}</span>
                            {p && isTeamCaptain(team, p.id, p) && <CaptainBadge size={14} />}
                          </span>
                          {team && (
                            <span className="flex items-center gap-1.5 text-[11px] text-muted truncate">
                              <Crest team={team} size={14} />
                              <span className="truncate">{team.name}</span>
                            </span>
                          )}
                        </span>
                      </Link>
                    </td>
                    {columns.map(c => (
                      <td key={c.label} className={`tf-num ${c.strong ? 'font-bold text-ink text-base' : 'text-muted'}`}>
                        {c.get(r.stats)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="tf-panel px-4 py-8 text-sm text-muted text-center">{empty}</p>
      )}
    </section>
  );
};

/** StatsPage of a football tournament (badminton: BadmintonStatsPage). */
const FootballStatsPage: React.FC = () => {
  const { tournament, settings, path } = useTournament();
  const awards = awardsOf(settings);
  const { player: me } = useAuth();
  const data = usePlayerModule(tournament.id);
  const { playerById, teamById } = usePlayerLookups(data);
  if (data.loading) return <PageLoader label="Loading stats" />;
  const meId = me && me.tournament.id === tournament.id ? me.player_id : null;
  const goals = leaderboard(data.stats, 'goals', 20);
  const assists = leaderboard(data.stats, 'assists', 20);
  const cleanSheets = leaderboard(data.stats, 'clean_sheets', 20);
  const cards = disciplineBoard(data.stats).slice(0, 20);
  // Every goal of the tournament (own goals count on the scoreboard too).
  const totalGoals = data.stats.reduce((n, s) => n + s.goals + s.own_goals, 0);
  const played = data.matches.filter(m => m.status === 'completed').length;
  const common = { playerById, teamById, meId };
  return (
    <div data-testid="stats-page">
    <Stagger className="flex flex-col gap-8">
      <PageHeader
        eyebrow={tournament.name}
        title="Stats"
        description="Goals, assists, clean sheets and cards from every match played, updated live."
        actions={
          <div className="flex items-center gap-5">
            <span className="flex flex-col items-end">
              <span className="font-display font-extrabold text-3xl tabular-nums text-ink">{totalGoals}</span>
              <span className="tf-label !text-[10px]">Goals</span>
            </span>
            <span className="flex flex-col items-end">
              <span className="font-display font-extrabold text-3xl tabular-nums text-ink">{played}</span>
              <span className="tf-label !text-[10px]">Played</span>
            </span>
          </div>
        }
      />
      {awards.published && (
        <Reveal>
          <Link to={path('/awards')} className="tf-panel group flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-l-4 border-l-accent" data-testid="stats-awards-link">
            <Trophy className="w-5 h-5 text-accent shrink-0" aria-hidden />
            <span className="flex-1 font-display font-bold text-ink text-sm">The season is over: see the awards</span>
            <ArrowRight className="w-4 h-4 text-ink transition-transform group-hover:translate-x-1 shrink-0" aria-hidden />
          </Link>
        </Reveal>
      )}
      <Reveal>
        <BoardTable
          title="Top scorers"
          testId="board-goals"
          rows={goals}
          columns={[
            { label: 'Goals', short: 'G', get: s => s.goals, strong: true },
            { label: 'Penalties', short: 'Pen', get: s => s.penalties_scored },
            { label: 'Assists', short: 'A', get: s => s.assists },
            { label: 'Appearances', short: 'Apps', get: s => s.matches },
          ]}
          empty="No goals yet. The race starts with the first match."
          {...common}
        />
      </Reveal>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <Reveal>
          <BoardTable
            title="Assists"
            testId="board-assists"
            rows={assists}
            columns={[
              { label: 'Assists', short: 'A', get: s => s.assists, strong: true },
              { label: 'Goals', short: 'G', get: s => s.goals },
              { label: 'Appearances', short: 'Apps', get: s => s.matches },
            ]}
            empty="No assists yet."
            {...common}
          />
        </Reveal>
        <Reveal>
          <BoardTable
            title="Clean sheets"
            testId="board-clean-sheets"
            rows={cleanSheets}
            columns={[
              { label: 'Clean sheets', short: 'CS', get: s => s.clean_sheets, strong: true },
              { label: 'Appearances', short: 'Apps', get: s => s.matches },
            ]}
            empty="No clean sheets yet: a keeper gets one for a finished match without conceding."
            {...common}
          />
        </Reveal>
        <Reveal>
          <BoardTable
            title="Cards"
            testId="board-cards"
            rows={cards}
            columns={[
              { label: 'Red cards', short: 'Red', get: s => s.red_cards, strong: true },
              { label: 'Yellow cards', short: 'Yel', get: s => s.yellow_cards, strong: true },
            ]}
            empty="A clean tournament so far: no cards."
            {...common}
          />
        </Reveal>
      </div>
    </Stagger>
    </div>
  );
};


/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const StatsPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonStatsPage /> : <FootballStatsPage />;
};

export default StatsPage;
