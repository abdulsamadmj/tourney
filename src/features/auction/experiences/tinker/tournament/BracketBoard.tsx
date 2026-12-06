import React from 'react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { bracketOf, kickOff, matchBuckets, matchWinner, slotText, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Hl, Sheet, TCrest, useTeamsBadgePreload } from './parts';

/**
 * Tinker bracket: each match a paper card with a hard ink shadow (the final's shadow in yellow),
 * joined by pen lines; the losers' final under the final. Teams appear as they are known, until
 * then their source in mono ("winner group a", "winner sf1"). Phone: the rounds stacked.
 */
export const TinkerBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId }) => {
  useTeamsBadgePreload(teamsById);
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;
  const meta = now
    ? [now.status === 'live' ? `live: ${tieName(now.code)}` : `next: ${tieName(now.code)}`, now.status !== 'live' ? kickOff(now.scheduled_at) : null, now.venue]
        .filter(Boolean)
        .join(' · ')
        .toLowerCase()
    : null;

  return (
    <Sheet variant={variant} kind="bracket" what="knockout" className="tkt-br" meta={meta} style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
      <div className="tkt-bracket">
        {model.rounds.map((r, ri) => (
          <div className="tkt-br-col" key={r.key} data-final={ri === last ? '' : undefined}>
            <div className="tkr-label tkt-br-h">{r.label.toLowerCase()}</div>
            {ri === last ? (
              <div className="tkt-br-finalcol">
                <div />
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final />
                <div className="tkt-br-third">
                  {model.third && (
                    <>
                      <div className="tkr-label tkt-br-h">losers&rsquo; final</div>
                      <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="tkt-br-list">
                {pairs(r.matches).map((pair, pi) => (
                  <div className="tkt-br-pair" key={pi} data-single={pair.length === 1 ? '' : undefined}>
                    {pair.map(m => (
                      <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </Sheet>
  );
};

function pairs<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

const Card: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; final?: boolean }> = ({ m, teamsById, myTeamId, final }) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const meta = m.status === 'completed' ? 'full time' : [kickOff(m.scheduled_at), m.venue].filter(Boolean).join(' · ').toLowerCase();
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    const pen = side === 'home' ? m.home_pens : m.away_pens;
    const won = Boolean(win && win === id);
    return (
      <div className="tkt-bm-row" data-win={won ? '' : undefined} data-lose={win && id && win !== id ? '' : undefined} data-mine={id && id === myTeamId ? '' : undefined}>
        {team ? <TCrest team={team} size="var(--tkt-bm-crest)" /> : <span className="tkt-ph" aria-hidden />}
        <span className="tkt-bm-name" data-ph={team ? undefined : ''}>
          {team ? <Hl on={won} instant>{team.name}</Hl> : slotText(src).toLowerCase()}
        </span>
        {played && (
          <span className="tkt-bm-score">
            {score}
            {pens && <sup className="tkr-mono">({pen})</sup>}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="tkt-bm" data-status={m.status} data-final={final ? '' : undefined} data-code={m.code ?? undefined}>
      <div className="tkt-bm-h">
        <span className="tkt-bm-title">{tieName(m.code)}</span>
        {m.status === 'live' ? <span className="tkt-live">live</span> : <span className="tkr-mono tkt-bm-meta">{meta}</span>}
      </div>
      {row('home')}
      {row('away')}
      {pens && m.status === 'completed' && (
        <div className="tkr-mono tkt-bm-pens">
          {m.home_pens}–{m.away_pens} on penalties
        </div>
      )}
    </div>
  );
};
