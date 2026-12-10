import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import { PlayerPhoto } from '../../../console/PlayerPhoto';
import type { RandomiserBoardProps, SquadsBoardProps } from '../../../rounds/contract';
import { currentTurnTeam } from '../../../rounds/contract';
import { pickKey } from '../../../rounds/picks';
import { lineOf } from '../../../rounds/formation';
import { sortMembers } from '../../../rounds/SquadReveal';
import { squadsGridOf, useViewport } from '../../../rounds/shared';
import { stageLayoutOf } from '../../../live/useStageSize';
import { usePrefersReducedMotion } from '../../../live/useReducedMotion';
import { Chip, EASE_SNAP, Shield, fillOf, inkOn, nameScale, pad2, posShort, splitName } from '../shared';
import { NewsTicker } from './parts';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };
const membersOf = (team: Team | null | undefined, players: Map<string, Player>): Member[] =>
  (team?.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));
const posOf = (p: Player | null | undefined) => (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;

/**
 * Deadline Day randomiser board: the transfer centre between packs. The team on the clock in its
 * colours, the turn order with squad pips, the latest signings and a ticker of every pick.
 */
export const DeadlineRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const waiting = new Set(queued);
  const shown = state.picks.filter(p => !waiting.has(pickKey(state, p))).sort((a, b) => b.seq - a.seq);
  const hidden = state.picks.filter(p => waiting.has(pickKey(state, p)));
  const filled = (id: string) => {
    const t = live.teamsById[id];
    const ids = new Set((t?.members ?? []).map(m => m.player_id));
    return ids.size - hidden.filter(p => p.team_id === id && ids.has(p.player_id)).length;
  };
  const openOf = (id: string) => Math.max(0, maxSquad - filled(id));
  const turnId = currentTurnTeam(state);
  const turn = turnId ? live.teamsById[turnId] ?? null : null;
  const nextId = (() => {
    if (!turnId) return null;
    const n = state.order.length;
    for (let k = 1; k <= n; k++) {
      const id = state.order[(state.turn + k) % n];
      if (id !== turnId && openOf(id) > 0) return id;
    }
    return null;
  })();
  const next = nextId ? live.teamsById[nextId] ?? null : null;
  const left = live.unsold.length + hidden.length;
  const fill = turn ? fillOf(turn) : 'var(--surface-2)';
  const reduced = usePrefersReducedMotion();
  const { w: vw, h: vh } = useViewport();
  const layout = stageLayoutOf(vw, vh);
  const ticker = shown.length
    ? shown
        .slice(0, 12)
        .map(p => {
          const pl = players.get(p.player_id);
          return `${pl?.full_name ?? 'Player'} (${posShort(posOf(pl))}) → ${live.teamsById[p.team_id]?.name ?? 'Team'}`;
        })
        .join('  ·  ')
    : 'Randomiser round under way · no packs opened yet · every pick is free';

  return (
    <motion.div
      className="ddr-bd ddr-rb"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      data-randomiser-board=""
      data-layout={layout === 'desk' ? undefined : layout}
    >
      <header className="ddr-strap">
        <span className="dd-plate dd-plate--hot ddr-breaking">
          <span className="dd-in">
            <i className="dd-dot dd-dot--live" />
            Live
          </span>
        </span>
        <span className="dd-plate dd-plate--white ddr-strap-title">
          <span className="dd-in">Randomiser round</span>
        </span>
        <span className="ddr-strap-label dd-label">
          Lap {state.round} · {state.picks.length} {state.picks.length === 1 ? 'pack' : 'packs'} opened · {left} in the pot
        </span>
        <span className="ddr-clock dd-mono">PACK {pad2(state.picks.length + (state.done ? 0 : 1))}</span>
      </header>

      <div className="ddr-rb-main">
        <section className="ddr-rb-hero">
          <AnimatePresence mode="wait">
            {state.done || !turn ? (
              <motion.div key="done" className="ddr-rb-hero-in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <span className="dd-label ddr-kicker">Randomiser</span>
                <span className="ddr-rb-done dd-display">Round complete</span>
                <span className="ddr-rb-sub dd-display">
                  {state.picks.length} {state.picks.length === 1 ? 'player' : 'players'} placed
                </span>
              </motion.div>
            ) : (
              <motion.div
                key={turn.id}
                className="ddr-rb-hero-in"
                initial={{ clipPath: 'inset(-10% 100% -10% 0%)' }}
                animate={{ clipPath: 'inset(-10% -4% -10% 0%)' }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ duration: 0.3, ease: EASE_SNAP }}
              >
                <span className="dd-label ddr-kicker">On the clock</span>
                <div className="ddr-rb-plate" style={{ background: fill, color: inkOn(fill) }}>
                  <div className="ddr-rb-plate-in">
                    <Shield team={turn} keyline className="ddr-rb-crest" />
                    <span className="ddr-rb-name dd-display" style={{ ['--k' as string]: nameScale(turn.name, 12) }}>
                      {turn.name}
                    </span>
                  </div>
                </div>
                <span className="ddr-rb-sub dd-display">
                  to open pack {state.picks.length + 1} <em>· {openOf(turn.id)} open {openOf(turn.id) === 1 ? 'slot' : 'slots'}</em>
                </span>
                {next && (
                  <span className="dd-plate dd-plate--white ddr-rb-next">
                    <span className="dd-in">
                      <span className="dd-label">Next</span>
                      <Chip team={next} />
                      <b className="dd-display">{next.name}</b>
                    </span>
                  </span>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <aside className="ddr-rb-order">
          <div className="dd-label ddr-rb-h">Turn order</div>
          <ol>
            {state.order.map((id, i) => {
              const t = live.teamsById[id];
              if (!t) return null;
              const open = openOf(id);
              const now = id === turnId;
              const f = filled(id);
              const tf = fillOf(t);
              return (
                <li key={id} data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                  <span className="ddr-rb-num dd-mono">{pad2(i + 1)}</span>
                  <Shield team={t} className="ddr-rb-row-crest" />
                  <span className="ddr-rb-row-name dd-display">{t.name}</span>
                  <span className="ddr-rb-state">
                    {now ? (
                      <span className="dd-plate dd-plate--volt">
                        <span className="dd-in dd-label">Now</span>
                      </span>
                    ) : id === nextId ? (
                      <span className="dd-plate dd-plate--white">
                        <span className="dd-in dd-label">Next</span>
                      </span>
                    ) : open === 0 ? (
                      <span className="dd-label ddr-rb-full">Full</span>
                    ) : null}
                  </span>
                  <span className="ddr-rb-pips" aria-label={`${f} of ${maxSquad}`}>
                    {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                      <i key={k} style={k < f ? { background: tf } : undefined} />
                    ))}
                  </span>
                </li>
              );
            })}
          </ol>
        </aside>
      </div>

      <section className="ddr-rb-latest">
        <div className="dd-label ddr-rb-h">Latest signings</div>
        {shown.length === 0 ? (
          <div className="ddr-rb-empty dd-display">No packs opened yet</div>
        ) : (
          <div className="ddr-rb-picks">
            {shown.slice(0, 6).map((p, i) => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              const tf = fillOf(t);
              return (
                <motion.div
                  key={pickKey(state, p)}
                  className="ddr-rb-pick"
                  data-new={i === 0 ? '' : undefined}
                  initial={i === 0 ? { clipPath: 'inset(0% 100% 0% 0%)' } : false}
                  animate={{ clipPath: 'inset(0% 0% 0% 0%)' }}
                  transition={{ duration: 0.3, ease: EASE_SNAP }}
                  style={{ '--pk': tf } as React.CSSProperties}
                >
                  <PlayerPhoto player={pl} className="ddr-rb-pick-photo" />
                  <div className="ddr-rb-pick-text">
                    <span className="ddr-rb-pick-name dd-display">{splitName(pl?.full_name).last || 'Player'}</span>
                    <span className="ddr-rb-pick-team dd-label">
                      {posShort(posOf(pl))} → {t?.name ?? 'Team'}
                    </span>
                  </div>
                  <span className="ddr-rb-pick-seq dd-mono">#{p.seq}</span>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      <NewsTicker tag={shown.length ? 'Confirmed' : 'Live'} text={ticker} reduced={reduced} />
    </motion.div>
  );
};

/* ------------------------------------------------------------------ final squads board */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Deadline Day squads board: the window has shut, every squad confirmed, one column per club. */
export const DeadlineSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { w: vw, h: vh } = useViewport();
  const reduced = usePrefersReducedMotion();
  const teams = live.teams;
  const n = teams.length;
  // One row of columns up to six clubs (the biggest type), then a grid. Phones: fewer columns
  // and the board scrolls (squadsGridOf).
  const grid = squadsGridOf(n, vw, vh, n <= 6 ? Math.max(1, n) : n <= 8 ? 4 : 5);
  const { cols, scroll } = grid;
  const gRows = grid.rows;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const total = teams.reduce((s, t) => s + (t.members?.length ?? 0), 0);
  const longest = Math.min(18, Math.max(8, ...teams.flatMap(t => membersOf(t, players).map(m => (m.player?.full_name ?? '').length))));
  // Row height: the grid (≈ 76 % of the height) split into team boxes, minus each box's header;
  // name size also fits the longest name in a column (condensed caps ≈ 0.42 em per letter).
  const boxH = (vh * 0.76) / gRows - vh * 0.02;
  const rowH = scroll ? Math.max(28, Math.min(40, vh * 0.05)) : Math.max(14, Math.min(vh * 0.075, (boxH - Math.max(44, vh * 0.08)) / most));
  // Condensed italic caps ≈ 0.4 em per letter, beside a position column of ≈ 1.8 em.
  const colW = (vw * 0.95) / cols - vw * 0.016;
  const fitFs = (colW - vw * 0.02 - 44) / (longest * 0.4 + 1.8);
  const nameFs = scroll ? Math.max(13, Math.min(rowH * 0.6, 20, fitFs)) : Math.max(11, Math.min(rowH * 0.62, fitFs));
  return (
    <motion.div
      className="ddr-bd ddr-sb"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
      data-layout={grid.layout === 'desk' ? undefined : grid.layout}
      data-fit={scroll ? 'scroll' : undefined}
    >
      <header className="ddr-strap">
        <span className="dd-plate dd-plate--hot ddr-breaking">
          <span className="dd-in">Window closed</span>
        </span>
        <span className="dd-plate dd-plate--white ddr-strap-title">
          <span className="dd-in">All squads confirmed</span>
        </span>
        <span className="ddr-strap-label dd-label">{live.tournament?.name ?? ''}</span>
        <span className="ddr-clock dd-mono" data-zero="">
          00:00
        </span>
        {headerAside}
      </header>
      <div className="ddr-sb-grid" style={{ '--cols': cols, '--grows': gRows, '--row': `${rowH}px`, '--name': `${nameFs}px` } as React.CSSProperties}>
        {teams.map((t, ti) => {
          const tf = fillOf(t);
          const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
          return (
            <motion.section
              key={t.id}
              className="ddr-sb-team"
              initial={{ clipPath: 'inset(0% 100% 0% 0%)' }}
              animate={{ clipPath: 'inset(0% -2% 0% 0%)' }}
              transition={{ duration: 0.3, ease: EASE_SNAP, delay: 0.1 + ti * 0.07 }}
            >
              <div className="ddr-sb-head" style={{ background: tf, color: inkOn(tf) }}>
                <div className="ddr-sb-head-in">
                  <Shield team={t} keyline className="ddr-sb-crest" />
                  <span className="ddr-sb-name dd-display">{t.name}</span>
                  <b className="dd-mono">{members.length}</b>
                </div>
              </div>
              <ul>
                {members.map(m => (
                  <li key={m.id}>
                    <span className="ddr-sb-pos dd-display">{posShort(posOf(m.player))}</span>
                    <span className="ddr-sb-player">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="ddr-sb-c dd-display">C</span>}
                  </li>
                ))}
              </ul>
            </motion.section>
          );
        })}
      </div>
      <NewsTicker
        tag="Full time"
        reduced={reduced}
        text={`Deadline day is over · ${n} squads · ${total} players confirmed${live.tournament?.name ? ` · ${live.tournament.name}` : ''}`}
      />
    </motion.div>
  );
};
