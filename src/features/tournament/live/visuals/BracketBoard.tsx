import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import { Crest, boardAttrs, type TeamsById } from './shared';
import { useBoardCrest } from './DrawBoard';
import { bracketOf, kickOff, matchBuckets, matchWinner, slotText, tieName, type BoardMatch } from './model';

/**
 * Knockout rounds: semi-finals -> final, the losers' final under it. Teams appear as they are
 * known; until then their source ("Winner Group A", "Winner SF1"). Scores, and penalties for a
 * level match. Phone: the rounds stacked.
 */
export const SharedBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId }) => {
  const model = bracketOf(matches, format, state);
  const crest = useBoardCrest(variant, model.rounds.length > 2 ? 0.05 : 0.064, 28);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;

  return (
    <motion.div
      className="tv-board tv-br"
      {...boardAttrs(variant, 'bracket')}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
    >
      <header className="tv-top">
        <span className="rs-tag rd-display">Knockout</span>
        {now && (
          <span className="tv-meta rd-label">
            {now.status === 'live' ? 'Live' : 'Next'}: <b>{tieName(now.code)}</b>
            {now.status !== 'live' && kickOff(now.scheduled_at) ? ` · ${kickOff(now.scheduled_at)}` : ''}
            {now.venue ? ` · ${now.venue}` : ''}
          </span>
        )}
      </header>

      <div className="tv-bracket" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
        {model.rounds.map((r, ri) => (
          <div className="tv-br-col" key={r.key} data-final={ri === last ? '' : undefined} data-first={ri === 0 ? '' : undefined}>
            <div className="tv-h rd-label">{r.label}</div>
            {ri === last ? (
              <div className="tv-br-finalcol">
                <div />
                <BracketCard m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} crest={Math.round(crest * 1.15)} final />
                <div className="tv-br-third">
                  {model.third && (
                    <>
                      <div className="tv-h rd-label">Losers&rsquo; final</div>
                      <BracketCard m={model.third} teamsById={teamsById} myTeamId={myTeamId} crest={crest} />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="tv-br-list">
                {pairs(r.matches).map((pair, pi) => (
                  <div className="tv-br-pair" key={pi} data-single={pair.length === 1 ? '' : undefined}>
                    {pair.map(m => (
                      <BracketCard key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} crest={crest} />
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

const BracketCard: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; crest: number; final?: boolean }> = ({
  m,
  teamsById,
  myTeamId,
  crest,
  final,
}) => {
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
        className="tv-bm-row"
        data-win={win && win === id ? '' : undefined}
        data-lose={win && id && win !== id ? '' : undefined}
        data-mine={id && id === myTeamId ? '' : undefined}
      >
        {team ? <Crest team={team} size={crest} /> : <span className="tv-ph-crest" style={{ width: crest, height: crest }} aria-hidden />}
        <span className="tv-bm-name rd-display" data-ph={team ? undefined : ''}>
          {team?.name ?? slotText(src)}
        </span>
        {played && (
          <span className="tv-bm-score rd-display">
            {score}
            {pens && <sup className="rd-label">({pen})</sup>}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="tv-bm" data-status={m.status} data-final={final ? '' : undefined} data-code={m.code ?? undefined}>
      <div className="tv-bm-h">
        <span className="rd-display">{tieName(m.code)}</span>
        <span className="rd-label" data-live={m.status === 'live' ? '' : undefined}>
          {m.status === 'live' && <span className="tv-live-dot" aria-hidden />}
          {meta}
        </span>
      </div>
      {row('home')}
      {row('away')}
      {pens && m.status === 'completed' && (
        <div className="tv-bm-pens rd-label">
          {m.home_pens}–{m.away_pens} on penalties
        </div>
      )}
    </div>
  );
};
