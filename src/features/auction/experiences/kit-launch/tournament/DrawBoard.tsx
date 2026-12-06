import React from 'react';
import { motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { asTeam, boardAttrs, useFreshKeys, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { groupBoardOf, isGroupDraw, isKnockoutDraw, knockoutBoardOf, slotText, tieName } from '@/features/tournament/live/visuals/model';
import { Crest, EASE, pad2 } from '../shared';
import { Hanger, Shirt } from '../rounds/Shirt';
import './tournament.css';

/**
 * Kit Launch draw board, the campaign poster between picks: the groups as team sheets (an ink
 * head, white rows filling up; the group on turn goes ultramarine), and on the right the rail of
 * kits still to drop, the teams in the pot and the next group in the poster's big ultramarine.
 * Every slot carries `data-draw-slot` ("A-3", "SF1-home") with a `data-slot-crest` box for the
 * reveal's crest flight.
 */
export const KitDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDrawBoard {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDrawBoard {...props} state={props.state} />;
  return null;
};

const sheetIn = (i: number) => ({
  initial: { clipPath: 'inset(50% 0% 50% 0%)' },
  animate: { clipPath: 'inset(0% 0% 0% 0%)' },
  transition: { duration: 0.22, ease: EASE, delay: 0.06 + i * 0.06 },
});

/** The rail of sample kits still to drop (one per team left, up to 8). */
const Rail: React.FC<{ left: number }> = ({ left }) => (
  <div className="klt-brail" aria-hidden>
    <i className="klt-brail-bar" />
    <div className="klt-brail-kits">
      {Array.from({ length: Math.min(8, left) }, (_, i) => (
        <span key={i} className="klt-brail-kit">
          <Hanger className="klt-brail-hanger" />
          <Shirt team={null} face="front" className="klt-brail-shirt" />
        </span>
      ))}
    </div>
  </div>
);

const GroupDrawBoard: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId, reducedMotion }) => {
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const done = state.done || left === 0;

  return (
    <motion.div
      className="klt-board klt-db"
      {...boardAttrs(variant, 'group_draw')}
      style={{ '--klt-groups': Math.min(m.groups.length, 4), '--klt-size': m.size } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      <header className="klt-top">
        <span className="klr-chipblock">Group draw</span>
        <span className="klr-label">
          {pad2(m.made)} of {pad2(m.total)} drawn
        </span>
      </header>

      <section className="klt-sheets">
        {m.groups.map((g, gi) => {
          const next = m.next?.id === g.id;
          return (
            <motion.div className="klt-sheet" key={g.id} data-next={next ? '' : undefined} {...(reducedMotion ? {} : sheetIn(gi))}>
              <div className="klt-sheet-head">
                <span className="klt-sheet-title">Group {g.name}</span>
                {next && <span className="klt-sheet-flag">Next ball</span>}
              </div>
              <ol>
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  return (
                    <li
                      key={key}
                      className="klt-row"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={fresh.has(key) ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                    >
                      <span className="klt-row-num">{i + 1}</span>
                      <span className="klt-row-crest" data-slot-crest="">
                        {team && <Crest team={asTeam(team)} className="klt-rc" />}
                      </span>
                      <span className="klt-row-name">{team ? team.name : `${g.name}${i + 1}`}</span>
                    </li>
                  );
                })}
              </ol>
            </motion.div>
          );
        })}
      </section>

      <aside className="klt-pot" aria-label="Teams still to draw">
        <div className="klt-next">
          {done ? (
            <>
              <span className="klr-label">The draw</span>
              <b>Complete</b>
            </>
          ) : (
            <>
              <span className="klr-label">Next ball</span>
              <b data-testid="draw-next">Group {m.next?.name}</b>
            </>
          )}
        </div>
        {left > 0 && <Rail left={left} />}
        {m.pots.map((pot, pi) =>
          pot.length || m.pots.length === 1 ? (
            <div className="klt-pot-list" key={pi}>
              <div className="klt-pot-h">
                <span>{m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the pot'}</span>
                <b>{pot.length}</b>
              </div>
              {pot.length ? <PotList ids={pot} teamsById={teamsById} myTeamId={myTeamId} /> : <div className="klt-empty">Every kit dropped</div>}
            </div>
          ) : null,
        )}
      </aside>
    </motion.div>
  );
};

const PotList: React.FC<{ ids: string[]; teamsById: TeamsById; myTeamId?: string | null; labels?: Record<string, string> }> = ({ ids, teamsById, myTeamId, labels }) => (
  <ul>
    {ids.map(id => {
      const team = teamsById[id];
      return (
        <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined}>
          {team && <Crest team={asTeam(team)} className="klt-pc" />}
          <span className="klt-pot-name">{team?.name ?? 'Team'}</span>
          {labels?.[id] && <span className="klt-pot-slot">{labels[id]}</span>}
        </motion.li>
      );
    })}
  </ul>
);

const KnockoutDrawBoard: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format, reducedMotion }) => {
  const m = knockoutBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const t of m.ties) {
    slots[`${t.code}-home`] = t.home?.team_id ?? null;
    slots[`${t.code}-away`] = t.away?.team_id ?? null;
  }
  const fresh = useFreshKeys(slots);
  const potIds = (pot: string[]) => pot.map(s => state.qualifiers[s]).filter(Boolean);
  const labelsOf = (pot: string[]) => Object.fromEntries(pot.map(s => [state.qualifiers[s], s]));
  const left = m.winnersPot.length + m.runnersPot.length;
  const after =
    m.ties.length === 2
      ? [`Final: winner ${m.ties[0].code} v winner ${m.ties[1].code}`, format.thirdPlace ? `Losers' final: loser ${m.ties[0].code} v loser ${m.ties[1].code}` : null].filter(Boolean)
      : [];

  return (
    <motion.div className="klt-board klt-db klt-kd" {...boardAttrs(variant, 'knockout_draw')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
      <header className="klt-top">
        <span className="klr-chipblock">Knockout draw</span>
        <span className="klr-label">
          {pad2(m.made)} of {pad2(m.total)} drawn{state.mode === 'fixed' ? ' · fixed bracket' : ''}
        </span>
      </header>

      <section className="klt-ties">
        {m.ties.map((t, ti) => (
          <motion.div className="klt-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined} {...(reducedMotion ? {} : sheetIn(ti))}>
            <div className="klt-sheet-head">
              <span className="klt-sheet-title">{tieName(t.code)}</span>
              {m.next?.tie === t.code && <span className="klt-sheet-flag">Next ball</span>}
            </div>
            <div className="klt-tie-row">
              <TieSide tie={t} side="home" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-home`)} next={m.next?.tie === t.code && m.next.side === 'home'} />
              <span className="klt-vs">v</span>
              <TieSide tie={t} side="away" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-away`)} next={m.next?.tie === t.code && m.next.side === 'away'} />
            </div>
          </motion.div>
        ))}
        {after.length > 0 && (
          <div className="klt-after">
            {after.map(a => (
              <span key={a}>{a}</span>
            ))}
          </div>
        )}
      </section>

      <aside className="klt-pot" aria-label="Qualifiers still to draw">
        <div className="klt-next">
          {m.next ? (
            <>
              <span className="klr-label">Next ball</span>
              <b data-testid="draw-next">{tieName(m.next.tie)}</b>
              <span className="klt-next-sub">{m.next.side === 'home' ? 'Home' : 'Away'}</span>
            </>
          ) : (
            <>
              <span className="klr-label">The draw</span>
              <b>Complete</b>
            </>
          )}
        </div>
        {state.mode === 'drawn' && left > 0 && <Rail left={left} />}
        {state.mode === 'drawn' &&
          (
            [
              ['Group winners', m.winnersPot],
              ['Runners-up', m.runnersPot],
            ] as const
          ).map(([title, pot]) =>
            pot.length ? (
              <div className="klt-pot-list" key={title}>
                <div className="klt-pot-h">
                  <span>{title}</span>
                  <b>{pot.length}</b>
                </div>
                <PotList ids={potIds(pot)} labels={labelsOf(pot)} teamsById={teamsById} myTeamId={myTeamId} />
              </div>
            ) : null,
          )}
      </aside>
    </motion.div>
  );
};

const TieSide: React.FC<{ tie: KnockoutTie; side: 'home' | 'away'; teamsById: TeamsById; myTeamId?: string | null; fresh: boolean; next: boolean }> = ({
  tie,
  side,
  teamsById,
  myTeamId,
  fresh,
  next,
}) => {
  const entry = tie[side];
  const team = entry ? teamsById[entry.team_id] : null;
  return (
    <div
      className="klt-side"
      data-side={side}
      data-draw-slot={`${tie.code}-${side}`}
      data-filled={team ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
    >
      <span className="klt-side-crest" data-slot-crest="">
        {team && <Crest team={asTeam(team)} className="klt-sc" />}
      </span>
      <span className="klt-side-name">{team ? team.name : side === 'home' ? 'Group winner' : 'Runner-up'}</span>
      <span className="klt-side-slot">{entry ? slotText(entry.slot) : side === 'home' ? 'Home' : 'Away'}</span>
    </div>
  );
};
