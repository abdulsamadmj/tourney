import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '@/features/auction/rounds/contract';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import { lineOf } from '@/features/auction/rounds/formation';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { PlayerPhoto } from '@/features/auction/console/PlayerPhoto';
import { squadsGridOf, useViewport } from '@/features/auction/rounds/shared';
import { stageLayoutOf } from '@/features/auction/live/useStageSize';
import { Chip, Crest, EASE_SNAP, fillOf, inkOn, nameScale, pad2, posShort, shortName } from '../shared';
import { RostrumGavel } from './RostrumGavel';
import { assetUrl } from './clock';
import { boardTally } from './tally';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };

const textures = {
  '--hmr-wood': `url(${assetUrl('assets/3d/hammer/wood/dark_wood_diff_1k.webp')})`,
  '--hmr-velvet': `url(${assetUrl('assets/3d/hammer/velvet/velour_velvet_diff_1k.webp')})`,
} as React.CSSProperties;

/**
 * Between packs: the saleroom waits for the next club. The club at the rostrum (crest, name, open
 * slots), a face-down lot card under the spotlight with the gavel resting on the baize, the order
 * of sale on ivory rows, and the lots drawn so far as tickets along the fascia.
 */
export const HammerRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const tally = boardTally(live, state, queued, maxSquad);
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const fill = turnTeam ? fillOf(turnTeam) : 'var(--surface-2)';
  const nextLot = pad2(state.picks.length + 1);
  const { w: vw, h: vh } = useViewport();
  const layout = stageLayoutOf(vw, vh);

  return (
    <motion.div
      className="hmr-board hmr-rb"
      style={{ ...textures, '--hmr-team': fill, '--hmr-team-ink': inkOn(fill) } as React.CSSProperties}
      data-team={turnTeam ? '' : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
      data-randomiser-board=""
      data-layout={layout === 'desk' ? undefined : layout}
    >
      <div className="hmr-room" />
      <div className="hmr-curtain" />
      <div className="hmr-teamwash" />
      <div className="hmr-beam" />
      <div className="hmr-baize" />
      <div className="hmr-lip" />
      <div className="hmr-fascia" />

      <header className="hmr-rb-top">
        <span className="hmr-brass hm-display">Randomiser round</span>
        <span className="hm-label hmr-muted hm-num">
          Lap {state.round} · {state.picks.length} {state.picks.length === 1 ? 'lot' : 'lots'} drawn · {tally.left} in the pot
        </span>
      </header>

      <section className="hmr-rb-hero">
        <AnimatePresence mode="wait">
          {state.done || !turnTeam ? (
            <motion.div key="done" className="hmr-rb-hero-in" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div className="hm-serif hmr-rb-line">The sale is closed</div>
              <div className="hm-display hmr-rb-name">Round complete</div>
              <div className="hm-label hmr-muted hm-num">
                {state.picks.length} {state.picks.length === 1 ? 'lot' : 'lots'} knocked down
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={turnTeam.id}
              className="hmr-rb-hero-in"
              initial={{ opacity: 0, x: -50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40, transition: { duration: 0.15 } }}
              transition={{ duration: 0.36, ease: EASE_SNAP }}
            >
              <div className="hm-label hmr-muted">At the rostrum</div>
              <Crest team={turnTeam} keyline className="hmr-rb-crest" />
              <div className="hm-display hmr-rb-name" style={{ ['--hm-k' as string]: nameScale(turnTeam.name, true) } as React.CSSProperties}>
                {turnTeam.name}
              </div>
              <div className="hm-serif hmr-rb-line">to draw lot {nextLot}</div>
              <div className="hm-label hmr-rb-open hm-num">
                {tally.openOf(turnTeam.id)} open {tally.openOf(turnTeam.id) === 1 ? 'slot' : 'slots'}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {!state.done && turnTeam && (
        <div className="hmr-rb-card" aria-hidden>
          <div className="hmr-face hmr-back">
            <div className="hmr-back-frame">
              <span className="hm-label hmr-back-cap">Lot</span>
              <span className="hm-display hm-num hmr-back-num">{nextLot}</span>
              <span className="hm-serif hmr-back-line">Randomiser</span>
            </div>
          </div>
        </div>
      )}
      <RostrumGavel reduced className="hmr-rb-gavel" />

      <aside className="hmr-rb-order">
        <div className="hm-label hmr-muted hmr-rb-h">Order of sale</div>
        <ol>
          {state.order.map((id, i) => {
            const t = live.teamsById[id];
            if (!t) return null;
            const open = tally.openOf(id);
            const now = id === turnId;
            const f = tally.filled(id);
            return (
              <li key={id} data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                <span className="hmr-rb-slab" style={{ background: fillOf(t) }} />
                <span className="hm-display hm-num hmr-rb-num">{i + 1}</span>
                <Chip team={t} className="hmr-rb-chip" />
                <span className="hm-display hmr-rb-team">{t.name}</span>
                <span className="hm-label hmr-rb-state">{now ? 'Now' : id === tally.nextId ? 'Next' : open === 0 ? 'Full' : ''}</span>
                <span className="hmr-rb-pips" aria-label={`${open} open`}>
                  {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                    <i key={k} data-on={k < f ? '' : undefined} />
                  ))}
                </span>
              </li>
            );
          })}
        </ol>
      </aside>

      <section className="hmr-rb-lots">
        <div className="hm-label hmr-rb-h hmr-rb-lots-h">Lots drawn</div>
        {tally.shownPicks.length === 0 ? (
          <div className="hm-serif hmr-rb-empty">No lots drawn yet</div>
        ) : (
          <div className="hmr-rb-tickets">
            {tally.shownPicks.slice(0, 6).map((p, i) => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              return (
                <motion.div
                  key={pickKey(state, p)}
                  className="hmr-rb-ticket"
                  initial={i === 0 ? { opacity: 0, y: -40, rotate: -6, scale: 1.2 } : false}
                  animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                >
                  <span className="hmr-rb-ticket-slab" style={{ background: t ? fillOf(t) : undefined }} />
                  <PlayerPhoto player={pl} className="hmr-rb-ticket-photo" />
                  <span className="hmr-rb-ticket-text">
                    <span className="hm-label hm-num hmr-rb-ticket-lot">
                      Lot {pad2(p.seq)} · {posShort(pl?.position ?? 'ALL_ROUNDER')}
                    </span>
                    <span className="hm-display hmr-rb-ticket-name">{shortName(pl?.full_name) || 'Player'}</span>
                    <span className="hm-label hmr-rb-ticket-team">{t?.name ?? 'Team'}</span>
                  </span>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ final squads: the catalogue */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

function membersOf(team: Team, players: Map<string, Player>): Member[] {
  return (team.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));
}

/**
 * After the reveal: the sale catalogue, one ivory page per club (team slab, crest, name, squad
 * size) listing every player by line, captain marked; on the dark saleroom ground.
 */
export const HammerSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const teams = live.teams;
  const n = teams.length;
  const { w: vw, h: vh } = useViewport();
  // Phones: fewer columns and the catalogue scrolls (squadsGridOf).
  const grid = squadsGridOf(n, vw, vh, n <= 4 ? Math.max(1, n) : n <= 6 ? 3 : n <= 8 ? 4 : 5);
  const { cols, rows, scroll } = grid;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  // Row height: the page height split between the head and the players.
  const pageH = (84 - (rows - 1) * 2) / rows;
  const rowH = scroll ? `${Math.round(Math.max(30, Math.min(38, vh * 0.048)))}px` : `${Math.min(4.6, (pageH - 9) / most)}vh`;
  return (
    <motion.div
      className="hmr-board hmr-sb"
      style={{ ...textures, '--hmr-cols': cols, '--hmr-row-h': rowH } as React.CSSProperties}
      data-layout={grid.layout === 'desk' ? undefined : grid.layout}
      data-fit={scroll ? 'scroll' : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
    >
      <div className="hmr-room" />
      <div className="hmr-curtain" />
      <header className="hmr-rb-top">
        <span className="hmr-brass hm-display">The squads</span>
        <span className="hm-serif hmr-sb-line">Every lot knocked down</span>
        <span className="hm-label hmr-muted hmr-sb-tour">{live.tournament?.name ?? ''}</span>
        {headerAside}
      </header>
      <div className="hmr-sb-grid">
        {teams.map((t, ti) => {
          const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
          const fill = fillOf(t);
          return (
            <motion.div
              key={t.id}
              className="hmr-sb-page"
              initial={{ opacity: 0, y: -30, rotate: (ti % 2 ? 1 : -1) * 2 }}
              animate={{ opacity: 1, y: 0, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 24, delay: 0.1 + ti * 0.07 }}
            >
              <div className="hmr-sb-head" style={{ background: fill, color: inkOn(fill) }}>
                <Crest team={t} keyline className="hmr-sb-crest" />
                <span className="hm-display hmr-sb-team">{t.name}</span>
                <b className="hm-display hm-num">{members.length}</b>
              </div>
              <ul>
                {members.map((m, i) => (
                  <li key={m.id}>
                    <span className="hm-num hmr-sb-lot">{pad2(i + 1)}</span>
                    <span className="hm-display hmr-sb-pos">{posShort(m.player?.position ?? 'ALL_ROUNDER')}</span>
                    <span className="hmr-sb-name">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="hm-display hmr-sb-c">C</span>}
                  </li>
                ))}
              </ul>
            </motion.div>
          );
        })}
      </div>
    </motion.div>
  );
};
