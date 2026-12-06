import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { asTeam, boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { bracketOf, kickOff, matchBuckets, matchWinner, slotText, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Crest, EASE } from '../shared';
import './tournament.css';

/**
 * Kit Launch knockout: the line-up as campaign cards. Semi-finals on the left, joined by ink rules
 * to the final (its head in ultramarine); the losers' final under it. Teams appear as they are known, their source until then; scores and penalties.
 */
export const KitBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId, reducedMotion }) => {
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;
  let n = 0;
  const cardIn = () => (reducedMotion ? {} : { initial: { clipPath: 'inset(50% 0% 50% 0%)' }, animate: { clipPath: 'inset(0% 0% 0% 0%)' }, transition: { duration: 0.22, ease: EASE, delay: 0.06 + n++ * 0.07 } });

  return (
    <motion.div
      className="klt-board klt-br"
      {...boardAttrs(variant, 'bracket')}
      style={{ '--klt-rounds': model.rounds.length } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      <header className="klt-top">
        <span className="klr-chipblock">Knockout</span>
        {now && (
          <span className="klr-label">
            {now.status === 'live' ? 'Live' : 'Next'}: <b>{tieName(now.code)}</b>
            {now.status !== 'live' && kickOff(now.scheduled_at) ? ` · ${kickOff(now.scheduled_at)}` : ''}
            {now.venue ? ` · ${now.venue}` : ''}
          </span>
        )}
      </header>

      <div className="klt-bracket">
        {model.rounds.map((r, ri) => (
          <div className="klt-br-col" key={r.key} data-final={ri === last ? '' : undefined} data-first={ri === 0 ? '' : undefined}>
            <div className="klt-br-h">{r.label}</div>
            {ri === last ? (
              <div className="klt-br-finalcol">
                <div />
                <motion.div {...cardIn()}>
                  <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final />
                </motion.div>
                <div className="klt-br-third">
                  {model.third && (
                    <>
                      <div className="klt-br-h">Losers&rsquo; final</div>
                      <motion.div {...cardIn()}>
                        <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} />
                      </motion.div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="klt-br-list">
                {pairs(r.matches).map((pair, pi) => (
                  <div className="klt-br-pair" key={pi} data-single={pair.length === 1 ? '' : undefined}>
                    {pair.map(m => (
                      <motion.div key={m.id} {...cardIn()}>
                        <Card m={m} teamsById={teamsById} myTeamId={myTeamId} />
                      </motion.div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </motion.div>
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
  const ko = kickOff(m.scheduled_at);
  const meta = m.status === 'live' ? 'Live' : m.status === 'completed' ? 'Full time' : [ko, m.venue].filter(Boolean).join(' · ');
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    const pen = side === 'home' ? m.home_pens : m.away_pens;
    return (
      <div className="klt-bm-row" data-win={win && win === id ? '' : undefined} data-lose={win && id && win !== id ? '' : undefined} data-mine={id && id === myTeamId ? '' : undefined}>
        {team ? <Crest team={asTeam(team)} className="klt-bc" /> : <i className="klt-ph klt-bc-ph" aria-hidden />}
        <span className="klt-bm-name" data-ph={team ? undefined : ''}>
          {team?.name ?? slotText(src)}
        </span>
        {played && (
          <span className="klt-bm-score">
            {score}
            {pens && <sup>({pen})</sup>}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="klt-bm" data-status={m.status} data-final={final ? '' : undefined} data-code={m.code ?? undefined}>
      <div className="klt-bm-h">
        <span>{tieName(m.code)}</span>
        <span data-live={m.status === 'live' ? '' : undefined}>
          {m.status === 'live' && <i className="klt-live-dot" aria-hidden />}
          {meta}
        </span>
      </div>
      {row('home')}
      {row('away')}
      {pens && m.status === 'completed' && (
        <div className="klt-bm-pens">
          {m.home_pens}–{m.away_pens} on penalties
        </div>
      )}
    </div>
  );
};
