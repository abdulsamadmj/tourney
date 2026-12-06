import React from 'react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { bracketOf, kickOff, matchBuckets, matchWinner, slotText, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { glue } from '../shared';
import { BoardRoot } from './DrawBoard';
import { BoardHead, TChip, tickOf } from './parts';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * Knockout rounds as timing cells: semi-finals -> final, the losers' final under the final. Each
 * match a two-row tower (the winner's row goes white, the loser's dims), placeholders by source
 * ("Winner Group A", "Winner SF1") until the teams are known, scores in mono, penalties under.
 */
export const PitWallBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId, reducedMotion }) => {
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;
  let cell = 1;

  return (
    <BoardRoot variant={variant} reduced={reducedMotion} kind="bracket" className="pwt-br" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
      <BoardHead
        title="Knockout"
        live={now?.status === 'live' ? 'Live' : null}
        done={!now && ko.length ? 'Complete' : null}
        call={
          now
            ? {
                k: now.status === 'live' ? 'On track' : [kickOff(now.scheduled_at), now.venue].filter(Boolean).join(' · ') || 'Next',
                v: tieName(now.code),
              }
            : null
        }
      />
      <div className="pwt-bracket">
        {model.rounds.map((r, ri) => (
          <div className="pwt-br-col" key={r.key} data-final={ri === last ? '' : undefined} data-first={ri === 0 ? '' : undefined}>
            <span className="pw-label pwt-br-h">{r.label}</span>
            {ri === last ? (
              <div className="pwt-br-finalcol">
                <div />
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final i={cell++} />
                <div className="pwt-br-third">
                  {model.third && (
                    <>
                      <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} i={cell++} />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="pwt-br-list">
                {pairs(r.matches).map((pair, pi) => (
                  <div className="pwt-br-pair" key={pi} data-single={pair.length === 1 ? '' : undefined}>
                    {pair.map(m => (
                      <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} i={cell++} />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </BoardRoot>
  );
};

function pairs<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

const Card: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; final?: boolean; i: number }> = ({ m, teamsById, myTeamId, final, i }) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const ko = kickOff(m.scheduled_at);
  const meta = m.status === 'live' ? 'Live' : m.status === 'completed' ? 'Full time' : [ko, m.venue].filter(Boolean).join(' · ');
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    const pen = side === 'home' ? m.home_pens : m.away_pens;
    return (
      <div
        className="pwt-bm-row"
        data-win={win && win === id ? '' : undefined}
        data-lose={win && id && win !== id ? '' : undefined}
        data-mine={id && id === myTeamId ? '' : undefined}
      >
        <span className="pw-tick" style={{ background: tickOf(team) }} />
        {team ? <TChip team={team} /> : <span className="pwt-m-ph" aria-hidden />}
        <span className="pwt-row-name" data-ph={team ? undefined : ''}>
          {team ? glue(team.name) : slotText(src)}
        </span>
        {played && (
          <span className="pwt-bm-score">
            {score}
            {pens && <small>({pen})</small>}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="pwr-cell pwt-bm" data-status={m.status} data-final={final ? '' : undefined} data-code={m.code ?? undefined} style={{ '--i': i } as React.CSSProperties}>
      <div className="pwr-in">
        <div className="pwt-bm-h">
          <b>{tieName(m.code)}</b>
          <span className="pw-label" data-live={m.status === 'live' ? '' : undefined}>
            {m.status === 'live' && <span className="pw-live-dot" data-on="" />}
            {meta}
          </span>
        </div>
        {row('home')}
        {row('away')}
        {pens && m.status === 'completed' && (
          <span className="pw-label pwt-bm-pens">
            {m.home_pens}–{m.away_pens} on penalties
          </span>
        )}
      </div>
    </div>
  );
};
