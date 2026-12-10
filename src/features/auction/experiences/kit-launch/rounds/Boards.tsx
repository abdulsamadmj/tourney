import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '@/features/auction/rounds/contract';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import { lineOf } from '@/features/auction/rounds/formation';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { Crest, EASE, PUNCH, fillOf, inkOn, pad2, shortName } from '../shared';
import { Hanger, Shirt } from './Shirt';
import { shirtNumbers } from './numbers';
import { boardTally } from './tally';
import { squadsGridOf, useViewport } from '@/features/auction/rounds/shared';
import { stageLayoutOf } from '@/features/auction/live/useStageSize';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };
const POS_SHORT: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };

/**
 * Between packs: the club on turn owns the left of the poster (its colour, crest, name, open
 * slots) with the next kit waiting on its hanger, unbranded; on the right, the turn order and the
 * latest drops as kit cards.
 */
export const KitRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const tally = boardTally(live, state, queued, maxSquad);
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const fill = turnTeam ? fillOf(turnTeam) : 'var(--ink)';
  const ink = turnTeam ? inkOn(fill) : '#fff';
  const { w: vw, h: vh } = useViewport();
  const layout = stageLayoutOf(vw, vh);

  return (
    <motion.div
      className="klr-board klr-rb"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      data-randomiser-board=""
      data-layout={layout === 'desk' ? undefined : layout}
    >
      <section className="klr-rb-hero" style={{ background: fill, color: ink }}>
        <AnimatePresence mode="wait">
          {state.done || !turnTeam ? (
            <motion.div key="done" className="klr-rb-hero-in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <span className="klr-rb-kicker">Randomiser round</span>
              <span className="klr-rb-name" style={{ ['--chars' as string]: 14 } as React.CSSProperties}>
                Round complete
              </span>
              <span className="klr-rb-open">
                {state.picks.length} {state.picks.length === 1 ? 'kit' : 'kits'} dropped
              </span>
            </motion.div>
          ) : (
            <motion.div
              key={turnTeam.id}
              className="klr-rb-hero-in"
              initial={{ clipPath: 'inset(50% 0% 50% 0%)' }}
              animate={{ clipPath: 'inset(0% 0% 0% 0%)' }}
              exit={{ clipPath: 'inset(50% 0% 50% 0%)', transition: { duration: 0.12 } }}
              transition={{ duration: 0.2, ease: EASE }}
            >
              <span className="klr-rb-kicker">Now opening</span>
              <Crest team={turnTeam} onFill className="klr-rb-crest" />
              <motion.span
                className="klr-rb-name"
                style={{ ['--chars' as string]: Math.max(7, turnTeam.name.length), originX: 0 } as React.CSSProperties}
                initial={{ scale: PUNCH }}
                animate={{ scale: 1 }}
                transition={{ duration: 0.12, ease: EASE, delay: 0.1 }}
              >
                {turnTeam.name}
              </motion.span>
              <span className="klr-rb-open">
                {tally.openOf(turnTeam.id)} open {tally.openOf(turnTeam.id) === 1 ? 'slot' : 'slots'} · next kit drop
              </span>
            </motion.div>
          )}
        </AnimatePresence>
        {!state.done && turnTeam && (
          <div className="klr-rb-rig" aria-hidden>
            <Hanger className="klr-rb-hanger" />
            <Shirt team={null} face="back" className="klr-rb-shirt" />
          </div>
        )}
      </section>

      <section className="klr-rb-side">
        <header className="klr-rb-top">
          <span className="klr-chipblock">Randomiser round</span>
          <span className="klr-label">
            Lap {state.round} · {state.picks.length} opened · {tally.left} in the pot
          </span>
        </header>

        <div className="klr-rb-h">Turn order</div>
        <ol className="klr-rb-order">
          {state.order.map((id, i) => {
            const t = live.teamsById[id];
            if (!t) return null;
            const open = tally.openOf(id);
            const f = tally.filled(id);
            const now = id === turnId;
            return (
              <li key={id} data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                <span className="klr-rb-num">{i + 1}</span>
                <Crest team={t} className="klr-rb-ocrest" />
                <span className="klr-rb-team">{t.name}</span>
                <span className="klr-rb-state">{now ? 'Now' : id === tally.nextId ? 'Next' : open === 0 ? 'Full' : ''}</span>
                <span className="klr-rb-pips" aria-label={`${open} open`}>
                  {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                    <i key={k} data-on={k < f ? '' : undefined} style={{ ['--pip' as string]: fillOf(t) } as React.CSSProperties} />
                  ))}
                </span>
              </li>
            );
          })}
        </ol>

        <div className="klr-rb-h">Latest drops</div>
        {tally.shownPicks.length === 0 ? (
          <div className="klr-rb-empty">No kits dropped yet</div>
        ) : (
          <div className="klr-rb-drops">
            {tally.shownPicks.slice(0, 4).map((p, i) => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              const f = t ? fillOf(t) : 'var(--surface-2)';
              return (
                <motion.div
                  key={pickKey(state, p)}
                  className="klr-rb-drop"
                  style={{ ['--klr-team' as string]: f, ['--klr-team-ink' as string]: inkOn(f) } as React.CSSProperties}
                  initial={i === 0 ? { scale: PUNCH, opacity: 0 } : false}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.14, ease: EASE }}
                >
                  <div className="klr-rb-drop-photo">{pl?.photo_url ? <img src={pl.photo_url} alt={pl.full_name} /> : <span>{(pl?.full_name ?? '?').charAt(0)}</span>}</div>
                  <div className="klr-rb-drop-text">
                    <b>{shortName(pl?.full_name) || 'Player'}</b>
                    <span>
                      {POS_SHORT[pl?.position ?? 'ALL_ROUNDER']} · {t?.name ?? 'Team'}
                    </span>
                  </div>
                  <span className="klr-rb-drop-seq">{pad2(p.seq)}</span>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ final squads: the team sheets */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

function membersOf(team: Team, players: Map<string, Player>): Member[] {
  return (team.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));
}

/** After the reveal: every club's team sheet, a colour block head over a white list (shirt number, name, position). */
export const KitSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const teams = live.teams;
  const n = teams.length;
  const { w: vw, h: vh } = useViewport();
  // Phones: fewer columns and the team sheets scroll (squadsGridOf).
  const grid = squadsGridOf(n, vw, vh, n <= 4 ? Math.max(1, n) : n <= 6 ? 3 : n <= 8 ? 4 : 5);
  const { cols, rows, scroll } = grid;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const pageH = (83 - (rows - 1) * 2.4) / rows;
  const rowH = scroll ? `${Math.round(Math.max(30, Math.min(38, vh * 0.048)))}px` : `${Math.min(4.8, (pageH - 9) / most)}vh`;
  return (
    <motion.div
      className="klr-board klr-sb"
      style={{ ['--klr-cols' as string]: cols, ['--klr-row-h' as string]: rowH } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
      data-layout={grid.layout === 'desk' ? undefined : grid.layout}
      data-fit={scroll ? 'scroll' : undefined}
    >
      <header className="klr-sb-top">
        <span className="klr-sb-title">The squads</span>
        <span className="klr-label">{live.tournament?.name ?? ''}</span>
        {headerAside && <span className="klr-sb-aside">{headerAside}</span>}
      </header>
      <div className="klr-sb-grid">
        {teams.map((t, ti) => {
          const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
          const nums = shirtNumbers(members.map(m => ({ id: m.id, jersey: m.jersey_number, playerNumber: m.player?.player_number, position: m.player?.position })));
          const fill = fillOf(t);
          const ink = inkOn(fill);
          return (
            <motion.div
              key={t.id}
              className="klr-sb-sheet"
              initial={{ clipPath: 'inset(50% 0% 50% 0%)' }}
              animate={{ clipPath: 'inset(0% 0% 0% 0%)' }}
              transition={{ duration: 0.22, ease: EASE, delay: 0.08 + ti * 0.06 }}
            >
              <div className="klr-sb-head" style={{ background: fill, color: ink }}>
                <Crest team={t} onFill className="klr-sb-crest" />
                <span className="klr-sb-team">{t.name}</span>
                <b>{members.length}</b>
              </div>
              <ul>
                {members.map(m => (
                  <li key={m.id}>
                    <span className="klr-sb-num" style={{ color: fill === 'var(--surface-2)' ? undefined : fill }}>
                      {nums.get(m.id)}
                    </span>
                    <span className="klr-sb-name">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="klr-sb-c">C</span>}
                    <span className="klr-sb-pos">{POS_SHORT[m.player?.position ?? 'ALL_ROUNDER']}</span>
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
