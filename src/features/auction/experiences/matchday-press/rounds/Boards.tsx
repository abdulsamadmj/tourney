import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '../../../rounds/contract';
import { currentTurnTeam } from '../../../rounds/contract';
import { pickKey } from '../../../rounds/picks';
import { lineOf } from '../../../rounds/formation';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, squadsGridOf, useViewport } from '../../../rounds/shared';
import { stageLayoutOf } from '../../../live/useStageSize';
import { usePrefersReducedMotion } from '../../../live/useReducedMotion';
import { Crest, EASE, Fit, HalftonePhoto, fillOf, inkOn, pad2, useFitText } from '../shared';
import { splitDecks } from './clock';
import { Print } from './parts';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };
const membersOf = (team: Team | null | undefined, players: Map<string, Player>): Member[] =>
  (team?.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));
const posOf = (p: Player | null | undefined) => (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
const surname = (full: string | null | undefined) => {
  const w = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return w.length > 1 ? w.slice(1).join(' ') : w[0] ?? 'Player';
};

/** A two-deck headline fitted to its column. */
const Decks: React.FC<{ text: string; className: string }> = ({ text, className }) => {
  const ref = useFitText<HTMLDivElement>([text]);
  return (
    <div ref={ref} className={className}>
      {splitDecks(text).map((d, i) => (
        <span key={i} data-fit className="mpr-deck">
          {d}
        </span>
      ))}
    </div>
  );
};

/**
 * Matchday Press randomiser board: the front page between packs. Lead story: the club on the
 * clock; the order of play as a printed table with squad pips; the signings so far as stickers.
 */
export const PressRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const reduced = usePrefersReducedMotion();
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
  const packNo = state.picks.length + (state.done ? 0 : 1);
  const { w: vw, h: vh } = useViewport();
  const layout = stageLayoutOf(vw, vh);

  return (
    <motion.div
      className="mpr-bd mpr-rb"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      data-randomiser-board=""
      data-layout={layout === 'desk' ? undefined : layout}
    >
      <div className="mpr-bd-page">
        <header className="mpr-mast">
          <div className="mpr-mast-top mp-mono">
            <span>Randomiser round</span>
            <span>Lap {state.round}</span>
            <span className="mpr-live">
              <i /> Live
            </span>
          </div>
          <div className="mpr-mast-title">
            <Fit className="mpr-wordmark">The Matchday Press</Fit>
            <div className="mpr-ear">
              <span className="mp-mono">{state.done ? 'Packs opened' : 'Next pack'}</span>
              <b className="mpr-ear-num">{pad2(state.done ? state.picks.length : packNo)}</b>
            </div>
          </div>
          <div className="mpr-mast-date mp-mono">
            <span>
              {state.picks.length} {state.picks.length === 1 ? 'pack' : 'packs'} opened
            </span>
            <span>{left} in the pot</span>
            <span>Every pick is free</span>
          </div>
        </header>

        <div className="mpr-rb-body">
          <section className="mpr-rb-lead">
            <AnimatePresence mode="wait">
              {state.done || !turn ? (
                <motion.div key="done" className="mpr-rb-lead-in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <span className="mp2-serif mpr-rb-kicker">Full time on the randomiser:</span>
                  <Decks text="Round complete" className="mpr-rb-head" />
                  <p className="mp2-serif mpr-rb-stand">
                    {state.picks.length} {state.picks.length === 1 ? 'player' : 'players'} placed, all of them free.
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key={turn.id}
                  className="mpr-rb-lead-in"
                  initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 0 100% 0)' }}
                  animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0 -10% 0)' }}
                  exit={{ opacity: 0, transition: { duration: 0.12 } }}
                  transition={{ duration: 0.35, ease: 'linear' }}
                >
                  <span className="mp2-serif mpr-rb-kicker">On the clock, to open pack {packNo}:</span>
                  <Decks text={turn.name} className="mpr-rb-head" />
                  <div className="mpr-rb-band" style={{ background: fillOf(turn), color: inkOn(turn) }}>
                    <Crest team={turn} size="1.4em" style={{ borderColor: inkOn(turn) }} />
                    <span className="mpr-rb-band-txt">
                      {openOf(turn.id)} open {openOf(turn.id) === 1 ? 'slot' : 'slots'}
                    </span>
                    <span className="mp-mono mpr-rb-band-meta">
                      {filled(turn.id)}/{maxSquad} signed
                    </span>
                  </div>
                  <p className="mp2-serif mpr-rb-stand">
                    {next ? `Next up: ${next.name}. ` : ''}
                    {left} {left === 1 ? 'player is' : 'players are'} still in the pot.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </section>

          <aside className="mpr-rb-order">
            <div className="mpr-ts-title">Order of play</div>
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
                    <span className="mp-mono mpr-rb-no">{i + 1}</span>
                    <Crest team={t} size="1.6em" />
                    <div className="mpr-rb-row-main">
                      <span className="mpr-rb-row-name">
                        <span className="mpr-hlwrap">
                          {now && <i className="mp-hl" />}
                          {t.name}
                        </span>
                      </span>
                      <span className="mpr-rb-pips" aria-label={`${f} of ${maxSquad}`}>
                        {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                          <i key={k} style={k < f ? { background: tf } : undefined} />
                        ))}
                      </span>
                    </div>
                    <span className="mp-mono mpr-rb-state">{now ? 'Now' : id === nextId ? 'Next' : open === 0 ? 'Full' : ''}</span>
                  </li>
                );
              })}
            </ol>
          </aside>
        </div>

        <section className="mpr-rb-latest">
          <span className="mp2-serif mpr-rb-latest-h">Signed so far</span>
          {shown.length === 0 ? (
            <div className="mpr-rb-empty mp-mono">No packs opened yet</div>
          ) : (
            <div className="mpr-rb-picks">
              {shown.slice(0, 6).map((p, i) => {
                const pl = players.get(p.player_id) ?? null;
                const t = live.teamsById[p.team_id];
                return (
                  <Print key={pickKey(state, p)} on reduced={reduced} delay={i === 0 ? 0.1 : 0} className="mpr-rb-pick">
                    <div className="mpr-rb-pick-stk" style={{ rotate: `${((p.seq * 37) % 7) - 3}deg` }}>
                      <HalftonePhoto player={pl} pitch={3} />
                    </div>
                    <div className="mpr-rb-pick-txt">
                      <span className="mpr-rb-pick-name">{surname(pl?.full_name)}</span>
                      <span className="mp-mono mpr-rb-pick-team">
                        {POS_SHORT[posOf(pl)]} → {t?.name ?? 'Team'}
                      </span>
                    </div>
                  </Print>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ final squads board */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Matchday Press squads board: the final edition, every squad typeset in its own column. */
export const PressSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { w: vw, h: vh } = useViewport();
  const reduced = usePrefersReducedMotion();
  const teams = live.teams;
  const n = teams.length;
  // Phones: fewer columns and the page scrolls (squadsGridOf).
  const grid = squadsGridOf(n, vw, vh, n <= 6 ? Math.max(1, n) : n <= 8 ? 4 : 5);
  const { cols, scroll } = grid;
  const gRows = grid.rows;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const longest = Math.min(18, Math.max(8, ...teams.flatMap(t => membersOf(t, players).map(m => (m.player?.full_name ?? '').length))));
  // The columns get ≈ 66 % of the height (under a two-deck club band); names are set in condensed
  // Archivo caps (≈ 0.52 em per letter) beside a position column of 1.6 em.
  const boxH = (vh * (grid.layout === 'portrait' ? 0.76 : 0.66)) / gRows - vh * 0.02;
  // Club band height: two decks of the name (desk); portrait screens set the name smaller (CSS).
  const bandH = grid.layout === 'portrait' ? Math.max(56, vh * 0.07) : Math.max(56, vh * 0.12);
  const rowH = scroll ? Math.max(28, Math.min(38, vh * 0.048)) : Math.max(14, Math.min(vh * 0.07, (boxH - bandH) / most));
  const colW = (vw * 0.9) / cols - vw * 0.014;
  const fitFs = (colW - vw * 0.016 - 34) / (longest * 0.52 + 1.7);
  const nameFs = scroll ? Math.max(13, Math.min(rowH * 0.58, 19, fitFs)) : Math.max(10, Math.min(rowH * 0.62, fitFs));
  const total = teams.reduce((s, t) => s + (t.members?.length ?? 0), 0);
  return (
    <motion.div
      className="mpr-bd mpr-sb"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
      data-layout={grid.layout === 'desk' ? undefined : grid.layout}
      data-fit={scroll ? 'scroll' : undefined}
    >
      <div className="mpr-bd-page">
        <header className="mpr-mast">
          <div className="mpr-mast-top mp-mono">
            <span>Final edition</span>
            <span>{live.tournament?.name ?? ''}</span>
            <span>{total} players</span>
          </div>
          <div className="mpr-mast-title">
            <Fit className="mpr-wordmark">The Squads</Fit>
            <div className="mpr-ear">
              <span className="mp-mono">Window</span>
              <b className="mpr-ear-num">Closed</b>
            </div>
            {headerAside}
          </div>
          <div className="mpr-mast-date mp-mono">
            <span>The Matchday Press</span>
            <span>{n} clubs</span>
            <span>Read all about it</span>
          </div>
        </header>
        <div className="mpr-sb-grid" style={{ '--cols': cols, '--grows': gRows, '--row': `${rowH}px`, '--name': `${nameFs}px` } as React.CSSProperties}>
          {teams.map((t, ti) => {
            const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
            return (
              <motion.section
                key={t.id}
                className="mpr-sb-team"
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 0 100% 0)' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0 -5% 0)' }}
                transition={{ duration: 0.3, ease: reduced ? EASE : 'linear', delay: 0.1 + ti * 0.08 }}
              >
                <div className="mpr-sb-band" style={{ background: fillOf(t), color: inkOn(t) }}>
                  <div className="mpr-sb-band-top">
                    <Crest team={t} size="1.5em" style={{ borderColor: inkOn(t) }} />
                    <b className="mp-mono">{members.length} players</b>
                  </div>
                  <Decks text={t.name} className="mpr-sb-name" />
                </div>
                <ol>
                  {members.map(m => (
                    <li key={m.id}>
                      <span className="mp-mono mpr-sb-pos">{POS_SHORT[posOf(m.player)]}</span>
                      <span className="mpr-sb-player">{m.player?.full_name ?? 'Player'}</span>
                      {isCaptainMember(m, t) && <em className="mp2-serif">(c)</em>}
                    </li>
                  ))}
                </ol>
              </motion.section>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
};
