import React from 'react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { firstRoundWord, matchBuckets, tableOf } from '@/features/tournament/live/visuals/model';
import { glue } from '../shared';
import { BoardRoot } from './DrawBoard';
import { BoardHead, MatchRow, TChip, tickOf } from './parts';
import { two } from './util';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * Group stage (and league) as classification towers: each group a timing tower (position cell,
 * team, P W D L GD, points), the qualifying places' position cells in signal red with the red rule
 * under the last one; beside it the matches: live (the white cell), next up, results. The
 * tournament table only: no player ratings or stats.
 */
export const PitWallGroupsBoard: React.FC<StageBoardProps> = ({ variant, stage, groups, standings, matches, teamsById, format, myTeamId, reducedMotion }) => {
  const league = stage === 'league' || format.type === 'league';
  const advance = league ? 0 : format.advancePerGroup;
  const tables = groups.length
    ? groups
    : Object.keys(standings).map((id, i) => ({
        id,
        name: Object.keys(standings).length > 1 ? String.fromCharCode(65 + i) : '',
        teams: standings[id].map((r, k) => ({ team_id: r.team_id, position: k + 1 })),
      }));
  const own = matches.filter(m => !m.code || /^(G|L)-/.test(m.code) || m.stage === 'group');
  const b = matchBuckets(own, { next: 3, recent: variant === 'phone' ? 3 : 2 });
  const played = own.filter(m => m.status === 'completed').length;
  const rowsMax = Math.max(1, ...tables.map(t => t.teams.length || (standings[t.id]?.length ?? 0)));

  return (
    <BoardRoot
      variant={variant}
      reduced={reducedMotion}
      kind="groups"
      className="pwt-gs"
      style={{ '--tables': tables.length, '--tcols': tables.length > 2 ? 2 : 1, '--rows': rowsMax } as React.CSSProperties}
    >
      <BoardHead
        title={league ? 'League' : 'Group stage'}
        live={b.live.length ? 'Live' : null}
        done={!b.live.length ? (played === own.length && own.length ? 'Stage complete' : 'Classification') : null}
        stats={[{ k: 'Played', v: two(played), of: two(own.length) }]}
      />

      <div className="pwt-gs-tables">
        {tables.map((g, gi) => {
          const rows = tableOf(g, standings, advance);
          return (
            <div className="pwr-cell pwt-table" key={g.id} style={{ '--i': 1 + gi } as React.CSSProperties}>
              <div className="pwr-in">
                <div className="pwt-tower-h">
                  <b>{league ? 'Classification' : `Group ${g.name}`}</b>
                  {advance > 0 && gi === 0 && (
                    <span className="pwt-legend">
                      <i aria-hidden /> Top {advance} to the {firstRoundWord(advance * tables.length)}
                    </span>
                  )}
                </div>
                <div className="pwt-trow pwt-trow-h" aria-hidden>
                  <span />
                  <span className="pwt-c-team">Team</span>
                  <span>P</span>
                  <span>W</span>
                  <span>D</span>
                  <span>L</span>
                  <span>GD</span>
                  <span className="pwt-c-pts">Pts</span>
                </div>
                <div className="pwt-trows" role="table" aria-label={league ? 'Table' : `Group ${g.name}`}>
                  {rows.map(r => {
                    const team = teamsById[r.team_id];
                    const q = r.qualifies || (advance > 0 && r.rank <= advance);
                    return (
                      <div
                        key={r.team_id}
                        className="pwt-trow"
                        role="row"
                        data-q={q ? '' : undefined}
                        data-cut={advance > 0 && r.rank === advance && rows.length > advance ? '' : undefined}
                        data-mine={r.team_id === myTeamId ? '' : undefined}
                      >
                        <span className="pwr-trow-slot">{r.rank}</span>
                        <span className="pwt-c-team pwt-row-in">
                          <span className="pw-tick" style={{ background: tickOf(team) }} />
                          <TChip team={team} />
                          <span className="pwt-row-name">{glue(team?.name ?? 'Team')}</span>
                        </span>
                        <span>{r.played}</span>
                        <span>{r.won}</span>
                        <span>{r.drawn}</span>
                        <span>{r.lost}</span>
                        <span>{r.gd > 0 ? `+${r.gd}` : r.gd}</span>
                        <span className="pwt-c-pts">{r.points}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="pwt-gs-matches" aria-label="Matches">
        {b.live.length > 0 && (
          <div className="pwr-cell pwt-bucket" data-kind="live" style={{ '--i': 1 + tables.length } as React.CSSProperties}>
            <div className="pwr-in">
              <span className="pw-label">Live now</span>
              <ul>
                {b.live.map(m => (
                  <MatchRow key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} big />
                ))}
              </ul>
            </div>
          </div>
        )}
        {b.next.length > 0 && (
          <div className="pwr-cell pwt-bucket" data-kind="next" style={{ '--i': 2 + tables.length } as React.CSSProperties}>
            <div className="pwr-in">
              <span className="pw-label">Next up</span>
              <ul>
                {b.next.map(m => (
                  <MatchRow key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                ))}
              </ul>
            </div>
          </div>
        )}
        {b.recent.length > 0 && (
          <div className="pwr-cell pwt-bucket" data-kind="recent" style={{ '--i': 3 + tables.length } as React.CSSProperties}>
            <div className="pwr-in">
              <span className="pw-label">Results</span>
              <ul>
                {b.recent.map(m => (
                  <MatchRow key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                ))}
              </ul>
            </div>
          </div>
        )}
        {!b.live.length && !b.next.length && !b.recent.length && (
          <div className="pwr-cell pwt-bucket" style={{ '--i': 1 + tables.length } as React.CSSProperties}>
            <div className="pwr-in">
              <span className="pwt-empty">Fixtures coming up</span>
            </div>
          </div>
        )}
      </div>
    </BoardRoot>
  );
};
