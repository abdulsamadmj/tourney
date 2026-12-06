import React from 'react';
import { motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { useViewport } from '@/features/auction/rounds/shared';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import { Crest, boardAttrs, useFreshKeys, type TeamsById } from './shared';
import { groupBoardOf, isGroupDraw, isKnockoutDraw, knockoutBoardOf, slotText, tieName } from './model';

/** Crest edge (px) for a board row: viewport based on the big screen, fixed on a phone. */
export function useBoardCrest(variant: 'stage' | 'phone', stageVh = 0.062, phone = 30): number {
  const { h } = useViewport();
  return variant === 'phone' ? phone : Math.round(Math.max(26, Math.min(84, h * stageVh)));
}

/**
 * The board between draw picks: the groups filling up (or the knockout ties), the teams still in
 * the pot(s), and which group / tie the next ball goes to. A slot carries `data-draw-slot`
 * ("A-3", "SF1-home") with a `data-slot-crest` box, so the reveal's crest can fly into it.
 */
export const SharedDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDrawBoard {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDrawBoard {...props} state={props.state} />;
  return null;
};

const GroupDrawBoard: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId }) => {
  const m = groupBoardOf(state);
  const crest = useBoardCrest(variant, m.size > 5 ? 0.055 : 0.085);
  const potCrest = useBoardCrest(variant, 0.05, 28);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const cols = Math.min(m.groups.length, variant === 'phone' ? 2 : 4);

  return (
    <motion.div className="tv-board" {...boardAttrs(variant, 'group_draw')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
      <header className="tv-top">
        <span className="rs-tag rd-display">Group draw</span>
        <span className="tv-meta rd-label">
          <b>{m.made}</b> of <b>{m.total}</b> drawn
        </span>
        {m.next ? (
          <span className="tv-next rd-label" data-testid="draw-next">
            Next ball <b className="rd-display">Group {m.next.name}</b>
          </span>
        ) : state.done || left === 0 ? (
          <span className="tv-next rd-label" data-done="">
            <b className="rd-display">Draw complete</b>
          </span>
        ) : null}
      </header>

      <div className="tv-draw-main">
        <section className="tv-groups" style={{ '--cols': cols } as React.CSSProperties}>
          {m.groups.map(g => (
            <div className="tv-group" key={g.id} data-next={m.next?.id === g.id ? '' : undefined}>
              <div className="tv-group-h rd-display">Group {g.name}</div>
              <ol>
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  return (
                    <li
                      key={key}
                      className="tv-slot"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={fresh.has(key) ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                    >
                      <span className="tv-pos rd-display">{i + 1}</span>
                      <span className="tv-slot-crest" data-slot-crest="" style={{ minWidth: crest, height: crest }}>
                        {team && <Crest team={team} size={crest} />}
                      </span>
                      <span className="tv-slot-name rd-display">{team ? team.name : `${g.name}${i + 1}`}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>

        <aside className="tv-pots" aria-label="Teams still to draw">
          {m.pots.map((pot, pi) =>
            pot.length || m.pots.length === 1 ? (
              <div className="tv-pot" key={pi}>
                <div className="tv-h rd-label">
                  {m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the pot'} · <b>{pot.length}</b>
                </div>
                {pot.length ? <PotList ids={pot} teamsById={teamsById} myTeamId={myTeamId} size={potCrest} /> : <div className="tv-empty rd-label">Empty</div>}
              </div>
            ) : null,
          )}
        </aside>
      </div>
    </motion.div>
  );
};

const PotList: React.FC<{ ids: string[]; teamsById: TeamsById; myTeamId?: string | null; size: number; labels?: Record<string, string> }> = ({
  ids,
  teamsById,
  myTeamId,
  size,
  labels,
}) => {
  // A stable order (by slot, else by name): a ball put back while its reveal plays, or an undo,
  // never reshuffles the list.
  const name = (id: string) => teamsById[id]?.name ?? '';
  const sorted = [...ids].sort((a, b) => (labels ? (labels[a] ?? '').localeCompare(labels[b] ?? '') : 0) || name(a).localeCompare(name(b)) || a.localeCompare(b));
  return (
    <ul className="tv-pot-list">
      {sorted.map(id => {
        const team = teamsById[id];
        return (
          <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined} exit={{ opacity: 0, scale: 0.6 }}>
            <Crest team={team} size={size} />
            <span className="tv-pot-name rd-display">{team?.name ?? 'Team'}</span>
            {labels?.[id] && <span className="tv-pot-slot rd-label">{labels[id]}</span>}
          </motion.li>
        );
      })}
    </ul>
  );
};

const KnockoutDrawBoard: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format }) => {
  const m = knockoutBoardOf(state);
  const crest = useBoardCrest(variant, 0.12, 40);
  const potCrest = useBoardCrest(variant, 0.05, 28);
  const slots: Record<string, string | null> = {};
  for (const t of m.ties) {
    slots[`${t.code}-home`] = t.home?.team_id ?? null;
    slots[`${t.code}-away`] = t.away?.team_id ?? null;
  }
  const fresh = useFreshKeys(slots);
  const potIds = (pot: string[]) => pot.map(s => state.qualifiers[s]).filter(Boolean);
  const labelsOf = (pot: string[]) => Object.fromEntries(pot.map(s => [state.qualifiers[s], s]));
  const after =
    m.ties.length === 2
      ? [`Final: W ${m.ties[0].code} v W ${m.ties[1].code}`, format.thirdPlace ? `Losers' final: L ${m.ties[0].code} v L ${m.ties[1].code}` : null]
          .filter(Boolean)
          .join('  ·  ')
      : null;

  return (
    <motion.div
      className="tv-board"
      {...boardAttrs(variant, 'knockout_draw')}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
    >
      <header className="tv-top">
        <span className="rs-tag rd-display">Knockout draw</span>
        <span className="tv-meta rd-label">
          <b>{m.made}</b> of <b>{m.total}</b> drawn{state.mode === 'fixed' ? ' · fixed bracket' : ''}
        </span>
        {m.next ? (
          <span className="tv-next rd-label" data-testid="draw-next">
            Next{' '}
            <b className="rd-display">
              {tieName(m.next.tie)} · {m.next.side === 'home' ? 'Home' : 'Away'}
            </b>
          </span>
        ) : state.done ? (
          <span className="tv-next rd-label" data-done="">
            <b className="rd-display">Draw complete</b>
          </span>
        ) : null}
      </header>

      <div className="tv-draw-main tv-ko-main">
        <section className="tv-ties">
          {m.ties.map(t => (
            <div className="tv-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
              <div className="tv-tie-h rd-display">{tieName(t.code)}</div>
              <div className="tv-tie-row">
                <TieSide
                  tie={t}
                  side="home"
                  teamsById={teamsById}
                  myTeamId={myTeamId}
                  size={crest}
                  fresh={fresh.has(`${t.code}-home`)}
                  next={m.next?.tie === t.code && m.next.side === 'home'}
                />
                <span className="tv-vs rd-display">v</span>
                <TieSide
                  tie={t}
                  side="away"
                  teamsById={teamsById}
                  myTeamId={myTeamId}
                  size={crest}
                  fresh={fresh.has(`${t.code}-away`)}
                  next={m.next?.tie === t.code && m.next.side === 'away'}
                />
              </div>
            </div>
          ))}
          {after && <div className="tv-after rd-label">{after}</div>}
        </section>

        {state.mode === 'drawn' && (
          <aside className="tv-pots" aria-label="Qualifiers still to draw">
            {m.winnersPot.length + m.runnersPot.length === 0 ? (
              <div className="tv-empty rd-label">Every qualifier drawn</div>
            ) : (
              (
                [
                  ['Group winners', m.winnersPot],
                  ['Runners-up', m.runnersPot],
                ] as const
              ).map(([title, pot]) =>
                pot.length ? (
                  <div className="tv-pot" key={title}>
                    <div className="tv-h rd-label">
                      {title} · <b>{pot.length}</b>
                    </div>
                    <PotList ids={potIds(pot)} labels={labelsOf(pot)} teamsById={teamsById} myTeamId={myTeamId} size={potCrest} />
                  </div>
                ) : null
              )
            )}
          </aside>
        )}
      </div>
    </motion.div>
  );
};

const TieSide: React.FC<{
  tie: KnockoutTie;
  side: 'home' | 'away';
  teamsById: TeamsById;
  myTeamId?: string | null;
  size: number;
  fresh: boolean;
  next: boolean;
}> = ({ tie, side, teamsById, myTeamId, size, fresh, next }) => {
  const entry = tie[side];
  const team = entry ? teamsById[entry.team_id] : null;
  return (
    <div
      className="tv-side"
      data-side={side}
      data-draw-slot={`${tie.code}-${side}`}
      data-filled={team ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
    >
      <span className="tv-slot-crest" data-slot-crest="" style={{ minWidth: size, height: size }}>
        {team && <Crest team={team} size={size} />}
      </span>
      <span className="tv-side-name rd-display">{team ? team.name : side === 'home' ? 'Group winner' : 'Runner-up'}</span>
      <span className="tv-side-slot rd-label">{entry ? slotText(entry.slot) : side === 'home' ? 'Home' : 'Away'}</span>
    </div>
  );
};
