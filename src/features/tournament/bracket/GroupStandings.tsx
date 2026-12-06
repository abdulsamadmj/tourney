import React from 'react';
import type { StandingsRow, Team } from '@/types/database.types';
import type { FormatConfig, StageBoardProps, TournamentStage } from '@/lib/tournament/format/contract';
import { Panel } from '@/components/ui/Panel';
import { StandingsTable } from '@/components/ui/StandingsTable';
import { tiebreakNote } from './labels';

type EngineRow = StageBoardProps['standings'][string][number];

/** Engine standings row -> the table's row shape (names and badges from the teams list). */
export function toStandingsRow(row: EngineRow, group: { id: string; name: string }, team: Team | undefined): StandingsRow {
  return {
    tournament_id: team?.tournament_id ?? '',
    group_id: group.id,
    group_name: group.name,
    team_id: row.team_id,
    team_name: team?.name ?? 'Team',
    team_logo: team?.logo_url ?? null,
    played: row.played,
    won: row.won,
    drawn: row.drawn,
    lost: row.lost,
    goals_for: row.gf,
    goals_against: row.ga,
    goal_difference: row.gd,
    points: row.points,
  };
}

/** Rows of one group: the engine's ranking, else its drawn teams at zero (draw position order). */
export function groupRows(group: StageBoardProps['groups'][number], standings: StageBoardProps['standings'], teamsById: Record<string, Team>): StandingsRow[] {
  const ranked = standings[group.id];
  if (ranked?.length) return [...ranked].sort((a, b) => a.rank - b.rank).map(r => toStandingsRow(r, group, teamsById[r.team_id]));
  return [...group.teams]
    .sort((a, b) => a.position - b.position)
    .map(t => toStandingsRow({ team_id: t.team_id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0, rank: t.position, qualifies: false }, group, teamsById[t.team_id]));
}

/**
 * Standings per group (qualifying places above the line), or a note while the groups are not drawn.
 */
export const GroupStandings: React.FC<{
  groups: StageBoardProps['groups'];
  standings: StageBoardProps['standings'];
  teams: Team[];
  format: FormatConfig;
  stage: TournamentStage;
}> = ({ groups, standings, teams, format, stage }) => {
  const teamsById = Object.fromEntries(teams.map(t => [t.id, t]));
  const note = tiebreakNote(format.tiebreakers);
  const league = format.type === 'league';
  const advancing = league ? 1 : format.advancePerGroup;
  if (!groups.length) {
    return (
      <div className="tf-panel px-4 py-12 text-center" data-testid="groups-pending">
        <p className="tf-display text-[22px] sm:text-[26px]">Groups are drawn live</p>
        <p className="mt-2 text-sm text-muted">
          {format.groups} group{format.groups === 1 ? '' : 's'}, top {format.advancePerGroup} go through.{' '}
          {stage === 'group_draw' ? 'The draw is on now: the tables fill in as teams are drawn.' : 'The tables appear here after the group draw.'}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className={`grid grid-cols-1 gap-4 ${groups.length > 1 ? 'lg:grid-cols-2' : ''}`}>
        {groups.map(g => {
          const rows = groupRows(g, standings, teamsById);
          return (
            <Panel
              key={g.id}
              padded={false}
              title={league ? 'League table' : /^group/i.test(g.name) ? g.name : `Group ${g.name}`}
              actions={<span className="tabular-nums">{rows.length} clubs</span>}
              data-testid="group-table"
            >
              {rows.length ? (
                <StandingsTable rows={rows} teams={teams} advancing={Math.min(advancing, rows.length)} dense showGoals={false} />
              ) : (
                <p className="px-4 py-8 text-center text-sm text-muted">Teams are being drawn.</p>
              )}
            </Panel>
          );
        })}
      </div>
      <p className="text-xs text-muted">
        {league ? 'The table decides the champions.' : `Top ${format.advancePerGroup} of each group go through (above the line).`} {note}
      </p>
    </div>
  );
};
