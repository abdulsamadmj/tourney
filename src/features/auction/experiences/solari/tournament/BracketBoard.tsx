import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { bracketOf, kickOff, matchBuckets, matchWinner, slotText, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Fit, FlapRow, ReducedCtx, Silk } from '../Flap';
import { AMBER } from '../parts';
import { DARK, TCrest, nameOf } from './common';
import { Meta, SftHead } from './DrawBoard';
import { Score } from './GroupsBoard';
import '../rounds/rounds.css';
import './tournament.css';

/** One knockout match as a board panel: the tie, its kick-off or status, both teams and the score on flaps. */
const BracketCard: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; font: number; final?: boolean; link?: number }> = ({
  m,
  teamsById,
  myTeamId,
  font,
  final,
  link,
}) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const ko = kickOff(m.scheduled_at);
  const small = font < 20;
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    const pen = side === 'home' ? m.home_pens : m.away_pens;
    return (
      <div
        className="sft-bm-row"
        data-win={win && win === id ? '' : undefined}
        data-lose={win && id && win !== id ? '' : undefined}
        data-mine={id && id === myTeamId ? '' : undefined}
        style={{ gridTemplateColumns: `${font * 1.3}px minmax(0,1fr) auto`, height: font * 2, padding: `0 ${font * 0.45}px` }}
      >
        <TCrest team={team} size={Math.round(font * 1.15)} />
        <span className={`sf-plain sft-name ${team ? '' : 'sft-ph'}`} style={team ? undefined : { fontSize: font * 0.8 }}>
          {team ? nameOf(team, 18) : slotText(src)}
        </span>
        {played ? (
          <span className="sft-meta" style={{ gap: '0.3em' }}>
            {pens && <span className="sf-plain sft-muted" style={{ fontSize: font * 0.55 }}>({pen})</span>}
            <Score n={score} label={`${score}`} plain={small} />
          </span>
        ) : (
          <span />
        )}
      </div>
    );
  };
  const meta =
    m.status === 'live' ? null : m.status === 'completed' ? (pens ? `Full time · ${m.home_pens}-${m.away_pens} pens` : 'Full time') : [ko, m.venue].filter(Boolean).join(' · ');
  return (
    <div
      className={`sft-bm ${link ? 'sft-br-link' : ''}`}
      data-final={final ? '' : undefined}
      data-live={m.status === 'live' ? '' : undefined}
      data-code={m.code ?? undefined}
      style={{ fontSize: font, ...(link ? ({ '--link': `${link}px` } as React.CSSProperties) : {}) }}
    >
      <div className="sft-bm-h" style={{ height: font * 1.7, padding: `0 ${font * 0.45}px` }}>
        <span className="sf-plain" style={{ fontSize: font * 0.75, color: final ? AMBER : 'var(--ink)' }}>
          {tieName(m.code)}
        </span>
        <span className="sft-meta" style={{ gap: '0.5em' }}>
          {m.status === 'live' &&
            (small ? (
              <span className="sf-plain" style={{ background: AMBER, color: DARK, padding: '0.05em 0.3em', borderRadius: 2, fontSize: font * 0.7 }}>LIVE</span>
            ) : (
              <span style={{ fontSize: font * 0.7 }}>
                <FlapRow text="LIVE" length={4} stagger={30} weight={7} landedBg={AMBER} landedInk={DARK} label="Live" />
              </span>
            ))}
          {meta && <Silk style={{ fontSize: Math.max(11, font * 0.45) }}>{meta}</Silk>}
        </span>
      </div>
      {row('home')}
      {row('away')}
    </div>
  );
};

/**
 * Knockout rounds as board panels: semi-finals, joined by double hairlines to the final, the
 * losers' final under it. Teams flip in as they are known (until then their source: "Winner SF1"),
 * scores on flaps, penalties beside a level score. Phone: the rounds stacked.
 */
export const SolariBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId, reducedMotion }) => {
  const phone = variant === 'phone';
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div className="sft-board sf-root" {...boardAttrs(variant, 'bracket')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }}>
        <SftHead variant={variant} title="KNOCKOUT">
          {now && (
            <Meta variant={variant} label={now.status === 'live' ? 'Live' : 'Next'}>
              <span className="sf-plain" style={{ color: AMBER }}>
                {tieName(now.code)}
              </span>
              {now.status !== 'live' && kickOff(now.scheduled_at) && (
                <span className="sf-plain sft-muted" style={{ marginLeft: '0.4em' }}>
                  {kickOff(now.scheduled_at)}
                </span>
              )}
            </Meta>
          )}
        </SftHead>

        <Fit className="sft-fit">
          {(w, h, vh) => {
            const pad = phone ? 14 : Math.round(w * 0.025);
            const gap = phone ? 18 : Math.round(w * 0.05);
            const R = Math.max(1, model.rounds.length);
            const colW = phone ? w - pad * 2 : (w - pad * 2 - gap * (R - 1)) / R;
            const semis = model.rounds[0]?.matches.length ?? 1;
            const font = phone ? 18 : Math.floor(Math.min(4.4 * vh, colW / 14, (h - pad * 2) / (Math.max(semis, 3) * 6.2)));
            return (
              <div
                className="sft-grid"
                style={{
                  gridTemplateColumns: phone ? '1fr' : `repeat(${R}, minmax(0,1fr))`,
                  gap: phone ? 22 : gap,
                  padding: pad,
                }}
              >
                {model.rounds.map((r, ri) => (
                  <div className="sft-br-col" key={r.key} style={{ gap: phone ? 10 : font * 0.6 }}>
                    <Silk style={{ fontSize: phone ? 12 : Math.max(13, font * 0.5), color: ri === last ? AMBER : undefined }}>{r.label}</Silk>
                    {ri === last ? (
                      <div className="sft-br-list" style={{ justifyContent: phone ? 'flex-start' : 'center', gap: phone ? 22 : font * 1.6 }}>
                        <BracketCard m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} font={phone ? 19 : Math.round(font * 1.15)} final />
                        {model.third && (
                          <div className="sft-cell">
                            <BracketCard m={model.third} teamsById={teamsById} myTeamId={myTeamId} font={font} />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="sft-br-list" style={{ gap: phone ? 12 : font }}>
                        {r.matches.map(m => (
                          <BracketCard key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} font={font} link={phone ? undefined : gap} />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          }}
        </Fit>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
