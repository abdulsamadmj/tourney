import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { useFreshKeys, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { groupBoardOf, isGroupDraw, isKnockoutDraw, knockoutBoardOf, slotText, tieName } from '@/features/tournament/live/visuals/model';
import { EASE } from '../shared';
import { Hl, Sheet, TCrest, two, useTeamsBadgePreload } from './parts';

/**
 * Tinker draw board: the sheet between picks. Each group is an island (Anton heading, the next
 * group's heading highlighted), its positions a plain numbered list with hairlines; open positions
 * are dashed. The tray on the right lists who is still to draw. Knockout: each tie an island,
 * home v away. Slots carry `data-draw-slot` + `data-slot-crest` for the reveal's flight.
 */
export const TinkerDrawBoard: React.FC<StageBoardProps> = props => {
  useTeamsBadgePreload(props.teamsById);
  if (isGroupDraw(props.state)) return <GroupBoard {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutBoard {...props} state={props.state} />;
  return null;
};

const GroupBoard: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId }) => {
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const done = state.done || left === 0;
  const cols = variant === 'phone' ? 1 : Math.min(m.groups.length, 4);

  return (
    <Sheet
      variant={variant}
      kind="group_draw"
      what="group draw"
      className="tkt-draw"
      style={{ '--cols': cols, '--rows': m.size } as React.CSSProperties}
      meta={
        <>
          {m.made} of {m.total} drawn
        </>
      }
    >
      <div className="tkt-next" data-testid={m.next ? 'draw-next' : undefined}>
        {m.next ? (
          <>
            <span className="tkr-label">next ball goes to</span>
            <motion.span key={m.next.id} className="tkt-next-v" initial={{ opacity: 0, y: '1vh' }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.27, ease: EASE }}>
              <Hl>Group {m.next.name}</Hl>
            </motion.span>
          </>
        ) : done ? (
          <span className="tkt-next-v" data-done="">
            <Hl lime>Draw complete</Hl>
          </span>
        ) : null}
      </div>

      <div className="tkt-draw-main">
        <section className="tkt-groups">
          {m.groups.map(g => (
            <div className="tkt-island tkt-group" key={g.id} data-next={m.next?.id === g.id ? '' : undefined}>
              <div className="tkt-island-h">
                <span className="tkt-h">
                  <Hl on={m.next?.id === g.id}>Group {g.name}</Hl>
                </span>
                <span className="tkr-mono tkt-h-meta">
                  {g.slots.filter(Boolean).length}/{g.slots.length}
                </span>
              </div>
              <ol className="tkt-rows">
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  const isFresh = fresh.has(key);
                  return (
                    <li
                      key={key}
                      className="tkt-slot"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={isFresh ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                    >
                      <span className="tkr-mono tkt-pos">{two(i + 1)}</span>
                      <span className="tkt-slot-crest" data-slot-crest="">
                        {team && <TCrest team={team} size="var(--tkt-row-crest)" />}
                      </span>
                      <span className="tkt-slot-name">
                        {team ? (
                          <Hl on={isFresh} key={isFresh ? 'f' : 'n'}>
                            {team.name}
                          </Hl>
                        ) : (
                          <span className="tkr-mono tkt-open">
                            {g.name.toLowerCase()}
                            {i + 1} · open
                          </span>
                        )}
                      </span>
                      {id && id === myTeamId && <span className="tkr-tag tkt-you">you</span>}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>

        <aside className="tkt-island tkt-tray-list" aria-label="Teams still to draw">
          {m.pots.map((pot, pi) =>
            pot.length || m.pots.length === 1 ? (
              <div className="tkt-pot" key={pi}>
                <div className="tkr-label tkt-pot-h">
                  {m.pots.length > 1 ? `pot ${pi + 1}` : 'still in the tray'} · <b className="tkr-mono">{pot.length}</b>
                </div>
                {pot.length ? <PotList ids={pot} teamsById={teamsById} myTeamId={myTeamId} /> : <div className="tkt-empty">empty. every part placed.</div>}
              </div>
            ) : null,
          )}
        </aside>
      </div>
    </Sheet>
  );
};

const PotList: React.FC<{ ids: string[]; teamsById: TeamsById; myTeamId?: string | null; labels?: Record<string, string> }> = ({ ids, teamsById, myTeamId, labels }) => (
  <ul className="tkt-pot-list">
    <AnimatePresence initial={false}>
      {ids.map(id => {
        const team = teamsById[id];
        return (
          <motion.li key={id} layout data-mine={id === myTeamId ? '' : undefined} exit={{ opacity: 0, x: '-2vw' }} transition={{ duration: 0.27, ease: EASE }}>
            <TCrest team={team} size="var(--tkt-pot-crest)" />
            <span className="tkt-pot-name">{team?.name ?? 'Team'}</span>
            {labels?.[id] && <span className="tkr-mono tkt-pot-slot">{labels[id]}</span>}
          </motion.li>
        );
      })}
    </AnimatePresence>
  </ul>
);

const KnockoutBoard: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format }) => {
  const m = knockoutBoardOf(state);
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
      ? [`final: w ${m.ties[0].code} v w ${m.ties[1].code}`, format.thirdPlace ? `losers' final: l ${m.ties[0].code} v l ${m.ties[1].code}` : null]
          .filter(Boolean)
          .join('   ·   ')
          .toLowerCase()
      : null;
  const drawn = state.mode === 'drawn';

  return (
    <Sheet
      variant={variant}
      kind="knockout_draw"
      what="knockout draw"
      className="tkt-draw tkt-ko"
      meta={
        <>
          {m.made} of {m.total} drawn{state.mode === 'fixed' ? ' · fixed bracket' : ''}
        </>
      }
    >
      <div className="tkt-next" data-testid={m.next ? 'draw-next' : undefined}>
        {m.next ? (
          <>
            <span className="tkr-label">next ball goes to</span>
            <motion.span key={`${m.next.tie}-${m.next.side}`} className="tkt-next-v" initial={{ opacity: 0, y: '1vh' }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.27, ease: EASE }}>
              <Hl>
                {tieName(m.next.tie)} · {m.next.side === 'home' ? 'Home' : 'Away'}
              </Hl>
            </motion.span>
          </>
        ) : state.done ? (
          <span className="tkt-next-v" data-done="">
            <Hl lime>Draw complete</Hl>
          </span>
        ) : null}
      </div>

      <div className="tkt-draw-main" data-solo={drawn ? undefined : ''}>
        <section className="tkt-ties">
          {m.ties.map(t => (
            <div className="tkt-island tkt-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined}>
              <div className="tkt-island-h">
                <span className="tkt-h">
                  <Hl on={m.next?.tie === t.code}>{tieName(t.code)}</Hl>
                </span>
              </div>
              <div className="tkt-tie-row">
                <Side tie={t} side="home" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-home`)} next={m.next?.tie === t.code && m.next.side === 'home'} />
                <span className="tkt-vs">v</span>
                <Side tie={t} side="away" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-away`)} next={m.next?.tie === t.code && m.next.side === 'away'} />
              </div>
            </div>
          ))}
          {after && <div className="tkr-mono tkt-after">{after}</div>}
        </section>

        {drawn && (
          <aside className="tkt-island tkt-tray-list" aria-label="Qualifiers still to draw">
            {m.winnersPot.length + m.runnersPot.length === 0 ? (
              <div className="tkt-empty">every qualifier drawn.</div>
            ) : (
              (
                [
                  ['group winners', m.winnersPot],
                  ['runners-up', m.runnersPot],
                ] as const
              ).map(([title, pot]) =>
                pot.length ? (
                  <div className="tkt-pot" key={title}>
                    <div className="tkr-label tkt-pot-h">
                      {title} · <b className="tkr-mono">{pot.length}</b>
                    </div>
                    <PotList ids={potIds(pot)} labels={labelsOf(pot)} teamsById={teamsById} myTeamId={myTeamId} />
                  </div>
                ) : null,
              )
            )}
          </aside>
        )}
      </div>
    </Sheet>
  );
};

const Side: React.FC<{ tie: KnockoutTie; side: 'home' | 'away'; teamsById: TeamsById; myTeamId?: string | null; fresh: boolean; next: boolean }> = ({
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
      className="tkt-side"
      data-side={side}
      data-draw-slot={`${tie.code}-${side}`}
      data-filled={team ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
    >
      <span className="tkt-slot-crest tkt-side-crest" data-slot-crest="">
        {team && <TCrest team={team} size="var(--tkt-side-crest)" />}
      </span>
      <span className="tkt-side-name">
        {team ? (
          <Hl on={fresh} key={fresh ? 'f' : 'n'}>
            {team.name}
          </Hl>
        ) : side === 'home' ? (
          'Group winner'
        ) : (
          'Runner-up'
        )}
      </span>
      <span className="tkr-mono tkt-side-slot">{entry ? slotText(entry.slot).toLowerCase() : side}</span>
    </div>
  );
};
