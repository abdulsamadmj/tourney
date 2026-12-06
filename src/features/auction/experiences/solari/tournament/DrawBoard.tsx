import React from 'react';
import { motion } from 'motion/react';
import type { GroupDrawState, KnockoutDrawState, StageBoardProps } from '@/lib/tournament/format/contract';
import { boardAttrs, useFreshKeys, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { groupBoardOf, isGroupDraw, isKnockoutDraw, knockoutBoardOf, tieName } from '@/features/tournament/live/visuals/model';
import { Fit, FlapRow, ReducedCtx, Silk } from '../Flap';
import { AMBER } from '../parts';
import { fitTiles, tilesW } from '../rounds/util';
import { DARK, TCrest, nameOf, nameTiles, two, useStationClock } from './common';
import '../rounds/rounds.css';
import './tournament.css';

/** Board header: the title on amber flaps, meta on the right, the station clock on the big screen. */
export const SftHead: React.FC<{ variant: 'stage' | 'phone'; title: string; children?: React.ReactNode; clock?: boolean }> = ({ variant, title, children, clock = true }) => {
  const phone = variant === 'phone';
  const t = useStationClock();
  return (
    <>
      <header className="sft-head" style={{ padding: phone ? '12px 14px' : '0 2.2vw' }}>
        <span style={{ fontSize: phone ? Math.min(30, Math.floor(300 / Math.max(8, title.length))) : 'min(4.6vh, 56px)' }}>
          <FlapRow text={title} length={title.length} stagger={30} steps={4} weight={7} ink={AMBER} label={title} />
        </span>
        <span className="sft-meta" style={{ gap: phone ? 14 : '2vw', flexWrap: 'wrap' }}>
          {children}
          {clock && !phone && (
            <span style={{ fontSize: '4.2vh' }}>
              <FlapRow text={t} length={5} kind="digits" stagger={30} weight={7} label={`Time ${t}`} />
            </span>
          )}
        </span>
      </header>
      <div className="sf-dbl" />
    </>
  );
};

/** A label and a value in the header: "DRAWN 05/08". */
export const Meta: React.FC<{ variant: 'stage' | 'phone'; label: string; children: React.ReactNode }> = ({ variant, label, children }) => (
  <span className="sft-meta">
    <Silk style={{ fontSize: variant === 'phone' ? 12 : 'max(13px, 2vh)' }}>{label}</Silk>
    <span style={{ fontSize: variant === 'phone' ? 22 : '3.6vh', display: 'inline-flex', alignItems: 'center', gap: '0.15em' }}>{children}</span>
  </span>
);

/**
 * The board between draw picks, as departures: each group a block of rows of blank tiles that
 * flip to a team as it is drawn (`data-draw-slot` "A-3" with a `data-slot-crest` anchor, so the
 * reveal's crest lands in it), the teams still in the pot, and the group the next ball goes to.
 */
export const SolariDrawBoard: React.FC<StageBoardProps> = props => {
  if (isGroupDraw(props.state)) return <GroupDrawBoard {...props} state={props.state} />;
  if (isKnockoutDraw(props.state)) return <KnockoutDrawBoard {...props} state={props.state} />;
  return null;
};

const PotList: React.FC<{ ids: string[]; teamsById: TeamsById; myTeamId?: string | null; font: number; tags?: Record<string, string> }> = ({ ids, teamsById, myTeamId, font, tags }) => (
  <ul className="sft-pot-list">
    {ids.map(id => {
      const team = teamsById[id];
      return (
        <motion.li key={id} layout="position" data-mine={id === myTeamId ? '' : undefined} style={{ height: font * 1.9, fontSize: font }} exit={{ opacity: 0 }}>
          <TCrest team={team} size={Math.round(font * 1.15)} />
          <span className="sf-plain sft-name">{nameOf(team, 18)}</span>
          {tags?.[id] && <span className="sf-plain sft-muted" style={{ fontSize: font * 0.8 }}>{tags[id]}</span>}
        </motion.li>
      );
    })}
  </ul>
);

const GroupDrawBoard: React.FC<StageBoardProps & { state: GroupDrawState }> = ({ variant, state, teamsById, myTeamId, reducedMotion }) => {
  const phone = variant === 'phone';
  const m = groupBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const g of m.groups) g.slots.forEach((id, i) => (slots[`${g.name}-${i + 1}`] = id));
  const fresh = useFreshKeys(slots);
  const left = m.pots.reduce((n, p) => n + p.length, 0);
  const allIds = [...m.groups.flatMap(g => g.slots), ...m.pots.flat()].filter(Boolean) as string[];
  const L = nameTiles(allIds.map(id => teamsById[id]), 8, 16);
  const cols = phone ? 1 : Math.min(m.groups.length, 3);
  const nextText = m.next ? `GROUP ${m.next.name}` : 'COMPLETE';

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div className="sft-board sf-root" {...boardAttrs(variant, 'group_draw')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }}>
        <SftHead variant={variant} title="GROUP DRAW">
          <Meta variant={variant} label="Drawn">
            <FlapRow text={two(m.made)} length={2} kind="digits" weight={7} label={`${m.made} drawn`} />
            <span className="sf-plain sft-muted">/{two(m.total)}</span>
          </Meta>
          <Meta variant={variant} label={m.next ? 'Next ball' : 'Draw'}>
            <span data-testid={m.next ? 'draw-next' : undefined}>
              <FlapRow text={state.done || left === 0 ? 'COMPLETE' : nextText} length={8} stagger={30} steps={4} weight={7} ink={m.next ? AMBER : undefined} label={nextText} />
            </span>
          </Meta>
        </SftHead>

        <Fit className="sft-fit">
          {(w, h, vh) => {
            const pad = phone ? 14 : Math.round(w * 0.022);
            const gap = phone ? 18 : Math.round(w * 0.02);
            const potW = phone ? w - pad * 2 : Math.round(w * 0.25);
            const groupsW = phone ? w - pad * 2 : w - pad * 2 - gap - potW;
            const colW = (groupsW - gap * (cols - 1)) / cols;
            const rowsPerCol = Math.ceil(m.groups.length / cols) * (m.size + 1.6);
            const fromH = ((h - pad * 2) / rowsPerCol) * 0.5;
            const font = phone ? fitTiles(colW, L, 26, 3.1) : Math.floor(Math.min(fromH, fitTiles(colW, L, 9 * vh, 3.1)));
            const rowH = phone ? font * 1.9 : Math.min(font * 2.3, (h - pad * 2) / rowsPerCol);
            const potFont = phone ? 16 : Math.max(14, Math.min(3 * vh, font * 0.62));
            const grid = `${font * 1.0}px ${font * 1.25}px minmax(0,1fr)`;
            return (
              <div
                className="sft-grid"
                style={{
                  gridTemplateColumns: phone ? '1fr' : `repeat(${cols}, minmax(0,1fr)) ${potW}px`,
                  gap: `${gap}px`,
                  padding: `${pad}px`,
                  alignContent: phone ? 'start' : 'center',
                }}
              >
                {m.groups.map(g => {
                  const isNext = m.next?.id === g.id;
                  return (
                    <section className="sft-group" key={g.id} data-next={isNext ? '' : undefined}>
                      <div className="sft-group-h" style={{ height: rowH * 1.1, fontSize: font }}>
                        <span className="sft-meta" style={{ gap: '0.3em' }}>
                          <span className="sf-plain" style={{ color: 'var(--ink)' }}>Group</span>
                          <FlapRow text={g.name} length={g.name.length} weight={7} landedBg={AMBER} landedInk={DARK} label={`Group ${g.name}`} />
                        </span>
                        {isNext && (
                          <span style={{ fontSize: font * 0.6 }}>
                            <FlapRow text="NEXT" length={4} stagger={30} weight={7} ink={AMBER} label="Next ball" />
                          </span>
                        )}
                      </div>
                      {g.slots.map((id, i) => {
                        const key = `${g.name}-${i + 1}`;
                        const team = id ? teamsById[id] : null;
                        return (
                          <div
                            key={key}
                            className="sft-row"
                            data-draw-slot={key}
                            data-filled={team ? '' : undefined}
                            data-fresh={fresh.has(key) ? '' : undefined}
                            data-mine={id && id === myTeamId ? '' : undefined}
                            style={{ gridTemplateColumns: grid, columnGap: font * 0.4, height: rowH, fontSize: font }}
                          >
                            <span className="sf-plain sft-num" style={{ fontSize: font * 0.8 }}>{i + 1}</span>
                            <TCrest team={team} size={Math.round(font * 1.15)} anchor />
                            <FlapRow text={team ? nameOf(team, L) : ''} length={L} stagger={35} steps={5} weight={7} ink={id && id === myTeamId ? AMBER : undefined} label={team ? team.name : `${g.name}${i + 1} to be drawn`} />
                          </div>
                        );
                      })}
                    </section>
                  );
                })}

                <aside className="sft-cell" style={{ justifyContent: phone ? 'flex-start' : 'center', gap: potFont }} aria-label="Teams still to draw">
                  {m.pots.map((pot, pi) =>
                    pot.length || m.pots.length === 1 ? (
                      <div key={pi} className="sft-cell" style={{ gap: potFont * 0.5 }}>
                        <div className="sft-group-h" style={{ fontSize: potFont, height: potFont * 2.4 }}>
                          <Silk style={{ fontSize: potFont * 0.85 }}>{m.pots.length > 1 ? `Pot ${pi + 1}` : 'In the pot'}</Silk>
                          <span style={{ fontSize: potFont * 1.3 }}>
                            <FlapRow text={two(pot.length)} length={2} kind="digits" steps={1} weight={7} ink={AMBER} label={`${pot.length} in the pot`} />
                          </span>
                        </div>
                        {pot.length ? <PotList ids={pot} teamsById={teamsById} myTeamId={myTeamId} font={potFont} /> : <Silk>Empty</Silk>}
                      </div>
                    ) : null,
                  )}
                </aside>
              </div>
            );
          }}
        </Fit>
      </motion.div>
    </ReducedCtx.Provider>
  );
};

const KnockoutDrawBoard: React.FC<StageBoardProps & { state: KnockoutDrawState }> = ({ variant, state, teamsById, myTeamId, format, reducedMotion }) => {
  const phone = variant === 'phone';
  const m = knockoutBoardOf(state);
  const slots: Record<string, string | null> = {};
  for (const t of m.ties) {
    slots[`${t.code}-home`] = t.home?.team_id ?? null;
    slots[`${t.code}-away`] = t.away?.team_id ?? null;
  }
  const fresh = useFreshKeys(slots);
  const L = nameTiles(Object.values(state.qualifiers).map(id => teamsById[id]), 8, 16);
  const potIds = (pot: string[]) => pot.map(s => state.qualifiers[s]).filter(Boolean);
  const tagsOf = (pot: string[]) => Object.fromEntries(pot.map(s => [state.qualifiers[s], s]));
  const nextText = m.next ? `${m.next.tie} ${m.next.side === 'home' ? 'HOME' : 'AWAY'}` : 'COMPLETE';
  const after =
    m.ties.length === 2
      ? [`Final: W ${m.ties[0].code} v W ${m.ties[1].code}`, format.thirdPlace ? `Losers' final: L ${m.ties[0].code} v L ${m.ties[1].code}` : null].filter(Boolean).join('   ·   ')
      : null;
  const drawn = state.mode === 'drawn';

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div className="sft-board sf-root" {...boardAttrs(variant, 'knockout_draw')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }}>
        <SftHead variant={variant} title="KNOCKOUT DRAW">
          <Meta variant={variant} label={state.mode === 'fixed' ? 'Fixed' : 'Drawn'}>
            <FlapRow text={two(m.made)} length={2} kind="digits" weight={7} label={`${m.made} drawn`} />
            <span className="sf-plain sft-muted">/{two(m.total)}</span>
          </Meta>
          <Meta variant={variant} label={m.next ? 'Next' : 'Draw'}>
            <span data-testid={m.next ? 'draw-next' : undefined}>
              <FlapRow text={state.done || !m.next ? 'COMPLETE' : nextText} length={8} stagger={30} steps={4} weight={7} ink={m.next ? AMBER : undefined} label={m.next ? `${tieName(m.next.tie)} ${m.next.side}` : 'Draw complete'} />
            </span>
          </Meta>
        </SftHead>

        <Fit className="sft-fit">
          {(w, h, vh) => {
            const pad = phone ? 14 : Math.round(w * 0.022);
            const gap = phone ? 18 : Math.round(w * 0.025);
            const potW = phone ? w - pad * 2 : drawn ? Math.round(w * 0.27) : 0;
            const tiesW = phone ? w - pad * 2 : w - pad * 2 - (drawn ? gap + potW : 0);
            const units = m.ties.length * 3.4 + (after ? 1.2 : 0);
            const fromH = ((h - pad * 2) / units) * 0.5;
            const extra = 2.6 + 1.25 + 1.6 + 1.2;
            const font = phone ? fitTiles(tiesW, L, 24, extra - 2.6 + 0.4) : Math.floor(Math.min(fromH, fitTiles(tiesW, L, 9 * vh, extra)));
            const rowH = phone ? font * 2 : Math.min(font * 2.3, (h - pad * 2) / units);
            const potFont = phone ? 16 : Math.max(14, Math.min(3 * vh, font * 0.6));
            const grid = phone ? `${font * 1.25}px minmax(0,1fr) ${font * 1.6}px` : `${font * 2.6}px ${font * 1.25}px ${tilesW(L) * font}px ${font * 1.6}px`;
            return (
              <div
                className="sft-grid"
                style={{ gridTemplateColumns: phone ? '1fr' : drawn ? `minmax(0,1fr) ${potW}px` : '1fr', gap, padding: pad, alignContent: phone ? 'start' : 'center' }}
              >
                <section className="sft-cell" style={{ justifyContent: 'center', gap: rowH * 0.5 }}>
                  {m.ties.map(t => {
                    const isNext = m.next?.tie === t.code;
                    return (
                      <div className="sft-group" key={t.code} data-next={isNext ? '' : undefined}>
                        <div className="sft-group-h" style={{ height: rowH, fontSize: font * 0.85 }}>
                          <span className="sf-plain" style={{ color: isNext ? AMBER : 'var(--ink)' }}>{tieName(t.code)}</span>
                          <Silk style={{ fontSize: Math.max(12, font * 0.36) }}>{phone ? '' : 'Group winner v runner-up'}</Silk>
                        </div>
                        {(['home', 'away'] as const).map(side => {
                          const entry = t[side];
                          const team = entry ? teamsById[entry.team_id] : null;
                          const key = `${t.code}-${side}`;
                          const next = isNext && m.next?.side === side;
                          return (
                            <div
                              key={side}
                              className="sft-row"
                              data-draw-slot={key}
                              data-filled={team ? '' : undefined}
                              data-fresh={fresh.has(key) ? '' : undefined}
                              data-next={next ? '' : undefined}
                              data-mine={entry && entry.team_id === myTeamId ? '' : undefined}
                              style={{ gridTemplateColumns: grid, columnGap: font * 0.4, height: rowH, fontSize: font, paddingLeft: phone ? 0 : 10 }}
                            >
                              {!phone && <Silk style={{ fontSize: Math.max(12, font * 0.42), color: next ? AMBER : undefined }}>{side === 'home' ? 'Home' : 'Away'}</Silk>}
                              <TCrest team={team} size={Math.round(font * 1.15)} anchor />
                              <FlapRow text={team ? nameOf(team, L) : ''} length={L} stagger={35} steps={5} weight={7} ink={entry && entry.team_id === myTeamId ? AMBER : undefined} label={team ? team.name : `${tieName(t.code)} ${side}`} />
                              <span className="sf-plain sft-muted" style={{ fontSize: font * 0.75, textAlign: 'right' }}>
                                {entry ? entry.slot : phone ? <Silk style={{ fontSize: 11 }}>{side === 'home' ? 'Home' : 'Away'}</Silk> : ''}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                  {after && <Silk style={{ fontSize: phone ? 11 : Math.max(13, 2 * vh), whiteSpace: 'normal', lineHeight: 1.4 }}>{after}</Silk>}
                </section>

                {drawn && (
                  <aside className="sft-cell" style={{ justifyContent: phone ? 'flex-start' : 'center', gap: potFont }} aria-label="Qualifiers still to draw">
                    {m.winnersPot.length + m.runnersPot.length === 0 ? (
                      <Silk>Every qualifier drawn</Silk>
                    ) : (
                      (
                        [
                          ['Group winners', m.winnersPot],
                          ['Runners-up', m.runnersPot],
                        ] as const
                      ).map(([title, pot]) =>
                        pot.length ? (
                          <div key={title} className="sft-cell" style={{ gap: potFont * 0.5 }}>
                            <div className="sft-group-h" style={{ fontSize: potFont, height: potFont * 2.4 }}>
                              <Silk style={{ fontSize: potFont * 0.85 }}>{title}</Silk>
                              <span style={{ fontSize: potFont * 1.3 }}>
                                <FlapRow text={two(pot.length)} length={2} kind="digits" steps={1} weight={7} ink={AMBER} label={`${pot.length} left`} />
                              </span>
                            </div>
                            <PotList ids={potIds(pot)} tags={tagsOf(pot)} teamsById={teamsById} myTeamId={myTeamId} font={potFont} />
                          </div>
                        ) : null,
                      )
                    )}
                  </aside>
                )}
              </div>
            );
          }}
        </Fit>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
