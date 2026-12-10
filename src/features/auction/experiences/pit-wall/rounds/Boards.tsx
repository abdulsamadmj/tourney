import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '../../../rounds/contract';
import { currentTurnTeam } from '../../../rounds/contract';
import { pickKey } from '../../../rounds/picks';
import { lineOf } from '../../../rounds/formation';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, useViewport } from '../../../rounds/shared';
import { usePrefersReducedMotion } from '../../../live';
import { Chip, SNAP, fillOf, glue, inkOn, nameK, pad2, splitName } from '../shared';
import { slot } from './util';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };

/* ================================================================== randomiser board */

/**
 * Between packs: the pit wall. Pit order as a timing tower (the team in the box is the white row,
 * NEXT and FULL tagged), the box itself in the team's colour (TO OPEN A PACK, slots open, next up),
 * and the pit-lane log: every pick so far, newest first.
 */
export const PitWallRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const reduced = usePrefersReducedMotion();
  const waiting = new Set(queued);
  const hidden = state.picks.filter(p => waiting.has(pickKey(state, p)));
  const shown = state.picks.filter(p => !waiting.has(pickKey(state, p))).sort((a, b) => b.seq - a.seq);
  const filled = (id: string) => {
    const t = live.teamsById[id];
    const ids = new Set((t?.members ?? []).map(m => m.player_id));
    return ids.size - hidden.filter(p => p.team_id === id && ids.has(p.player_id)).length;
  };
  const openOf = (id: string) => Math.max(0, maxSquad - filled(id));
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const nextId = (() => {
    if (!turnId) return null;
    const k = state.order.length;
    for (let j = 1; j <= k; j++) {
      const id = state.order[(state.turn + j) % k];
      if (id !== turnId && openOf(id) > 0) return id;
    }
    return null;
  })();
  const nextTeam = nextId ? live.teamsById[nextId] ?? null : null;
  const pot = live.unsold.length + hidden.length;
  const fill = turnTeam ? fillOf(turnTeam) : 'var(--surface-2)';
  const ink = turnTeam ? inkOn(fill) : 'var(--ink)';

  return (
    <motion.div className="pwr-board pwr-rb" data-reduced={reduced ? '' : undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} data-randomiser-board="">
      <div className="pwr-cell pwr-head" style={{ '--i': 0 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pwr-wordmark">Randomiser</span>
          <span className="pw-live">
            <span className="pw-live-dot" data-on={state.done ? undefined : ''} data-off={state.done ? '' : undefined} />
            <span className="pw-label" style={{ color: 'var(--ink)' }}>{state.done ? 'Round complete' : 'Round live'}</span>
          </span>
          <span className="pwr-sp" />
          <span className="pwr-head-stat">
            <span className="pw-label">Lap</span>
            <b>{state.round}</b>
          </span>
          <span className="pwr-head-stat">
            <span className="pw-label">Packs</span>
            <b>{pad2(shown.length)}</b>
          </span>
          <span className="pwr-head-stat">
            <span className="pw-label">In the pot</span>
            <b>{pad2(pot)}</b>
          </span>
        </div>
      </div>

      <div className="pwr-cell pwr-rb-tower" style={{ '--i': 1 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pw-label">Pit order</span>
          <div className="pwr-rb-rows">
            {state.order.map((id, i) => {
              const t = live.teamsById[id];
              if (!t) return null;
              const open = openOf(id);
              const now = id === turnId;
              const tag = now ? 'BOX' : id === nextId ? 'NEXT' : open === 0 ? 'FULL' : '';
              return (
                <div key={id} className="pwr-rb-row" data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                  <span className="pwr-trow-slot">{slot(i)}</span>
                  <div className="pwr-trow-in">
                    <span className="pw-tick" style={{ background: t.primary_color || fillOf(t) }} />
                    <Chip team={t} />
                    <span className="pwr-trow-name">{glue(t.name)}</span>
                    <span className="pwr-rb-open">
                      {Array.from({ length: Math.min(maxSquad, 12) }, (_, k) => (
                        <i key={k} data-on={k < Math.min(maxSquad, 12) - Math.min(open, 12) ? '' : undefined} />
                      ))}
                    </span>
                    <span className="pwr-rb-tag" data-tag={tag || undefined}>{tag || pad2(open)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="pwr-cell pwr-rb-box" style={{ '--i': 2 } as React.CSSProperties}>
        <div className="pwr-in" style={{ background: fill, color: ink }}>
          {state.done || !turnTeam ? <i className="pwr-cheq" aria-hidden /> : null}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={turnTeam?.id ?? 'done'}
              className="pwr-rb-box-in"
              initial={reduced ? { opacity: 0 } : { y: '100%' }}
              animate={reduced ? { opacity: 1 } : { y: '0%' }}
              exit={reduced ? { opacity: 0 } : { y: '-100%' }}
              transition={{ duration: reduced ? 0.15 : 0.3, ease: SNAP }}
            >
              <span className="pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>{turnTeam ? 'In the box' : 'Chequered flag'}</span>
              {turnTeam ? (
                <>
                  <span className="pwr-lock-row">
                    <Chip team={turnTeam} className="pwr-lock-chip" style={{ boxShadow: `inset 0 0 0 0.06em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
                    <span className="pwr-lock-name" style={{ '--k': nameK(turnTeam.name, 11, 15) } as React.CSSProperties}>{glue(turnTeam.name)}</span>
                  </span>
                  <span className="pwr-rb-call">To open a pack</span>
                  <span className="pwr-rb-slots">
                    <b>{pad2(openOf(turnTeam.id))}</b> {openOf(turnTeam.id) === 1 ? 'slot open' : 'slots open'}
                  </span>
                </>
              ) : (
                <>
                  <span className="pwr-lock-name">Round complete</span>
                  <span className="pwr-rb-slots">
                    <b>{pad2(shown.length)}</b> {shown.length === 1 ? 'player placed' : 'players placed'}
                  </span>
                </>
              )}
            </motion.div>
          </AnimatePresence>
          {nextTeam && turnTeam && (
            <div className="pwr-rb-next">
              <span className="pw-tick" style={{ background: nextTeam.primary_color || fillOf(nextTeam) }} />
              <span className="pw-label">Next up</span>
              <Chip team={nextTeam} />
              <b>{glue(nextTeam.name)}</b>
            </div>
          )}
        </div>
      </div>

      <div className="pwr-rb-log">
        {shown.length === 0 ? (
          <div className="pwr-cell" style={{ '--i': 3, gridColumn: '1 / -1' } as React.CSSProperties}>
            <div className="pwr-in pwr-rb-empty">
              <span className="pw-label">Pit lane log</span>
              <b>No packs opened yet</b>
            </div>
          </div>
        ) : (
          shown.slice(0, 6).map((p, i) => {
            const pl = players.get(p.player_id) ?? null;
            const t = live.teamsById[p.team_id];
            const { first, last } = splitName(pl?.full_name);
            return (
              <div className="pwr-cell" key={pickKey(state, p)} style={{ '--i': 3 + i } as React.CSSProperties} data-first={i === 0 ? '' : undefined}>
                <div className="pwr-in pwr-rb-pick">
                  <span className="pw-tick" style={{ background: t?.primary_color || (t ? fillOf(t) : 'var(--line)') }} />
                  <span className="pw-label">
                    Pack {pad2(p.seq)} · {POS_SHORT[(pl?.position ?? 'ALL_ROUNDER') as PlayerPosition]}
                  </span>
                  <b>
                    {first && <small>{first.charAt(0)}.</small>}
                    {last || pl?.full_name || 'Player'}
                  </b>
                  <span className="pwr-rb-pick-team">
                    {t && <Chip team={t} />}
                    <span>{t?.name ?? ''}</span>
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </motion.div>
  );
};

/* ================================================================== squads board */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** After the reveal: the final classification, one timing tower per team. */
export const PitWallSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const reduced = usePrefersReducedMotion();
  const teams = live.teams;
  const k = teams.length;
  const { w: vw, h: vh } = useViewport();
  // Phone upright: one team per row, scrolling. Phone on its side: every team side by side.
  const narrow = vw < 700;
  const short = !narrow && vh < 560 && vw > vh;
  const cols = narrow ? 1 : short ? Math.max(1, Math.min(k, 6)) : k <= 3 ? Math.max(1, k) : k <= 4 ? 2 : k <= 6 ? 3 : k <= 8 ? 4 : 5;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const rowsOfTeams = Math.max(1, Math.ceil(k / cols));
  const scroll = narrow || (short && rowsOfTeams > 1);
  return (
    <motion.div className="pwr-board pwr-fb" data-reduced={reduced ? '' : undefined} data-scroll={scroll ? '' : undefined} data-short={short ? '' : undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} data-squads-board="" data-aside={headerAside ? '' : undefined}>
      <div className="pwr-cell pwr-head" style={{ '--i': 0 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pwr-wordmark">Final classification</span>
          <span className="pw-label" style={{ color: 'var(--ink)' }}>{live.tournament?.name ?? ''}</span>
          <span className="pwr-sp" />
          <span className="pwr-head-stat">
            <span className="pw-label">Teams</span>
            <b>{pad2(k)}</b>
          </span>
          {headerAside}
        </div>
      </div>
      <div
        className="pwr-fb-grid"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, '--rows': most, '--fb-rh': `calc((100vh - 5vh - var(--pwr-fb-head) - ${rowsOfTeams} * 7vh) / ${rowsOfTeams * most + 1})` } as React.CSSProperties}
      >
        {teams.map((t, ti) => {
          const fill = fillOf(t);
          const ink = inkOn(fill);
          const members = sortMembers(((t.members ?? []) as Member[]).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }))).sort(
            (a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]
          );
          return (
            <div className="pwr-cell pwr-fb-team" key={t.id} style={{ '--i': 1 + ti } as React.CSSProperties}>
              <div className="pwr-in">
                <div className="pwr-fb-head" style={{ background: fill, color: ink }}>
                  <Chip team={t} style={{ boxShadow: `inset 0 0 0 0.07em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
                  <b style={{ '--k': nameK(t.name, 13, 17) } as React.CSSProperties}>{glue(t.name)}</b>
                  <span>{pad2(members.length)}</span>
                </div>
                <div className="pwr-fb-rows">
                  {members.map((m, i) => {
                    const { first, last } = splitName(m.player?.full_name);
                    return (
                      <div className="pwr-fb-row" key={m.id}>
                        <span className="pwr-fb-p">{slot(i)}</span>
                        <span className="pwr-fb-pos">{POS_SHORT[(m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                        <span className="pwr-fb-name">
                          {first && <small>{first.charAt(0)}.</small>}
                          {last || m.player?.full_name || 'Player'}
                        </span>
                        {isCaptainMember(m, t) && <span className="pwr-trow-c">C</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
};
