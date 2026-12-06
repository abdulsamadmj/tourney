import React from 'react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { firstRoundWord, kickOff, matchBuckets, matchWinner, slotText, tableOf, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Sheet, TCrest, useTeamsBadgePreload } from './parts';

/**
 * Tinker groups board: each group table an island on the sheet (plain rows, hairlines, the
 * qualifying ranks highlighted yellow and a dashed pen line under the last one), and the matches
 * island: live now (pink tape), next up (kick-off · pitch), results. The table only, no stats.
 */
export const TinkerGroupsBoard: React.FC<StageBoardProps> = ({ variant, stage, groups, standings, matches, teamsById, format, myTeamId }) => {
  useTeamsBadgePreload(teamsById);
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
  const b = matchBuckets(own, { next: variant === 'phone' ? 3 : 2, recent: variant === 'phone' ? 3 : 2 });
  const played = own.filter(m => m.status === 'completed').length;
  // Two groups stack on the big screen (wide rows read from the back of the room); more go side by side.
  const cols = variant === 'phone' || tables.length <= 2 ? 1 : 2;

  return (
    <Sheet
      variant={variant}
      kind="groups"
      what={league ? 'league' : 'group stage'}
      className="tkt-gs"
      style={{ '--cols': cols, '--tables': tables.length } as React.CSSProperties}
      meta={
        <>
          {played} of {own.length} matches played
        </>
      }
    >
      <div className="tkt-gs-main">
        <section className="tkt-tables">
          {advance > 0 && (
            <div className="tkr-label tkt-legend">
              <i aria-hidden /> top {advance} go to the {firstRoundWord(advance * tables.length)}
            </div>
          )}
          {tables.map(g => {
            const rows = tableOf(g, standings, advance);
            return (
              <div className="tkt-island tkt-table" key={g.id}>
                {g.name && (
                  <div className="tkt-island-h">
                    <span className="tkt-h">{league ? 'Table' : `Group ${g.name}`}</span>
                  </div>
                )}
                <table>
                  <thead>
                    <tr className="tkr-mono">
                      <th className="tkt-c-rank" aria-label="Position" />
                      <th className="tkt-c-team">team</th>
                      <th>p</th>
                      <th>w</th>
                      <th>d</th>
                      <th>l</th>
                      <th>gd</th>
                      <th className="tkt-c-pts">pts</th>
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
                          <td className="tkt-c-rank tkr-mono">
                            <span>{r.rank}</span>
                          </td>
                          <td className="tkt-c-team">
                            <span className="tkt-row-team">
                              <TCrest team={team} size="var(--tkt-tbl-crest)" />
                              <span className="tkt-row-name">{team?.name ?? 'Team'}</span>
                              {r.team_id === myTeamId && <span className="tkr-tag tkt-you">you</span>}
                            </span>
                          </td>
                          <td className="tkr-mono">{r.played}</td>
                          <td className="tkr-mono">{r.won}</td>
                          <td className="tkr-mono">{r.drawn}</td>
                          <td className="tkr-mono">{r.lost}</td>
                          <td className="tkr-mono">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                          <td className="tkt-c-pts">{r.points}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </section>

        <aside className="tkt-island tkt-matches" aria-label="Matches">
          {b.live.length > 0 && (
            <Bucket title="live now" kind="live">
              {b.live.map(m => (
                <Fixture key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} big />
              ))}
            </Bucket>
          )}
          {b.next.length > 0 && (
            <Bucket title="next up" kind="next">
              {b.next.map(m => (
                <Fixture key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
              ))}
            </Bucket>
          )}
          {b.recent.length > 0 && (
            <Bucket title="results" kind="recent">
              {b.recent.map(m => (
                <Fixture key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
              ))}
            </Bucket>
          )}
          {!b.live.length && !b.next.length && !b.recent.length && <div className="tkt-empty">fixtures coming up.</div>}
        </aside>
      </div>
    </Sheet>
  );
};

const Bucket: React.FC<{ title: string; kind: string; children: React.ReactNode }> = ({ title, kind, children }) => (
  <div className="tkt-bucket" data-kind={kind}>
    <div className="tkr-label tkt-bucket-h">{kind === 'live' ? <span className="tkt-live">live</span> : title}</div>
    <ul>{children}</ul>
  </div>
);

/** One match on two lines: meta (kick-off · pitch · code), then home and away, each crest + name (or its source) and its score. */
export const Fixture: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; big?: boolean }> = ({ m, teamsById, myTeamId, big }) => {
  const played = m.status === 'live' || m.status === 'completed';
  const win = matchWinner(m);
  const meta = [m.status === 'live' ? null : kickOff(m.scheduled_at), m.venue, m.code && !/^G-/.test(m.code) ? tieName(m.code) : m.code]
    .filter(Boolean)
    .join(' · ')
    .toLowerCase();
  const pens = m.home_pens != null && m.away_pens != null;
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    const pen = side === 'home' ? m.home_pens : m.away_pens;
    return (
      <span className="tkt-fx-team" data-win={win && win === id ? '' : undefined} data-lose={win && id && win !== id ? '' : undefined} data-mine={id && id === myTeamId ? '' : undefined}>
        {team ? <TCrest team={team} size="var(--tkt-fx-crest)" /> : <span className="tkt-ph" aria-hidden />}
        <span className="tkt-fx-name" data-ph={team ? undefined : ''}>
          {team?.name ?? slotText(src).toLowerCase()}
        </span>
        {played && (
          <span className="tkt-fx-score">
            {score}
            {pens && <sup className="tkr-mono">({pen})</sup>}
          </span>
        )}
      </span>
    );
  };
  return (
    <li className="tkt-fx" data-status={m.status} data-big={big ? '' : undefined}>
      <span className="tkr-mono tkt-fx-meta">{meta || 'to be scheduled'}</span>
      {row('home')}
      {row('away')}
    </li>
  );
};
