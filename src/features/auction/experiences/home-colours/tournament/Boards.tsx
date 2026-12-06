import React, { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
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
import { Digits, Roundel, nameK } from '../shared';
import { chase, scarfVars } from '../rounds/bits';
import '../rounds/rounds.css';
import './tournament.css';

/* ------------------------------------------------------------------ bits */

/** The crest: the logo bare, else the monogram roundel (`data-slot-crest` on a draw slot: the flight target). */
const Crest: React.FC<{ team: TeamLike | null | undefined; slot?: boolean; className?: string }> = ({ team, slot, className = '' }) => (
  <span className={`hct-crest ${className}`} data-slot-crest={slot ? '' : undefined}>
    {team && <Roundel team={asTeam(team)} ring />}
  </span>
);

const paint = (team: TeamLike | null | undefined) => (team ? scarfVars(asTeam(team)).style : undefined);

const Head: React.FC<{ word: string; live?: string; right?: React.ReactNode }> = ({ word, live, right }) => (
  <header className="hct-bd-head">
    <span className="hcr-word">{word}</span>
    {live && (
      <span className="hcr-live">
        <i />
        {live}
      </span>
    )}
    {right && <span className="hct-bd-right">{right}</span>}
  </header>
);

const Root: React.FC<{ variant: 'stage' | 'phone'; kind: string; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({
  variant,
  kind,
  className = '',
  style,
  children,
}) => (
  <motion.div className={`hcr hct-bd ${className}`} {...boardAttrs(variant, kind)} style={style} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
    {children}
  </motion.div>
);

/** One team row: the crest on graphite, the name on the team's colour (placeholder text when empty). */
const TeamBand: React.FC<{
  team: TeamLike | null | undefined;
  placeholder: string;
  sub?: string | null;
  slot?: string;
  fresh?: boolean;
  mine?: boolean;
  next?: boolean;
  pos?: number | string;
  className?: string;
  right?: React.ReactNode;
  /** Keep the row graphite (a beaten team). */
  plain?: boolean;
}> = ({ team, placeholder, sub, slot, fresh, mine, next, pos, className = '', right, plain }) => {
  const c = chase(false, 240);
  return (
    <div
      className={`hct-band ${className}`}
      data-draw-slot={slot}
      data-filled={team && !plain ? '' : undefined}
      data-plain={team && plain ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-next={next ? '' : undefined}
      style={plain ? undefined : paint(team)}
    >
      {pos != null && <span className="hct-band-pos">{pos}</span>}
      <Crest team={team} slot={Boolean(slot)} />
      <span className={`hct-band-body ${team && fresh ? c.className : ''}`} style={team && fresh ? c.style : undefined}>
        <span className="hct-band-name">{team ? team.name : placeholder}</span>
        {sub && <span className="hct-band-sub">{sub}</span>}
        {right}
      </span>
    </div>
  );
};

/* ------------------------------------------------------------------ draw board */

/**
 * Home Colours draw board: the groups as columns of rows; each drawn team turns its row into its
 * colours (a flat band, the scarf's stripe under it). The next group's header goes white; the pot
 * runs along the foot band like the purse ribbon. Rows are flight targets (`data-draw-slot`).
 */
export const HomeDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDraw {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDraw {...props} state={props.state} />;
  return null;
};

const PotRibbon: React.FC<{ title: string; ids: { id: string; label?: string }[]; teamsById: TeamsById; myTeamId?: string | null; empty: string }> = ({
  title,
  ids,
  teamsById,
  myTeamId,
  empty,
}) => (
  <div className="hct-pot">
    <span className="hcr-label hct-pot-h">
      {title} · <b>{ids.length}</b>
    </span>
    {ids.length ? (
      <ul>
        {ids.map(({ id, label }) => (
          <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined}>
            <Crest team={teamsById[id]} />
            <span className="hct-pot-name">{teamsById[id]?.name ?? 'Team'}</span>
            {label && <span className="hcr-label">{label}</span>}
          </motion.li>
        ))}
      </ul>
    ) : (
      <span className="hcr-label">{empty}</span>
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
  const potTitle = (i: number) => (m.pots.length > 1 ? `Pot ${i + 1}` : 'In the pot');
  const potIndex = Math.max(0, m.pots.findIndex(p => p.length));

  return (
    <Root variant={variant} kind="group_draw" className="hct-draw">
      <Head
        word="The draw"
        live="Group draw"
        right={
          <>
            <span className="hcr-label">
              <b>{m.made}</b> of <b>{m.total}</b> drawn
            </span>
            {m.next ? (
              <span className="hct-next" data-testid="draw-next">
                <span className="hcr-label">Next ball</span>
                <b>Group {m.next.name}</b>
              </span>
            ) : done ? (
              <span className="hct-next" data-done="">
                <b>Draw complete</b>
              </span>
            ) : null}
          </>
        }
      />
      <section className="hct-groups" style={{ '--cols': Math.min(m.groups.length, variant === 'phone' ? 1 : 4), '--rows': m.size } as React.CSSProperties}>
        {m.groups.map(g => (
          <div className="hct-group" key={g.id} data-next={m.next?.id === g.id ? '' : undefined}>
            <div className="hct-group-h">
              <span>Group {g.name}</span>
              {m.next?.id === g.id ? <span className="hcr-label">Next ball</span> : <span className="hcr-label">{g.slots.filter(Boolean).length}/{g.slots.length}</span>}
            </div>
            {g.slots.map((id, i) => {
              const key = `${g.name}-${i + 1}`;
              return (
                <TeamBand
                  key={key}
                  slot={key}
                  pos={i + 1}
                  team={id ? teamsById[id] : null}
                  placeholder={`${g.name}${i + 1}`}
                  fresh={fresh.has(key)}
                  mine={Boolean(id && id === myTeamId)}
                />
              );
            })}
          </div>
        ))}
      </section>
      <footer className="hct-foot">
        <PotRibbon
          title={done ? 'Draw complete' : potTitle(potIndex)}
          ids={(m.pots[potIndex] ?? []).map(id => ({ id }))}
          teamsById={teamsById}
          myTeamId={myTeamId}
          empty="Every team drawn"
        />
      </footer>
    </Root>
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
  const pot = [...m.winnersPot, ...m.runnersPot].map(s => ({ id: state.qualifiers[s], label: s })).filter(x => x.id);
  const after =
    m.ties.length === 2
      ? [`Final: W ${m.ties[0].code} v W ${m.ties[1].code}`, format.thirdPlace ? `Losers' final: L ${m.ties[0].code} v L ${m.ties[1].code}` : null].filter(Boolean).join(' · ')
      : null;

  const side = (t: KnockoutTie, s: 'home' | 'away') => {
    const e = t[s];
    const key = `${t.code}-${s}`;
    return (
      <TeamBand
        slot={key}
        team={e ? teamsById[e.team_id] : null}
        placeholder={s === 'home' ? 'Group winner' : 'Runner-up'}
        sub={e ? slotText(e.slot) : s === 'home' ? 'Home' : 'Away'}
        fresh={fresh.has(key)}
        mine={Boolean(e && e.team_id === myTeamId)}
        next={m.next?.tie === t.code && m.next.side === s}
        className="hct-band-big"
      />
    );
  };

  return (
    <Root variant={variant} kind="knockout_draw" className="hct-draw">
      <Head
        word="The draw"
        live="Knockout draw"
        right={
          <>
            <span className="hcr-label">
              <b>{m.made}</b> of <b>{m.total}</b> drawn{state.mode === 'fixed' ? ' · fixed bracket' : ''}
            </span>
            {m.next ? (
              <span className="hct-next" data-testid="draw-next">
                <span className="hcr-label">Next</span>
                <b>
                  {tieName(m.next.tie)} · {m.next.side === 'home' ? 'Home' : 'Away'}
                </b>
              </span>
            ) : state.done ? (
              <span className="hct-next" data-done="">
                <b>Draw complete</b>
              </span>
            ) : null}
          </>
        }
      />
      <section className="hct-ties">
        {m.ties.map(t => (
          <div className="hct-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
            <div className="hct-group-h">
              <span>{tieName(t.code)}</span>
            </div>
            <div className="hct-tie-row">
              {side(t, 'home')}
              <span className="hct-vs">v</span>
              {side(t, 'away')}
            </div>
          </div>
        ))}
        {after && <div className="hcr-label hct-after">{after}</div>}
      </section>
      <footer className="hct-foot">
        {state.mode === 'drawn' ? (
          <PotRibbon title="Still to draw" ids={pot} teamsById={teamsById} myTeamId={myTeamId} empty="Every qualifier drawn" />
        ) : (
          <div className="hct-pot">
            <span className="hcr-label">Fixed bracket · winners meet the other group&rsquo;s runners-up</span>
          </div>
        )}
      </footer>
    </Root>
  );
};

/* ------------------------------------------------------------------ bracket */

/**
 * Home Colours bracket: semi-finals then the final, the losers' final under it. Each match is two
 * rows; the winner's row turns its colour, the loser's stays graphite. Scores in white cells.
 */
export const HomeBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId }) => {
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;

  return (
    <Root variant={variant} kind="bracket" className="hct-br">
      <Head
        word="Knockout"
        live={now?.status === 'live' ? 'Live' : undefined}
        right={
          now ? (
            <span className="hct-next">
              <span className="hcr-label">{now.status === 'live' ? 'Live now' : 'Next'}</span>
              <b>{tieName(now.code)}</b>
              <span className="hcr-label">{[now.status !== 'live' ? kickOff(now.scheduled_at) : null, now.venue].filter(Boolean).join(' · ')}</span>
            </span>
          ) : null
        }
      />
      <section className="hct-bracket" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
        {model.rounds.map((r, ri) => (
          <div className="hct-br-col" key={r.key} data-final={ri === last ? '' : undefined}>
            <span className="hcr-label hct-br-h">{r.label}</span>
            {ri === last ? (
              <div className="hct-br-finalcol">
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final />
                {model.third && (
                  <div className="hct-br-third">
                    <span className="hcr-label hct-br-h">Losers&rsquo; final</span>
                    <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} />
                  </div>
                )}
              </div>
            ) : (
              <div className="hct-br-list">
                {r.matches.map(m => (
                  <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                ))}
              </div>
            )}
          </div>
        ))}
      </section>
    </Root>
  );
};

const Card: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; final?: boolean }> = ({ m, teamsById, myTeamId, final }) => {
  const win = matchWinner(m);
  const played = m.status === 'live' || m.status === 'completed';
  const pens = m.home_pens != null && m.away_pens != null;
  const meta = m.status === 'live' ? 'Live' : m.status === 'completed' ? (pens ? `Full time · ${m.home_pens}–${m.away_pens} on pens` : 'Full time') : [kickOff(m.scheduled_at), m.venue].filter(Boolean).join(' · ');
  const row = (s: 'home' | 'away') => {
    const id = s === 'home' ? m.home_team_id : m.away_team_id;
    const team = id ? teamsById[id] : null;
    const score = s === 'home' ? m.home_score : m.away_score;
    return (
      <TeamBand
        team={team}
        plain={Boolean(win && id && win !== id)}
        placeholder={slotText(s === 'home' ? m.home_source : m.away_source)}
        mine={Boolean(id && id === myTeamId)}
        className="hct-bm-row"
        right={played ? <Digits value={String(score)} className="hct-score" /> : null}
      />
    );
  };
  return (
    <div className="hct-bm" data-final={final ? '' : undefined} data-status={m.status} data-code={m.code ?? undefined}>
      <div className="hct-bm-h">
        <span>{tieName(m.code)}</span>
        <span className="hcr-label" data-live={m.status === 'live' ? '' : undefined}>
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
 * Home Colours champions: the stand's last word. The crest and CHAMPIONS on graphite, the
 * champions' scarf across the hero band, confetti from the corners, the runners-up and third place
 * on the white foot band.
 */
export const HomeChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';
  const vars = scarfVars(champ ? asTeam(champ) : null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scarf = chase(reduced, 360, 300);
  const foot = chase(reduced, 240, 700);

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  useEffect(() => {
    if (!champ || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const base = { particleCount: 70, spread: 66, startVelocity: 52, ticks: 260, gravity: 1, scalar: 1.1, colors: [vars.fill, vars.second, '#FFFFFF'], shapes: ['square' as const], flat: true };
    const shoot = () => {
      void fire({ ...base, angle: -60, origin: { x: 0.03, y: -0.02 } });
      void fire({ ...base, angle: -120, origin: { x: 0.97, y: -0.02 } });
    };
    const t0 = window.setTimeout(shoot, 400);
    const iv = window.setInterval(shoot, 5200);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(iv);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [champ?.id, reduced]);

  return (
    <Root variant={variant} kind="champions" className="hct-ch" style={vars.style}>
      <div className="hct-ch-upper">
        <Head word="The final" live="Full time" />
        {champ ? (
          <div className="hct-ch-lockup">
            <motion.div
              className="hct-ch-crest"
              initial={reduced ? { opacity: 0 } : { scale: 1.2, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: reduced ? 0.15 : 0.22, ease: [0.25, 1, 0.35, 1], delay: reduced ? 0 : 0.1 }}
            >
              <Roundel team={asTeam(champ)} ring />
            </motion.div>
            <div className="hct-ch-copy">
              <span className="hcr-label">{mine ? 'Your team are the' : 'The tournament winners'}</span>
              <span className={`hct-ch-word ${chase(reduced, 300, 150).className}`} style={chase(reduced, 300, 150).style}>
                Champions
              </span>
            </div>
          </div>
        ) : (
          <div className="hct-ch-lockup">
            <span className="hct-ch-word">Tournament complete</span>
          </div>
        )}
      </div>
      <div className="hct-ch-hero">
        {champ && (
          <div className={`hcr-scarf ${scarf.className}`} style={scarf.style}>
            <i className="hcr-fringe hcr-fringe-l" />
            <i className="hcr-fringe hcr-fringe-r" />
            <div className="hcr-scarf-body">
              <span className="hcr-scarf-name" style={{ '--k': nameK(champ.name, 13, 17) } as React.CSSProperties}>
                {champ.name}
              </span>
              <span className="hcr-scarf-label">Champions</span>
            </div>
          </div>
        )}
      </div>
      <div className="hcr-po-foot hct-ch-foot">
        {(runner || third) && (
          <div className={`hcr-po-white ${foot.className}`} style={foot.style}>
            {runner && (
              <span className="hct-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
                <span className="hct-ch-placelabel">Runners-up</span>
                <Crest team={runner} />
                <b>{runner.name}</b>
              </span>
            )}
            {third && (
              <span className="hct-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
                <span className="hct-ch-placelabel">Third</span>
                <Crest team={third} />
                <b>{third.name}</b>
              </span>
            )}
          </div>
        )}
      </div>
      <canvas ref={canvasRef} className="hcr-confetti" aria-hidden />
    </Root>
  );
};

/* ------------------------------------------------------------------ groups */

/** Home Colours group stage: the shared tables and matches in the terrace skin (graphite, flat bars, Outfit caps). */
export const HomeGroupsBoard: React.FC<StageBoardProps> = props => (
  <div className="hct-skin">
    <SharedGroupsBoard {...props} />
  </div>
);
