import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { rand } from '@/features/auction/rounds/shared';
import { useBoardCrest } from '@/features/tournament/live/visuals/DrawBoard';
import { SharedGroupsBoard } from '@/features/tournament/live/visuals/GroupsBoard';
import { Crest as SharedCrest, asTeam, boardAttrs, useFreshKeys, type TeamLike, type TeamsById } from '@/features/tournament/live/visuals/shared';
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
import { EASE_SNAP, Shield, fillOf, inkOn, nameScale } from '../shared';
import { NewsTicker } from '../rounds/parts';
import '../rounds/rounds.css';
import './tournament.css';

/* ------------------------------------------------------------------ bits */

/** The crest (the shared helper: the logo bare, else the monogram), in a box that is the flight target (`data-slot-crest`) on a draw slot. */
const Crest: React.FC<{ team: TeamLike | null | undefined; size: number; slot?: boolean }> = ({ team, size, slot }) => (
  <span className="ddt-crest" data-slot-crest={slot ? '' : undefined} style={{ minWidth: size, height: size }}>
    {team && <SharedCrest team={team} size={size} />}
  </span>
);

const Strap: React.FC<{ live?: string; title: string; meta?: React.ReactNode; right?: React.ReactNode }> = ({ live = 'Live', title, meta, right }) => (
  <header className="ddr-strap ddt-bd-strap">
    <span className="dd-plate dd-plate--hot ddr-breaking">
      <span className="dd-in">
        <i className="dd-dot dd-dot--live" />
        {live}
      </span>
    </span>
    <span className="dd-plate dd-plate--white ddr-strap-title">
      <span className="dd-in">{title}</span>
    </span>
    {meta && <span className="ddr-strap-label dd-label ddt-bd-meta">{meta}</span>}
    {right && <span className="ddt-bd-right">{right}</span>}
  </header>
);

const NextTag: React.FC<{ label: string; value: string; done?: boolean }> = ({ label, value, done }) => (
  <span className="ddt-next" data-testid={done ? undefined : 'draw-next'}>
    <span className="dd-label">{label}</span>
    <span className={`dd-plate ${done ? 'dd-plate--white' : 'dd-plate--volt'}`}>
      <span className="dd-in dd-display">{value}</span>
    </span>
  </span>
);

const Root: React.FC<{ variant: 'stage' | 'phone'; kind: string; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({
  variant,
  kind,
  className = '',
  style,
  children,
}) => (
  <motion.div
    className={`ddt-bd ${className}`}
    {...boardAttrs(variant, kind)}
    style={style}
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    transition={{ duration: 0.3 }}
  >
    {children}
  </motion.div>
);

/* ------------------------------------------------------------------ draw board */

/**
 * Deadline Day draw board: the draw desk between balls. The groups as columns of sheared plates
 * filling up (or the knockout ties as fixture cards), what is left in the pot, the next ball, and a
 * ticker of every pick so far. Each slot is a crest flight target (`data-draw-slot` + `data-slot-crest`).
 */
export const DeadlineDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDraw {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDraw {...props} state={props.state} />;
  return null;
};

const GroupDraw: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId, reducedMotion: reduced }) => {
  const m = groupBoardOf(state);
  const crest = useBoardCrest(variant, m.size > 5 ? 0.055 : 0.08, 30);
  const potCrest = useBoardCrest(variant, 0.052, 26);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const done = state.done || left === 0;
  const picks = [...state.picks].sort((a, b) => b.seq - a.seq);
  const ticker = picks.length
    ? picks.map(p => `${teamsById[p.team_id]?.name ?? 'Team'} → Group ${p.group_name} (${p.position})`).join('  ·  ')
    : `Group draw under way · ${m.total} teams · ${m.groups.length} groups · every ball live`;

  return (
    <Root variant={variant} kind="group_draw" className="ddt-draw">
      <Strap
        title="Group draw"
        meta={
          <>
            <b>{m.made}</b> of <b>{m.total}</b> drawn
          </>
        }
        right={m.next ? <NextTag label="Next ball" value={`Group ${m.next.name}`} /> : done ? <NextTag label="" value="Draw complete" done /> : null}
      />
      <div className="ddt-bd-main ddt-draw-main">
        <section className="ddt-groups" style={{ '--cols': Math.min(m.groups.length, variant === 'phone' ? 2 : 4) } as React.CSSProperties}>
          {m.groups.map(g => {
            const filled = g.slots.filter(Boolean).length;
            const next = m.next?.id === g.id;
            return (
              <div className="ddt-group" key={g.id} data-next={next ? '' : undefined}>
                <div className="ddt-group-h">
                  <span className="dd-plate dd-plate--volt">
                    <span className="dd-in dd-display">Group {g.name}</span>
                  </span>
                  <span className="dd-mono ddt-group-n">
                    {filled}/{g.slots.length}
                  </span>
                  {next && <span className="dd-label ddt-group-next">Next ball</span>}
                </div>
                <ol>
                  {g.slots.map((id, i) => {
                    const key = `${g.name}-${i + 1}`;
                    const team = id ? teamsById[id] : null;
                    return (
                      <li
                        key={key}
                        className="ddt-slot"
                        data-draw-slot={key}
                        data-filled={team ? '' : undefined}
                        data-fresh={fresh.has(key) ? '' : undefined}
                        data-mine={id && id === myTeamId ? '' : undefined}
                        style={team ? ({ '--t-fill': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
                      >
                        <span className="ddt-pos dd-mono">{i + 1}</span>
                        <Crest team={team} size={crest} slot />
                        <span className="ddt-slot-name dd-display">{team ? team.name : `${g.name}${i + 1}`}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </section>

        <aside className="ddt-pot" aria-label="Teams still to draw">
          {m.pots.map((pot, pi) =>
            pot.length || m.pots.length === 1 ? (
              <div className="ddt-pot-block" key={pi}>
                <div className="dd-label ddt-pot-h">
                  {m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the pot'} <b className="dd-mono">{pot.length}</b>
                </div>
                {pot.length ? (
                  <ul className="ddt-pot-list">
                    {pot.map(id => (
                      <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined}>
                        <Crest team={teamsById[id]} size={potCrest} />
                        <span className="dd-display">{teamsById[id]?.name ?? 'Team'}</span>
                      </motion.li>
                    ))}
                  </ul>
                ) : (
                  <div className="dd-label ddt-empty">Empty</div>
                )}
              </div>
            ) : null,
          )}
        </aside>
      </div>
      <NewsTicker text={ticker} tag={picks.length ? 'Drawn' : 'Live'} reduced={reduced} className="ddt-bd-ticker" />
    </Root>
  );
};

const KnockoutDraw: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format, reducedMotion: reduced }) => {
  const m = knockoutBoardOf(state);
  const crest = useBoardCrest(variant, 0.12, 40);
  const potCrest = useBoardCrest(variant, 0.055, 26);
  const slots: Record<string, string | null> = {};
  for (const t of m.ties) {
    slots[`${t.code}-home`] = t.home?.team_id ?? null;
    slots[`${t.code}-away`] = t.away?.team_id ?? null;
  }
  const fresh = useFreshKeys(slots);
  const after =
    m.ties.length === 2
      ? [`Final: winner ${m.ties[0].code} v winner ${m.ties[1].code}`, format.thirdPlace ? `Losers' final: loser ${m.ties[0].code} v loser ${m.ties[1].code}` : null]
          .filter(Boolean)
          .join('  ·  ')
      : `Knockout draw · ${m.total} qualifiers`;
  const pots = [
    ['Group winners', m.winnersPot],
    ['Runners-up', m.runnersPot],
  ] as const;

  return (
    <Root variant={variant} kind="knockout_draw" className="ddt-draw">
      <Strap
        title="Knockout draw"
        meta={
          <>
            <b>{m.made}</b> of <b>{m.total}</b> drawn{state.mode === 'fixed' ? ' · fixed bracket' : ''}
          </>
        }
        right={
          m.next ? (
            <NextTag label="Next" value={`${tieName(m.next.tie)} · ${m.next.side === 'home' ? 'Home' : 'Away'}`} />
          ) : state.done ? (
            <NextTag label="" value="Draw complete" done />
          ) : null
        }
      />
      <div className="ddt-bd-main ddt-ko-main" data-pots={state.mode === 'drawn' ? '' : undefined}>
        <section className="ddt-ties">
          {m.ties.map(t => (
            <div className="ddt-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
              <div className="ddt-group-h">
                <span className="dd-plate dd-plate--volt">
                  <span className="dd-in dd-display">{tieName(t.code)}</span>
                </span>
              </div>
              <div className="ddt-tie-row">
                <Side tie={t} side="home" teamsById={teamsById} myTeamId={myTeamId} size={crest} fresh={fresh.has(`${t.code}-home`)} next={m.next?.tie === t.code && m.next.side === 'home'} />
                <span className="ddt-vs dd-display">v</span>
                <Side tie={t} side="away" teamsById={teamsById} myTeamId={myTeamId} size={crest} fresh={fresh.has(`${t.code}-away`)} next={m.next?.tie === t.code && m.next.side === 'away'} />
              </div>
            </div>
          ))}
        </section>
        {state.mode === 'drawn' && (
          <aside className="ddt-pot" aria-label="Qualifiers still to draw">
            {m.winnersPot.length + m.runnersPot.length === 0 ? (
              <div className="dd-label ddt-empty">Every qualifier drawn</div>
            ) : (
              pots.map(([title, pot]) =>
                pot.length ? (
                  <div className="ddt-pot-block" key={title}>
                    <div className="dd-label ddt-pot-h">
                      {title} <b className="dd-mono">{pot.length}</b>
                    </div>
                    <ul className="ddt-pot-list">
                      {pot.map(s => {
                        const id = state.qualifiers[s];
                        return (
                          <motion.li key={s} layout data-mine={id === myTeamId ? '' : undefined}>
                            <Crest team={teamsById[id]} size={potCrest} />
                            <span className="dd-display">{teamsById[id]?.name ?? s}</span>
                            <span className="dd-mono ddt-pot-slot">{s}</span>
                          </motion.li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null,
              )
            )}
          </aside>
        )}
      </div>
      <NewsTicker text={after} tag="Then" reduced={reduced} className="ddt-bd-ticker" />
    </Root>
  );
};

const Side: React.FC<{ tie: KnockoutTie; side: 'home' | 'away'; teamsById: TeamsById; myTeamId?: string | null; size: number; fresh: boolean; next: boolean }> = ({
  tie,
  side,
  teamsById,
  myTeamId,
  size,
  fresh,
  next,
}) => {
  const entry = tie[side];
  const team = entry ? teamsById[entry.team_id] : null;
  return (
    <div
      className="ddt-side"
      data-side={side}
      data-draw-slot={`${tie.code}-${side}`}
      data-filled={team ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
      style={team ? ({ '--t-fill': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
    >
      <Crest team={team} size={size} slot />
      <span className="ddt-side-text">
        <span className="ddt-side-name dd-display">{team ? team.name : side === 'home' ? 'Group winner' : 'Runner-up'}</span>
        <span className="dd-label ddt-side-slot">{entry ? slotText(entry.slot) : side === 'home' ? 'Home' : 'Away'}</span>
      </span>
    </div>
  );
};

/* ------------------------------------------------------------------ bracket */

/**
 * Deadline Day bracket: the knockout rounds as broadcast fixture cards (semi-finals, then the
 * final in volt with the losers' final under it), scores in mono boxes, the winner lit, and a
 * ticker of the knockout results.
 */
export const DeadlineBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId, reducedMotion: reduced }) => {
  const model = bracketOf(matches, format, state);
  const crest = useBoardCrest(variant, model.rounds.length > 2 ? 0.05 : 0.068, 28);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 4 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;
  const ticker = b.recent.length
    ? b.recent.map(m => `${tieName(m.code)}: ${teamsById[m.home_team_id ?? '']?.name ?? slotText(m.home_source)} ${m.home_score}–${m.away_score} ${teamsById[m.away_team_id ?? '']?.name ?? slotText(m.away_source)}${m.home_pens != null && m.away_pens != null ? ` (${m.home_pens}–${m.away_pens} pens)` : ''}`).join('  ·  ')
    : 'Knockout rounds · win or go home · level after the whistle: penalties';

  return (
    <Root variant={variant} kind="bracket" className="ddt-br">
      <Strap
        live={now?.status === 'live' ? 'Live' : 'Next'}
        title="Knockout"
        meta={
          now ? (
            <>
              <b>{tieName(now.code)}</b>
              {now.status !== 'live' && kickOff(now.scheduled_at) ? ` · ${kickOff(now.scheduled_at)}` : ''}
              {now.venue ? ` · ${now.venue}` : ''}
            </>
          ) : null
        }
      />
      <div className="ddt-bd-main ddt-bracket" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
        {model.rounds.map((r, ri) => (
          <div className="ddt-br-col" key={r.key} data-final={ri === last ? '' : undefined}>
            <div className="dd-label ddt-br-h">{r.label}</div>
            {ri === last ? (
              <div className="ddt-br-finalcol">
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} crest={Math.round(crest * 1.2)} final />
                {model.third && (
                  <div className="ddt-br-third">
                    <div className="dd-label ddt-br-h">Losers&rsquo; final</div>
                    <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} crest={crest} />
                  </div>
                )}
              </div>
            ) : (
              <div className="ddt-br-list">
                {r.matches.map(m => (
                  <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} crest={crest} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <NewsTicker text={ticker} tag={b.recent.length ? 'Results' : 'Knockout'} reduced={reduced} className="ddt-bd-ticker" />
    </Root>
  );
};

const Card: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; crest: number; final?: boolean }> = ({ m, teamsById, myTeamId, crest, final }) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const ko = kickOff(m.scheduled_at);
  const meta = m.status === 'live' ? 'Live' : m.status === 'completed' ? (pens ? `FT · ${m.home_pens}–${m.away_pens} pens` : 'Full time') : [ko, m.venue].filter(Boolean).join(' · ');
  const row = (side: 'home' | 'away') => {
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const src = side === 'home' ? m.home_source : m.away_source;
    const score = side === 'home' ? m.home_score : m.away_score;
    return (
      <div
        className="ddt-bm-row"
        data-win={win && win === id ? '' : undefined}
        data-lose={win && id && win !== id ? '' : undefined}
        data-mine={id && id === myTeamId ? '' : undefined}
        style={team ? ({ '--t-fill': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
      >
        {team ? <Crest team={team} size={crest} /> : <span className="ddt-ph" style={{ width: crest, height: crest }} aria-hidden />}
        <span className="ddt-bm-name dd-display" data-ph={team ? undefined : ''}>
          {team?.name ?? slotText(src)}
        </span>
        {played && <span className="ddt-bm-score dd-mono">{score}</span>}
      </div>
    );
  };
  return (
    <div className="ddt-bm" data-status={m.status} data-final={final ? '' : undefined} data-code={m.code ?? undefined}>
      <div className="ddt-bm-h">
        <span className={`dd-plate ${final ? 'dd-plate--volt' : 'dd-plate--white'}`}>
          <span className="dd-in dd-display">{tieName(m.code)}</span>
        </span>
        <span className="dd-label ddt-bm-meta" data-live={m.status === 'live' ? '' : undefined}>
          {m.status === 'live' && <i className="dd-dot dd-dot--live" />}
          {meta}
        </span>
      </div>
      {row('home')}
      {row('away')}
    </div>
  );
};

/* ------------------------------------------------------------------ champions */

/**
 * Deadline Day champions: the last breaking story. The champions' colour floods the screen,
 * CHAMPIONS slams in on a volt plate over the crest and the name, ticker tape falls, the
 * runners-up and third place on white plates, and the ticker confirms it.
 */
export const DeadlineChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';
  const fill = champ ? fillOf(asTeam(champ)) : 'var(--surface)';
  const ink = champ ? inkOn(fill) : 'var(--ink)';
  const small = useBoardCrest(variant, 0.06, 30);

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const ticker = champ
    ? [`Confirmed · ${champ.name} are the champions`, runner ? `${runner.name} runners-up` : null, third ? `${third.name} take third place` : null, 'Here we go'].filter(Boolean).join('  ·  ')
    : 'Tournament complete';
  const slam = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3 } }
      : { initial: { scale: 2.4, rotate: -14, opacity: 0 }, animate: { scale: 1, rotate: -6, opacity: 1 }, transition: { duration: 0.3, ease: [0.55, 0, 0.9, 0.5] as [number, number, number, number], delay } };

  return (
    <Root
      variant={variant}
      kind="champions"
      className="ddt-ch"
      style={{ '--t-fill': fill, '--t-ink': ink, '--t-2': champ?.secondary_color || fill } as React.CSSProperties}
    >
      <Strap live="Breaking" title="Champions" meta={champ ? 'Full time · the final' : null} />
      <div className="ddt-ch-main" data-reduced={reduced ? '' : undefined}>
        <motion.i
          className="ddt-ch-flood"
          initial={reduced ? { opacity: 0 } : { x: '-105%' }}
          animate={reduced ? { opacity: 1 } : { x: '0%' }}
          transition={reduced ? { duration: 0.3 } : { duration: 0.4, ease: EASE_SNAP, delay: 0.15 }}
        />
        {!reduced && champ && <Tape />}
        {champ ? (
          <div className="ddt-ch-lockup" style={{ color: ink }}>
            <motion.div
              className="ddt-ch-crest"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.5 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 260, damping: 16, delay: 0.45 }}
            >
              <Shield team={asTeam(champ)} keyline />
            </motion.div>
            <div className="ddt-ch-copy">
              <motion.span className="dd-plate dd-plate--volt ddt-ch-word" {...slam(0.8)}>
                <span className="dd-in dd-display">Champions!</span>
              </motion.span>
              <motion.span
                className="ddt-ch-name dd-display"
                style={{ '--k': nameScale(champ.name, 10) } as React.CSSProperties}
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(-10% 100% -10% 0%)' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -4% -10% 0%)' }}
                transition={{ duration: 0.3, ease: EASE_SNAP, delay: reduced ? 0 : 0.6 }}
              >
                {champ.name}
              </motion.span>
              {mine && (
                <span className="dd-plate dd-plate--white ddt-ch-mine">
                  <span className="dd-in dd-display">Your team</span>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="ddt-ch-lockup">
            <span className="ddt-ch-name dd-display">Tournament complete</span>
          </div>
        )}
      </div>
      <footer className="ddt-ch-foot">
        <div className="ddt-ch-podium">
          {runner && (
            <span className="dd-plate dd-plate--white ddt-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
              <span className="dd-in">
                <span className="dd-label">Runners-up</span>
                <Crest team={runner} size={small} />
                <b className="dd-display">{runner.name}</b>
              </span>
            </span>
          )}
          {third && (
            <span className="dd-plate dd-plate--surface2 ddt-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
              <span className="dd-in">
                <span className="dd-label">Third place</span>
                <Crest team={third} size={small} />
                <b className="dd-display">{third.name}</b>
              </span>
            </span>
          )}
        </div>
        <NewsTicker text={ticker} tag="Confirmed" reduced={reduced} />
      </footer>
    </Root>
  );
};

/** Ticker tape in volt, white and the champions' colour (loops). */
const Tape: React.FC = () => (
  <div className="tv-paper ddt-tape" aria-hidden>
    {Array.from({ length: 44 }, (_, i) => {
      const style = {
        left: `${rand(i, 11) * 100}%`,
        '--d': `${4 + rand(i, 12) * 4}s`,
        '--delay': `${-rand(i, 13) * 8}s`,
        '--sway': `${(rand(i, 14) - 0.5) * 16}vw`,
        '--spin': `${(rand(i, 15) - 0.5) * 1440}deg`,
        '--c': i % 3 === 0 ? 'var(--accent)' : i % 3 === 1 ? 'var(--plate)' : 'var(--t-2)',
      } as React.CSSProperties;
      return <i key={i} style={style} />;
    })}
  </div>
);

/* ------------------------------------------------------------------ groups */

/**
 * Deadline Day group stage: the shared tables and matches panel (qualifying places marked, live /
 * next / results) in the broadcast skin: sheared volt headers, plates for the live match.
 */
export const DeadlineGroupsBoard: React.FC<StageBoardProps> = props => (
  <div className="ddt-skin">
    <SharedGroupsBoard {...props} />
  </div>
);
