import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, RandomiserPick, RandomiserRoundState, Team, TeamMember } from '@/types/database.types';
import { useSfxState } from '@/lib/sfx';
import type { LiveAuctionState } from '../live/types';
import { monogram, readableInk, teamFill } from '../live/teamIdentity';
import { PlayerPhoto } from '../console/PlayerPhoto';
import { TeamCrest } from '../console/TeamCrest';
import { BadgeOr, badgeAttrs, useTeamBadge } from '../console/TeamBadge';
import { useThemeInk } from '../console/useThemeInk';
import { currentTurnTeam, phaseOf, randomiserState, squadRevealState } from './contract';
import { sortMembers } from './SquadReveal';
import { useRoundsVisuals } from './useRoundsVisuals';
import type { RandomiserBoardProps, SquadsBoardProps } from './contract';
import { detectNewPicks, pickKey } from './picks';
import { lineOf } from './formation';
import { POS_SHORT, splitName } from './shared';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../live/stageClock';
import { roundsVariantOf, useStageSize } from '../live/useStageSize';
import { isCaptainMember, markCaptain } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };

/** Every player the snapshot knows, by id (team members, auction rows, the ring). */
function playersOf(live: LiveAuctionState): Map<string, Player> {
  const map = new Map<string, Player>();
  for (const ap of live.auctionPlayers) if (ap.player) map.set(ap.player_id, ap.player);
  for (const t of live.teams) for (const m of t.members ?? []) if (m.player) map.set(m.player_id, m.player);
  if (live.currentPlayer) map.set(live.currentPlayer.id, live.currentPlayer);
  return map;
}

function membersOf(team: Team | null | undefined, players: Map<string, Player>): Member[] {
  // the true captain marked for display (a squad player made captain later; a replaced one)
  return markCaptain((team?.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) })), team);
}

/**
 * Watches the randomiser round for NEW picks. The first loaded snapshot only marks the picks that
 * are there as seen (a reload never replays); afterwards each new pick is queued (seq ascending).
 */
function usePickQueue(loading: boolean, state: RandomiserRoundState | null) {
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<{ key: string; pick: RandomiserPick; state: RandomiserRoundState }[]>([]);
  useEffect(() => {
    if (loading) return;
    const { seen: next, fresh } = detectNewPicks(seen.current, state);
    seen.current = next;
    if (fresh.length && state) {
      setQueue(q => {
        const have = new Set(q.map(x => x.key));
        const add = fresh.map(pick => ({ key: pickKey(state, pick), pick, state })).filter(x => !have.has(x.key));
        return add.length ? [...q, ...add] : q;
      });
    }
  }, [loading, state]);
  const shift = (key: string) => setQueue(q => q.filter(x => x.key !== key));
  return { queue, shift };
}

/** "Now opening" crest: the club badge bare, else the monogram in team colours. */
const HeroCrest: React.FC<{ team: Team }> = ({ team }) => {
  const badge = useTeamBadge(team);
  return (
    <span className="rs-hero-crest rd-display" {...badgeAttrs(badge)}>
      <BadgeOr team={team} fallback={monogram(team.name)} />
    </span>
  );
};

export interface RoundsStageProps {
  live: LiveAuctionState;
  reducedMotion: boolean;
  /** Passed to the final squads board's header (SquadsBoardProps.headerAside). */
  squadsAside?: React.ReactNode;
}

/**
 * Big-screen layer for the rounds after the auction (ROUNDS_AND_REVEAL.md section 3), over every
 * theme's stage: the randomiser round's board plus a PackOpening for each new pick, the squad
 * reveal of the team on screen (restarted when step_at changes) and the final squads board.
 * Renders nothing during the auction itself.
 */
export const RoundsStage: React.FC<RoundsStageProps> = ({ live, reducedMotion, squadsAside }) => {
  const { PackOpening, SquadReveal, RandomiserBoard, SquadsBoard } = useRoundsVisuals();
  const phase = phaseOf(live.auction);
  const { on: sound } = useSfxState();
  const rState = useMemo(() => randomiserState(live.auction), [live.auction]);
  const sState = useMemo(() => squadRevealState(live.auction), [live.auction]);
  const players = useMemo(() => playersOf(live), [live]);
  const { queue, shift } = usePickQueue(live.loading, rState);
  const head = queue[0] ?? null;
  const maxSquad = live.settings?.max_squad_size ?? 10;
  // Portrait screens (phones, portrait TVs) play the one-column phone design of the shows.
  const size = useStageSize();
  const variant = roundsVariantOf(size.width, size.height);

  const headPlayer = head ? players.get(head.pick.player_id) ?? null : null;
  const headTeam = head ? live.teamsById[head.pick.team_id] ?? null : null;
  // A pick whose player / team never loads is dropped (never blocks the queue).
  useEffect(() => {
    if (!head || (headPlayer && headTeam)) return;
    const t = stageTimeout(() => shift(head.key), 4000);
    return () => stageClearTimeout(t);
  }, [head, headPlayer, headTeam]); // eslint-disable-line react-hooks/exhaustive-deps

  if (live.loading) return null;

  let base: React.ReactNode = null;
  if (phase === 'randomiser' && rState) {
    base = <RandomiserBoard live={live} state={rState} players={players} queued={queue.map(q => q.key)} maxSquad={maxSquad} />;
  } else if (phase === 'squad_reveal' && sState) {
    const team = live.teamsById[sState.order[sState.index]];
    if (team) {
      base = (
        <SquadReveal
          key={`${team.id}@${sState.step_at}`}
          team={team}
          members={membersOf(team, players)}
          variant={variant}
          playersOnField={live.settings?.players_on_field ?? 7}
          label={`${sState.index + 1} / ${sState.order.length}`}
          startedAt={Date.parse(sState.step_at)}
          reducedMotion={reducedMotion}
          sound={sound}
        />
      );
    }
  } else if (phase === 'done') {
    base = <SquadsBoard live={live} players={players} headerAside={squadsAside} />;
  }

  let pack: React.ReactNode = null;
  if (head && headPlayer && headTeam) {
    const st = head.state;
    const open = st.order.reduce((n, id) => n + Math.max(0, maxSquad - (live.teamsById[id]?.members?.length ?? 0)), 0);
    const total = st.picks.length + Math.min(live.unsold.length, open);
    pack = (
      <PackOpening
        key={head.key}
        pick={head.pick}
        player={headPlayer}
        team={headTeam}
        variant={variant}
        label={`Pack ${head.pick.seq}${total >= head.pick.seq ? ` of ${total}` : ''}`}
        reducedMotion={reducedMotion}
        sound={sound}
        onDone={() => shift(head.key)}
      />
    );
  }

  if (!base && !pack) return null;
  return (
    <div data-rounds-stage={phase} data-rounds-variant={variant}>
      {base}
      <AnimatePresence>{pack}</AnimatePresence>
    </div>
  );
};

/* ------------------------------------------------------------------ randomiser board */

type BoardProps = RandomiserBoardProps;

export const SharedRandomiserBoard: React.FC<BoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const { bg, darkInk } = useThemeInk();
  const waiting = new Set(queued);
  const shownPicks = state.picks.filter(p => !waiting.has(pickKey(state, p))).sort((a, b) => b.seq - a.seq);
  const hidden = state.picks.filter(p => waiting.has(pickKey(state, p)));
  // Squad counts as the board should show them: queued picks are not revealed yet.
  const filled = (teamId: string) => {
    const t = live.teamsById[teamId];
    const ids = new Set((t?.members ?? []).map(m => m.player_id));
    return ids.size - hidden.filter(p => p.team_id === teamId && ids.has(p.player_id)).length;
  };
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const openOf = (id: string) => Math.max(0, maxSquad - filled(id));
  const nextId = (() => {
    if (!turnId) return null;
    const n = state.order.length;
    for (let k = 1; k <= n; k++) {
      const id = state.order[(state.turn + k) % n];
      if (id !== turnId && openOf(id) > 0) return id;
    }
    return null;
  })();
  const left = live.unsold.length + hidden.length;
  const fill = turnTeam ? teamFill(turnTeam, bg) : null;

  return (
    <motion.div
      className="rs-board"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
      data-randomiser-board=""
      style={fill ? ({ '--rs-team': fill, '--rs-team-ink': readableInk(fill, darkInk) } as React.CSSProperties) : undefined}
    >
      <header className="rs-top">
        <span className="rs-tag rd-display">Randomiser round</span>
        <span className="rs-meta rd-label">
          Lap <b>{state.round}</b> · <b>{state.picks.length}</b> {state.picks.length === 1 ? 'pack' : 'packs'} opened · <b>{left}</b> in the pot
        </span>
      </header>

      <div className="rs-main">
        <section className="rs-hero">
          <AnimatePresence mode="wait">
            {state.done || !turnTeam ? (
              <motion.div key="done" className="rs-hero-in" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="rs-kicker rd-label">Randomiser</div>
                <div className="rs-hero-name rd-display">Round complete</div>
                <div className="rs-hero-sub rd-display">{state.picks.length} {state.picks.length === 1 ? 'player' : 'players'} placed</div>
              </motion.div>
            ) : (
              <motion.div
                key={turnTeam.id}
                className="rs-hero-in"
                initial={{ opacity: 0, x: -40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 40 }}
                transition={{ type: 'spring', stiffness: 300, damping: 28 }}
              >
                <div className="rs-kicker rd-label">Now opening</div>
                <div className="rs-hero-row">
                  <HeroCrest team={turnTeam} />
                  <div className="rs-hero-name rd-display">{turnTeam.name}</div>
                </div>
                <div className="rs-hero-sub rd-display">
                  to open a pack <span className="rs-hero-open">· {openOf(turnTeam.id)} open {openOf(turnTeam.id) === 1 ? 'slot' : 'slots'}</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {!state.done && turnTeam && (
            <div className="rs-pack" aria-hidden>
              <div className="rs-pack-card">
                <span className="rd-display">?</span>
              </div>
            </div>
          )}
        </section>

        <aside className="rs-order">
          <div className="rs-h rd-label">Turn order</div>
          <ol>
            {state.order.map((id, i) => {
              const t = live.teamsById[id];
              if (!t) return null;
              const open = openOf(id);
              const now = id === turnId;
              const f = filled(id);
              return (
                <li key={id} data-now={now ? '' : undefined} data-next={id === nextId ? '' : undefined} data-full={open === 0 ? '' : undefined}>
                  <span className="rs-num rd-display">{i + 1}</span>
                  <TeamCrest team={t} size={44} />
                  <span className="rs-name rd-display">{t.name}</span>
                  <span className="rs-state rd-label">{now ? 'Now' : id === nextId ? 'Next' : open === 0 ? 'Full' : ''}</span>
                  <span className="rs-pips" aria-label={`${open} open`}>
                    {Array.from({ length: Math.max(maxSquad, f) }, (_, k) => (
                      <i key={k} data-on={k < f ? '' : undefined} style={{ '--pip': teamFill(t, bg) } as React.CSSProperties} />
                    ))}
                  </span>
                </li>
              );
            })}
          </ol>
        </aside>
      </div>

      <section className="rs-picks">
        <div className="rs-h rd-label">Picks so far</div>
        {shownPicks.length === 0 ? (
          <div className="rs-empty rd-display">No packs opened yet</div>
        ) : (
          <div className="rs-pick-row">
            {shownPicks.slice(0, 8).map((p, i) => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              const { last } = splitName(pl?.full_name);
              return (
                <motion.div
                  key={pickKey(state, p)}
                  className="rs-pick"
                  initial={i === 0 ? { opacity: 0, scale: 0.6, y: 30 } : false}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                  style={t ? ({ '--pk': teamFill(t, bg) } as React.CSSProperties) : undefined}
                >
                  <PlayerPhoto player={pl} className="rs-pick-photo" />
                  <div className="rs-pick-text">
                    <span className="rs-pick-name rd-display">{last}</span>
                    <span className="rs-pick-team rd-label">
                      {POS_SHORT[(pl?.position ?? 'ALL_ROUNDER') as PlayerPosition]} → {t?.name ?? 'Team'}
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </section>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ final squads board */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

export const SharedSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { bg } = useThemeInk();
  const teams = live.teams;
  const n = teams.length;
  const cols = n <= 4 ? Math.max(1, n) : n <= 6 ? 3 : n <= 8 ? 4 : 5;
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  return (
    <motion.div
      className="rs-board rs-final"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
    >
      <header className="rs-top">
        <span className="rs-tag rd-display">The squads</span>
        <span className="rs-meta rd-label">{live.tournament?.name ?? ''}</span>
        {headerAside && <span className="rs-aside">{headerAside}</span>}
      </header>
      <div className="rs-final-grid" style={{ '--rs-cols': cols, '--rs-rows': most, '--rs-grows': Math.max(1, Math.ceil(n / cols)) } as React.CSSProperties}>
        {teams.map((t, ti) => {
          const members = sortMembers(membersOf(t, players)).sort(
            (a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]
          );
          return (
            <motion.div
              key={t.id}
              className="rs-squad"
              style={{ '--pk': teamFill(t, bg) } as React.CSSProperties}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.1 + ti * 0.06 }}
            >
              <div className="rs-squad-head">
                <TeamCrest team={t} size={36} />
                <span className="rd-display">{t.name}</span>
                <b className="rd-label">{members.length}</b>
              </div>
              <ul>
                {members.map(m => (
                  <li key={m.id}>
                    <span className="rs-chip rd-label">{POS_SHORT[(m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                    <span className="rs-squad-name">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="rs-c rd-display">C</span>}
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

export default RoundsStage;
