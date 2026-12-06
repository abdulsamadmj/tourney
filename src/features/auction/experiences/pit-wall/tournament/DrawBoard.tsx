import React from 'react';
import type { GroupDrawState, KnockoutDrawState, KnockoutTie, StageBoardProps } from '@/lib/tournament/format/contract';
import { boardAttrs, useFreshKeys, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { groupBoardOf, isGroupDraw, isKnockoutDraw, knockoutBoardOf, slotText, tieName } from '@/features/tournament/live/visuals/model';
import { glue } from '../shared';
import { BoardHead, CrestBox, TChip, tickOf } from './parts';
import { two } from './util';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * Between draw picks: the pit wall. Each group is a timing tower filling up (P1..P4; the slot the
 * crest flies into carries `data-draw-slot` "A-3" and its crest box `data-slot-crest`), the next
 * group is tagged NEXT, and the pot is a tower of its own. Knockout: each tie a two-row tower
 * (HOME / AWAY, "SF1-home"), the pots of group winners and runners-up beside it.
 */
export const PitWallDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDrawBoard {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDrawBoard {...props} state={props.state} />;
  return null;
};

/** Board root (`data-tournament-board`: the reveal's hit flashes it). */
export const BoardRoot: React.FC<{ variant: 'stage' | 'phone'; kind: string; className: string; reduced: boolean; style?: React.CSSProperties; children: React.ReactNode }> = ({
  variant,
  kind,
  className,
  reduced,
  style,
  children,
}) => (
  <div className={`pwt-board ${className}`} {...boardAttrs(variant, kind)} data-reduced={reduced ? '' : undefined} style={style}>
    {children}
  </div>
);

const GroupDrawBoard: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId, reducedMotion }) => {
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const complete = state.done || left === 0;

  return (
    <BoardRoot variant={variant} reduced={reducedMotion} kind="group_draw" className="pwt-gd" style={{ '--groups': Math.min(m.groups.length, 4), '--size': m.size } as React.CSSProperties}>
      <BoardHead
        title="Group draw"
        live={complete ? null : 'Draw live'}
        done={complete ? 'Draw complete' : null}
        stats={[{ k: 'Drawn', v: two(m.made), of: two(m.total) }]}
        call={m.next ? { k: 'Next ball', v: `Group ${m.next.name}` } : null}
      />
      <div className="pwt-gd-groups">
        {m.groups.map((g, gi) => (
          <div className="pwr-cell pwt-tower" key={g.id} data-next={m.next?.id === g.id ? '' : undefined} style={{ '--i': 1 + gi } as React.CSSProperties}>
            <div className="pwr-in">
              <div className="pwt-tower-h">
                <b>Group {g.name}</b>
                {m.next?.id === g.id && <span className="pwt-tag">Next</span>}
              </div>
              <div className="pwt-rows">
                {g.slots.map((id, i) => {
                  const key = `${g.name}-${i + 1}`;
                  const team = id ? teamsById[id] : null;
                  return (
                    <div
                      key={key}
                      className="pwt-row"
                      data-draw-slot={key}
                      data-filled={team ? '' : undefined}
                      data-fresh={fresh.has(key) ? '' : undefined}
                      data-mine={id && id === myTeamId ? '' : undefined}
                    >
                      <span className="pwr-trow-slot">P{i + 1}</span>
                      <div className="pwt-row-in">
                        <span className="pw-tick" style={{ background: tickOf(team) }} />
                        <CrestBox team={team} />
                        <span className="pwt-row-name">{team ? glue(team.name) : `${g.name}${i + 1}`}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="pwr-cell pwt-pots" style={{ '--i': 1 + m.groups.length } as React.CSSProperties}>
        <div className="pwr-in" aria-label="Teams still to draw">
          {m.pots.map((pot, pi) =>
            pot.length || m.pots.length === 1 ? (
              <div className="pwt-pot-sec" key={pi}>
                <span className="pw-label">
                  {m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the pot'} <b>{two(pot.length)}</b>
                </span>
                {pot.length ? (
                  <PotRows ids={pot} teamsById={teamsById} myTeamId={myTeamId} />
                ) : (
                  <span className="pwt-empty">{complete ? 'Every team drawn' : 'Empty'}</span>
                )}
              </div>
            ) : null,
          )}
        </div>
      </div>
    </BoardRoot>
  );
};

const PotRows: React.FC<{ ids: string[]; teamsById: TeamsById; myTeamId?: string | null; labels?: Record<string, string> }> = ({ ids, teamsById, myTeamId, labels }) => (
  <ul className="pwt-pot-list">
    {ids.map(id => {
      const t = teamsById[id];
      return (
        <li key={id} data-mine={id === myTeamId ? '' : undefined}>
          <span className="pw-tick" style={{ background: tickOf(t) }} />
          <TChip team={t} />
          <span className="pwt-row-name">{glue(t?.name ?? 'Team')}</span>
          {labels?.[id] && <span className="pwt-pot-slot">{labels[id]}</span>}
        </li>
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
  const after =
    m.ties.length === 2
      ? [`Final  W ${m.ties[0].code} v W ${m.ties[1].code}`, format.thirdPlace ? `Losers' final  L ${m.ties[0].code} v L ${m.ties[1].code}` : null].filter(Boolean)
      : [];
  const drawn = state.mode === 'drawn';

  return (
    <BoardRoot variant={variant} reduced={reducedMotion} kind="knockout_draw" className="pwt-kd" style={{ '--pots': drawn ? 1 : 0 } as React.CSSProperties}>
      <BoardHead
        title="Knockout draw"
        live={state.done ? null : state.mode === 'fixed' ? 'Fixed bracket' : 'Draw live'}
        done={state.done ? 'Draw complete' : null}
        stats={[{ k: 'Drawn', v: two(m.made), of: two(m.total) }]}
        call={m.next ? { k: 'Next', v: `${m.next.tie} · ${m.next.side === 'home' ? 'Home' : 'Away'}` } : null}
      />
      <div className="pwt-kd-ties">
        {m.ties.map((t, ti) => (
          <div className="pwr-cell pwt-tie" key={t.code} data-next={m.next?.tie === t.code ? '' : undefined} style={{ '--i': 1 + ti } as React.CSSProperties}>
            <div className="pwr-in">
              <div className="pwt-tower-h">
                <b>{tieName(t.code)}</b>
                {m.next?.tie === t.code && <span className="pwt-tag">Next</span>}
              </div>
              <div className="pwt-rows">
                <TieRow tie={t} side="home" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-home`)} next={m.next?.tie === t.code && m.next.side === 'home'} />
                <TieRow tie={t} side="away" teamsById={teamsById} myTeamId={myTeamId} fresh={fresh.has(`${t.code}-away`)} next={m.next?.tie === t.code && m.next.side === 'away'} />
              </div>
            </div>
          </div>
        ))}
        {after.length > 0 && (
          <div className="pwr-cell pwt-after" style={{ '--i': 1 + m.ties.length } as React.CSSProperties}>
            <div className="pwr-in">
              <span className="pw-label">Then</span>
              {after.map(a => (
                <b key={a}>{a}</b>
              ))}
            </div>
          </div>
        )}
      </div>

      {drawn && (
        <div className="pwr-cell pwt-pots" style={{ '--i': 2 + m.ties.length } as React.CSSProperties}>
          <div className="pwr-in" aria-label="Qualifiers still to draw">
            {m.winnersPot.length + m.runnersPot.length === 0 ? (
              <span className="pwt-empty">Every qualifier drawn</span>
            ) : (
              (
                [
                  ['Group winners', m.winnersPot],
                  ['Runners-up', m.runnersPot],
                ] as const
              ).map(([title, pot]) =>
                pot.length ? (
                  <div className="pwt-pot-sec" key={title}>
                    <span className="pw-label">
                      {title} <b>{two(pot.length)}</b>
                    </span>
                    <PotRows ids={potIds(pot)} labels={labelsOf(pot)} teamsById={teamsById} myTeamId={myTeamId} />
                  </div>
                ) : null,
              )
            )}
          </div>
        </div>
      )}
    </BoardRoot>
  );
};

const TieRow: React.FC<{ tie: KnockoutTie; side: 'home' | 'away'; teamsById: TeamsById; myTeamId?: string | null; fresh: boolean; next: boolean }> = ({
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
      className="pwt-row"
      data-draw-slot={`${tie.code}-${side}`}
      data-filled={team ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
    >
      <span className="pwr-trow-slot">{side === 'home' ? 'H' : 'A'}</span>
      <div className="pwt-row-in">
        <span className="pw-tick" style={{ background: tickOf(team) }} />
        <CrestBox team={team} />
        <span className="pwt-row-name">{team ? glue(team.name) : side === 'home' ? 'Group winner' : 'Runner-up'}</span>
        <span className="pwt-row-tag">{entry ? slotText(entry.slot) : side === 'home' ? 'Home' : 'Away'}</span>
      </div>
    </div>
  );
};
