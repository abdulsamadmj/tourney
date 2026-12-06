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
import { Crest as HammerCrest, EASE_SNAP, fillOf, nameScale, pad2 } from '../shared';
import { assetUrl } from '../rounds/clock';
import '../rounds/rounds.css';
import './tournament.css';

/* ------------------------------------------------------------------ bits */

/** The crest: the logo bare, else the monogram shield (`data-slot-crest` on a draw slot: the flight target). */
const Crest: React.FC<{ team: TeamLike | null | undefined; slot?: boolean }> = ({ team, slot }) => (
  <span className="hmt-crest" data-slot-crest={slot ? '' : undefined}>
    {team && <HammerCrest team={asTeam(team)} />}
  </span>
);

const room = {
  '--hmr-wood': `url(${assetUrl('assets/3d/hammer/wood/dark_wood_diff_1k.webp')})`,
  '--hmr-velvet': `url(${assetUrl('assets/3d/hammer/velvet/velour_velvet_diff_1k.webp')})`,
} as React.CSSProperties;

const Root: React.FC<{ variant: 'stage' | 'phone'; kind: string; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({
  variant,
  kind,
  className = '',
  style,
  children,
}) => (
  <motion.div className={`hmt-bd ${className}`} {...boardAttrs(variant, kind)} style={{ ...room, ...style }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
    <div className="hmt-bd-room" aria-hidden />
    {children}
  </motion.div>
);

const Head: React.FC<{ title: string; meta?: React.ReactNode; right?: React.ReactNode }> = ({ title, meta, right }) => (
  <header className="hmt-bd-head">
    <span className="hmr-brass hm-display">{title}</span>
    {meta && <span className="hm-label hmr-muted">{meta}</span>}
    {right && <span className="hmt-bd-right">{right}</span>}
  </header>
);

const Next: React.FC<{ label: string; value: string; done?: boolean }> = ({ label, value, done }) => (
  <span className="hmt-next" data-done={done ? '' : undefined} data-testid={done ? undefined : 'draw-next'}>
    <span className="hm-serif">{label}</span>
    <b className="hm-display">{value}</b>
  </span>
);

/* ------------------------------------------------------------------ draw board */

/**
 * Hammer Price draw board: the sale catalogue. Each group an ivory catalogue card whose lots fill
 * in as they are knocked down (crest, name), the next group lit by the spotlight, the lots still
 * to draw down the side. Rows are flight targets (`data-draw-slot`).
 */
export const HammerDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDraw {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDraw {...props} state={props.state} />;
  return null;
};

const Lots: React.FC<{ title: string; items: { id: string; label?: string }[]; teamsById: TeamsById; myTeamId?: string | null; empty: string }> = ({
  title,
  items,
  teamsById,
  myTeamId,
  empty,
}) => (
  <aside className="hmt-lots">
    <span className="hm-label hmr-muted">
      {title} · <b>{items.length}</b>
    </span>
    {items.length ? (
      <ul>
        {items.map(({ id, label }) => (
          <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined} style={{ '--hmr-team': fillOf(asTeam(teamsById[id] ?? { id, name: '?' })) } as React.CSSProperties}>
            <Crest team={teamsById[id]} />
            <span className="hm-display hmt-lot-name">{teamsById[id]?.name ?? 'Team'}</span>
            {label && <span className="hm-label hmr-muted">{label}</span>}
          </motion.li>
        ))}
      </ul>
    ) : (
      <span className="hm-serif hmr-muted">{empty}</span>
    )}
  </aside>
);

const GroupDraw: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId }) => {
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const done = state.done || left === 0;
  const pi = Math.max(0, m.pots.findIndex(p => p.length));

  return (
    <Root variant={variant} kind="group_draw" className="hmt-draw">
      <Head
        title="Group draw"
        meta={`${pad2(m.made)} of ${pad2(m.total)} lots drawn`}
        right={m.next ? <Next label="Next lot to" value={`Group ${m.next.name}`} /> : done ? <Next label="The sale is" value="Complete" done /> : null}
      />
      <div className="hmt-main hmt-draw-main">
        <section className="hmt-groups" style={{ '--cols': Math.min(m.groups.length, variant === 'phone' ? 1 : 4) } as React.CSSProperties}>
          {m.groups.map(g => (
            <div className="hmt-cat" key={g.id} data-next={m.next?.id === g.id ? '' : undefined}>
              <div className="hmt-cat-h">
                <span className="hm-display">Group {g.name}</span>
                <span className="hm-label">{m.next?.id === g.id ? 'Next lot' : `${g.slots.filter(Boolean).length}/${g.slots.length}`}</span>
              </div>
              <ol>
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  return (
                    <li
                      key={key}
                      className="hmt-row"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={fresh.has(key) ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                      style={team ? ({ '--hmr-team': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
                    >
                      <span className="hm-label hm-num hmt-row-pos">{i + 1}</span>
                      <Crest team={team} slot />
                      <span className="hm-display hmt-row-name">{team ? team.name : <span className="hm-serif">to be drawn</span>}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>
        <Lots
          title={m.pots.length > 1 ? `Pot ${pi + 1}` : 'Lots to draw'}
          items={(m.pots[pi] ?? []).map(id => ({ id }))}
          teamsById={teamsById}
          myTeamId={myTeamId}
          empty="Every lot is drawn."
        />
      </div>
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
      ? `Then the final: winner ${m.ties[0].code} v winner ${m.ties[1].code}${format.thirdPlace ? `; losers' final: loser ${m.ties[0].code} v loser ${m.ties[1].code}` : ''}.`
      : null;
  const side = (t: KnockoutTie, s: 'home' | 'away') => {
    const e = t[s];
    const team = e ? teamsById[e.team_id] : null;
    const key = `${t.code}-${s}`;
    return (
      <div
        className="hmt-row hmt-side"
        data-side={s}
        data-draw-slot={key}
        data-filled={team ? '' : undefined}
        data-fresh={fresh.has(key) ? '' : undefined}
        data-next={m.next?.tie === t.code && m.next.side === s ? '' : undefined}
        data-mine={e && e.team_id === myTeamId ? '' : undefined}
        style={team ? ({ '--hmr-team': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
      >
        <Crest team={team} slot />
        <span className="hmt-side-text">
          <span className="hm-display hmt-row-name">{team ? team.name : <span className="hm-serif">{s === 'home' ? 'a group winner' : 'a runner-up'}</span>}</span>
          <span className="hm-label hmr-muted">{e ? slotText(e.slot) : s === 'home' ? 'Home' : 'Away'}</span>
        </span>
      </div>
    );
  };

  return (
    <Root variant={variant} kind="knockout_draw" className="hmt-draw">
      <Head
        title="Knockout draw"
        meta={`${pad2(m.made)} of ${pad2(m.total)} lots drawn${state.mode === 'fixed' ? ' · fixed bracket' : ''}`}
        right={
          m.next ? (
            <Next label="Next lot to" value={`${tieName(m.next.tie)} · ${m.next.side === 'home' ? 'Home' : 'Away'}`} />
          ) : state.done ? (
            <Next label="The sale is" value="Complete" done />
          ) : null
        }
      />
      <div className="hmt-main hmt-draw-main" data-nolots={state.mode === 'fixed' ? '' : undefined}>
        <section className="hmt-ties">
          {m.ties.map(t => (
            <div className="hmt-cat" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
              <div className="hmt-cat-h">
                <span className="hm-display">{tieName(t.code)}</span>
              </div>
              <div className="hmt-tie-row">
                {side(t, 'home')}
                <span className="hm-serif hmt-vs">v</span>
                {side(t, 'away')}
              </div>
            </div>
          ))}
          {after && <span className="hm-serif hmr-muted hmt-after">{after}</span>}
        </section>
        {state.mode === 'drawn' && <Lots title="Lots to draw" items={pot} teamsById={teamsById} myTeamId={myTeamId} empty="Every qualifier is drawn." />}
      </div>
    </Root>
  );
};

/* ------------------------------------------------------------------ bracket */

/** Hammer Price bracket: catalogue cards for each tie, scores in brass, the final under the spotlight. */
export const HammerBracketBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, format, state, myTeamId }) => {
  const model = bracketOf(matches, format, state);
  const ko = [...model.rounds.flatMap(r => r.matches), ...(model.third ? [model.third] : [])].filter(m => !m.id.startsWith('ph-'));
  const b = matchBuckets(ko, { next: 1, recent: 0 });
  const now = b.live[0] ?? b.next[0] ?? null;
  const last = model.rounds.length - 1;

  return (
    <Root variant={variant} kind="bracket" className="hmt-br">
      <Head
        title="Knockout"
        meta={now ? [now.status !== 'live' ? kickOff(now.scheduled_at) : 'Live', now.venue].filter(Boolean).join(' · ') : null}
        right={now ? <Next label={now.status === 'live' ? 'Now in the ring' : 'Next up'} value={tieName(now.code)} /> : null}
      />
      <div className="hmt-main hmt-bracket" style={{ '--rounds': model.rounds.length } as React.CSSProperties}>
        {model.rounds.map((r, ri) => (
          <div className="hmt-br-col" key={r.key} data-final={ri === last ? '' : undefined}>
            <span className="hm-label hmr-muted hmt-br-h">{r.label}</span>
            {ri === last ? (
              <div className="hmt-br-finalcol">
                <Card m={r.matches[0]} teamsById={teamsById} myTeamId={myTeamId} final />
                {model.third && (
                  <div>
                    <span className="hm-label hmr-muted hmt-br-h">Losers&rsquo; final</span>
                    <Card m={model.third} teamsById={teamsById} myTeamId={myTeamId} />
                  </div>
                )}
              </div>
            ) : (
              <div className="hmt-br-list">
                {r.matches.map(m => (
                  <Card key={m.id} m={m} teamsById={teamsById} myTeamId={myTeamId} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </Root>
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
      <div
        className="hmt-row hmt-bm-row"
        data-filled={team ? '' : undefined}
        data-win={win && win === id ? '' : undefined}
        data-lose={win && id && win !== id ? '' : undefined}
        data-mine={id && id === myTeamId ? '' : undefined}
        style={team ? ({ '--hmr-team': fillOf(asTeam(team)) } as React.CSSProperties) : undefined}
      >
        <Crest team={team} />
        <span className="hm-display hmt-row-name">{team?.name ?? <span className="hm-serif">{slotText(s === 'home' ? m.home_source : m.away_source)}</span>}</span>
        {played && <span className="hm-display hm-num hmt-score">{s === 'home' ? m.home_score : m.away_score}</span>}
      </div>
    );
  };
  return (
    <div className="hmt-cat hmt-bm" data-final={final ? '' : undefined} data-status={m.status} data-code={m.code ?? undefined}>
      <div className="hmt-cat-h">
        <span className="hm-display">{tieName(m.code)}</span>
        <span className="hm-label" data-live={m.status === 'live' ? '' : undefined}>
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
 * Hammer Price champions: the last lot of the night. The room takes the champions' colour, their
 * crest on the ivory card under the spotlight, "Knocked down to" in the auctioneer's italic, the
 * name and the CHAMPIONS brass plate; the runners-up and third place on plates on the fascia.
 */
export const HammerChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const fade = (delay: number) => (reduced ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3 } } : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, ease: EASE_SNAP, delay } });

  return (
    <Root variant={variant} kind="champions" className="hmt-ch" style={champ ? ({ '--hmr-team': fillOf(asTeam(champ)) } as React.CSSProperties) : undefined}>
      <div className="hmr-curtain" />
      <div className="hmr-teamwash hmt-ch-wash" />
      <div className="hmr-beam hmt-ch-beam" />
      <div className="hmr-baize" />
      <div className="hmr-lip" />
      <div className="hmr-fascia" />
      <Head title="The final lot" meta="Full time" />
      {champ ? (
        <div className="hmt-ch-lockup">
          <motion.div
            className="hmt-ch-card"
            initial={reduced ? { opacity: 0 } : { rotateY: 180, opacity: 0 }}
            animate={{ rotateY: 0, opacity: 1 }}
            transition={reduced ? { duration: 0.3 } : { duration: 0.6, ease: EASE_SNAP, delay: 0.2 }}
          >
            <Crest team={champ} />
          </motion.div>
          <div className="hmt-ch-copy">
            <motion.span className="hm-serif hmt-ch-phrase" {...fade(0.6)}>
              {mine ? 'Knocked down to you, the' : 'Knocked down to the'}
            </motion.span>
            <motion.span className="hmr-brass hm-display hmt-ch-word" {...fade(0.8)}>
              Champions
            </motion.span>
            <motion.span className="hm-display hmt-ch-name" style={{ '--hm-k': nameScale(champ.name) } as React.CSSProperties} {...fade(1)}>
              {champ.name}
            </motion.span>
          </div>
        </div>
      ) : (
        <div className="hmt-ch-lockup">
          <span className="hm-display hmt-ch-name">Tournament complete</span>
        </div>
      )}
      {(runner || third) && (
        <motion.div className="hmt-ch-podium" {...fade(1.3)}>
          {runner && (
            <span className="hmt-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
              <span className="hm-label">Runners-up</span>
              <Crest team={runner} />
              <b className="hm-display">{runner.name}</b>
            </span>
          )}
          {third && (
            <span className="hmt-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
              <span className="hm-label">Third place</span>
              <Crest team={third} />
              <b className="hm-display">{third.name}</b>
            </span>
          )}
        </motion.div>
      )}
    </Root>
  );
};

/* ------------------------------------------------------------------ groups */

/** Hammer Price group stage: the shared tables and matches in the saleroom skin (brass, ivory, Barlow Condensed). */
export const HammerGroupsBoard: React.FC<StageBoardProps> = props => (
  <div className="hmt-skin">
    <SharedGroupsBoard {...props} />
  </div>
);
