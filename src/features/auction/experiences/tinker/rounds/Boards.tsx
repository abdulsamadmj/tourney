import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '@/features/auction/rounds/contract';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import { lineOf } from '@/features/auction/rounds/formation';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { POS_SHORT, splitName, useViewport } from '@/features/auction/rounds/shared';
import { Crest, EASE, PhotoImg, fillOf, useFitWidth } from '../shared';
import { boardCounts } from './layout';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };

/**
 * Board layout for the viewport: 'port' on a narrow portrait screen (the big screen opened on a
 * phone: one stacked column), 'short' on a landscape phone (height < 560), else the stage.
 */
function boardLayout(vw: number, vh: number): 'port' | 'short' | undefined {
  if (vw < 700 && vh > vw) return 'port';
  if (vh < 560 && vw > vh) return 'short';
  return undefined;
}

const membersOf = (team: Team | null | undefined, players: Map<string, Player>): Member[] =>
  (team?.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));

/**
 * Tinker randomiser board: one sheet, three islands. "now opening" with the team on turn, the turn
 * order as a plain list with squad pips (no boxes), and the picks so far as small pinned photos.
 */
export const TinkerRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const { filled, openOf, nextId, left, shown } = boardCounts(live, state, queued, maxSquad);
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const { w: vw, h: vh } = useViewport();
  const layout = boardLayout(vw, vh);
  const fit = useFitWidth<HTMLDivElement>([turnTeam?.name, state.done, layout]);
  const recent = shown.slice(0, layout === 'port' ? 4 : 5);

  return (
    <motion.div className="tkr tkr-board tkr-rb" data-layout={layout} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.27 }} data-randomiser-board="">
      <div className="tkr-grid" aria-hidden />
      <header className="tkr-head">
        <span className="tkr-word">
          TinkerSpace <span>randomiser round</span>
        </span>
        <span className="tkr-mono tkr-head-right">
          lap {state.round} · {state.picks.length} {state.picks.length === 1 ? 'kit' : 'kits'} opened · {left} in the pot
        </span>
      </header>

      <section className="tkr-rb-now" ref={fit}>
        <AnimatePresence mode="wait">
          {state.done || !turnTeam ? (
            <motion.div key="done" initial={{ opacity: 0, y: '2vh' }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.27, ease: EASE }}>
              <div className="tkr-label">randomiser</div>
              <div className="tkr-rb-name" data-fit-line="">
                <span className="tkr-hl">
                  <i className="tkr-swipe tkr-swipe-lime" />
                  round complete
                </span>
              </div>
              <div className="tkr-rb-sub">
                {state.picks.length} {state.picks.length === 1 ? 'player' : 'players'} placed. be kind to your squad.
              </div>
            </motion.div>
          ) : (
            <motion.div key={turnTeam.id} initial={{ opacity: 0, y: '2vh' }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: '-1vh' }} transition={{ duration: 0.27, ease: EASE }}>
              <div className="tkr-label">now opening a kit</div>
              <div className="tkr-rb-teamrow">
                <span className="tkr-rb-crest" style={{ boxShadow: `0.9vh 0.9vh 0 ${fillOf(turnTeam)}` }}>
                  <Crest team={turnTeam} />
                </span>
                <div className="tkr-rb-name" data-fit-line="">
                  <span className="tkr-hl">
                    <motion.i className="tkr-swipe" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.27, delay: 0.18, ease: EASE }} />
                    {turnTeam.name}
                  </span>
                </div>
              </div>
              <div className="tkr-rb-sub">
                <b className="tkr-mono">{openOf(turnTeam.id)}</b> open {openOf(turnTeam.id) === 1 ? 'slot' : 'slots'}. the captain opens the next kit.
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <section className="tkr-rb-picks">
        <div className="tkr-label">picks so far</div>
        {recent.length === 0 ? (
          <div className="tkr-rb-empty">no kits opened yet. who's first?</div>
        ) : (
          <div className="tkr-rb-pickrow">
            {recent.map((p, i) => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              return (
                <motion.div
                  key={pickKey(state, p)}
                  className="tkr-rb-pick"
                  initial={i === 0 ? { opacity: 0, y: '-3vh', scale: 1.1 } : false}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.36, ease: EASE }}
                >
                  <div className="tkr-rb-photo" style={{ boxShadow: `0.6vh 0.6vh 0 ${fillOf(t)}` }}>
                    <PhotoImg player={pl ?? { photo_url: null, full_name: 'Player' }} />
                    {i === 0 && <i className="tkr-tape" />}
                  </div>
                  <div className="tkr-rb-pickname">{splitName(pl?.full_name).last}</div>
                  <div className="tkr-mono tkr-rb-pickteam">
                    {POS_SHORT[(pl?.position ?? 'ALL_ROUNDER') as PlayerPosition].toLowerCase()} → {t?.name ?? 'team'}
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>

      <aside className="tkr-rb-order">
        <div className="tkr-label">turn order</div>
        <ol>
          {state.order.map((id, i) => {
            const t = live.teamsById[id];
            if (!t) return null;
            const open = openOf(id);
            const now = id === turnId;
            const f = filled(id);
            return (
              <li key={id} data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                <span className="tkr-mono tkr-rb-num">{String(i + 1).padStart(2, '0')}</span>
                <Crest team={t} />
                <span className="tkr-rb-oname">
                  {now ? (
                    <span className="tkr-hl">
                      <i className="tkr-swipe" />
                      {t.name}
                    </span>
                  ) : (
                    t.name
                  )}
                </span>
                <span className="tkr-rb-state">{now ? 'now' : id === nextId ? 'next' : open === 0 ? 'full' : ''}</span>
                <span className="tkr-rb-pips" aria-label={`${f} of ${maxSquad}`}>
                  {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                    <i key={k} data-on={k < f ? '' : undefined} style={k < f ? { background: fillOf(t) } : undefined} />
                  ))}
                </span>
              </li>
            );
          })}
        </ol>
      </aside>
    </motion.div>
  );
};

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Tinker final squads: every team as its own island on the sheet, players as a plain list. */
export const TinkerSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { w: vw, h: vh } = useViewport();
  const layout = boardLayout(vw, vh);
  const teams = live.teams;
  const n = teams.length;
  const cols = n <= 6 ? Math.max(1, n) : n <= 8 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(n / cols));
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const islandH = (vh * 0.74 - (rows - 1) * vh * 0.05) / rows;
  const rowH = Math.max(14, Math.min(vh * 0.062, (islandH - vh * 0.085) / most));
  // Phones: readable rows in a scrolling list (two columns upright, three on their side).
  const gridStyle = layout
    ? { '--cols': Math.min(n || 1, layout === 'port' ? 2 : 3), '--row-h': layout === 'port' ? '26px' : '24px' }
    : { '--cols': cols, '--row-h': `${rowH}px` };
  return (
    <motion.div className="tkr tkr-board tkr-sb" data-layout={layout} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.27 }} data-squads-board="" data-aside={headerAside ? '' : undefined}>
      <div className="tkr-grid" aria-hidden />
      <header className="tkr-sb-head">
        <div className="tkr-sb-title">
          <span className="tkr-hl">
            <motion.i className="tkr-swipe" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.36, delay: 0.27, ease: EASE }} />
            the squads
          </span>
        </div>
        {headerAside ? (
          <span className="tkr-sb-right">
            <span className="tkr-label tkr-sb-meta">{live.tournament?.name ?? ''}</span>
            {headerAside}
          </span>
        ) : (
          <span className="tkr-label tkr-sb-meta">{live.tournament?.name ?? ''}</span>
        )}
      </header>
      <div className="tkr-sb-grid" style={gridStyle as React.CSSProperties}>
        {teams.map((t, ti) => {
          const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
          return (
            <motion.section
              key={t.id}
              className="tkr-sb-team"
              initial={{ opacity: 0, y: '2vh' }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.27, delay: 0.09 + ti * 0.09, ease: EASE }}
            >
              <div className="tkr-sb-teamhead">
                <Crest team={t} style={{ boxShadow: `0.5vh 0.5vh 0 ${fillOf(t)}` }} />
                <span className="tkr-sb-teamname">{t.name}</span>
                <b className="tkr-mono">{members.length}</b>
              </div>
              <ul>
                {members.map(m => (
                  <li key={m.id}>
                    <span className="tkr-tag">{POS_SHORT[(m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                    <span className="tkr-sb-pname">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="tkr-part-cap tkr-mono tkr-sb-cap">c</span>}
                  </li>
                ))}
              </ul>
            </motion.section>
          );
        })}
      </div>
    </motion.div>
  );
};
