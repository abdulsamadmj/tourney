import React from 'react';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import type { StandingsRow, Team } from '@/types/database.types';
import { Crest } from './Crest';
import { Table } from './Table';

export interface StandingsTableProps {
  rows: StandingsRow[];
  /** Teams (for crest colours and badges), matched by id. Without one, the row's `team_logo`. */
  teams?: Team[];
  /** Rows above the qualification line (default 0 = no line). */
  advancing?: number;
  dense?: boolean;
  /** Show only the first N rows. */
  limit?: number;
  /** GF / GA columns (default true; hidden below 640px). */
  showGoals?: boolean;
  /** Link team names to /teams/:id (default true). */
  linkTeams?: boolean;
  className?: string;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** League table on `tf-table`: leader row highlighted, qualification line under the advancing places. */
export const StandingsTable: React.FC<StandingsTableProps> = ({
  rows,
  teams = [],
  advancing = 0,
  dense,
  limit,
  showGoals = true,
  linkTeams = true,
  className = '',
}) => {
  const path = useTournamentPath();
  const byId = new Map(teams.map(t => [t.id, t]));
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <Table dense={dense} className={`[&_th]:px-1.5 [&_td]:px-1.5 sm:[&_th]:px-3 sm:[&_td]:px-3 ${className}`}>
      <thead>
        <tr>
          <th className="w-8 sm:w-10 !text-center">#</th>
          <th>Club</th>
          <th className="tf-num" title="Played">P</th>
          <th className="tf-num" title="Won">W</th>
          <th className="tf-num" title="Drawn">D</th>
          <th className="tf-num" title="Lost">L</th>
          {showGoals && (
            <th className="tf-num hidden sm:table-cell" title="Goals for">
              GF
            </th>
          )}
          {showGoals && (
            <th className="tf-num hidden sm:table-cell" title="Goals against">
              GA
            </th>
          )}
          <th className="tf-num" title="Goal difference">GD</th>
          <th className="tf-num !text-ink" title="Points">Pts</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((row, idx) => {
          const team = byId.get(row.team_id);
          const lineBelow = advancing > 0 && idx === advancing - 1 && idx < shown.length - 1;
          const cell = lineBelow ? 'border-b-2! border-b-ink! border-solid!' : '';
          const name = (
            <span className="flex items-center gap-2.5 min-w-0">
              <Crest team={team} name={row.team_name} logo={team?.logo_url ?? row.team_logo} size={dense ? 24 : 28} />
              <span className="font-semibold truncate">{row.team_name}</span>
            </span>
          );
          return (
            <tr
              key={row.team_id}
              data-highlight={idx === 0 && row.played > 0 ? '' : undefined}
              data-leader={idx === 0 && row.played > 0 ? 'true' : undefined}
            >
              <td className={`text-center font-mono tabular-nums ${idx < advancing ? 'font-bold' : 'text-muted'} ${cell}`}>{idx + 1}</td>
              <td className={`max-w-[112px] sm:max-w-[220px] ${cell}`}>
                {linkTeams ? (
                  <Link to={path(`/teams/${row.team_id}`)} className="block hover:underline underline-offset-4">
                    {name}
                  </Link>
                ) : (
                  name
                )}
              </td>
              <td className={`tf-num ${cell}`}>{row.played}</td>
              <td className={`tf-num ${cell}`}>{row.won}</td>
              <td className={`tf-num ${cell}`}>{row.drawn}</td>
              <td className={`tf-num ${cell}`}>{row.lost}</td>
              {showGoals && <td className={`tf-num hidden sm:table-cell ${cell}`}>{row.goals_for}</td>}
              {showGoals && <td className={`tf-num hidden sm:table-cell ${cell}`}>{row.goals_against}</td>}
              <td className={`tf-num ${cell}`}>{signed(row.goal_difference)}</td>
              <td className={`tf-num font-bold text-[1.08em] ${cell}`}>{row.points}</td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
};
