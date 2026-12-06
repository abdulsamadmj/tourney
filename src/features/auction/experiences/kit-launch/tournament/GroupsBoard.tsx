import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { asTeam, boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { firstRoundWord, kickOff, matchBuckets, matchWinner, slotText, tableOf, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Crest, EASE } from '../shared';
import './tournament.css';

/**
 * Kit Launch group stage: each group a team sheet (ink head, white rows; the qualifying places
 * carry the ultramarine edge and the cut is a red rule), and on the right the match column: the
 * live match as an ultramarine block with the score in the poster's big numerals, then next up and
 * the latest results. Table columns only (no player ratings or stats).
 */
export const KitGroupsBoard: React.FC<StageBoardProps> = ({ variant, stage, groups, standings, matches, teamsById, format, myTeamId, reducedMotion }) => {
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
  const b = matchBuckets(own, { next: variant === 'phone' ? 3 : 3, recent: variant === 'phone' ? 3 : 2 });
  const played = own.filter(m => m.status === 'completed').length;

  return (
    <motion.div
      className="klt-board klt-gs"
      {...boardAttrs(variant, 'groups')}
      style={{ '--klt-tables': tables.length <= 2 ? 1 : 2 } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      <header className="klt-top">
        <span className="klr-chipblock">{league ? 'League' : 'Group stage'}</span>
        <span className="klr-label">
          {played} of {own.length} matches played
        </span>
        {advance > 0 && (
          <span className="klt-legend">
            <i aria-hidden /> Top {advance} to the {firstRoundWord(advance * tables.length)}
          </span>
        )}
      </header>

      <section className="klt-tables">
        {tables.map((g, gi) => {
          const rows = tableOf(g, standings, advance);
          return (
            <motion.div
              className="klt-table"
              key={g.id}
              initial={reducedMotion ? false : { clipPath: 'inset(50% 0% 50% 0%)' }}
              animate={{ clipPath: 'inset(0% 0% 0% 0%)' }}
              transition={{ duration: 0.22, ease: EASE, delay: 0.06 + gi * 0.06 }}
            >
              <div className="klt-sheet-head">
                <span className="klt-sheet-title">{league ? 'Table' : `Group ${g.name}`}</span>
              </div>
              <table>
                <thead>
                  <tr>
                    <th className="klt-c-rank" aria-label="Position" />
                    <th className="klt-c-team">Team</th>
                    <th>P</th>
                    <th>W</th>
                    <th>D</th>
                    <th>L</th>
                    <th>GD</th>
                    <th className="klt-c-pts">Pts</th>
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
                        <td className="klt-c-rank">{r.rank}</td>
                        <td className="klt-c-team">
                          <span className="klt-tteam">
                            {team && <Crest team={asTeam(team)} className="klt-tc" />}
                            <span className="klt-tname">{team?.name ?? 'Team'}</span>
                          </span>
                        </td>
                        <td>{r.played}</td>
                        <td>{r.won}</td>
                        <td>{r.drawn}</td>
                        <td>{r.lost}</td>
                        <td>{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                        <td className="klt-c-pts">{r.points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </motion.div>
          );
        })}
      </section>

      <aside className="klt-matches" aria-label="Matches">
        {b.live.map(m => (
          <LiveBlock key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
        ))}
        {b.next.length > 0 && (
          <div className="klt-bucket">
            <div className="klt-bucket-h">Next up</div>
            <ul>
              {b.next.map(m => (
                <KitMatchLine key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
              ))}
            </ul>
          </div>
        )}
        {b.recent.length > 0 && (
          <div className="klt-bucket">
            <div className="klt-bucket-h">Results</div>
            <ul>
              {b.recent.map(m => (
                <KitMatchLine key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
              ))}
            </ul>
          </div>
        )}
        {!b.live.length && !b.next.length && !b.recent.length && <div className="klt-empty">Fixtures coming up</div>}
      </aside>
    </motion.div>
  );
};

const metaOf = (m: BoardMatch) => [m.status === 'live' ? null : kickOff(m.scheduled_at), m.venue, m.code && !/^G-/.test(m.code) ? tieName(m.code) : m.code].filter(Boolean).join(' · ');

/** The live match: an ultramarine block, the two clubs and the score in big numerals. */
export const LiveBlock: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null }> = ({ m, teamsById, myTeamId }) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const mine = Boolean(myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId));
  return (
    <div className="klt-live" data-mine={mine ? '' : undefined}>
      <div className="klt-live-h">
        <span className="klt-live-dot" aria-hidden /> Live{metaOf(m) ? ` · ${metaOf(m)}` : ''}
      </div>
      <div className="klt-live-row">
        <span className="klt-live-team" data-side="home">
          {home && <Crest team={asTeam(home)} className="klt-lc" />}
          <span>{home?.name ?? slotText(m.home_source)}</span>
        </span>
        <span className="klt-live-score">
          {m.home_score}
          <i>–</i>
          {m.away_score}
        </span>
        <span className="klt-live-team" data-side="away">
          {away && <Crest team={asTeam(away)} className="klt-lc" />}
          <span>{away?.name ?? slotText(m.away_source)}</span>
        </span>
      </div>
    </div>
  );
};

/** One fixture or result: kick-off · pitch, home v away (crest + name or the placeholder), the score. */
export const KitMatchLine: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null }> = ({ m, teamsById, myTeamId }) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const played = m.status === 'live' || m.status === 'completed';
  const win = matchWinner(m);
  const pens = m.home_pens != null && m.away_pens != null;
  const mine = Boolean(myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId));
  return (
    <li className="klt-ml" data-status={m.status} data-mine={mine ? '' : undefined}>
      <span className="klt-ml-meta">{metaOf(m)}</span>
      <span className="klt-ml-team" data-side="home" data-win={win && win === m.home_team_id ? '' : undefined} data-lose={win && win !== m.home_team_id ? '' : undefined}>
        <span className="klt-ml-name">{home?.name ?? slotText(m.home_source)}</span>
        {home ? <Crest team={asTeam(home)} className="klt-mc" /> : <i className="klt-ph" aria-hidden />}
      </span>
      <span className="klt-ml-score">
        {played ? (
          <span className="klt-ml-nums">
            {m.home_score}
            <i>–</i>
            {m.away_score}
          </span>
        ) : (
          <i>v</i>
        )}
        {pens && (
          <small>
            {m.home_pens}–{m.away_pens} pens
          </small>
        )}
      </span>
      <span className="klt-ml-team" data-side="away" data-win={win && win === m.away_team_id ? '' : undefined} data-lose={win && win !== m.away_team_id ? '' : undefined}>
        {away ? <Crest team={asTeam(away)} className="klt-mc" /> : <i className="klt-ph" aria-hidden />}
        <span className="klt-ml-name">{away?.name ?? slotText(m.away_source)}</span>
      </span>
    </li>
  );
};
