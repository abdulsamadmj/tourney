import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import { CrestSlot, boardAttrs } from './shared';
import { useBoardCrest } from './DrawBoard';
import { MatchLine } from './Matches';
import { firstRoundWord, matchBuckets, tableOf } from './model';

/**
 * Group stage (and league): every group table with the qualifying places marked (top N, a line
 * under the last one), and the matches: live now, next up (kick-off time and pitch), latest results.
 * The tournament table only: no player ratings or stats.
 */
export const SharedGroupsBoard: React.FC<StageBoardProps> = ({ variant, stage, groups, standings, matches, teamsById, format, myTeamId }) => {
  const league = stage === 'league' || format.type === 'league';
  const advance = league ? 0 : format.advancePerGroup;
  // A league (or groups not loaded yet) reads its single table from the standings.
  const tables = groups.length
    ? groups
    : Object.keys(standings).map((id, i) => ({
        id,
        name: Object.keys(standings).length > 1 ? String.fromCharCode(65 + i) : '',
        teams: standings[id].map((r, k) => ({ team_id: r.team_id, position: k + 1 })),
      }));
  const crest = useBoardCrest(variant, tables.length > 2 ? 0.036 : 0.05, 24);
  const mCrest = useBoardCrest(variant, 0.04, 22);
  const own = matches.filter(m => !m.code || /^(G|L)-/.test(m.code) || m.stage === 'group');
  const b = matchBuckets(own, { next: 3, recent: variant === 'phone' ? 3 : 2 });
  const played = own.filter(m => m.status === 'completed').length;
  const cols = variant === 'phone' ? 1 : Math.min(tables.length, 2);

  return (
    <motion.div className="tv-board tv-gs" {...boardAttrs(variant, 'groups')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
      <header className="tv-top">
        <span className="rs-tag rd-display">{league ? 'League' : 'Group stage'}</span>
        <span className="tv-meta rd-label">
          <b>{played}</b> of <b>{own.length}</b> matches played
        </span>
        {advance > 0 && (
          <span className="tv-legend rd-label">
            <i aria-hidden /> Top {advance} to the {firstRoundWord(advance * tables.length)}
          </span>
        )}
      </header>

      <div className="tv-gs-main">
        <section className="tv-tables" style={{ '--cols': cols } as React.CSSProperties}>
          {tables.map(g => {
            const rows = tableOf(g, standings, advance);
            return (
              <div className="tv-table" key={g.id}>
                {g.name && <div className="tv-group-h rd-display">{league ? 'Table' : `Group ${g.name}`}</div>}
                <table>
                  <thead>
                    <tr className="rd-label">
                      <th className="tv-c-rank" aria-label="Position" />
                      <th className="tv-c-team">Team</th>
                      <th>P</th>
                      <th>W</th>
                      <th>D</th>
                      <th>L</th>
                      <th>GD</th>
                      <th className="tv-c-pts">Pts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(r => {
                      const team = teamsById[r.team_id];
                      return (
                        <tr
                          key={r.team_id}
                          data-q={r.qualifies || (advance > 0 && r.rank <= advance) ? '' : undefined}
                          data-cut={advance > 0 && r.rank === advance && rows.length > advance ? '' : undefined}
                          data-mine={r.team_id === myTeamId ? '' : undefined}
                        >
                          <td className="tv-c-rank rd-display">{r.rank}</td>
                          <td className="tv-c-team">
                            <span className="tv-row-team">
                              <CrestSlot team={team} size={crest} />
                              <span className="tv-row-name rd-display">{team?.name ?? 'Team'}</span>
                            </span>
                          </td>
                          <td>{r.played}</td>
                          <td>{r.won}</td>
                          <td>{r.drawn}</td>
                          <td>{r.lost}</td>
                          <td>{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                          <td className="tv-c-pts rd-display">{r.points}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </section>

        <aside className="tv-matches" aria-label="Matches">
          {b.live.length > 0 && (
            <div className="tv-bucket" data-kind="live">
              <div className="tv-h rd-label">Live now</div>
              <ul>
                {b.live.map(m => (
                  <MatchLine key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} crest={Math.round(mCrest * 1.3)} big />
                ))}
              </ul>
            </div>
          )}
          {b.next.length > 0 && (
            <div className="tv-bucket" data-kind="next">
              <div className="tv-h rd-label">Next up</div>
              <ul>
                {b.next.map(m => (
                  <MatchLine key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} crest={mCrest} />
                ))}
              </ul>
            </div>
          )}
          {b.recent.length > 0 && (
            <div className="tv-bucket" data-kind="recent">
              <div className="tv-h rd-label">Results</div>
              <ul>
                {b.recent.map(m => (
                  <MatchLine key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} crest={mCrest} />
                ))}
              </ul>
            </div>
          )}
          {!b.live.length && !b.next.length && !b.recent.length && <div className="tv-empty rd-label">Fixtures coming up</div>}
        </aside>
      </div>
    </motion.div>
  );
};
