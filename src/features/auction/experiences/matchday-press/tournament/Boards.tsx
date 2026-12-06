import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { SharedGroupsBoard } from '@/features/tournament/live/visuals/GroupsBoard';
import { asTeam, boardAttrs, useFreshKeys, type TeamLike, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { playChampions } from '@/features/tournament/live/visuals/sfx';
import {
  bracketOf,
  groupBoardOf,
  isGroupDraw,
  isKnockoutDraw,
  kickOff,
  knockoutBoardOf,
  matchBuckets,
  matchWinner,
  podiumOf,
  slotText,
  tieName,
  type BoardMatch,
} from '@/features/tournament/live/visuals/model';
import { Crest as PressCrest, Fit, InkStamp, fillOf, inkOn } from '../shared';
import { SLAM } from '../rounds/parts';
import '../rounds/rounds.css';
import './tournament.css';

/* ------------------------------------------------------------------ bits */

/** The crest: the logo bare, else the monogram sticker (`data-slot-crest` on a draw slot: the flight target). */
const Crest: React.FC<{ team: TeamLike | null | undefined; size?: string; slot?: boolean }> = ({ team, size = 'var(--mpt-c)', slot }) => (
  <span className="mpt-crest" data-slot-crest={slot ? '' : undefined} style={{ minWidth: size, height: size }}>
    {team && <PressCrest team={asTeam(team)} size={size} />}
  </span>
);

/** The board as a printed page: masthead (wordmark, ear) and a dateline. */
const Page: React.FC<{
  variant: 'stage' | 'phone';
  kind: string;
  className?: string;
  title: string;
  ear?: React.ReactNode;
  date: React.ReactNode[];
  children: React.ReactNode;
}> = ({ variant, kind, className = '', title, ear, date, children }) => (
  <motion.div className={`mpt-bd ${className}`} {...boardAttrs(variant, kind)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
    <div className="mpt-sheet">
      <header className="mpr-mast mpt-mast">
        <div className="mpr-mast-title">
          <Fit className="mpr-wordmark mpt-wordmark">{title}</Fit>
          {ear && <div className="mpr-ear mpt-ear">{ear}</div>}
        </div>
        <div className="mpr-mast-date mp-mono">
          {date.map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
      </header>
      {children}
    </div>
  </motion.div>
);

const Ear: React.FC<{ label: string; value: string; live?: boolean }> = ({ label, value, live }) => (
  <>
    <span className="mp-mono mpt-ear-label">
      {live && <i className="mpt-dot" />}
      {label}
    </span>
    <span className="mpt-ear-value">{value}</span>
  </>
);

/* ------------------------------------------------------------------ draw board */

/**
 * Matchday Press draw board: the draw as the paper's results page. Each group a ruled column, the
 * teams printed in as they are drawn (crest sticker, wide caps), the next group marked in
 * vermilion, the teams still in the hat in the side column. Rows are flight targets.
 */
export const PressDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDraw {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDraw {...props} state={props.state} />;
  return null;
};

const Hat: React.FC<{ title: string; items: { id: string; label?: string }[]; teamsById: TeamsById; myTeamId?: string | null; empty: string }> = ({
  title,
  items,
  teamsById,
  myTeamId,
  empty,
}) => (
  <div className="mpt-hat">
    <div className="mpt-col-h">
      <span>{title}</span>
      <b className="mp-mono">{items.length}</b>
    </div>
    {items.length ? (
      <ul>
        {items.map(({ id, label }) => (
          <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined}>
            <Crest team={teamsById[id]} size="var(--mpt-c)" />
            <span className="mpt-name">{teamsById[id]?.name ?? 'Team'}</span>
            {label && <span className="mp-mono mpt-tag">{label}</span>}
          </motion.li>
        ))}
      </ul>
    ) : (
      <span className="mp2-serif mpt-empty">{empty}</span>
    )}
  </div>
);

const GroupDraw: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId }) => {
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const done = state.done || left === 0;

  return (
    <Page
      variant={variant}
      kind="group_draw"
      className="mpt-draw"
      title="The Group Draw"
      ear={m.next ? <Ear label="Next ball" value={`Group ${m.next.name}`} live /> : done ? <Ear label="Final edition" value="Draw complete" /> : null}
      date={[`${m.made} of ${m.total} drawn`, 'Live from the draw', `${left} in the hat`]}
    >
      <div className="mpt-main mpt-draw-main">
        <section className="mpt-groups" style={{ '--cols': Math.min(m.groups.length, variant === 'phone' ? 1 : 4) } as React.CSSProperties}>
          {m.groups.map(g => (
            <div className="mpt-group" key={g.id} data-next={m.next?.id === g.id ? '' : undefined}>
              <div className="mpt-col-h">
                <span>Group {g.name}</span>
                {m.next?.id === g.id ? <b className="mp-mono mpt-nextmark">Next ball</b> : <b className="mp-mono">{g.slots.filter(Boolean).length}/{g.slots.length}</b>}
              </div>
              <ol>
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  return (
                    <li
                      key={key}
                      className="mpt-slot"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={fresh.has(key) ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                    >
                      <span className="mp-mono mpt-pos">{i + 1}</span>
                      <Crest team={team} size="var(--mpt-c)" slot />
                      <span className="mpt-name">{team ? team.name : <span className="mp2-serif mpt-tocome">to come</span>}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>
        {m.pots.map((pot, pi) =>
          pi === Math.max(0, m.pots.findIndex(p => p.length)) ? (
            <Hat
              key={pi}
              title={m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the hat'}
              items={pot.map(id => ({ id }))}
              teamsById={teamsById}
              myTeamId={myTeamId}
              empty="Every team has been drawn."
            />
          ) : null,
        )}
      </div>
    </Page>
  );
};

const KnockoutDraw: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format }) => {
  const m = knockoutBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const t of m.ties) {
    slots[`${t.code}-home`] = t.home?.team_id ?? null;
    slots[`${t.code}-away`] = t.away?.team_id ?? null;
  }
  const fresh = useFreshKeys(slots);
  const hat = [...m.winnersPot, ...m.runnersPot].map(s => ({ id: state.qualifiers[s], label: s })).filter(x => x.id);
  const after =
    m.ties.length === 2
      ? `The final: winner ${m.ties[0].code} v winner ${m.ties[1].code}.${format.thirdPlace ? ` Losers' final: loser ${m.ties[0].code} v loser ${m.ties[1].code}.` : ''}`
      : null;
  const side = (t: KnockoutTie, s: 'home' | 'away') => {
    const e = t[s];
    const team = e ? teamsById[e.team_id] : null;
    const key = `${t.code}-${s}`;
    return (
      <div
        className="mpt-side"
        data-side={s}
        data-draw-slot={key}
        data-filled={team ? '' : undefined}
        data-fresh={fresh.has(key) ? '' : undefined}
        data-next={m.next?.tie === t.code && m.next.side === s ? '' : undefined}
        data-mine={e && e.team_id === myTeamId ? '' : undefined}
      >
        <Crest team={team} size="var(--mpt-c)" slot />
        <span className="mpt-side-text">
          <span className="mpt-name">{team ? team.name : <span className="mp2-serif mpt-tocome">{s === 'home' ? 'a group winner' : 'a runner-up'}</span>}</span>
          <span className="mp-mono mpt-tag">{e ? slotText(e.slot) : s === 'home' ? 'Home' : 'Away'}</span>
        </span>
      </div>
    );
  };

  return (
    <Page
      variant={variant}
      kind="knockout_draw"
      className="mpt-draw"
      title="The Knockout Draw"
      ear={
        m.next ? (
          <Ear label="Next" value={`${tieName(m.next.tie)} · ${m.next.side === 'home' ? 'Home' : 'Away'}`} live />
        ) : state.done ? (
          <Ear label="Final edition" value="Draw complete" />
        ) : null
      }
      date={[`${m.made} of ${m.total} drawn`, state.mode === 'fixed' ? 'Fixed bracket' : 'Live from the draw', `${hat.length} in the hat`]}
    >
      <div className="mpt-main mpt-draw-main" data-nohat={state.mode === 'fixed' ? '' : undefined}>
        <section className="mpt-ties">
          {m.ties.map(t => (
            <div className="mpt-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
              <div className="mpt-col-h">
                <span>{tieName(t.code)}</span>
              </div>
              <div className="mpt-tie-row">
                {side(t, 'home')}
                <span className="mp2-serif mpt-vs">v</span>
                {side(t, 'away')}
              </div>
            </div>
          ))}
          {after && <p className="mp2-serif mpt-after">{after}</p>}
        </section>
        {state.mode === 'drawn' && <Hat title="In the hat" items={hat} teamsById={teamsById} myTeamId={myTeamId} empty="Every qualifier has been drawn." />}
      </div>
    </Page>
  );
};

/* ------------------------------------------------------------------ bracket */

/** Matchday Press bracket: the knockout page, each tie a ruled box (scores in wide figures), the final boxed in ink. */
export const PressBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId }) => {
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;

  return (
    <Page
      variant={variant}
      kind="bracket"
      className="mpt-br"
      title="The Knockout"
      ear={now ? <Ear label={now.status === 'live' ? 'Live now' : 'Next'} value={tieName(now.code)} live={now.status === 'live'} /> : null}
      date={[now && now.status !== 'live' && kickOff(now.scheduled_at) ? `Kick-off ${kickOff(now.scheduled_at)}` : 'Knockout rounds', now?.venue ?? 'Win or go home', 'Level: penalties']}
    >
      <div className="mpt-main mpt-bracket" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
        {model.rounds.map((r, ri) => (
          <div className="mpt-br-col" key={r.key} data-final={ri === last ? '' : undefined}>
            <div className="mpt-col-h">
              <span>{r.label}</span>
            </div>
            {ri === last ? (
              <div className="mpt-br-finalcol">
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final />
                {model.third && (
                  <div>
                    <div className="mpt-col-h mpt-col-h-sm">
                      <span>Losers&rsquo; final</span>
                    </div>
                    <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} />
                  </div>
                )}
              </div>
            ) : (
              <div className="mpt-br-list">
                {r.matches.map(m => (
                  <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </Page>
  );
};

const Card: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; final?: boolean }> = ({ m, teamsById, myTeamId, final }) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const meta = m.status === 'live' ? 'Live' : m.status === 'completed' ? (pens ? `FT · ${m.home_pens}–${m.away_pens} pens` : 'Full time') : [kickOff(m.scheduled_at), m.venue].filter(Boolean).join(' · ');
  const row = (s: 'home' | 'away') => {
    const id = s === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    return (
      <div className="mpt-bm-row" data-win={win && win === id ? '' : undefined} data-lose={win && id && win !== id ? '' : undefined} data-mine={id && id === myTeamId ? '' : undefined}>
        <Crest team={team} size="var(--mpt-c)" />
        <span className="mpt-name">{team?.name ?? <span className="mp2-serif mpt-tocome">{slotText(s === 'home' ? m.home_source : m.away_source)}</span>}</span>
        {played && <span className="mpt-score">{s === 'home' ? m.home_score : m.away_score}</span>}
      </div>
    );
  };
  return (
    <div className="mpt-bm" data-final={final ? '' : undefined} data-status={m.status} data-code={m.code ?? undefined}>
      <div className="mpt-bm-h mp-mono">
        <span>{tieName(m.code)}</span>
        <span data-live={m.status === 'live' ? '' : undefined}>{meta}</span>
      </div>
      {row('home')}
      {row('away')}
    </div>
  );
};

/* ------------------------------------------------------------------ champions */

/** Matchday Press champions: the souvenir front page. CHAMPIONS across the top, the club's riso band, the crest sticker, a stamp, the podium. */
export const PressChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const final = matches.find(m => m.code === 'F');
  const finalId = final?.id ?? champ?.id ?? 'done';

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const t = champ ? asTeam(champ) : null;
  const print = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.25 } }
      : { initial: { clipPath: 'inset(-30% -6% 130% -6%)' }, animate: { clipPath: 'inset(-30% -6% -30% -6%)' }, transition: { duration: 0.3, ease: 'linear' as const, delay } };

  return (
    <Page
      variant={variant}
      kind="champions"
      className="mpt-ch"
      title="The Matchday Press"
      ear={<Ear label="Souvenir edition" value="Full time" />}
      date={['Final edition', final && final.status === 'completed' ? `The final: ${final.home_score}–${final.away_score}${final.home_pens != null && final.away_pens != null ? ` (${final.home_pens}–${final.away_pens} pens)` : ''}` : 'The final', 'Price: free']}
    >
      <div className="mpt-main mpt-ch-main">
        {champ && t ? (
          <>
            <motion.div className="mpt-ch-head" {...print(0.2)}>
              <Fit className="mpt-ch-word">Champions!</Fit>
            </motion.div>
            <div className="mpt-ch-body">
              <motion.div
                className="mpt-ch-crest"
                initial={reduced ? { opacity: 0 } : { scale: 1.6, rotate: -14, opacity: 0 }}
                animate={{ scale: 1, rotate: -4, opacity: 1 }}
                transition={reduced ? { duration: 0.25 } : { delay: 0.7, duration: 0.14, ease: SLAM }}
              >
                <PressCrest team={t} size="min(34vh, 24vw)" />
              </motion.div>
              <div className="mpt-ch-story">
                <motion.div className="mpr-po-band mpt-ch-band" style={{ background: fillOf(t), color: inkOn(t) }} {...print(0.5)}>
                  <Fit className="mpr-po-teamname">{champ.name}</Fit>
                </motion.div>
                <motion.p className="mp2-serif mpt-ch-stand" {...print(0.9)}>
                  {mine ? 'Your team are the champions. ' : ''}
                  {champ.name} win the tournament{runner ? `, beating ${runner.name} in the final` : ''}.{third ? ` ${third.name} take third place.` : ''}
                </motion.p>
                <div className="mpt-ch-podium mp-mono">
                  {runner && (
                    <span>
                      Runners-up <Crest team={runner} size="var(--mpt-c)" /> <b>{runner.name}</b>
                    </span>
                  )}
                  {third && (
                    <span>
                      Third <Crest team={third} size="var(--mpt-c)" /> <b>{third.name}</b>
                    </span>
                  )}
                </div>
              </div>
              <motion.div
                className="mpt-ch-stamp"
                initial={reduced ? { opacity: 0 } : { scale: 1.3, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={reduced ? { duration: 0.2 } : { delay: 1.3, duration: 0.07, ease: SLAM }}
              >
                <InkStamp text="WINNERS" color="var(--mp-verm)" plate="var(--surface)" seed={7} />
              </motion.div>
            </div>
          </>
        ) : (
          <Fit className="mpt-ch-word">Tournament complete</Fit>
        )}
      </div>
    </Page>
  );
};

/* ------------------------------------------------------------------ groups */

/** Matchday Press group stage: the shared tables and matches printed on the paper (ink rules, wide caps). */
export const PressGroupsBoard: React.FC<StageBoardProps> = props => (
  <div className="mpt-skin">
    <SharedGroupsBoard {...props} />
  </div>
);
